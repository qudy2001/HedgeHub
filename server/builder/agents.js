import crypto from "node:crypto";
import { DAY, dateOnly } from "../../shared/builderEngine.js";
import { agentOutputLanguage, normalizeContentLanguage } from "../../shared/contentLanguage.js";
export const agentConfigured = () => Boolean(process.env.TRADINGAGENTS_URL);
const ratings = {
  Buy: "Strong bullish",
  Overweight: "Bullish",
  Hold: "Neutral",
  Underweight: "Bearish",
  Sell: "Strong bearish",
};
const safeUrl = (v) => {
  try {
    const u = new URL(v);
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : null;
  } catch {
    return null;
  }
};
// Technical-analysis findings (the Market Analyst's indicator/price-level report) are not tracked as topics.
const EXCLUDED_SUGGESTION_SECTIONS = new Set(["market_report"]);
// How many of a job's report sections TradingAgents has written so far.
const sectionProgress = (job) => {
  const sections = Object.values(job.report_sections ?? {});
  return { done: sections.filter(Boolean).length, total: sections.length };
};
// Per-stock state of a run (status, failure reason, progress), kept apart from
// the saved research so an unfinished or failed run can be shown without
// replacing the last good result.
export const jobStates = (extracted) =>
  Object.fromEntries(
    extracted.valuations.map((v) => [
      v.symbol,
      { status: v.status, error: v.error, progress: v.progress, at: v.asOf },
    ]),
  );
// What identifies a suggestion across runs. Labels written in Chinese keep their characters (width variants folded);
// every other label keeps the letters-and-digits key it always had, so ids already saved do not change.
export function suggestionKey(label) {
  const text = String(label ?? "");
  return /\p{Script=Han}/u.test(text)
    ? text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    : text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
export function extractAgent(run) {
  const suggestions = [],
    valuations = [];
  for (const [symbol, job] of Object.entries(run.jobs ?? {})) {
    const report = job.report_sections?.final_trade_decision ?? "";
    // The label stays English in both languages; the Chinese form is a safety net for a free-text fallback report.
    const priceTarget = report.match(
      /\*{0,2}(?:Price Target|目标价格?)\*{0,2}\s*[:：]\s*\*{0,2}\s*(?:US)?\$?([\d,]+(?:\.\d+)?)/i,
    );
    valuations.push({
      symbol,
      rating: ratings[job.decision] ?? null,
      priceTarget: priceTarget
        ? Number(priceTarget[1].replaceAll(",", ""))
        : null,
      report,
      asOf: job.finished_at ?? run.requested_at,
      sourceRun: run.id,
      status: job.status,
      error: job.error ? String(job.error) : null,
      progress: sectionProgress(job),
    });
    for (const [section, summary] of Object.entries(
      job.section_summaries ?? {},
    ))
      if (!EXCLUDED_SUGGESTION_SECTIONS.has(section))
      for (const [category, group] of Object.entries(summary.categories ?? {}))
        for (const item of group.items ?? []) {
          const text = job.report_sections?.[section] ?? "";
          const sources = [
            ...new Set(
              (text.match(/https?:\/\/[^\s<>\]\)"']+/g) ?? [])
                .map(safeUrl)
                .filter(Boolean),
            ),
          ].slice(0, 8);
          const key = suggestionKey(item.label);
          if (!key) continue;
          // What the agents wrote for this one item (runs before these fields existed carry none of them): how much
          // it matters (1-100, the scale AI market topics use), a few sentences of detail, and the news articles it
          // rests on. `sources` stays the evidence list a tracked item is saved with, the item's own links first.
          const weight = Number(item.weight);
          const links = [
            ...new Set((Array.isArray(item.source_urls) ? item.source_urls : []).map(safeUrl).filter(Boolean)),
          ].slice(0, 5);
          const id = crypto
            .createHash("sha256")
            .update(symbol + ":" + key)
            .digest("hex")
            .slice(0, 24);
          suggestions.push({
            id,
            eventKey: key,
            title: item.label,
            symbol,
            template: "",
            condition: item.label,
            resolution: "Review the cited evidence against this condition.",
            sentiment:
              category === "bullish"
                ? "Bullish"
                : category === "bearish"
                  ? "Bearish"
                  : "Neutral",
            points:
              category === "bullish" ? 2 : category === "bearish" ? -2 : 0,
            status: "monitoring",
            verified: false,
            sources: [...new Set([...links, ...sources])].slice(0, 8),
            links,
            weight:
              item.weight != null && Number.isFinite(weight)
                ? Math.min(100, Math.max(1, Math.round(weight)))
                : null,
            detail: String(item.detail ?? "").trim().slice(0, 1500),
            targetDate: item.target_date_text ? String(item.target_date_text).slice(0, 40) : null,
            sourceSection: section,
            sourceRun: run.id,
            checkedAt: summary.generated_at ?? run.requested_at,
            agentStatus: item.status,
            agentResolved: item.completed === true,
            rationale: group.rationale ?? "",
            // How strongly the agents hold this stance for the section (0-100); ranks the company summary.
            confidence: Number.isFinite(group.confidence) ? group.confidence : null,
            history: [],
            impactUntil: null,
          });
        }
  }
  return {
    suggestions: [...new Map(suggestions.map((i) => [i.id, i])).values()],
    valuations,
  };
}
async function request(route, body) {
  if (!agentConfigured())
    throw new Error(
      "Configure TRADINGAGENTS_URL on the HedgeHub server to enable AI research.",
    );
  const response = await fetch(
    `${process.env.TRADINGAGENTS_URL.replace(/\/$/, "")}/api${route}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        ...(process.env.TRADINGAGENTS_TOKEN
          ? { authorization: `Bearer ${process.env.TRADINGAGENTS_TOKEN}` }
          : {}),
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30000),
    },
  );
  if (!response.ok)
    throw new Error(`TradingAgents returned HTTP ${response.status}`);
  return response.json();
}
// What TradingAgents reports for each AI provider it can look up: remaining credit on a prepaid key, or this month's
// spend. Providers with no key (or no billing source) are left out; a lookup that failed keeps its row, without the
// upstream error text, so the sidebar can say the figure is missing instead of hiding the provider.
export function billingRows(payload) {
  return (Array.isArray(payload?.providers) ? payload.providers : [])
    .filter((p) => p && p.provider && p.status !== "unavailable")
    .map((p) => {
      const amount = p.amount == null ? NaN : Number(p.amount);
      const ok = p.status === "ok" && Number.isFinite(amount);
      return {
        provider: String(p.provider),
        label: String(p.provider_label || p.provider),
        kind: /credit|balance/i.test(`${p.label ?? ""} ${p.source ?? ""}`) ? "credit" : "spend",
        status: ok ? "ok" : "error",
        amount: ok ? amount : null,
        currency: ok ? String(p.currency || "USD").toUpperCase() : null,
        updatedAt: p.updated_at ?? null,
      };
    });
}
function applyTrackedItemEvidence(store, owner, strategyId, extracted, checkedAt) {
  // Never replace a user's tracked condition or silently convert AI completion to verification.
  for (const tracked of store.items(owner, strategyId)) {
    const match = extracted.suggestions.find(
      (i) => i.eventKey === tracked.eventKey && i.symbol === tracked.symbol,
    );
    if (match && match.sourceRun !== tracked.latestAgentRun)
      store.putItem(owner, strategyId, {
        ...tracked,
        latestAgentRun: match.sourceRun,
        agentUpdate: {
          status: match.agentStatus,
          completed: match.agentResolved,
          sources: match.sources,
          checkedAt,
        },
        history: [
          ...(tracked.history ?? []),
          { at: checkedAt, note: "New agent evidence available for review" },
        ].slice(-100),
      });
  }
}
// Merge a run's extracted results into aggregate state. Only stocks whose job
// completed replace their saved research; a running or failed job leaves the
// previous result in place, as does every stock the run did not cover.
export function mergeExtracted(state, extracted) {
  const done = new Set(
    extracted.valuations
      .filter((v) => v.status === "completed")
      .map((v) => v.symbol),
  );
  const keep = (arr) => (arr ?? []).filter((x) => !done.has(x.symbol));
  const fresh = (arr) => arr.filter((x) => done.has(x.symbol));
  return {
    ...state,
    valuations: [...keep(state.valuations), ...fresh(extracted.valuations)],
    suggestions: [
      ...keep(state.suggestions),
      ...fresh(extracted.suggestions),
    ].filter((x) => !EXCLUDED_SUGGESTION_SECTIONS.has(x.sourceSection)),
  };
}
// `optionContext(owner, symbol, language)` returns { text, meta } built from cached option data, or null. It is
// optional and best-effort: a run starts without it when nothing is cached or the lookup fails.
// `language(owner)` returns the owner's research language ("en" or "zh"); every run is started in it, so the agents
// write in that language from their first prompt (TradingAgents `output_language`, which overrides its saved setting
// for the run).
export function createAgentService(store, { optionContext = null, language = null } = {}) {
  const locks = new Set();
  const researchLanguage = (owner) => {
    try {
      return normalizeContentLanguage(language?.(owner));
    } catch {
      return normalizeContentLanguage();
    }
  };
  // The cached option briefs for a run's tickers: the request field TradingAgents reads, plus what was sent.
  function optionBriefs(owner, tickers, lang) {
    const text = {},
      meta = {};
    for (const ticker of tickers) {
      let brief = null;
      try {
        brief = optionContext?.(owner, ticker, lang) ?? null;
      } catch (e) {
        console.warn(`[builder] option context for ${ticker} skipped: ${e.message}`);
      }
      if (!brief?.text) continue;
      text[ticker] = brief.text;
      meta[ticker] = brief.meta ?? {};
    }
    return {
      body: Object.keys(text).length ? { options_context: text } : {},
      meta,
    };
  }
  async function refresh(owner, strategy, force = false) {
    const key = owner + ":" + strategy.id;
    if (locks.has(key)) return store.agent(owner, strategy.id);
    locks.add(key);
    let state = store.agent(owner, strategy.id) || {
      suggestions: [],
      valuations: [],
    };
    try {
      if (
        state.runId &&
        !["completed", "completed_with_errors", "failed", "stopped"].includes(
          state.status,
        )
      ) {
        const run = await request(`/runs/${encodeURIComponent(state.runId)}`);
        const extracted = extractAgent(run);
        state = {
          ...mergeExtracted(state, extracted),
          jobs: jobStates(extracted),
          status: run.status,
          lastChecked: new Date().toISOString(),
          error: null,
        };
        applyTrackedItemEvidence(
          store,
          owner,
          strategy.id,
          extracted,
          state.lastChecked,
        );
      } else if (
        force ||
        !state.lastStarted ||
        Date.now() - Date.parse(state.lastStarted) >= DAY
      ) {
        const tickers = strategy.definition.symbols.slice(0, 10),
          lang = researchLanguage(owner),
          briefs = optionBriefs(owner, tickers, lang);
        const run = await request("/runs", {
          tickers,
          analysis_date: dateOnly(Date.now()),
          look_back_days: 365,
          look_forward_days: 365,
          output_language: agentOutputLanguage(lang),
          ...briefs.body,
        });
        state = {
          ...state,
          runId: run.id,
          status: run.status,
          jobs: {},
          language: lang,
          optionContext: briefs.meta,
          lastStarted: new Date().toISOString(),
          error: null,
        };
      }
    } catch (e) {
      state = {
        ...state,
        error: e.message,
        lastChecked: new Date().toISOString(),
      };
    } finally {
      locks.delete(key);
    }
    return store.saveAgent(owner, strategy.id, state);
  }
  // Same lifecycle as refresh(), but scoped to a single stock: starts (or
  // polls) its own TradingAgents run and merges the result into the shared
  // valuations/suggestions without touching other stocks' saved research.
  async function refreshSymbol(owner, strategy, symbol, force = false) {
    const key = owner + ":" + strategy.id + ":" + symbol;
    if (locks.has(key)) return store.agent(owner, strategy.id);
    locks.add(key);
    let state = store.agent(owner, strategy.id) || {
      suggestions: [],
      valuations: [],
    };
    const runs = { ...(state.runsBySymbol ?? {}) };
    let symState = runs[symbol] ?? {};
    try {
      if (
        symState.runId &&
        !["completed", "completed_with_errors", "failed", "stopped"].includes(
          symState.status,
        )
      ) {
        const run = await request(
          `/runs/${encodeURIComponent(symState.runId)}`,
        );
        const extracted = extractAgent(run);
        const checkedAt = new Date().toISOString();
        symState = {
          ...symState,
          status: run.status,
          job: jobStates(extracted)[symbol] ?? null,
          lastChecked: checkedAt,
          error: null,
        };
        state = mergeExtracted(state, extracted);
        applyTrackedItemEvidence(store, owner, strategy.id, extracted, checkedAt);
      } else if (
        force ||
        !symState.lastStarted ||
        Date.now() - Date.parse(symState.lastStarted) >= DAY
      ) {
        const lang = researchLanguage(owner),
          briefs = optionBriefs(owner, [symbol], lang);
        const run = await request("/runs", {
          tickers: [symbol],
          analysis_date: dateOnly(Date.now()),
          look_back_days: 365,
          look_forward_days: 365,
          output_language: agentOutputLanguage(lang),
          ...briefs.body,
        });
        symState = {
          ...symState,
          runId: run.id,
          status: run.status,
          job: null,
          language: lang,
          optionContext: briefs.meta[symbol] ?? null,
          lastStarted: new Date().toISOString(),
          error: null,
        };
      }
    } catch (e) {
      symState = { ...symState, error: e.message, lastChecked: new Date().toISOString() };
    } finally {
      locks.delete(key);
    }
    runs[symbol] = symState;
    state = { ...state, runsBySymbol: runs };
    return store.saveAgent(owner, strategy.id, state);
  }
  let ticking = false;
  async function tick() {
    if (ticking || !agentConfigured()) return;
    ticking = true;
    try {
      for (const strategy of store
        .allStrategies()
        .filter((s) => s.definition.dailyResearch)) {
        const prev = store.agent(strategy.owner, strategy.id);
        if (
          prev?.error &&
          Date.now() - Date.parse(prev.lastChecked) < 15 * 60000
        )
          continue;
        await refresh(strategy.owner, strategy);
      }
    } finally {
      ticking = false;
    }
  }
  // TradingAgents caches its provider lookups (15 minutes by default), so this is safe to call on every sidebar refresh.
  async function billing() {
    if (!agentConfigured()) return { configured: false, providers: [] };
    let summary;
    try {
      summary = await request("/billing/summary");
    } catch (e) {
      // A kept-alive connection TradingAgents has already closed fails once with a network error ("fetch failed");
      // one more try gets a fresh connection. An HTTP error or a timeout is final.
      if (!(e instanceof TypeError)) throw e;
      summary = await request("/billing/summary");
    }
    return { configured: true, providers: billingRows(summary) };
  }
  return { refresh, refreshSymbol, tick, billing };
}
