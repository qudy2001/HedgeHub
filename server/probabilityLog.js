// Probability log: the record behind shared/platformProbability.js. Twice each trading day it writes down, for
// every stock on the list, what Polymarket, the option chain and HedgeHub's own model say about each question on
// that stock's price, together with every input the model used. When a question's day has passed, the real answer
// is added. Nothing here is shown as a signal; the records are there to be judged after a month.
//
// Own SQLite file (data/probability-log.db), no retention limit. Only the process that serves HTTP opens it.
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import {
  MODEL_VERSION,
  UP_HORIZON_SESSIONS,
  nyClock,
  isTradingDay,
  closeMinute,
  lastTradingDay,
  addTradingDays,
  sessionsUntil,
  parseStockQuestion,
  upQuestion,
  resolveQuestion,
  buildSmile,
  baselineProbability,
  positioningReading,
  positioningDirection,
  stockView,
  platformProbabilities,
  eventPosterior,
  netGaps,
  accuracy,
  parseMarketLink,
} from "../shared/platformProbability.js";
export { parseMarketLink };

export const GAMMA = "https://gamma-api.polymarket.com";
// When a run is due, as minutes of the New York day: half an hour after the open and half an hour before the close.
export const SLOTS = [
  { name: "morning", minute: () => 600 },
  { name: "afternoon", minute: (day) => closeMinute(day) - 30 },
];
const CANDIDATE_DAYS = 1; // how often the list of Polymarket markets offered to the AI is refreshed
const json = (v) => JSON.stringify(v ?? null);
const parse = (text, fallback = null) => {
  try {
    return text == null ? fallback : JSON.parse(text);
  } catch {
    return fallback;
  }
};
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (v, digits = 5) => (num(v) == null ? null : Math.round(Number(v) * 10 ** digits) / 10 ** digits);

// ---- Polymarket (read only) -----------------------------------------------------------------------------------
const list = (value) => {
  if (Array.isArray(value)) return value;
  return parse(typeof value === "string" ? value : null, []) ?? [];
};
// What the log keeps of one Gamma market. The first outcome is "Yes" (or "Up" on an up/down market).
export function slimMarket(raw = {}, event = {}) {
  const prices = list(raw.outcomePrices).map(Number);
  return {
    id: String(raw.id ?? raw.conditionId ?? raw.slug),
    slug: raw.slug ?? null,
    eventSlug: event.slug ?? null,
    eventTitle: event.title ?? null,
    question: raw.question ?? "",
    startDate: raw.startDate ?? raw.createdAt ?? null,
    endDate: raw.endDate ?? event.endDate ?? null,
    closed: raw.closed === true,
    active: raw.active !== false,
    acceptingOrders: raw.acceptingOrders !== false,
    bid: num(raw.bestBid),
    ask: num(raw.bestAsk),
    last: num(raw.lastTradePrice) ?? num(prices[0]),
    firstOutcomePrice: num(prices[0]),
    liquidity: num(raw.liquidityNum ?? raw.liquidityClob ?? raw.liquidity),
    volume24h: num(raw.volume24hr),
    feeRate: num(raw.feeSchedule?.rate) ?? 0,
  };
}
// The probability a market shows: the middle of bid and ask when both are there and close, else the last trade.
export function marketProbability(m) {
  if (m?.bid > 0 && m?.ask > 0 && m.ask < 1 && m.ask >= m.bid && m.ask - m.bid <= 0.2) return (m.bid + m.ask) / 2;
  const last = num(m?.last);
  return last > 0 && last < 1 ? last : null;
}
// A closed market's answer: 1 or 0 for the first outcome, 0.5 for a tie; null while it is open or unsettled.
export function marketOutcome(m) {
  const p = num(m?.firstOutcomePrice);
  if (!m?.closed || p == null) return null;
  return p >= 0.99 ? 1 : p <= 0.01 ? 0 : Math.abs(p - 0.5) < 0.01 ? 0.5 : null;
}
export function createGammaClient({ fetchJson = defaultFetchJson, origin = GAMMA } = {}) {
  return {
    // Every open event tagged "stocks": the price questions of all listed stocks.
    async stockEvents() {
      const events = [];
      for (let offset = 0; offset < 2000; offset += 100) {
        const page = await fetchJson(`${origin}/events?closed=false&active=true&tag_slug=stocks&limit=100&offset=${offset}`);
        if (!Array.isArray(page)) break;
        events.push(...page);
        if (page.length < 100) break;
      }
      return events;
    },
    async eventBySlug(slug) {
      const found = await fetchJson(`${origin}/events?slug=${encodeURIComponent(slug)}`);
      return Array.isArray(found) ? (found[0] ?? null) : null;
    },
    async marketById(id) {
      const found = await fetchJson(`${origin}/markets/${encodeURIComponent(id)}`);
      return found?.id ? found : null;
    },
    async search(text, limit = 12) {
      const found = await fetchJson(`${origin}/public-search?q=${encodeURIComponent(text)}&events_status=active&limit_per_type=${limit}`);
      return Array.isArray(found?.events) ? found.events : [];
    },
  };
}
async function defaultFetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { "user-agent": "HedgeHub/0.1", accept: "application/json" } });
  if (!response.ok) throw new Error(`Polymarket answered ${response.status}`);
  return response.json();
}
// A company's name as a search text: "NVIDIA Corp" -> "NVIDIA". Null for a name that says nothing (a bare ticker).
export function searchName(name) {
  const text = String(name ?? "").replace(/[,.]/g, " ").replace(/\b(incorporated|inc|corp|corporation|co|company|ltd|limited|plc|holdings?|group|class [a-c]|common stock|adr|sa|nv|ag)\b/gi, " ").replace(/\s+/g, " ").trim();
  return text.length >= 3 && !/^[A-Z.]{1,5}$/.test(text) ? text : null;
}

// ---- Store ----------------------------------------------------------------------------------------------------
export function createProbabilityStore(filename = process.env.PROBABILITY_LOG_DB_PATH || path.join(process.cwd(), "data/probability-log.db")) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
  db.exec(`CREATE TABLE IF NOT EXISTS pp_runs(id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, slot TEXT NOT NULL, started_at INTEGER NOT NULL,
      finished_at INTEGER, status TEXT NOT NULL, note TEXT, counts TEXT, model TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pp_stocks(run_id INTEGER NOT NULL, symbol TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL, spot REAL, prev_close REAL,
      prev_day TEXT, lean REAL, z REAL, detail TEXT NOT NULL, PRIMARY KEY(run_id, symbol));
    CREATE TABLE IF NOT EXISTS pp_questions(id TEXT PRIMARY KEY, source TEXT NOT NULL, symbol TEXT NOT NULL, kind TEXT NOT NULL, direction TEXT, target REAL,
      lower REAL, upper REAL, window_start TEXT, resolve_day TEXT NOT NULL, question TEXT NOT NULL, event_slug TEXT, market_slug TEXT, first_seen INTEGER NOT NULL,
      resolved_at INTEGER, outcome REAL, close REAL, outcome_day TEXT, market_outcome REAL, market_checked_at INTEGER);
    CREATE INDEX IF NOT EXISTS pp_questions_open ON pp_questions(resolved_at, resolve_day, symbol);
    CREATE TABLE IF NOT EXISTS pp_records(run_id INTEGER NOT NULL, question_id TEXT NOT NULL, symbol TEXT NOT NULL, at INTEGER NOT NULL, bid REAL, ask REAL,
      last REAL, liquidity REAL, volume24h REAL, fee_rate REAL, baseline REAL, view REAL, company REAL, full REAL, gap_yes REAL, gap_no REAL,
      detail TEXT NOT NULL, PRIMARY KEY(run_id, question_id));
    CREATE INDEX IF NOT EXISTS pp_records_question ON pp_records(question_id, at);
    CREATE TABLE IF NOT EXISTS pp_events(run_id INTEGER NOT NULL, symbol TEXT NOT NULL, story TEXT NOT NULL, at INTEGER NOT NULL, role TEXT, title TEXT,
      date TEXT, link TEXT, q REAL, move_pct REAL, p REAL, bid REAL, ask REAL, liquidity REAL, implied REAL, detail TEXT NOT NULL,
      PRIMARY KEY(run_id, symbol, story));
    CREATE TABLE IF NOT EXISTS pp_event_markets(link TEXT PRIMARY KEY, question TEXT, end_date TEXT, first_seen INTEGER NOT NULL, resolved_at INTEGER, outcome REAL);
    CREATE TABLE IF NOT EXISTS pp_up_calls(assessment_id INTEGER PRIMARY KEY, symbol TEXT NOT NULL, platform TEXT NOT NULL, filed_at INTEGER NOT NULL,
      probability REAL NOT NULL, ref_day TEXT NOT NULL, ref_close REAL NOT NULL, due_day TEXT NOT NULL, resolved_at INTEGER, outcome REAL, close REAL);
    CREATE TABLE IF NOT EXISTS pp_candidates(symbol TEXT NOT NULL, link TEXT NOT NULL, title TEXT NOT NULL, question TEXT, end_date TEXT, seen_at INTEGER NOT NULL,
      PRIMARY KEY(symbol, link));`);
  const runRow = (r) => r && { id: r.id, day: r.day, slot: r.slot, startedAt: r.started_at, finishedAt: r.finished_at, status: r.status, note: r.note, counts: parse(r.counts, {}), model: r.model };
  const questionRow = (r) =>
    r && {
      id: r.id, source: r.source, symbol: r.symbol, kind: r.kind, direction: r.direction, target: r.target, lower: r.lower, upper: r.upper, windowStart: r.window_start,
      resolveDay: r.resolve_day, question: r.question, eventSlug: r.event_slug, marketSlug: r.market_slug, firstSeen: r.first_seen, resolvedAt: r.resolved_at,
      outcome: r.outcome, close: r.close, outcomeDay: r.outcome_day, marketOutcome: r.market_outcome,
    };
  // A question is written once. Only the window of a touch question that has no answer yet follows a later
  // reading of the same market (the rule that sets it was corrected once: see hitPeriodStart).
  const insertQuestion = db.prepare(`INSERT INTO pp_questions(id, source, symbol, kind, direction, target, lower, upper, window_start, resolve_day, question, event_slug, market_slug, first_seen)
    VALUES (@id, @source, @symbol, @kind, @direction, @target, @lower, @upper, @windowStart, @resolveDay, @question, @eventSlug, @marketSlug, @firstSeen)
    ON CONFLICT(id) DO UPDATE SET window_start=excluded.window_start
      WHERE pp_questions.resolved_at IS NULL AND excluded.window_start IS NOT NULL AND pp_questions.window_start IS NOT excluded.window_start`);
  const insertRecord = db.prepare(`INSERT OR REPLACE INTO pp_records(run_id, question_id, symbol, at, bid, ask, last, liquidity, volume24h, fee_rate, baseline, view, company, full, gap_yes, gap_no, detail)
    VALUES (@runId, @questionId, @symbol, @at, @bid, @ask, @last, @liquidity, @volume24h, @feeRate, @baseline, @view, @company, @full, @gapYes, @gapNo, @detail)`);
  const insertEvent = db.prepare(`INSERT OR REPLACE INTO pp_events(run_id, symbol, story, at, role, title, date, link, q, move_pct, p, bid, ask, liquidity, implied, detail)
    VALUES (@runId, @symbol, @story, @at, @role, @title, @date, @link, @q, @movePct, @p, @bid, @ask, @liquidity, @implied, @detail)`);
  return {
    filename,
    startRun: ({ day, slot, at }) => db.prepare("INSERT INTO pp_runs(day, slot, started_at, status, model) VALUES (?,?,?,?,?)").run(day, slot, at, "running", MODEL_VERSION).lastInsertRowid,
    finishRun: (id, { at, status, note = null, counts = {} }) => db.prepare("UPDATE pp_runs SET finished_at=?, status=?, note=?, counts=? WHERE id=?").run(at, status, note, json(counts), id),
    // Runs left "running" by a process that stopped.
    closeStaleRuns: (at) => db.prepare("UPDATE pp_runs SET status='failed', note='The server stopped during this run', finished_at=? WHERE status='running'").run(at).changes,
    slotDone: (day, slot) => !!db.prepare("SELECT 1 FROM pp_runs WHERE day=? AND slot=? AND status IN ('done','running') LIMIT 1").get(day, slot),
    runs: (limit = 8) => db.prepare("SELECT * FROM pp_runs ORDER BY id DESC LIMIT ?").all(limit).map(runRow),
    latestRun: () => runRow(db.prepare("SELECT * FROM pp_runs WHERE status='done' ORDER BY id DESC LIMIT 1").get()),
    saveStock: (row) =>
      db.prepare("INSERT OR REPLACE INTO pp_stocks(run_id, symbol, day, at, spot, prev_close, prev_day, lean, z, detail) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .run(row.runId, row.symbol, row.day, row.at, row.spot, row.prevClose, row.prevDay, row.lean, row.z, json(row.detail)),
    // The stock's option positioning on earlier days, one reading per day (that day's last run), newest first.
    positioningHistory(symbol, beforeDay, limit = 30) {
      return db
        .prepare("SELECT day, detail FROM pp_stocks s WHERE symbol=? AND day<? AND run_id=(SELECT MAX(run_id) FROM pp_stocks WHERE symbol=s.symbol AND day=s.day) ORDER BY day DESC LIMIT ?")
        .all(symbol, beforeDay, limit)
        .map((r) => parse(r.detail, {})?.positioning)
        .filter(Boolean);
    },
    // The stock's previous record before `at`, for what changed since.
    previousStock(symbol, at) {
      const r = db.prepare("SELECT * FROM pp_stocks WHERE symbol=? AND at<? ORDER BY at DESC LIMIT 1").get(symbol, at);
      return r && { runId: r.run_id, at: r.at, spot: r.spot, events: db.prepare("SELECT story, p FROM pp_events WHERE run_id=? AND symbol=?").all(r.run_id, symbol) };
    },
    saveQuestion: (q) => insertQuestion.run({ direction: null, target: null, lower: null, upper: null, windowStart: null, eventSlug: null, marketSlug: null, ...q }).changes,
    saveRecord: (r) => insertRecord.run({ bid: null, ask: null, last: null, liquidity: null, volume24h: null, feeRate: null, gapYes: null, gapNo: null, ...r, detail: json(r.detail) }),
    saveEvent: (e) => insertEvent.run({ role: null, title: null, date: null, link: null, q: null, movePct: null, p: null, bid: null, ask: null, liquidity: null, implied: null, ...e, detail: json(e.detail) }),
    // Questions whose day is over and that have no answer yet, or whose Polymarket answer is still missing.
    dueQuestions: (today) => db.prepare("SELECT * FROM pp_questions WHERE resolved_at IS NULL AND (resolve_day < ? OR kind='hit') ORDER BY symbol, resolve_day").all(today).map(questionRow),
    // Polymarket questions whose own answer may be out: the day has come, HedgeHub has an answer already, or it is
    // a touch question (those can be settled early). Asked again at most every three hours, for two weeks.
    marketsToCheck: (today, at, limit = 600) =>
      db.prepare("SELECT * FROM pp_questions WHERE source='polymarket' AND market_outcome IS NULL AND (resolve_day <= ? OR resolved_at IS NOT NULL OR kind='hit') AND resolve_day >= ? AND (market_checked_at IS NULL OR market_checked_at < ?) ORDER BY resolve_day LIMIT ?")
        .all(today, new Date(Date.parse(today) - 14 * 86400000).toISOString().slice(0, 10), at - 3 * 3600000, limit)
        .map(questionRow),
    resolveQuestion: (id, { at, outcome, close, day }) => db.prepare("UPDATE pp_questions SET resolved_at=?, outcome=?, close=?, outcome_day=? WHERE id=? AND resolved_at IS NULL").run(at, outcome, close, day, id).changes,
    setMarketOutcome: (id, at, outcome) => db.prepare("UPDATE pp_questions SET market_checked_at=?, market_outcome=? WHERE id=?").run(at, outcome, id),
    seeEventMarket: ({ link, question, endDate, at }) => db.prepare("INSERT OR IGNORE INTO pp_event_markets(link, question, end_date, first_seen) VALUES (?,?,?,?)").run(link, question, endDate, at),
    resolveEventMarket: (link, at, outcome) => db.prepare("UPDATE pp_event_markets SET resolved_at=?, outcome=? WHERE link=? AND resolved_at IS NULL").run(at, outcome, link).changes,
    openEventMarkets: (limit = 40) => db.prepare("SELECT link FROM pp_event_markets WHERE resolved_at IS NULL ORDER BY end_date LIMIT ?").all(limit).map((r) => r.link),
    saveUpCall: (c) =>
      db.prepare("INSERT OR IGNORE INTO pp_up_calls(assessment_id, symbol, platform, filed_at, probability, ref_day, ref_close, due_day) VALUES (?,?,?,?,?,?,?,?)")
        .run(c.assessmentId, c.symbol, c.platform, c.filedAt, c.probability, c.refDay, c.refClose, c.dueDay).changes,
    dueUpCalls: (today) => db.prepare("SELECT * FROM pp_up_calls WHERE resolved_at IS NULL AND due_day < ? ORDER BY symbol").all(today),
    resolveUpCall: (id, at, outcome, close) => db.prepare("UPDATE pp_up_calls SET resolved_at=?, outcome=?, close=? WHERE assessment_id=?").run(at, outcome, close, id),
    candidatesAge: (symbol) => db.prepare("SELECT MAX(seen_at) at FROM pp_candidates WHERE symbol=?").get(symbol)?.at ?? null,
    replaceCandidates(symbol, rows, at) {
      db.transaction(() => {
        db.prepare("DELETE FROM pp_candidates WHERE symbol=?").run(symbol);
        const insert = db.prepare("INSERT OR REPLACE INTO pp_candidates(symbol, link, title, question, end_date, seen_at) VALUES (?,?,?,?,?,?)");
        for (const r of rows) insert.run(symbol, r.link, r.title, r.question ?? null, r.endDate ?? null, at);
        // An empty search is remembered too, so it is not repeated at every run.
        if (!rows.length) insert.run(symbol, "", "", null, null, at);
      })();
    },
    // Polymarket markets offered to the AI for these stocks: titles and links, never prices.
    candidates(symbols = []) {
      const out = {};
      for (const symbol of symbols) {
        const rows = db.prepare("SELECT link, title, question, end_date FROM pp_candidates WHERE symbol=? AND link<>'' ORDER BY title, end_date").all(symbol);
        if (rows.length) out[symbol] = rows.map((r) => ({ market: r.link, event: r.title, question: r.question, endDate: r.end_date }));
      }
      return out;
    },
    // What the page shows: the last runs, each stock's newest record with its questions, and how the versions have
    // done on the questions answered so far (each question counted once, at its first record).
    summary() {
      const runs = this.runs(8);
      const latest = this.latestRun();
      const stocks = !latest
        ? []
        : db.prepare("SELECT * FROM pp_stocks WHERE run_id=? ORDER BY symbol").all(latest.id).map((s) => ({
            symbol: s.symbol, at: s.at, spot: s.spot, prevClose: s.prev_close, lean: s.lean, z: s.z, ...parse(s.detail, {}),
            questions: db
              .prepare("SELECT r.*, q.source, q.kind, q.direction, q.target, q.lower, q.upper, q.resolve_day, q.question FROM pp_records r JOIN pp_questions q ON q.id=r.question_id WHERE r.run_id=? AND r.symbol=? ORDER BY q.resolve_day, q.kind, COALESCE(q.target, q.lower, q.upper)")
              .all(latest.id, s.symbol)
              .map((r) => ({
                id: r.question_id, source: r.source, kind: r.kind, direction: r.direction, target: r.target, lower: r.lower, upper: r.upper, resolveDay: r.resolve_day, question: r.question,
                bid: r.bid, ask: r.ask, last: r.last, liquidity: r.liquidity, baseline: r.baseline, view: r.view, company: r.company, full: r.full, gapYes: r.gap_yes, gapNo: r.gap_no,
              })),
            events: db.prepare("SELECT story, role, title, date, link, q, move_pct, p, implied FROM pp_events WHERE run_id=? AND symbol=? ORDER BY date").all(latest.id, s.symbol)
              .map((e) => ({ story: e.story, role: e.role, title: e.title, date: e.date, market: e.link, q: e.q, movePct: e.move_pct, p: e.p, impliedByStock: e.implied })),
          }));
      const first = db
        // Polymarket's own answer counts where it is known: it follows the market's exact rule.
        .prepare(`SELECT q.id, q.source, COALESCE(q.market_outcome, q.outcome) outcome, r.bid, r.ask, r.last, r.baseline, r.view, r.company, r.full FROM pp_questions q
          JOIN pp_records r ON r.question_id=q.id AND r.at=(SELECT MIN(at) FROM pp_records WHERE question_id=q.id)
          WHERE COALESCE(q.market_outcome, q.outcome) IS NOT NULL`)
        .all();
      const score = (rows, pick) => accuracy(rows.map((r) => ({ probability: pick(r), outcome: r.outcome })));
      const versions = (rows) => ({ baseline: score(rows, (r) => r.baseline), view: score(rows, (r) => r.view), company: score(rows, (r) => r.company), full: score(rows, (r) => r.full) });
      const listed = first.filter((r) => r.source === "polymarket" && marketProbability(r) != null);
      const counts = db.prepare("SELECT COUNT(*) questions, SUM(COALESCE(market_outcome, outcome) IS NOT NULL) resolved, MIN(first_seen) since FROM pp_questions").get();
      const calls = db.prepare("SELECT probability, outcome FROM pp_up_calls WHERE outcome IS NOT NULL").all();
      const eventRows = db
        .prepare(`SELECT m.outcome, e.q, e.p FROM pp_event_markets m JOIN pp_events e ON e.link=m.link AND e.at=(SELECT MIN(at) FROM pp_events WHERE link=m.link AND q IS NOT NULL AND p IS NOT NULL)
          WHERE m.outcome IS NOT NULL GROUP BY m.link`)
        .all();
      return {
        model: MODEL_VERSION,
        runs,
        latest,
        counts: { questions: counts.questions ?? 0, resolved: counts.resolved ?? 0, since: counts.since ?? null, records: db.prepare("SELECT COUNT(*) n FROM pp_records").get().n, upCalls: db.prepare("SELECT COUNT(*) n FROM pp_up_calls").get().n, eventMarkets: db.prepare("SELECT COUNT(*) n FROM pp_event_markets").get().n },
        accuracy: {
          all: versions(first),
          polymarket: { market: score(listed, (r) => marketProbability(r)), ...versions(listed) },
          aiUpCalls: accuracy(calls),
          events: { ai: score(eventRows, (r) => r.q), market: score(eventRows, (r) => r.p) },
        },
        stocks,
      };
    },
    db,
    close: () => db.close(),
  };
}

// ---- Recorder -------------------------------------------------------------------------------------------------
// The AI's events of one stock from its fresh risk assessments (shared/riskAssessment.js, riskView.used): only the
// ones that carry a probability, the fields the probability model needs.
export function aiEvents(risk) {
  return (risk?.used ?? []).flatMap((u) =>
    (u.events ?? [])
      .filter((e) => num(e.probability) != null)
      .map((e) => ({ platform: u.platform, assessmentId: u.id, title: e.title, date: e.date, kind: e.kind, role: e.role ?? (e.kind === "macro" ? "supporting" : "company"), q: Number(e.probability), movePct: num(e.moveIfYes), link: e.market ?? null })),
  );
}

export function createProbabilityRecorder({ store, symbols, loadStock, inputsFor = async () => ({}), gamma = createGammaClient(), now = Date.now, log = () => {}, pause = () => Promise.resolve() }) {
  let running = null;
  // The market behind an AI event's link: { link, market } or a reason why there is none.
  async function linkedMarket(link, cache) {
    const parts = parseMarketLink(link);
    if (!parts) return { link: null, reason: "not a Polymarket link" };
    if (!cache.has(parts.eventSlug)) cache.set(parts.eventSlug, await gamma.eventBySlug(parts.eventSlug).catch(() => null));
    const event = cache.get(parts.eventSlug);
    if (!event) return { link: parts.eventSlug, reason: "event not found" };
    const markets = (event.markets ?? []).map((m) => slimMarket(m, event));
    const open = markets.filter((m) => !m.closed);
    const market = parts.marketSlug ? markets.find((m) => m.slug === parts.marketSlug) : open.length === 1 ? open[0] : markets.length === 1 ? markets[0] : null;
    if (!market) return { link: parts.eventSlug, eventSlug: parts.eventSlug, reason: parts.marketSlug ? "market not found in the event" : "the event has several markets: name one" };
    return { link: `${parts.eventSlug}/${market.slug}`, eventSlug: parts.eventSlug, market };
  }
  // The Polymarket markets about a company, to offer the AI. Searched by the company's name; without one, by the
  // ticker, keeping only events that carry it in brackets ("Adobe (ADBE) ...") since a bare ticker matches anything.
  async function refreshCandidates(symbol, name, at) {
    const age = store.candidatesAge(symbol);
    if (age != null && at - age < CANDIDATE_DAYS * 86400000 - 3600000) return;
    const events = await gamma.search(name ?? symbol);
    const named = (event) => [event.title, ...(event.markets ?? []).map((m) => m.question)].some((text) => String(text ?? "").includes(`(${symbol})`));
    const rows = [];
    for (const event of events.slice(0, 12)) {
      const markets = (event.markets ?? []).filter((m) => m.closed !== true && m.active !== false);
      if (!event.slug || !markets.length || markets.some((m) => parseStockQuestion(m, event.title)) || /Up or Down/i.test(event.title ?? "") || (!name && !named(event))) continue;
      for (const m of markets.slice(0, 4)) rows.push({ link: `${event.slug}/${m.slug}`, title: event.title ?? "", question: m.question ?? null, endDate: String(m.endDate ?? event.endDate ?? "").slice(0, 10) || null });
    }
    store.replaceCandidates(symbol, rows, at);
  }

  async function recordStock(runId, symbol, listed, at, cache) {
    const today = nyClock(at).day;
    const farthest = listed.map((x) => x.q.resolveDay).sort().at(-1) ?? today;
    const stock = await loadStock(symbol, { until: farthest > today ? farthest : addTradingDays(today, UP_HORIZON_SESSIONS + 1) });
    const bars = (stock.bars ?? []).filter((b) => b?.date && b.close > 0).map((b) => ({ ...b, date: String(b.date).slice(0, 10) }));
    const before = bars.filter((b) => b.date < today).at(-1) ?? null;
    const spot = stock.spot > 0 ? stock.spot : (bars.at(-1)?.close ?? null);
    if (!(spot > 0)) throw new Error("no stock price");
    const smile = buildSmile(stock.chain ?? [], spot, at);
    const positioning = positioningReading(stock.chain ?? [], smile);
    const positioningView = positioningDirection(positioning, store.positioningHistory(symbol, today));
    const inputs = (await inputsFor(symbol, { symbol, spot, bars, chain: stock.chain ?? [] }).catch(() => null)) ?? {};
    const view = stockView(inputs.signal, positioningView);
    // The AI's events, each with Polymarket's price for the market it names.
    const previous = store.previousStock(symbol, at);
    const elapsed = previous ? sessionsUntil(previous.at, addTradingDays(today, 1)) - sessionsUntil(at, addTradingDays(today, 1)) : 0;
    const moveSd = elapsed > 0 && smile.usable ? smile.sd(spot, elapsed) : null;
    const events = [];
    for (const e of aiEvents(inputs.risk)) {
      const found = e.link ? await linkedMarket(e.link, cache) : { link: null, reason: "no market named" };
      const p = found.market && !found.market.closed ? marketProbability(found.market) : null;
      events.push({ ...e, story: found.eventSlug ?? `${e.date}:${e.title}`, link: found.link, p, market: found.market ?? null, reason: found.reason ?? null });
      if (found.market) {
        store.seeEventMarket({ link: found.link, question: found.market.question, endDate: String(found.market.endDate ?? "").slice(0, 10) || null, at });
        const outcome = marketOutcome(found.market);
        if (outcome != null) store.resolveEventMarket(found.link, at, outcome);
      }
    }
    const stories = new Map();
    for (const e of events) (stories.get(e.story) ?? stories.set(e.story, []).get(e.story)).push(e);
    for (const [story, group] of stories) {
      const lead = group.find((e) => e.p != null) ?? group[0];
      const mean = (field) => {
        const values = group.map((e) => e[field]).filter((v) => v != null);
        return values.length ? values.reduce((t, v) => t + v, 0) / values.length : null;
      };
      const was = previous?.events.find((x) => x.story === story)?.p ?? null;
      const movePct = mean("movePct");
      const implied = was != null && moveSd > 0 && movePct ? eventPosterior({ p: was, m: Math.log(1 + movePct / 100) / moveSd, r: Math.log(spot / previous.spot) / moveSd }) : null;
      store.saveEvent({
        runId, symbol, story, at, role: group.some((e) => e.role === "company") ? "company" : "supporting", title: lead.title, date: lead.date, link: lead.link, q: mean("q"), movePct,
        p: round(lead.p), bid: lead.market?.bid ?? null, ask: lead.market?.ask ?? null, liquidity: lead.market?.liquidity ?? null, implied: round(implied),
        detail: { platforms: group.map((e) => ({ platform: e.platform, assessmentId: e.assessmentId, q: e.q, movePct: e.movePct, role: e.role, kind: e.kind })), reason: lead.reason, previousP: was, stockMoveSd: moveSd > 0 ? round(Math.log(spot / previous.spot) / moveSd, 3) : null },
      });
    }
    // The AI's own five-day call, kept to be judged on its own.
    for (const u of inputs.risk?.used ?? []) {
      const probability = num(u.upProbability);
      if (probability == null || !(u.id > 0)) continue;
      const filed = new Date(u.recordedAt).getTime();
      const clock = nyClock(filed);
      const ref = bars.filter((b) => b.date < clock.day || (b.date === clock.day && clock.minute >= closeMinute(clock.day))).at(-1);
      if (ref) store.saveUpCall({ assessmentId: u.id, symbol, platform: u.platform, filedAt: filed, probability, refDay: ref.date, refClose: ref.close, dueDay: addTradingDays(ref.date, UP_HORIZON_SESSIONS) });
    }
    store.saveStock({
      runId, symbol, day: today, at, spot, prevClose: before?.close ?? null, prevDay: before?.date ?? null, lean: round(view.lean), z: round(view.z),
      detail: {
        name: stock.name ?? null,
        groups: view.groups.map((g) => ({ key: g.key, weight: round(g.weight, 4), direction: round(g.direction, 4) })),
        positioning: { ...positioning, callVolumeShare: round(positioning.callVolumeShare), callOpenInterestShare: round(positioning.callOpenInterestShare), skew: round(positioning.skew), view: positioningView },
        smile: { usable: smile.usable, expiries: smile.expiries, forwardGap: round(smile.forwardGap, 3) },
        sd5: smile.usable ? round(smile.sd(spot, UP_HORIZON_SESSIONS)) : null,
        risk: (inputs.risk?.used ?? []).map((u) => ({ id: u.id, platform: u.platform, recordedAt: u.recordedAt, tailRisk: u.tailRisk, upProbability: num(u.upProbability) })),
        warnings: stock.warnings ?? [],
      },
    });
    // The questions: Polymarket's, and HedgeHub's own five-day one.
    const questions = listed.map(({ q, market }) => ({ q: { ...q, id: `pm:${market.id}`, source: "polymarket", eventSlug: market.eventSlug, marketSlug: market.slug }, market }));
    if (before) questions.push({ q: { ...upQuestion(symbol, before.date, before.close), source: "own" }, market: null });
    let recorded = 0;
    for (const { q, market } of questions) {
      const baseline = baselineProbability(q, { smile, prevClose: before?.close ?? null, at });
      if (!baseline) continue;
      const p = platformProbabilities(q, baseline, { z: view.z, events, today });
      const gaps = market ? netGaps(p.full, { bid: market.bid, ask: market.ask, feeRate: market.feeRate }) : { yes: null, no: null };
      store.saveQuestion({ id: q.id, source: q.source, symbol, kind: q.kind, direction: q.direction, target: q.target, lower: q.lower, upper: q.upper, windowStart: q.windowStart, resolveDay: q.resolveDay, question: q.question, eventSlug: q.eventSlug ?? null, marketSlug: q.marketSlug ?? null, firstSeen: at });
      store.saveRecord({
        runId, questionId: q.id, symbol, at, bid: market?.bid ?? null, ask: market?.ask ?? null, last: market?.last ?? null, liquidity: market?.liquidity ?? null, volume24h: market?.volume24h ?? null, feeRate: market?.feeRate ?? null,
        baseline: round(p.baseline), view: round(p.view), company: round(p.company), full: round(p.full), gapYes: round(gaps.yes), gapNo: round(gaps.no),
        detail: { spot, sessions: round(baseline.sessions, 3), sd: round(baseline.sd), tails: baseline.tails, extrapolated: baseline.extrapolated, z: round(view.z), stories: p.stories.map((s) => ({ story: s.story, role: s.role, p: round(s.p), q: round(s.q), movePct: round(s.movePct, 2), m: round(s.m, 3) })) },
      });
      recorded += 1;
    }
    return { recorded, events: stories.size, bars, name: stock.name ?? null };
  }

  // Adds the real answers that are known by now: from daily bars, and Polymarket's own once its market has closed.
  async function resolveDue(at, barsOf, listedOpen = new Set()) {
    const today = nyClock(at).day;
    let resolved = 0;
    const due = store.dueQuestions(today);
    for (const symbol of [...new Set([...due.map((q) => q.symbol), ...store.dueUpCalls(today).map((c) => c.symbol)])]) {
      let bars;
      try {
        bars = await barsOf(symbol);
      } catch (e) {
        log(`answers for ${symbol} not added: ${e.message}`);
        continue;
      }
      for (const q of due.filter((x) => x.symbol === symbol)) {
        // A touch market still open on Polymarket has not been touched by its own rule (Pyth's one-minute candles
        // of the regular session, after the market's creation): a touched market is closed within hours. A daily
        // low a few cents past the level says otherwise now and then, so its answer waits for the market to close.
        if (q.kind === "hit" && listedOpen.has(q.id)) continue;
        // A bar of a day still in session is not a close yet.
        const answer = resolveQuestion(q, bars.filter((b) => b.date < today));
        if (answer) resolved += store.resolveQuestion(q.id, { at, ...answer });
      }
      for (const c of store.dueUpCalls(today).filter((x) => x.symbol === symbol)) {
        const bar = bars.find((b) => b.date === c.due_day);
        if (bar) store.resolveUpCall(c.assessment_id, at, bar.close > c.ref_close ? 1 : bar.close < c.ref_close ? 0 : 0.5, bar.close);
      }
    }
    // A market still listed open in this run has no answer yet, so it is not asked about.
    for (const q of store.marketsToCheck(today, at).filter((x) => !listedOpen.has(x.id)).slice(0, 200)) {
      try {
        const raw = await gamma.marketById(q.id.replace(/^pm:/, ""));
        store.setMarketOutcome(q.id, at, raw ? marketOutcome(slimMarket(raw)) : null);
      } catch {
        /* asked again at the next run */
      }
    }
    const cache = new Map();
    for (const link of store.openEventMarkets()) {
      const found = await linkedMarket(link, cache).catch(() => null);
      const outcome = found?.market ? marketOutcome(found.market) : null;
      if (outcome != null) store.resolveEventMarket(link, at, outcome);
    }
    return resolved;
  }

  async function run({ slot = "manual" } = {}) {
    if (running) return running;
    running = (async () => {
      const at = now();
      const today = nyClock(at).day;
      const runId = store.startRun({ day: today, slot, at });
      const counts = { stocks: 0, questions: 0, events: 0, resolved: 0, failed: [] };
      try {
        const wanted = [...new Set((await symbols()).map((s) => String(s).toUpperCase()))].sort();
        const bySymbol = new Map(wanted.map((s) => [s, []]));
        const names = new Map();
        for (const event of await gamma.stockEvents()) {
          for (const raw of event.markets ?? []) {
            const q = parseStockQuestion(raw, event.title);
            if (!q || !bySymbol.has(q.symbol)) continue;
            names.set(q.symbol, /^(?:Will |What will )?(.+?) \([A-Z.]+\)/.exec(event.title ?? "")?.[1] ?? null);
            const market = slimMarket(raw, event);
            if (market.closed || !market.active || !market.acceptingOrders) continue;
            bySymbol.get(q.symbol).push({ q, market });
          }
        }
        const cache = new Map(),
          barsBySymbol = new Map();
        const listedOpen = new Set([...bySymbol.values()].flat().map((x) => `pm:${x.market.id}`));
        for (const symbol of wanted) {
          let name = names.get(symbol) ?? null;
          try {
            const done = await recordStock(runId, symbol, bySymbol.get(symbol), at, cache);
            barsBySymbol.set(symbol, done.bars);
            name ??= searchName(done.name);
            counts.stocks += 1;
            counts.questions += done.recorded;
            counts.events += done.events;
          } catch (e) {
            counts.failed.push({ symbol, error: e.message });
            log(`${symbol} not recorded: ${e.message}`);
          }
          await refreshCandidates(symbol, name, at).catch(() => {});
          await pause();
        }
        counts.resolved = await resolveDue(at, async (symbol) => barsBySymbol.get(symbol) ?? ((await loadStock(symbol, { barsOnly: true })).bars ?? []).map((b) => ({ ...b, date: String(b.date).slice(0, 10) })), listedOpen);
        store.finishRun(runId, { at: now(), status: "done", counts });
        log(`run ${runId} (${slot}): ${counts.stocks} stocks, ${counts.questions} questions, ${counts.events} events, ${counts.resolved} answers added${counts.failed.length ? `, ${counts.failed.length} stocks failed` : ""}`);
        return { runId, counts };
      } catch (e) {
        store.finishRun(runId, { at: now(), status: "failed", note: e.message, counts });
        log(`run ${runId} failed: ${e.message}`);
        throw e;
      } finally {
        running = null;
      }
    })();
    return running;
  }

  // The slot that is due now and has not run today, or null.
  function dueSlot(at = now()) {
    const clock = nyClock(at);
    if (!isTradingDay(clock.day) || clock.minute >= closeMinute(clock.day)) return null;
    return [...SLOTS].reverse().find((s) => clock.minute >= s.minute(clock.day) && !store.slotDone(clock.day, s.name))?.name ?? null;
  }
  return {
    run,
    isRunning: () => !!running,
    dueSlot,
    tick: async () => {
      const slot = running ? null : dueSlot();
      return slot ? run({ slot }) : null;
    },
    // Checks every five minutes whether a slot is due. Returns a function that stops it.
    schedule({ intervalMs = 5 * 60_000 } = {}) {
      store.closeStaleRuns(now());
      const timer = setInterval(() => this.tick().catch(() => {}), intervalMs);
      timer.unref?.();
      return () => clearInterval(timer);
    },
  };
}

// Stock price, daily bars and option chain of one stock from the market data providers. `until` is the last day
// a question of the stock resolves: the chain is loaded from today to a little past it. `fetchBackupHistory` is
// asked for the daily bars when `fetchHistory` fails or returns none (Tiger's history covers a limited number of
// symbols per account and refuses the others).
export function createStockLoader({ fetchQuotes, fetchHistory, fetchBackupHistory = null, fetchChain, now = Date.now }) {
  return async function loadStock(symbol, { until = null, barsOnly = false } = {}) {
    const warnings = [];
    let history = null;
    try {
      history = await fetchHistory({ symbol, lookbackPoints: 320 });
      if (fetchBackupHistory && !(history?.points?.length > 0)) throw new Error("no daily bars returned");
    } catch (e) {
      if (!fetchBackupHistory) throw e;
      history = await fetchBackupHistory({ symbol, lookbackPoints: 320 });
      // The public sources report prices as short floats (20.31999969482422 for 20.32).
      const tidy = (v) => (v == null || !Number.isFinite(Number(v)) ? v : Math.round(Number(v) * 1e4) / 1e4);
      history = { ...history, points: (history?.points ?? []).map((b) => ({ ...b, open: tidy(b.open), high: tidy(b.high), low: tidy(b.low), close: tidy(b.close) })) };
      warnings.push(`Daily bars from ${history?.sourceLabel ?? history?.source ?? "the backup source"}: ${e.message}`);
    }
    let bars = history?.points ?? [];
    if (barsOnly) return { bars };
    const quote = (await fetchQuotes([{ symbol, sourceSymbol: `${symbol.toLowerCase()}.us`, provider: "stooq" }]).catch((e) => (warnings.push(e.message), [])))[0] ?? null;
    const spot = quote?.regularMarketPrice > 0 ? quote.regularMarketPrice : (bars.at(-1)?.close ?? null);
    const clock = nyClock(now());
    const today = clock.day;
    // A source now and then has no bar for the last session (Yahoo lists the day with empty values). During
    // today's session the quote's previous close is that day's close, and stands in for the missing bar, so that
    // "the previous close" is not two sessions old.
    const previousClose = Number(quote?.previousClose);
    const quoteDay = quote?.regularMarketTime ? nyClock(new Date(quote.regularMarketTime).getTime()).day : null;
    if (previousClose > 0 && quoteDay === today && isTradingDay(today) && clock.minute >= 570 && clock.minute < closeMinute(today)) {
      const lastSession = lastTradingDay(new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10));
      const newest = bars.map((b) => String(b.date).slice(0, 10)).filter((d) => d < today).sort().at(-1);
      if (newest && newest < lastSession) {
        bars = [...bars, { date: lastSession, open: previousClose, high: previousClose, low: previousClose, close: previousClose, volume: null, filled: true }].sort((a, b) => String(a.date).localeCompare(String(b.date)));
        warnings.push(`No daily bar for ${lastSession}: the quote's previous close (${previousClose}) stands in for it`);
      }
    }
    const last = until && until > today ? until : today;
    const to = new Date(Math.min(Date.parse(last) + 12 * 86400000, Date.parse(today) + 100 * 86400000)).toISOString().slice(0, 10);
    const chain = [];
    if (spot > 0)
      for (const optionType of ["put", "call"]) {
        try {
          const found = await fetchChain({ symbol, expirationFrom: today, expirationTo: to, optionType, currentSpot: spot, limit: 200 });
          chain.push(...(found?.contracts ?? []));
        } catch (e) {
          warnings.push(e.message);
        }
      }
    return { symbol, name: quote?.shortName ?? null, spot, quoteTime: quote?.regularMarketTime ?? null, bars, chain, warnings };
  };
}

// Routes of the page. `recorder` is null where recording is off: the page then shows what is stored.
export const PROBABILITY_LOG_PATH = "/api/builder/probability-log";
export function registerProbabilityLogRoutes(app, { store, recorder = null, schedule = false } = {}) {
  const state = () => ({ enabled: !!recorder, scheduled: !!(recorder && schedule), running: recorder?.isRunning() ?? false, dueSlot: recorder?.dueSlot() ?? null });
  app.get(PROBABILITY_LOG_PATH, (req, res) => {
    try {
      res.json({ ...store.summary(), state: state() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app.post(`${PROBABILITY_LOG_PATH}/run`, (req, res) => {
    if (req.user?.role !== "admin") return res.status(403).json({ error: "Only an admin can do this" });
    if (!recorder) return res.status(409).json({ error: "Recording is off on this server" });
    if (recorder.isRunning()) return res.status(409).json({ error: "A run is already under way" });
    recorder.run({ slot: "manual" }).catch(() => {});
    res.status(202).json(state());
  });
  const stop = recorder && schedule ? recorder.schedule() : null;
  return { store, recorder, stop };
}
