import { createStockVolumeService } from "./stockVolume.js";
import { createDistributionLoader } from "./distributions.js";
import { createPanelStore, PANEL_STALE_MS } from "./panelStore.js";
import { distribution } from "../../shared/optionDistribution.js";
import { validateStockProfile } from "../../shared/stockVolumeProfile.js";
import crypto from "node:crypto";
import { Worker } from "node:worker_threads";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { createBuilderStore } from "./store.js";
import { createSnapshotStore, afterMarketOpen } from "./snapshotStore.js";
import { createOutcomeLedger } from "./outcomeLedger.js";
import { createAgentService, agentConfigured } from "./agents.js";
import { CONTENT_LANGUAGES, normalizeContentLanguage } from "../../shared/contentLanguage.js";
import { createOptionContext } from "./optionContext.js";
import {
  DEFAULT_STRATEGY,
  TEMPLATES,
  validateStrategy,
  buildCandidates,
  applyCatalysts,
  riskAdjustment,
  DAY,
  dateOnly,
  addDays,
  number,
} from "../../shared/builderEngine.js";
import { fetchQuotes, fetchOptionChain } from "../providers/marketData.js";
import { getTigerRateLimitState, withRateLimitWaiting } from "../providers/tiger.js";
import { fetchStockDailyOhlcHistory } from "../stockOhlcHistory.js";
import { createBenchmarkLoader, createDailyBarsLoader } from "./benchmark.js";
import { buildPortfolioRisk, paperHoldings } from "./portfolioRisk.js";
import { BENCHMARK_SYMBOL } from "../../shared/quantStats.js";
import { buildPriceZones } from "../coveredIncomeScanner.js";
import {
  fetchCompanyEventsCalendar,
  fetchEconomicCalendar,
  fetchEconomicCalendarWindow,
} from "../providers/tradingViewCalendars.js";
import { curatedCatalysts } from "../researchCatalysts.js";
import { getCalendarCache, upsertCalendarCache, getLatestIvRankDaily, listMarketTopics, listMarketTopicHistory, listMarketTopicSnapshots, listRecentMarketTopicSnapshots, listMonitoredStocks, listInboundEmails, countInboundEmails, getInboundEmail, listSeekingAlphaBriefs, listInboundEmailTags, createSeekingAlphaRatingImport, listSeekingAlphaRatings, listSeekingAlphaRatingChanges, getLastSeekingAlphaRatingImport, listPaperOrders } from "../db.js";
import { CHART_RANGES, buildCharts } from "../../shared/seekingAlphaCharts.js";
import { RATING_CHANGE_LIMITS, ratingCard, ratingChangeList, ratingChangeNotes, sanitizeRatingsImport } from "../../shared/seekingAlphaRatings.js";
import { briefCard, briefLine } from "../../shared/seekingAlphaBrief.js";
import { SA_KIND_LABEL, emailCard, emailCounts } from "../../shared/seekingAlpha.js";
import { safeEmailHtml } from "../inboundEmail.js";
import { createScanQueue } from "./scanQueue.js";
import { createScoreInputs } from "./scoreInputs.js";
import { scoreRows, cleanTolerance, regularSession, rowExposure } from "../../shared/scoreV2.js";
import { calendarFromRisk } from "../../shared/riskAssessment.js";
import { TOPIC_ITEM_KEY, refreshItemFromTopic } from "../../shared/marketTopics.js";
import { withAttentionChange } from "../../shared/topicSnapshots.js";
import { RADAR_FETCH_DAYS } from "../../shared/topicRadar.js";
import { loadMergeState, mergeBlockedReason, mergeSuggestions, recordMergeDecisions } from "../topicMerges.js";
// Daily closes are reused for six hours; the hourly round renews them before that runs out.
const DAILY_BARS_REFRESH_MS = 4.5 * 3600000;
const defaultData = async (symbol, s, { needsChain = true } = {}) => {
  const from = addDays(dateOnly(Date.now()), Math.max(1, s.dte - 21)),
    to = addDays(dateOnly(Date.now()), s.dte + 21);
  const [q, h] = await Promise.allSettled([
    fetchQuotes([
      { symbol, sourceSymbol: `${symbol.toLowerCase()}.us`, provider: "stooq" },
    ]),
    fetchStockDailyOhlcHistory({ symbol, lookbackPoints: 1500 }),
  ]);
  const quote = q.status === "fulfilled" ? q.value[0] : null,
    history = h.status === "fulfilled" ? h.value : null;
  const spot = quote?.regularMarketPrice ?? history?.points.at(-1)?.close;
  if (!(spot > 0)) throw new Error(`No stock price available for ${symbol}`);
  const warnings = [q, h]
    .filter((r) => r.status === "rejected")
    .map((r) => r.reason.message);
  let chain = [];
  if (s.pricingMode === "market" && needsChain)
    for (const type of ["put", "call"]) {
      try {
        const c = await fetchOptionChain({
          symbol,
          expirationFrom: from,
          expirationTo: to,
          optionType: type,
          currentSpot: spot,
          limit: 200,
        });
        chain.push(...(c.contracts ?? []));
        warnings.push(...(c.warnings ?? []));
      } catch (e) {
        warnings.push(e.message);
      }
    }
  return {
    symbol,
    spot,
    asOf: new Date().toISOString(),
    quoteTimestamp: quote?.regularMarketTime ?? null,
    source: quote?.source ?? history?.source,
    bars: history?.points ?? [],
    adjustment:
      history?.adjustment ??
      "Provider-adjusted series; dividends not reconstructed",
    chain,
    warnings,
  };
};
// TradingView caps each economic-calendar response at about four weeks, so fetch in 14-day
// chunks. `coveredUntil` is the end of the contiguous range that actually loaded.
const MACRO_DAYS = 120;
const defaultMacro = async () => {
  const start = Date.now(),
    events = new Map();
  let coveredUntil = null;
  for (let offset = 0; offset < MACRO_DAYS; offset += 14) {
    const from = new Date(start + offset * DAY),
      to = new Date(start + Math.min(offset + 14, MACRO_DAYS) * DAY - 1);
    let rows;
    for (let attempt = 0; attempt < 2 && !rows; attempt++)
      rows = await fetchEconomicCalendar({ from, to, importance: 1 }).catch(
        () => null,
      );
    if (!rows) break;
    for (const e of rows)
      if (e.country === "US" && e.date)
        events.set(e.id || `${e.date}:${e.title}`, {
          date: dateOnly(e.date),
          title: e.title,
        });
    coveredUntil = dateOnly(to);
  }
  if (!coveredUntil) throw new Error("Macro calendar unavailable");
  return {
    events: [...events.values()].sort((a, b) => a.date.localeCompare(b.date)),
    coveredUntil,
  };
};
export function validateItem(input, old = {}) {
  const p = { ...old, ...input };
  if (
    !String(p.title ?? "").trim() ||
    String(p.title).length > 240 ||
    !String(p.condition ?? "").trim() ||
    !String(p.resolution ?? "").trim()
  )
    throw new Error(
      "Title, tracking condition and resolution rule are required.",
    );
  if (
    !["monitoring", "resolved"].includes(p.status) ||
    ![
      "Strong bullish",
      "Bullish",
      "Neutral",
      "Bearish",
      "Strong bearish",
    ].includes(p.sentiment)
  )
    throw new Error("Invalid status or sentiment");
  const points = number(p.points);
  if (points == null || points < -5 || points > 5)
    throw new Error("Contribution must be between −5 and +5");
  const sources = (Array.isArray(p.sources) ? p.sources : [])
    .map((v) => {
      const u = new URL(v);
      if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
        throw new Error("Invalid source URL");
      return u.href;
    })
    .slice(0, 10);
  if (p.template && !TEMPLATES[p.template])
    throw new Error("Invalid strategy scope");
  if (p.symbol && !/^[A-Z][A-Z0-9.-]{0,14}$/.test(p.symbol))
    throw new Error("Invalid symbol");
  if (
    p.impactUntil &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(p.impactUntil) ||
      dateOnly(p.impactUntil) !== p.impactUntil)
  )
    throw new Error("Invalid impact end date");
  return {
    id: old.id ?? crypto.randomUUID(),
    eventKey: String(p.eventKey || p.title)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " "),
    title: String(p.title).trim(),
    condition: String(p.condition).slice(0, 1000),
    resolution: String(p.resolution).slice(0, 1000),
    symbol: p.symbol || "",
    template: p.template || "",
    status: p.status,
    sentiment: p.sentiment,
    points,
    verified: p.verified === true,
    sources,
    rationale: String(p.rationale ?? "").slice(0, 2000),
    impactUntil: p.impactUntil || null,
    checkedAt: new Date().toISOString(),
    createdAt: old.createdAt ?? new Date().toISOString(),
    agentUpdate: old.agentUpdate ?? null,
    history: [
      ...(old.history ?? []),
      {
        at: new Date().toISOString(),
        note: old.id
          ? `${p.status}; impact ${points}; evidence ${p.verified ? "reviewed" : "unverified"}`
          : "Added to strategy",
      },
    ].slice(-100),
  };
}
export function registerBuilderRoutes(
  app,
  {
    store: injectedStore = null,
    snapshots: injectedSnapshots = null,
    // Outcome ledger for the score's calibration (quant engine item 5).
    outcomes: injectedOutcomes = null,
    loadData = defaultData,
    researchService = null,
    loadMacro = defaultMacro,
    loadDistribution = createDistributionLoader(),
    // Daily closes per symbol for the quant measures, cached for hours (shared/quantStats.js).
    loadDailyBars: injectedDailyBars = null,
    // Daily SPY closes for the market / specific risk split.
    loadBenchmark: injectedBenchmark = null,
    // A user's paper orders: the holdings for portfolio risk.
    loadPaperOrders = (owner) => listPaperOrders(null, owner),
    // Fetch the full option chain as part of a single-stock scan, so its snapshot does not depend on the browser.
    captureChainOnScan = false,
    // The open Polymarket bets about one stock (server/builder/polymarketBets.js), saved with every scan. Off unless
    // given, so no test reads Polymarket.
    loadPolymarketBets = null,
    // Hourly rotating scan of each user's monitored stocks: { hedgeScan?(body), intervalMs?, firstRoundMs?,
    // monitored?(owner) }. Off unless given (tests and scripts never scan on their own).
    autoScan = null,
    // Factory for the Tiger capital flow source (createCapitalFlow). Off unless given: it adds the flow layer
    // to stock volume results and stores each session's order-size split during the hourly scan.
    capitalFlow: createFlow = null,
    // Copy kept snapshots into the outcome ledger at start-up and fill in outcomes after expiry, hourly.
    // Defaults to on where the auto-scan runs (one process only).
    resolveOutcomes = Boolean(autoScan),
    // The prebuilt panel data (panelStore.js), and whether each hourly pass fills it for the stock it scanned.
    // On where the auto-scan runs; a caller that brings its own store (tests) asks for it.
    panels: injectedPanels = null,
    prebuildPanels = Boolean(autoScan) && !injectedStore,
    // Options for the stock volume service (tests).
    stockVolumeOptions = {},
    // Gathers what score v2 needs beside the scan (signal view, support zone): async (symbol, snapshot, { zones }).
    // A caller that brings its own store (tests) gets none unless it passes one, so no test reads live sources.
    scoreInputs: injectedScoreInputs = undefined,
  } = {},
) {
  const store = injectedStore ?? createBuilderStore();
  // A caller that brings its own store (tests) gets a throwaway snapshot store, never the real data file.
  const snapshots =
    injectedSnapshots ?? createSnapshotStore(injectedStore ? ":memory:" : undefined);
  const outcomes = injectedOutcomes ?? createOutcomeLedger(injectedStore ? ":memory:" : undefined);
  // Snapshots are a by-product: a failure to save one must never fail the scan or the panel request.
  const capture = (fn) => {
    try {
      return fn();
    } catch (e) {
      console.warn(`[builder] snapshot not saved: ${e.message}`);
      return null;
    }
  };
  // Opened on first use: the scanner process loads these routes too but never serves them.
  let panelStore = injectedPanels;
  const panels = () => (panelStore ??= createPanelStore(injectedStore ? ":memory:" : undefined));
  const savePanel = (key, data, options) => capture(() => panels().put(key, data, options)) ?? true;
  const distributionKey = (symbol, days) => `distribution:${symbol}:${days}`,
    stockVolumeKey = (s) => `stock:${s.symbol}:${s.interval}:${s.days}`,
    researchKey = (symbol) => `research:${symbol}`,
    eventsKey = (symbol, { direction, days, extras }) => `events:${symbol}:${direction}:${days}:${extras.join(",")}`;
  const EVENT_WINDOWS = [30, 60, 180, 365];
  const eventExtras = (value) =>
    [...new Set(String(value ?? "").split(",").filter((k) => /^[a-z0-9_]{1,40}$/i.test(k)))].sort().slice(0, 40);
  // The saved copy a request can be answered with at once, or null (also when it asks for fresh data: refresh=1).
  const panelCopy = (key, { refresh = false, newerThan = null } = {}) => {
    const hit = refresh ? null : capture(() => panels().get(key));
    return hit && { ...hit, panel: { savedAt: new Date(hit.at).toISOString(), stale: panels().stale(hit.at, newerThan) } };
  };
  const savedPanel = (req, key) =>
    panelCopy(key, { refresh: req.query.refresh === "1", newerThan: Date.parse(req.query.newerThan) });
  // A panel answered from its saved copy still joins the stock's newest snapshot if that has none yet.
  const attachSaved = (owner, symbol, part, saved) =>
    capture(() => snapshots.attach(owner, symbol, part, saved.data, { savedAt: saved.at, unless: () => true }));
  // The settings each user last looked at, so the hourly pass prebuilds those.
  const rememberPanels = (owner, patch) =>
    capture(() => {
      const prefs = store.prefs(owner),
        next = { ...prefs.panels, ...patch };
      if (JSON.stringify(next) !== JSON.stringify(prefs.panels ?? {})) store.savePrefs(owner, { ...prefs, panels: next });
    });
  const loadDailyBars =
      injectedDailyBars ??
      createDailyBarsLoader({
        saved: {
          get: (symbol) => capture(() => panels().get(`bars:${symbol}`)),
          put: (symbol, data) => savePanel(`bars:${symbol}`, data),
        },
      }),
    loadBenchmark = injectedBenchmark ?? createBenchmarkLoader({ loadDailyBars });
  const chainComplete = (data) => data.complete !== false && Boolean(data.contracts?.length);
  const saveDistribution = (owner, symbol, days, data) =>
    capture(() =>
      snapshots.attach(owner, symbol, "distribution", { ...data, days }, {
        meta: { days, asOf: data.asOf, contracts: data.contracts?.length ?? 0, complete: chainComplete(data) },
        savedAt: Date.parse(data.asOf) || null,
        unless: (old, snapshot) =>
          (old.meta.asOf === data.asOf && old.meta.days === days) ||
          (old.meta.contracts > 0 && !data.contracts?.length) ||
          // Some expiries failed to load: the complete chain already saved is the better record.
          (old.meta.complete === true && !chainComplete(data) && old.meta.days >= days) ||
          // A wider chain loaded since the last scan already covers this horizon.
          (old.meta.days > days && old.capturedAt >= snapshot.capturedAt),
      }),
    );
  // Loads the chain and saves it for the page and the snapshot. `kept` is false when only part of it loaded and the
  // complete copy already saved today stays in place.
  async function refreshDistribution(owner, symbol, days, options) {
    const data = await loadDistribution(symbol, days, options),
      kept = savePanel(distributionKey(symbol, days), data, {
        at: Date.parse(data.asOf) || Date.now(),
        complete: chainComplete(data),
      });
    saveDistribution(owner, symbol, days, data);
    return { data, kept };
  }
  const unexpired = (data) => {
    const today = dateOnly(Date.now());
    return { ...data, contracts: (data.contracts ?? []).filter((c) => c.expiration >= today) };
  };
  let stockVolume, capitalFlow;
  const flowSource = () => (createFlow ? (capitalFlow ??= createFlow()) : null);
  const scoreInputs =
    injectedScoreInputs !== undefined
      ? injectedScoreInputs
      : injectedStore
        ? null
        : createScoreInputs({ flow: flowSource, loadBenchmark });
  const attachStockVolume = (owner, settings, result) =>
    capture(() =>
      snapshots.attach(
        owner,
        settings.symbol,
        `stockVolume:${settings.interval}:${settings.days}`,
        { interval: settings.interval, days: settings.days, buckets: settings.buckets, result },
        { variants: 6, savedAt: Date.parse(result.asOf) || null },
      ),
    );
  const stockVolumeService = () =>
    (stockVolume ??= createStockVolumeService({
      flow: flowSource(),
      ...stockVolumeOptions,
      onResult: (owner, settings, result) => {
        savePanel(
          stockVolumeKey(settings),
          { buckets: settings.buckets, to: settings.to, result },
          { at: Date.parse(result.asOf), complete: result.complete && !result.flow?.error },
        );
        attachStockVolume(owner, settings, result);
      },
    }));
  // Answers with the prebuilt result when there is one for these settings and price ranges, else starts a job.
  app.post("/api/builder/stock-volume", (req, res) => {
    try {
      const refresh = req.body?.refresh === true,
        settings = validateStockProfile(req.body ?? {}, (stockVolumeOptions.now ?? Date.now)()),
        saved = panelCopy(stockVolumeKey(settings), { refresh });
      rememberPanels(req.user.id, { stockVolume: { interval: settings.interval, days: settings.days } });
      if (saved && JSON.stringify(saved.data.buckets) === JSON.stringify(settings.buckets)) {
        const { result, to } = saved.data;
        // A new session has opened since: show this, and have the page fetch the new one.
        const stale = saved.panel.stale || to !== settings.to;
        if (!stale) attachStockVolume(req.user.id, settings, result);
        return res.json({ id: null, status: "completed", progress: 100, result, stale });
      }
      res
        .status(202)
        .json(stockVolumeService().start(req.user.id, req.body, { recentMaxAgeMs: refresh ? 60000 : PANEL_STALE_MS }));
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
  app.get("/api/builder/stock-volume/:id", (req, res) => {
    const job = stockVolume?.get(req.user.id, req.params.id);
    res
      .status(job ? 200 : 404)
      .json(job ?? { error: "History request not found" });
  });
  app.post("/api/builder/stock-volume/:id/cancel", (req, res) => {
    const job = stockVolume?.cancel(req.user.id, req.params.id);
    res
      .status(job ? 200 : 404)
      .json(job ?? { error: "History request not found" });
  });
  app.get("/api/builder/distributions/:symbol", async (req, res) => {
    try {
      const symbol = validateStrategy({ symbols: [req.params.symbol] })
          .symbols[0],
        days = Number(req.query.days ?? 365);
      if (![365, 730].includes(days))
        throw new Error("Unsupported expiry horizon");
      const key = distributionKey(symbol, days),
        saved = savedPanel(req, key);
      if (saved) {
        if (!saved.panel.stale) saveDistribution(req.user.id, symbol, days, saved.data);
        return res.json({ ...unexpired(saved.data), panel: saved.panel });
      }
      const { data, kept } = await refreshDistribution(
        req.user.id,
        symbol,
        days,
        req.query.refresh === "1" ? { maxAgeMs: 60000 } : {},
      );
      const complete = kept ? null : panelCopy(key);
      if (!complete) return res.json(data);
      res.json({
        ...unexpired(complete.data),
        warnings: [
          ...(complete.data.warnings ?? []),
          "The latest refresh returned only part of the chain, so the last complete one is shown.",
          ...(data.warnings ?? []),
        ],
        panel: { ...complete.panel, stale: false },
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
  app.get("/api/builder/benchmark", async (req, res) => {
    try {
      res.json(await loadBenchmark());
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });
  // Portfolio risk of the open paper orders (quant engine item 3). `with` adds symbols to the covariance matrix
  // so the page can work out the effect of trades in them.
  app.get("/api/builder/portfolio-risk", async (req, res) => {
    try {
      const extraSymbols = String(req.query.with ?? "")
        .split(/[\s,]+/)
        .filter(Boolean)
        .slice(0, 30);
      res.json(await buildPortfolioRisk({ orders: loadPaperOrders(req.user.id), extraSymbols, loadDailyBars }));
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });
  // Preferences that apply to everything a user does in the Builder. Unknown keys are dropped, bad values fall back.
  // tailTolerancePct: the user's own tail tolerance for score v2 (shared/scoreV2.js), or null to use the suggestion.
  const preferences = (owner) => {
    const prefs = store.prefs(owner);
    return { contentLanguage: normalizeContentLanguage(prefs.contentLanguage), tailTolerancePct: cleanTolerance(prefs.tailTolerancePct) };
  };
  const agents = createAgentService(store, {
      optionContext: createOptionContext(snapshots),
      language: (owner) => preferences(owner).contentLanguage,
    }),
    active = new Map(),
    cache = new Map(),
    scanQueue = createScanQueue({
      onError: (e, entry) => console.warn(`[builder] ${entry.source} scan of ${entry.symbol} failed: ${e.message}`),
    });
  let running = 0;
  const gzipAsync = promisify(gzip);
  const route = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  };
  const getStrategy = (req) => {
    const s = store.strategy(req.user.id, req.params.id);
    if (!s)
      throw Object.assign(new Error("Strategy not found"), { status: 404 });
    return s;
  };
  app.get(
    "/api/builder/strategies",
    route((req, res) =>
      res.json({
        strategies: store.strategies(req.user.id),
        defaults: DEFAULT_STRATEGY,
        agentConfigured: agentConfigured(),
        preferences: preferences(req.user.id),
      }),
    ),
  );
  app.get(
    "/api/builder/preferences",
    route((req, res) => res.json(preferences(req.user.id))),
  );
  app.put(
    "/api/builder/preferences",
    route((req, res) => {
      const body = req.body ?? {},
        next = { ...store.prefs(req.user.id) };
      if (!("contentLanguage" in body) && !("tailTolerancePct" in body))
        throw Object.assign(new Error("contentLanguage must be en or zh"), { status: 400 });
      if ("contentLanguage" in body) {
        if (!CONTENT_LANGUAGES.some(([key]) => key === body.contentLanguage))
          throw Object.assign(new Error("contentLanguage must be en or zh"), { status: 400 });
        next.contentLanguage = body.contentLanguage;
      }
      if ("tailTolerancePct" in body) {
        // null (or an empty value) goes back to the suggested tolerance.
        const own = body.tailTolerancePct == null || body.tailTolerancePct === "" ? null : cleanTolerance(body.tailTolerancePct);
        if (own == null && body.tailTolerancePct != null && body.tailTolerancePct !== "")
          throw Object.assign(new Error("tailTolerancePct must be a number or null"), { status: 400 });
        next.tailTolerancePct = own;
      }
      store.savePrefs(req.user.id, next);
      res.json(preferences(req.user.id));
    }),
  );
  // AI market topics (written through the MCP connector) for the "AI suggestions" view. Postgres only.
  app.get(
    "/api/builder/market-topics",
    route((req, res) => {
      try {
        res.json({ available: true, topics: listMarketTopics().filter((topic) => topic.status === "active") });
      } catch (error) {
        if (!/DB_TYPE=postgres/.test(String(error.message))) throw error;
        res.json({ available: false, topics: [] });
      }
    }),
  );
  // The Topic Radar page: every topic that has analysis snapshots, with its series. `topicIndex` lists all topics
  // by id and title, so a link to a topic that has no snapshot yet can still be named. Postgres only.
  app.get(
    "/api/builder/topic-radar",
    route((req, res) => {
      try {
        const state = loadMergeState();
        res.json({
          available: true,
          generatedAt: new Date().toISOString(),
          days: RADAR_FETCH_DAYS,
          topics: state.radar(),
          topicIndex: state.topics.map((topic) => ({ id: topic.id, title: topic.title, status: topic.status })),
          // Possible duplicates still waiting for a decision, and every decision taken so far.
          similar: mergeSuggestions(state),
          mergeDecisions: state.decisions,
        });
      } catch (error) {
        if (!/DB_TYPE=postgres/.test(String(error.message))) throw error;
        res.json({ available: false, generatedAt: new Date().toISOString(), days: RADAR_FETCH_DAYS, topics: [], topicIndex: [], similar: [], mergeDecisions: [] });
      }
    }),
  );
  // A person's decision on a pair of possible duplicates. "merged" folds `otherTopicId` into `topicId` and cannot
  // be undone, so it is left to admins; "separate" only stops the pair being offered again.
  app.post(
    "/api/builder/topic-radar/merge-decision",
    route((req, res) => {
      if (req.user?.role !== "admin") return res.status(403).json({ error: "Only an admin can merge topics or dismiss a suggestion." });
      const topicId = Number(req.body?.topicId);
      const otherTopicId = Number(req.body?.otherTopicId);
      const decision = String(req.body?.decision ?? "");
      if (!Number.isInteger(topicId) || !Number.isInteger(otherTopicId) || !["merged", "separate"].includes(decision)) {
        return res.status(400).json({ error: 'Send topicId, otherTopicId and decision ("merged" or "separate").' });
      }
      const state = loadMergeState();
      const blocked =
        decision === "merged"
          ? mergeBlockedReason(state, topicId, otherTopicId)
          : topicId === otherTopicId || !state.byId.has(topicId) || !state.byId.has(otherTopicId)
            ? "Both topics must exist in HedgeHub."
            : null;
      if (blocked) return res.status(409).json({ error: blocked });
      const [saved] = recordMergeDecisions(state, topicId, [{ otherTopicId, decision, reason: null }], { decidedBy: "person", decider: req.user.username });
      if (!saved) return res.status(409).json({ error: "These two topics were merged before; a merge cannot be changed." });
      return res.json({ decision: saved });
    }),
  );
  // Seeking Alpha alert emails (pushed in by the email webhook) for the Seeking Alpha page and each stock's Seeking
  // Alpha panel: the fields read out of each email, one entry per article, newest first. The stored HTML is not
  // part of this. Postgres only.
  app.get(
    "/api/builder/seeking-alpha/emails",
    route((req, res) => {
      const word = (value, max) => String(value ?? "").trim().slice(0, max);
      const symbol = word(req.query.symbol, 12).toUpperCase();
      const kind = SA_KIND_LABEL[req.query.kind] ? req.query.kind : null;
      try {
        // watch=1 keeps the emails naming one of the viewer's own stocks; followed=1 the ones sent because the
        // reader follows the author.
        const watchlist = listMonitoredStocks(req.user.id).map((stock) => stock.symbol);
        const audience = {
          symbol: symbol || null,
          anySymbols: req.query.watch === "1" ? watchlist : null,
          alertType: req.query.followed === "1" ? "author" : null,
        };
        res.json({
          available: true,
          emails: listInboundEmails({
            ...audience,
            limit: req.query.limit,
            before: req.query.before,
            kind,
            search: word(req.query.search, 80) || null,
            distinct: true,
          }).map(emailCard),
          counts: emailCounts(countInboundEmails(audience)),
          watchlist,
        });
      } catch (error) {
        if (!/DB_TYPE=postgres/.test(String(error.message))) throw error;
        res.json({ available: false, emails: [], counts: emailCounts() });
      }
    }),
  );
  // The email as it arrived, for an admin only: its links to the Seeking Alpha account are removed first (see
  // safeEmailHtml), and the page shows it in a sandboxed frame.
  app.get(
    "/api/builder/seeking-alpha/emails/:id/original",
    route((req, res) => {
      if (req.user?.role !== "admin") throw Object.assign(new Error("Only an admin can open the original email"), { status: 403 });
      const email = /^\d+$/.test(req.params.id) ? getInboundEmail(Number(req.params.id)) : null;
      if (!email) throw Object.assign(new Error("No such email"), { status: 404 });
      res.json({ id: email.id, subject: email.subject, html: safeEmailHtml(email.html) });
    }),
  );
  // Rating changes announced by email in the last two months, newest first, for every stock or one.
  const seekingAlphaRatingChanges = (symbol = null) =>
    ratingChangeList(listSeekingAlphaRatingChanges({ since: new Date(Date.now() - RATING_CHANGE_LIMITS.days * 86_400_000) })).filter((change) => !symbol || change.symbol === symbol);
  // Each stock's newest ratings with the change since the import before, as the app shows them. A rating that an
  // email has since reported as changed is marked outdated.
  const seekingAlphaRatingCards = (symbol = null, changes = seekingAlphaRatingChanges(symbol)) => {
    const cards = [];
    const rows = listSeekingAlphaRatings({ symbol });
    for (let index = 0; index < rows.length; index += 1) {
      if (rows[index].position !== 1) continue;
      const before = rows[index + 1]?.symbol === rows[index].symbol ? rows[index + 1] : null;
      cards.push(ratingCard(rows[index], before, Date.now(), changes));
    }
    return cards;
  };
  // The Charts tab: counts from the tags an AI put on each email (shared/seekingAlphaCharts.js), for the last 14, 30
  // or 90 days, for every email or (scope=watch) only those naming one of the viewer's stocks; plus the ratings the
  // "ratings by source" chart draws. Postgres only.
  app.get(
    "/api/builder/seeking-alpha/charts",
    route((req, res) => {
      const days = CHART_RANGES.includes(Number(req.query.days)) ? Number(req.query.days) : CHART_RANGES[0];
      const own = req.query.scope === "watch";
      try {
        const watchlist = listMonitoredStocks(req.user.id).map((stock) => stock.symbol);
        const rows = listInboundEmailTags({ since: new Date(Date.now() - (days + 1) * 86_400_000) });
        const ratings = seekingAlphaRatingCards()
          .filter((card) => !own || watchlist.includes(card.symbol))
          .sort((a, b) => Number(watchlist.includes(b.symbol)) - Number(watchlist.includes(a.symbol)) || a.symbol.localeCompare(b.symbol))
          .slice(0, 12);
        res.json({ available: true, range: days, scope: own ? "watch" : "all", watchlist: watchlist.length, ...buildCharts(rows, { days, symbols: own ? watchlist : null }), ratings });
      } catch (error) {
        if (!/DB_TYPE=postgres/.test(String(error.message))) throw error;
        res.json({ available: false });
      }
    }),
  );
  // Seeking Alpha's three ratings per stock, from the portfolio table an admin imported (shared/seekingAlphaRatings.js).
  // GET: every stock's newest ratings, or one stock's with ?symbol=. POST (admin): store one import, read in the
  // browser from the export file or the pasted table. Postgres only.
  app.get(
    "/api/builder/seeking-alpha/ratings",
    route((req, res) => {
      const symbol = String(req.query.symbol ?? "").trim().slice(0, 12).toUpperCase();
      try {
        const changes = seekingAlphaRatingChanges(symbol || null);
        const ratings = seekingAlphaRatingCards(symbol || null, changes);
        res.json({ available: true, lastImport: getLastSeekingAlphaRatingImport(), ratings, changes: ratingChangeNotes(changes, ratings) });
      } catch (error) {
        if (!/DB_TYPE=postgres/.test(String(error.message))) throw error;
        res.json({ available: false, lastImport: null, ratings: [], changes: [] });
      }
    }),
  );
  app.post(
    "/api/builder/seeking-alpha/ratings",
    route((req, res) => {
      if (req.user?.role !== "admin") throw Object.assign(new Error("Only an admin can import ratings"), { status: 403 });
      const input = sanitizeRatingsImport(req.body ?? {});
      const lastImport = createSeekingAlphaRatingImport({ userId: req.user.id, filename: input.filename, entries: input.entries });
      res.status(201).json({ imported: input.entries.length, lastImport });
    }),
  );
  // The Seeking Alpha brief an AI filed from the alert emails (shared/seekingAlphaBrief.js): the newest one, or the
  // one asked for by id, plus a line for each recent brief. Which ticker rows count as the viewer's own follows
  // their monitored stocks. Postgres only.
  app.get(
    "/api/builder/seeking-alpha/brief",
    route((req, res) => {
      try {
        const briefs = listSeekingAlphaBriefs(30);
        const wanted = /^\d{1,15}$/.test(String(req.query.id ?? "")) ? briefs.find((brief) => Number(brief.id) === Number(req.query.id)) : briefs[0];
        const watchlist = wanted ? listMonitoredStocks(req.user.id).map((stock) => stock.symbol) : [];
        res.json({ available: true, brief: briefCard(wanted ?? null, watchlist), history: briefs.map(briefLine) });
      } catch (error) {
        if (!/DB_TYPE=postgres/.test(String(error.message))) throw error;
        res.json({ available: false, brief: null, history: [] });
      }
    }),
  );
  // Structured analysis snapshots of one topic, newest first, for the Topic Radar panel. Postgres only.
  app.get(
    "/api/builder/market-topics/:id/snapshots",
    route((req, res) => {
      try {
        res.json({ available: true, snapshots: withAttentionChange(listMarketTopicSnapshots(Number(req.params.id), 120)) });
      } catch (error) {
        if (!/DB_TYPE=postgres/.test(String(error.message))) throw error;
        res.json({ available: false, snapshots: [] });
      }
    }),
  );
  app.get(
    "/api/builder/market-topics/:id/history",
    route((req, res) => {
      try {
        res.json({ history: listMarketTopicHistory(Number(req.params.id)) });
      } catch (error) {
        if (!/DB_TYPE=postgres/.test(String(error.message))) throw error;
        res.json({ history: [] });
      }
    }),
  );
  app.put(
    "/api/builder/strategies/:id",
    route((req, res) => {
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(req.params.id))
        throw new Error("Invalid strategy ID");
      const definition = validateStrategy(req.body.definition);
      const old = store.strategy(req.user.id, req.params.id);
      res.json(
        store.save(req.user.id, req.params.id, {
          definition,
          layout: req.body.layout ?? old?.layout ?? {},
          revision: (old?.revision ?? 0) + 1,
        }),
      );
    }),
  );
  app.get(
    "/api/builder/strategies/:id",
    route((req, res) => {
      const s = getStrategy(req);
      res.json({
        ...s,
        items: store.items(req.user.id, s.id),
        agent: store.agent(req.user.id, s.id),
        agentConfigured: agentConfigured(),
      });
    }),
  );
  app.post(
    "/api/builder/strategies/:id/items",
    route((req, res) => {
      getStrategy(req);
      const old = req.body.id
        ? store.item(req.user.id, req.params.id, req.body.id)
        : null;
      if (req.body.id && !old)
        throw Object.assign(new Error("Item not found"), { status: 404 });
      res
        .status(old ? 200 : 201)
        .json(
          store.putItem(
            req.user.id,
            req.params.id,
            validateItem(req.body, old ?? {}),
          ),
        );
    }),
  );
  app.delete(
    "/api/builder/strategies/:id/items/:item",
    route((req, res) => {
      getStrategy(req);
      store.removeItem(req.user.id, req.params.id, req.params.item);
      res.json({ ok: true });
    }),
  );
  // Remaining credit / this month's spend on the AI provider keys TradingAgents runs on (sidebar block).
  app.get(
    "/api/builder/agents/billing",
    route(async (_req, res) => res.json(await agents.billing())),
  );
  app.post(
    "/api/builder/strategies/:id/research",
    route(async (req, res) => {
      const s = getStrategy(req);
      res.json(await agents.refresh(req.user.id, s, true));
    }),
  );
  app.get(
    "/api/builder/strategies/:id/research",
    route(async (req, res) => {
      const s = getStrategy(req);
      const state = store.agent(req.user.id, s.id);
      const data =
        state?.runId &&
        !["completed", "completed_with_errors", "failed", "stopped"].includes(
          state.status,
        )
          ? await agents.refresh(req.user.id, s)
          : (state ?? {
              suggestions: [],
              valuations: [],
              status: "not-started",
            });
      res.json({ ...data, trackedItems: store.items(req.user.id, s.id) });
    }),
  );
  app.post(
    "/api/builder/strategies/:id/research/:symbol",
    route(async (req, res) => {
      const s = getStrategy(req);
      const symbol = String(req.params.symbol || "").toUpperCase();
      if (!symbol) throw Object.assign(new Error("Symbol required"), { status: 400 });
      const state = await agents.refreshSymbol(req.user.id, s, symbol, true);
      res.json({ ...state, trackedItems: store.items(req.user.id, s.id) });
    }),
  );
  app.get(
    "/api/builder/strategies/:id/research/:symbol",
    route(async (req, res) => {
      const s = getStrategy(req);
      const symbol = String(req.params.symbol || "").toUpperCase();
      const state = store.agent(req.user.id, s.id);
      const symState = state?.runsBySymbol?.[symbol];
      const data =
        symState?.runId &&
        !["completed", "completed_with_errors", "failed", "stopped"].includes(
          symState.status,
        )
          ? await agents.refreshSymbol(req.user.id, s, symbol)
          : (state ?? { suggestions: [], valuations: [] });
      res.json({ ...data, trackedItems: store.items(req.user.id, s.id) });
    }),
  );
  app.get(
    "/api/builder/jobs/:id",
    route((req, res) => {
      const j = store.getJob(req.user.id, req.params.id);
      if (!j) return res.status(404).json({ error: "Run not found" });
      // A running scan that is waiting out the data provider's rate limit says so (and resumes by itself).
      res.json(
        ["queued", "running"].includes(j.status)
          ? { ...j, waitingUntil: getTigerRateLimitState().waitingUntil }
          : j,
      );
    }),
  );
  app.get(
    "/api/builder/jobs",
    route((req, res) =>
      res.json(store.jobs(req.user.id).map(({ result, ...j }) => j)),
    ),
  );
  app.post(
    "/api/builder/jobs/:id/cancel",
    route((req, res) => {
      const j = store.getJob(req.user.id, req.params.id);
      if (!j) return res.status(404).json({ error: "Run not found" });
      const control = active.get(j.id);
      if (control) {
        control.cancelled = true;
        control.worker?.terminate();
      }
      scanQueue.remove((e) => e.jobId === j.id);
      res.json(
        ["running", "queued"].includes(j.status)
          ? store.job(req.user.id, { ...j, status: "cancelled" })
          : j,
      );
    }),
  );
  // IV rank and next earnings are best-effort context; a failure leaves the cell blank.
  async function scanExtras(symbol, snapshot) {
    const today = dateOnly(Date.now());
    let ivRank = null,
      nextEarnings = null,
      complete = false;
    try {
      ivRank = number(getLatestIvRankDaily(symbol, today)?.ivRank52w);
    } catch {}
    try {
      // researchService falls back Tiger -> TradingView -> Yahoo.
      const c = (await researchService?.earningsCoverage([symbol]))?.[symbol];
      nextEarnings = c?.events?.find((e) => e.date >= today)?.date ?? null;
      complete = Boolean(nextEarnings);
    } catch {}
    let zones = null;
    try {
      zones = buildPriceZones(snapshot?.bars ?? [], snapshot?.spot);
    } catch {}
    return { ivRank, nextEarnings, complete, zones };
  }
  // High-importance US macro events (FOMC/CPI/NFP...) for the risk-layer event window.
  // Market-wide, so cached and shared by concurrent scans. A failed refresh keeps the last good list.
  let macroCache = { at: 0, data: null, failed: false },
    macroPending = null;
  async function macroEvents(until) {
    const stale =
      Date.now() - macroCache.at > (macroCache.failed ? 5 * 60_000 : 3600_000);
    if (stale) {
      macroPending ??= Promise.race([
        loadMacro(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Macro calendar timed out")), 20_000).unref(),
        ),
      ])
        .then((data) => {
          if (!Array.isArray(data?.events)) throw new Error("Invalid macro data");
          macroCache = { at: Date.now(), data, failed: false };
        })
        .catch(() => {
          macroCache = { ...macroCache, at: Date.now(), failed: true };
        })
        .finally(() => {
          macroPending = null;
        });
      await macroPending;
    } else if (macroPending) await macroPending;
    const data = macroCache.data;
    if (!data) return null;
    const events = data.events.filter((e) => e.date <= until);
    return {
      events: events.slice(0, 12),
      count: events.length,
      coveredUntil: data.coveredUntil,
    };
  }
  // `risk`: the stock's AI risk view (shared/riskAssessment.js) or null. With a fresh assessment the calendar slot
  // is scored from its events; without one it stays at 0, "awaiting-ai".
  async function riskFor(row, snapshot, extras, risk = null) {
    const macro = await macroEvents(row.expiry);
    const hv = Number(row.hv);
    const ai = calendarFromRisk(risk, {
      asOf: row.asOf ?? Date.now(),
      expiry: row.expiry,
      exposure: rowExposure(row),
      volSensitivity: hv > 0 ? Math.min(1.4, Math.max(0.6, hv / 0.3)) : null,
    });
    return riskAdjustment(row, {
      zones: extras.zones,
      calendar: {
        ...(ai ?? {}),
        earningsDate:
          extras.nextEarnings && extras.nextEarnings <= row.expiry
            ? extras.nextEarnings
            : null,
        macro: macro?.events ?? null,
        macroCount: macro?.count ?? null,
        macroCoveredUntil: macro?.coveredUntil ?? null,
      },
    });
  }
  const earningsStatus = (next, complete, row) =>
    next && next <= row.expiry ? "Before expiry" : next || complete ? "Clear" : "Unknown";
  function saveScanSnapshots(owner, job, strategy, rows, datasets, warnings) {
    const valuations = job.strategyId
      ? (capture(() => store.agent(owner, job.strategyId))?.valuations ?? [])
      : [];
    // In session: a weekday between the New York bells with live option quotes (a holiday has none).
    const at = Date.now(),
      session = regularSession(at);
    for (const [symbol, dataset] of Object.entries(datasets)) {
      const own = rows.filter((r) => r.symbol === symbol);
      const optionRows = own.filter((r) => r.legs?.length);
      const live = session && (!optionRows.length || optionRows.some((r) => r.legs.some((l) => l.verifiedQuote)));
      capture(() => outcomes.record(owner, own, at, { live }));
      capture(() =>
        snapshots.saveScan(
          owner,
          symbol,
          {
            rows: own,
            dataset,
            warnings: warnings.filter((w) => w.startsWith(symbol + ": ")),
            items: (job.items ?? []).filter((i) => !i.symbol || i.symbol === symbol),
            includeCatalysts: job.includeCatalysts,
            templates: job.templates ?? null,
            strategy,
            valuation:
              valuations.find(
                (v) => v.symbol === symbol && (!v.status || v.status === "completed"),
              ) ?? null,
          },
          { spot: dataset.spot ?? null, strategy: strategy.name ?? null, source: job.source ?? "manual", live },
        ),
      );
    }
    if (captureChainOnScan && strategy.symbols.length === 1 && datasets[strategy.symbols[0]]) {
      const symbol = strategy.symbols[0];
      refreshDistribution(owner, symbol, 365).catch(() => {});
    }
    if (loadPolymarketBets) void savePolymarketOdds(owner, Object.keys(datasets));
  }
  // Polymarket's odds join each scan's snapshot, hourly and manual alike, so a saved scan shows the odds of its own
  // time. One stock after another, beside the scan: a slow or unreachable Polymarket never holds a scan up.
  async function savePolymarketOdds(owner, symbols) {
    for (const symbol of symbols)
      try {
        const data = await loadPolymarketBets(symbol);
        // The last good answer from before an outage is not this scan's odds.
        if (data.stale) throw new Error("Polymarket could not be reached");
        capture(() =>
          snapshots.attach(owner, symbol, "polymarket", data, {
            meta: { asOf: data.asOf, bets: data.counts?.events ?? 0 },
            // A rescan that came back empty keeps the earlier scan, which keeps the odds it was saved with.
            unless: () => true,
          }),
        );
      } catch (e) {
        console.warn(`[builder] Polymarket odds not saved for ${symbol}: ${e.message}`);
      }
  }
  // Hedge-choice scans (Polymarket and the like) run beside the Builder scan; their results join the snapshot.
  function attachHedgeScan(owner, symbols, result) {
    for (const symbol of symbols ?? [])
      capture(() =>
        snapshots.attach(owner, symbol, "hedges", {
          generatedAt: result.generatedAt ?? new Date().toISOString(),
          results: Object.fromEntries(
            Object.entries(result.results ?? {}).map(([id, r]) => [
              id,
              Array.isArray(r?.rows)
                ? { ...r, rows: r.rows.filter((x) => !x.symbol || x.symbol === symbol) }
                : r,
            ]),
          ),
        }),
      );
  }
  const SNAPSHOT_PART_GROUPS = new Set(["scan", "distribution", "stockVolume", "research", "events", "hedges", "polymarket"]);
  const snapshotView = (s) => {
    const part = (name) => s.parts[name]?.data ?? null;
    return {
      id: s.id,
      symbol: s.symbol,
      day: s.day,
      capturedAt: s.capturedAt,
      scan: part("scan"),
      distribution: part("distribution"),
      stockVolume: Object.entries(s.parts)
        .filter(([name]) => name.startsWith("stockVolume:"))
        .map(([, p]) => p.data),
      research: part("research"),
      events: { past: part("events:past"), future: part("events:future") },
      hedges: part("hedges"),
      polymarket: part("polymarket"),
      savedAt: Object.fromEntries(Object.entries(s.parts).map(([name, p]) => [name, p.capturedAt])),
    };
  };
  app.get(
    "/api/builder/snapshots",
    route((req, res) => {
      const symbol = req.query.symbol
        ? validateStrategy({ symbols: [req.query.symbol] }).symbols[0]
        : null;
      res.json({
        retentionDays: snapshots.retentionDays,
        snapshots: snapshots.list(req.user.id, symbol),
      });
    }),
  );
  app.get(
    "/api/builder/snapshots/:id",
    route(async (req, res) => {
      // `?parts=scan,distribution` sends only those parts (a panel playing saved scans on its own).
      const wanted = req.query.parts
        ? new Set(String(req.query.parts).split(",").filter((p) => SNAPSHOT_PART_GROUPS.has(p)))
        : null;
      const s = snapshots.get(
        req.user.id,
        req.params.id,
        wanted && ((name) => wanted.has(name.split(":")[0])),
      );
      if (!s) throw Object.assign(new Error("Snapshot not found"), { status: 404 });
      const view = snapshotView(s);
      // Open interest is published after the close, so the chain saved on a later market day is the first to
      // count the positions opened on this one. Each contract gets that later figure where one is stored.
      const next = view.distribution?.contracts?.length
        ? capture(() =>
            snapshots.nextPart(req.user.id, s.symbol, s.day, "distribution", afterMarketOpen),
          )
        : null;
      if (next?.data?.contracts?.length) {
        const key = (c) => c.contractSymbol || `${c.expiration}:${c.strike}:${c.optionType}`,
          later = new Map(next.data.contracts.map((c) => [key(c), c.openInterest]));
        view.distribution = {
          ...view.distribution,
          nextSession: { day: next.day, capturedAt: next.capturedAt },
          contracts: view.distribution.contracts.map((c) => ({
            ...c,
            nextOpenInterest: later.get(key(c)) ?? null,
          })),
        };
      }
      // A snapshot is several MB of JSON (most of it the option chain). Playback asks for one a second, so it is
      // sent gzipped (about a tenth of the size) to any client that accepts it.
      const body = JSON.stringify(view);
      if (body.length > 64 * 1024 && /\bgzip\b/.test(req.get("accept-encoding") ?? "")) {
        res.set({ "Content-Encoding": "gzip", "Content-Type": "application/json; charset=utf-8", Vary: "Accept-Encoding" });
        res.send(await gzipAsync(body, { level: 6 }));
        return;
      }
      res.type("json").send(body);
    }),
  );
  async function runJob(owner, job, strategy, kind) {
    if (store.getJob(owner, job.id)?.status === "cancelled") return; // cancelled while it waited in the queue
    const control = { cancelled: false, worker: null };
    active.set(job.id, control);
    running++;
    const rows = [],
      datasets = {},
      warnings = [];
    const update = (patch) => {
      if (!control.cancelled) job = store.job(owner, { ...job, ...patch });
    };
    try {
      update({ status: "running" });
      for (const symbol of strategy.symbols) {
        if (control.cancelled) break;
        try {
          // A stock-only scan (used to load analytics when only non-option hedge choices are ticked) skips option chains.
          const needsChain = !(Array.isArray(job.templates) && job.templates.every((t) => t === "stock"));
          const snapshot = await loadData(symbol, strategy, { needsChain });
          if (control.cancelled) break;
          datasets[symbol] = snapshot;
          cache.set(owner + ":" + symbol, snapshot);
          if (cache.size > 100) cache.delete(cache.keys().next().value);
          warnings.push(
            ...(snapshot.warnings ?? []).map((w) => `${symbol}: ${w}`),
          );
          if (kind === "scan") {
            const built = buildCandidates(snapshot, strategy, job.templates);
            const extras = built.length
              ? await scanExtras(symbol, snapshot)
              : null;
            // Score v2: loss numbers from the stock's own history and today's option prices, plus the signal view.
            // A failure here leaves the rows on the v1 score rather than failing the scan.
            let candidates = built,
              context = null;
            if (built.length)
              try {
                context = scoreInputs ? await scoreInputs(symbol, snapshot, { zones: extras.zones }) : null;
                candidates = scoreRows(built, {
                  snapshot,
                  signal: context?.signal ?? null,
                  shapeKind: context?.shapeKind ?? null,
                  nextEarnings: extras.nextEarnings,
                  tolerancePct: preferences(owner).tailTolerancePct,
                  risk: context?.risk ?? null,
                });
                snapshot.scoreContext = { signal: context?.signal ?? null, support: context?.support ?? null, risk: context?.risk ?? null };
              } catch (e) {
                warnings.push(`${symbol}: new score unavailable (${e.message})`);
              }
            for (const r of candidates)
              rows.push(
                applyCatalysts(
                  {
                    ...r,
                    ivRank: extras.ivRank,
                    earnings: earningsStatus(extras.nextEarnings, extras.complete, r),
                    riskAdjustment: await riskFor(r, snapshot, extras, context?.risk ?? null),
                  },
                  job.items,
                  job.includeCatalysts,
                ),
              );
          }
          else {
            const result = await new Promise((resolve, reject) => {
              const worker = new Worker(
                new URL("./worker.js", import.meta.url),
                {
                  workerData: {
                    bars: snapshot.bars,
                    strategy: { ...strategy, symbols: [symbol] },
                    settings: job.settings,
                  },
                },
              );
              control.worker = worker;
              worker.once("message", (m) =>
                m.error
                  ? reject(new Error(m.error))
                  : resolve({
                      ...m.result,
                      source: snapshot.source,
                      adjustment: snapshot.adjustment,
                    }),
              );
              worker.once("error", reject);
              worker.once("exit", (code) => {
                reject(
                  new Error(
                    control.cancelled
                      ? "Backtest cancelled"
                      : `Backtest exited (${code}) without a result`,
                  ),
                );
              });
            });
            rows.push(result);
          }
        } catch (e) {
          warnings.push(`${symbol}: ${e.message}`);
        }
        update({
          progress: Math.round(
            (Object.keys(datasets).length / strategy.symbols.length) * 100,
          ),
        });
      }
      if (!control.cancelled) {
        rows.sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1));
        if (kind === "scan") saveScanSnapshots(owner, job, strategy, rows, datasets, warnings);
        update({
          status: "completed",
          progress: 100,
          result: {
            rows,
            datasets,
            warnings,
            generatedAt: new Date().toISOString(),
          },
        });
      }
    } catch (e) {
      update({ status: "failed", error: e.message });
    } finally {
      active.delete(job.id);
      running--;
    }
  }
  for (const kind of ["scan", "backtest"])
    app.post(
      `/api/builder/${kind}`,
      route((req, res) => {
        if (kind === "backtest" && running >= 2)
          return res.status(429).json({
            error: "Two scans/tests are already running. Try again shortly.",
          });
        const strategy = validateStrategy(req.body.strategy);
        if (kind === "backtest" && strategy.symbols.length > 10)
          throw new Error("Backtests support up to 10 symbols.");
        if (kind === "backtest") strategy.pricingMode = "modeled";
        const items = req.body.strategyId
          ? store.items(req.user.id, req.body.strategyId)
          : [];
        const job = store.job(req.user.id, {
          kind,
          status: "queued",
          progress: 0,
          strategy,
          strategyId: typeof req.body.strategyId === "string" ? req.body.strategyId : null,
          items,
          includeCatalysts: req.body.includeCatalysts !== false,
          templates: Array.isArray(req.body.templates)
            ? req.body.templates.filter((t) => TEMPLATES[t])
            : undefined,
          settings: req.body.settings ?? {},
          createdAt: new Date().toISOString(),
        });
        if (kind === "backtest") {
          res.status(202).json(job);
          void withRateLimitWaiting(() => runJob(req.user.id, job, strategy, kind));
          return;
        }
        // These settings are what the hourly auto-scan uses for this user's monitored stocks.
        capture(() =>
          store.savePrefs(req.user.id, {
            ...store.prefs(req.user.id),
            autoScan: {
              strategyId: job.strategyId,
              templates: job.templates ?? null,
              includeCatalysts: job.includeCatalysts,
              hedgeChoices: Array.isArray(req.body.hedgeChoices)
                ? req.body.hedgeChoices.filter((h) => typeof h === "string").slice(0, 20)
                : [],
              savedAt: new Date().toISOString(),
            },
          }),
        );
        // Scans run one at a time; a request made while another stock is scanning goes next in line.
        const placed = scanQueue.add({
          owner: req.user.id,
          symbol: strategy.symbols.length === 1 ? strategy.symbols[0] : strategy.symbols.join(", "),
          source: "manual",
          jobId: job.id,
          run: () => withRateLimitWaiting(() => runJob(req.user.id, job, strategy, kind)),
        });
        res.status(202).json({
          ...job,
          queuedBehind: placed.behind?.symbol ?? null,
          queuedAhead: placed.ahead,
        });
      }),
    );
  async function refreshResearch(owner, symbol) {
    const data = await researchService.research(symbol, { lookbackDays: 30 });
    savePanel(researchKey(symbol), data);
    capture(() => snapshots.attach(owner, symbol, "research", data));
    return data;
  }
  app.get(
    "/api/builder/research/:symbol",
    route(async (req, res) => {
      const symbol = validateStrategy({ symbols: [req.params.symbol] })
        .symbols[0];
      if (!researchService) throw new Error("Research service unavailable");
      const saved = savedPanel(req, researchKey(symbol));
      if (!saved) return res.json(await refreshResearch(req.user.id, symbol));
      if (!saved.panel.stale) attachSaved(req.user.id, symbol, "research", saved);
      res.json({ ...saved.data, panel: saved.panel });
    }),
  );
  // The events of one window as the calendars give them: the same for every user, so this is what is prebuilt.
  async function loadEvents(symbol, { days, direction, extras: extraKeys }) {
    const today = dateOnly(Date.now()),
      from = direction === "past" ? addDays(today, -days) : today,
      to = direction === "past" ? today : addDays(today, days),
      window = { from, to, today };

    // Extra event categories requested via "+ Item" picks
    const extras = new Set(extraKeys);

    // Countries included by default — US only; others added via extras
    const CORE_COUNTRIES = new Set(["US"]);
    const COUNTRY_EXTRAS = {
      country_eu: ["EU", "DE", "FR", "IT", "ES", "PT", "AT", "BE", "NL"],
      country_uk: ["GB"],
      country_cn: ["CN", "HK"],
      country_jp: ["JP"],
      country_ca: ["CA"],
      country_au: ["AU", "NZ"],
    };
    const allowedCountries = extras.has("mkt_global_all") ? null : new Set(CORE_COUNTRIES);
    for (const [key, codes] of Object.entries(COUNTRY_EXTRAS)) {
      if (extras.has(key)) codes.forEach((c) => allowedCountries?.add(c));
    }

    // Peer earnings: symbol-only by default; large-cap peers when opted in
    const peerSymbols = extras.has("peers_largecap") ? [] : [symbol];
    const peerMinCap = extras.has("peers_largecap") ? 100_000_000_000 : 0;
    // For the single-symbol case, extend the search window to 180 days so the
    // next earnings is always found even when it falls outside the display window.
    const earningsTo = direction === "future" && peerSymbols.length === 1
      ? addDays(today, 180) : to;

    // Cache keys are date-scoped — the DB row's fetched_date column ensures one
    // refresh per calendar day regardless of intraday calls.
    const extrasTag = [...extras].sort().join(",");
    const earningsKey = `earnings:${peerSymbols.join(",")}:${direction}:${days}:${extrasTag}`;
    const economicKey = `economic:${from}:${to}:${extrasTag}`;

    async function cachedFetch(key, fetcher) {
      try {
        const hit = getCalendarCache(key);
        if (hit?.payload) return { status: "fulfilled", value: hit.payload };
      } catch { /* cache miss — proceed to fetch */ }
      const result = await fetcher().then(
        value => { try { upsertCalendarCache(key, value); } catch { /* non-fatal */ } return { status: "fulfilled", value }; },
        reason => ({ status: "rejected", reason })
      );
      return result;
    }

    const requests = await Promise.all([
      cachedFetch(earningsKey, () => fetchCompanyEventsCalendar({
        from: new Date(from),
        to: new Date(earningsTo),
        minMarketCapUsd: peerMinCap,
        symbols: peerSymbols,
      })),
      cachedFetch(economicKey, () => fetchEconomicCalendarWindow({ from: new Date(from), to: new Date(to) })),
      curatedCatalysts(symbol, window).then(
        value => ({ status: "fulfilled", value }),
        reason => ({ status: "rejected", reason })
      ),
    ]);
    const events = [],
      warnings = [];
    requests.forEach((r, i) => {
      if (r.status === "rejected") {
        // curatedCatalysts (i===2) fails silently when not configured — it's optional
        if (i !== 2) warnings.push(r.reason.message);
        return;
      }
      for (const e of (i === 2 ? r.value.events : r.value) ?? []) {
        const raw = e.date ?? e.timestamp;
        const d = raw ? dateOnly(raw) : null;
        // For the target symbol's earnings (i===0, single-symbol mode), always include
        // the next event even if beyond the display window — earnings don't always fall
        // within the selected day range.
        const isTargetEarnings = i === 0 && peerSymbols.length === 1 &&
          String(e.shortSymbol ?? e.symbol ?? "").toUpperCase() === symbol;
        if (!d || d < from || (!isTargetEarnings && d > to)) continue;
        // Economic events: filter by country and importance by default
        if (i === 1) {
          const countryOk = !allowedCountries || allowedCountries.has(e.country);
          const highOnly = !extras.has("ind_medium") && !extras.has("ind_all") && !extras.has("mkt_global_all");
          const importanceOk = !highOnly || e.importance === 1;
          if (!countryOk || !importanceOk) continue;
        }
        const fmtM = (v) => v != null ? `$${(Number(v) / 1e6).toFixed(0)}M` : null;
        events.push({
          ...e,
          date: d,
          title: i === 0
            ? `${e.description ?? e.shortSymbol ?? e.name ?? "Company"} Earnings`
            : (e.title ?? e.name ?? "Economic release"),
          dateStatus: e.dateStatus ?? "provider-scheduled",
          category: i === 0 ? "earnings" : i === 1 ? "economic" : e.category,
          // Map earnings EPS/revenue to generic display fields
          ...(i === 0 ? {
            actual: e.earningsActual != null ? `$${Number(e.earningsActual).toFixed(2)} EPS` : null,
            forecast: e.earningsEstimate != null ? `$${Number(e.earningsEstimate).toFixed(2)} EPS est.` : null,
            revenueActual: e.revenueActual != null ? fmtM(e.revenueActual) : null,
            revenueEstimate: e.revenueEstimate != null ? fmtM(e.revenueEstimate) : null,
          } : {}),
        });
      }
    });
    return {
      events: events.sort((a, b) => a.date.localeCompare(b.date)),
      warnings,
      from,
      to,
      complete: false,
    };
  }
  // Adds how the stock moved around each past event, from the price history of the user's latest scan.
  function withObservedMoves(owner, symbol, payload, direction) {
    const bars = cache.get(owner + ":" + symbol)?.bars ?? [];
    return {
      ...payload,
      events: payload.events.map((event) => {
        const before = bars.findLast((b) => b.date < event.date),
          after = bars.find((b) => b.date > event.date);
        return {
          ...event,
          observedMove:
            direction === "past" && before && after
              ? (after.close / before.close - 1) * 100
              : null,
          priceImpactNote:
            direction === "past"
              ? "Previous-session close to next-session close; association, not causation"
              : "Scenario input required; no forecast is implied by the calendar",
        };
      }),
    };
  }
  async function refreshEvents(owner, symbol, options) {
    const loaded = await loadEvents(symbol, options),
      key = eventsKey(symbol, options);
    // A calendar that failed leaves today's complete list in place, with a note.
    const held = savePanel(key, loaded, { complete: !loaded.warnings.length }) ? null : panelCopy(key),
      raw = held ? { ...held.data, warnings: loaded.warnings } : loaded;
    const payload = withObservedMoves(owner, symbol, raw, options.direction);
    capture(() =>
      snapshots.attach(owner, symbol, `events:${options.direction}`, { ...payload, days: options.days }),
    );
    return payload;
  }
  app.get(
    "/api/builder/events/:symbol",
    route(async (req, res) => {
      const symbol = validateStrategy({ symbols: [req.params.symbol] })
          .symbols[0],
        days = Number(req.query.days ?? 30),
        direction = req.query.direction === "past" ? "past" : "future";
      if (!EVENT_WINDOWS.includes(days))
        throw new Error("Unsupported event window");
      const extras = eventExtras(req.query.extras),
        options = { days, direction, extras };
      rememberPanels(req.user.id, { [direction]: days, extras });
      const saved = savedPanel(req, eventsKey(symbol, options));
      if (!saved) return res.json(await refreshEvents(req.user.id, symbol, options));
      // The window starts or ends today, so yesterday's copy needs replacing whatever its age.
      if ((direction === "past" ? saved.data.to : saved.data.from) !== dateOnly(Date.now())) saved.panel.stale = true;
      const payload = withObservedMoves(req.user.id, symbol, saved.data, direction);
      if (!saved.panel.stale) attachSaved(req.user.id, symbol, `events:${direction}`, { ...saved, data: { ...payload, days } });
      res.json({ ...payload, panel: saved.panel });
    }),
  );
  const timer = setInterval(() => agents.tick().catch(() => {}), 60000);
  timer.unref();
  // Hourly auto-scan: every round queues each monitored stock of every user who has scanned before (their last
  // manual scan settings are reused). A stock scanned within the last ~48 minutes is skipped that round.
  const autoInterval = autoScan?.intervalMs ?? 3600000;
  let nextRoundAt = autoScan ? Date.now() + (autoScan.firstRoundMs ?? 120000) : null;
  async function autoScanSymbol(owner, symbol, profile) {
    const base =
      (profile.strategyId && store.strategy(owner, profile.strategyId)) || store.strategies(owner)[0];
    if (!base) return;
    const strategy = validateStrategy({ ...base, symbols: [symbol] });
    const job = store.job(owner, {
      kind: "scan",
      source: "auto",
      status: "queued",
      progress: 0,
      strategy,
      strategyId: profile.strategyId ?? null,
      items: profile.strategyId ? store.items(owner, profile.strategyId) : [],
      includeCatalysts: profile.includeCatalysts !== false,
      templates: Array.isArray(profile.templates) ? profile.templates.filter((t) => TEMPLATES[t]) : undefined,
      settings: {},
      createdAt: new Date().toISOString(),
    });
    try {
      await withRateLimitWaiting(() => runJob(owner, job, strategy, "scan"));
    } finally {
      // The result lives on in the snapshot; hourly jobs would otherwise pile up in the jobs table.
      capture(() => store.deleteJob(owner, job.id));
    }
    // Tiger keeps the order-size split for the latest session only, so each hourly pass stores it.
    if (flowSource())
      await withRateLimitWaiting(() => flowSource().load(symbol)).catch((e) =>
        console.warn(`[builder] capital flow not saved for ${symbol}: ${e.message}`),
      );
    if (autoScan.hedgeScan && profile.hedgeChoices?.length) {
      const result = await autoScan.hedgeScan({ strategies: profile.hedgeChoices, symbols: [symbol] });
      attachHedgeScan(owner, [symbol], result);
    }
  }
  // Fills the panel store for one stock, so its workspace opens without waiting for a provider. Each panel stands
  // alone: one that fails keeps its last saved copy. The provider's rate limit is waited out here, not on the page.
  async function prebuildSymbol(owner, symbol) {
    const seen = store.prefs(owner).panels ?? {},
      profile = store.prefs(owner).autoScan,
      layout = store.strategy(owner, profile?.strategyId ?? null)?.layout ?? {};
    const step = async (name, fn) => {
      try {
        return await withRateLimitWaiting(fn);
      } catch (e) {
        console.warn(`[builder] ${name} not prebuilt for ${symbol}: ${e.message}`);
        return null;
      }
    };
    await step("option chain", () => refreshDistribution(owner, symbol, 365));
    const stock = seen.stockVolume ?? layout.stockVolume ?? { interval: "60min", days: 30 };
    // A long minute history is a request per session: too much to collect for every stock unasked.
    if (layout.stockVolume?.visible !== false && !(stock.interval === "1min" && stock.days > 30))
      await step("stock volume", async () => {
        const chain = panelCopy(distributionKey(symbol, 365));
        if (!chain) return;
        // The same price ranges the page draws from this chain.
        const data = unexpired(chain.data),
          { bars } = distribution(data.contracts, "volume", { asOf: data.asOf?.slice(0, 10) });
        if (bars.length)
          await stockVolumeService().prebuild(owner, {
            symbol,
            interval: stock.interval,
            days: stock.days,
            buckets: bars.map((b) => ({ lowStrike: b.lowStrike, highStrike: b.highStrike })),
          });
      });
    if (researchService) await step("research", () => refreshResearch(owner, symbol));
    for (const direction of ["past", "future"])
      await step(`${direction} events`, () =>
        refreshEvents(owner, symbol, { direction, days: seen[direction] ?? 30, extras: seen.extras ?? [] }),
      );
    await step("daily closes", () => loadDailyBars(symbol, { maxAgeMs: DAILY_BARS_REFRESH_MS }));
  }
  const queuePrebuild = (owner, symbol) => {
    if (prebuildPanels)
      scanQueue.add({ owner, symbol, source: "auto", followUp: true, run: () => prebuildSymbol(owner, symbol) });
  };
  // Closes for the portfolio risk panel: the benchmark and every stock with an open paper order.
  async function prebuildPortfolioBars(owner) {
    const held = capture(() => paperHoldings(loadPaperOrders(owner)).map((h) => h.symbol)) ?? [];
    for (const symbol of new Set([BENCHMARK_SYMBOL, ...held].filter(Boolean)))
      await withRateLimitWaiting(() => loadDailyBars(symbol, { maxAgeMs: DAILY_BARS_REFRESH_MS })).catch((e) =>
        console.warn(`[builder] daily closes not prebuilt for ${symbol}: ${e.message}`),
      );
  }
  async function startAutoRound() {
    const cutoff = Date.now() - autoInterval * 0.8;
    for (const { owner, prefs } of store.allPrefs()) {
      const profile = prefs.autoScan;
      if (!profile) continue;
      let symbols;
      try {
        symbols = (await (autoScan.monitored ?? listMonitoredStocks)(owner)).map((r) =>
          String(r.symbol ?? r).toUpperCase(),
        );
      } catch (e) {
        console.warn(`[builder] auto-scan: monitored stocks unavailable for ${owner}: ${e.message}`);
        continue;
      }
      if (prebuildPanels) void prebuildPortfolioBars(owner);
      for (const symbol of symbols) {
        if (scanQueue.has(owner, symbol)) continue;
        const latest = capture(() => snapshots.list(owner, symbol)[0]);
        // Scanned by hand a moment ago: the scan is recent enough, its panels may not be.
        if (latest && Date.parse(latest.capturedAt) > cutoff) queuePrebuild(owner, symbol);
        else
          scanQueue.add({
            owner,
            symbol,
            source: "auto",
            run: () => autoScanSymbol(owner, symbol, profile).finally(() => queuePrebuild(owner, symbol)),
          });
      }
    }
  }
  const autoTimer = autoScan
    ? setInterval(() => {
        if (Date.now() < nextRoundAt) return;
        nextRoundAt = Date.now() + autoInterval;
        startAutoRound().catch((e) => console.warn(`[builder] auto-scan round failed: ${e.message}`));
      }, Math.min(60000, autoInterval))
    : null;
  autoTimer?.unref();
  app.get(
    "/api/builder/auto-scan",
    route((req, res) =>
      res.json({
        enabled: Boolean(autoScan),
        configured: Boolean(store.prefs(req.user.id).autoScan),
        intervalMinutes: Math.round(autoInterval / 60000),
        nextRoundAt: nextRoundAt ? new Date(nextRoundAt).toISOString() : null,
        ...scanQueue.state(req.user.id),
      }),
    ),
  );
  // Score calibration (quant engine item 5): what the ledger holds and, once enough rows have expired, how often
  // each score band did its job.
  app.get(
    "/api/builder/outcomes/summary",
    route((req, res) => res.json(outcomes.summary(req.user.id))),
  );
  async function resolveDueOutcomes() {
    for (const symbol of outcomes.dueSymbols()) {
      try {
        const { bars } = await loadDailyBars(symbol);
        const n = outcomes.resolve(symbol, bars);
        if (n) console.log(`[builder] outcomes: ${n} ${symbol} rows resolved`);
      } catch (e) {
        console.warn(`[builder] outcomes for ${symbol} not resolved: ${e.message}`);
      }
    }
  }
  if (resolveOutcomes) {
    // Before the first prune, so snapshots about to age out are copied first.
    if (snapshots.filename && snapshots.filename !== ":memory:")
      capture(() => {
        const done = outcomes.backfill(snapshots.filename);
        if (done) console.log(`[builder] outcomes: ${done.added} rows copied from ${done.snapshots} snapshots`);
      });
    const first = setTimeout(() => resolveDueOutcomes().catch(() => {}), 180000);
    first.unref();
    const outcomeTimer = setInterval(() => resolveDueOutcomes().catch(() => {}), 3600000);
    outcomeTimer.unref();
  }
  // Snapshots older than the retention window go at start-up, every six hours, and whenever one is saved.
  capture(() => snapshots.prune());
  const pruneTimer = setInterval(() => capture(() => snapshots.prune()), 6 * 3600000);
  pruneTimer.unref();
  // Keeps tracking items that were created from AI market topics in step with those topics.
  const syncMarketTopics = (topics) => {
    const byId = new Map(topics.map((topic) => [String(topic.id), topic]));
    let updated = 0;
    for (const { owner, strategy, item } of store.allItems()) {
      const topic = byId.get(TOPIC_ITEM_KEY.exec(item.eventKey ?? "")?.[1]);
      if (!topic) continue;
      store.putItem(owner, strategy, refreshItemFromTopic(item, topic));
      updated += 1;
    }
    return updated;
  };
  // Catch up on topics that changed while the server was down (Postgres only; ignored otherwise).
  setTimeout(() => {
    try {
      syncMarketTopics(listMarketTopics());
    } catch {
      /* no topics available */
    }
  }, 15000).unref();
  return {
    store,
    snapshots,
    attachHedgeScan,
    scanQueue,
    runAutoScanRound: () => (autoScan ? startAutoRound() : Promise.resolve()),
    // The signal view and AI risk view of one stock, for the probability log (server/probabilityLog.js).
    scoreInputs,
    agents,
    syncMarketTopics,
    close: () => {
      clearInterval(timer);
      clearInterval(pruneTimer);
      if (autoTimer) clearInterval(autoTimer);
      snapshots.close();
      panelStore?.close();
      stockVolume?.close();
      capitalFlow?.close();
      for (const c of active.values()) {
        c.cancelled = true;
        c.worker?.terminate();
      }
      store.close();
    },
  };
}
