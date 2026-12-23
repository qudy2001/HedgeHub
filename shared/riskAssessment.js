// AI risk assessment of one stock (score v2). Pure functions, shared by the server and the browser.
//
// An AI files an assessment through the MCP tool submit_risk_assessment: a tail-risk grade from 1 (calm) to 5
// (severe) with its conviction and a short reason, plus the dated events before the coming expiries, each with a
// direction for the stock, a size, a conviction and a source. HedgeHub keeps every assessment and works out the
// points itself; the AI never sends points. Two uses:
//
//   Tail tolerance  AI line = grade step (1–2: 0, 3: −3, 4: −6, 5: −10) × conviction (low 0.5, medium 0.75, high 1)
//                   × freshness (1 for 3 days, 0.5 on days 4–7, unused after). Only ever tightens. With several
//                   platforms, the newest fresh assessment of each is averaged, weighted by conviction × freshness.
//   Calendar risk   Each event before the row's expiry: e = size (small 0.33, medium 0.66, large 1) × conviction ×
//                   direction (bullish +1, bearish −1, two-sided 0), macro events × the HV sensitivity
//                   clamp(HV / 0.30, 0.6, 1.4). S = Σe (platforms averaged by freshness, as above), net = S × the
//                   row's share exposure, points = 15 × net down to −15, or 10 × net up to +10.
//
// Probabilities (shared/platformProbability.js), all optional and never part of the points above: an event may
// carry the AI's probability that it happens as titled by its date, the stock's move if it does (moveIfYes, in
// percent), whether it is about the company itself or a supporting event, and the Polymarket market that asks the
// same question; a stock may carry upProbability, the chance it closes higher five trading days on. They are
// recorded and judged against the outcomes (server/probabilityLog.js).
//
// Two-sided events (an earnings report of unknown direction) only move the tail grade, not the calendar points.
// No assessment, or only stale ones: both uses fall back to the rules alone, with no error.
import { clamp } from "./builderEngine.js";
import { parseMarketLink, EVENT_ROLES } from "./platformProbability.js";

export const RISK_PLATFORMS = ["grok", "chatgpt", "claude", "gemini", "other"];
export const RISK_LANGUAGES = ["en", "zh"];
export const RISK_CONVICTIONS = ["low", "medium", "high"];
export const EVENT_KINDS = ["earnings", "macro", "company", "regulatory", "other"];
export const EVENT_DIRECTIONS = ["bullish", "bearish", "two-sided"];
export const EVENT_SIZES = ["small", "medium", "large"];
export const RISK_LIMITS = { assessments: 20, events: 8, sources: 6, reason: 300, title: 160, eventReason: 300, url: 500, sourceTitle: 160, horizonDays: 120, market: 300, movePct: 60 };
export const PROBABILITY_RANGE = [0.01, 0.99];

export const TAIL_STEP = { 1: 0, 2: 0, 3: -3, 4: -6, 5: -10 };
export const CONVICTION_WEIGHT = { low: 0.5, medium: 0.75, high: 1 };
export const SIZE_WEIGHT = { small: 0.33, medium: 0.66, large: 1 };
export const DIRECTION_SIGN = { bullish: 1, bearish: -1, "two-sided": 0 };
export const FRESH_DAYS = 3; // full weight this long
export const MAX_AGE_DAYS = 7; // half weight until then, unused after
export const CALENDAR_DOWN = 15;
export const CALENDAR_UP = 10;
export const NO_AI_TEXT = "No fresh AI risk assessment: rules only.";

const DAY = 86400000;
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fail = (message) => {
  throw new Error(message);
};
function words(value, max, name, { required = true } = {}) {
  const text = clean(value);
  if (!text && required) fail(`${name} is required`);
  if (text.length > max) fail(`${name} is ${text.length} characters, the limit is ${max}`);
  return text;
}
function oneOf(value, allowed, name, fallback) {
  if ((value === undefined || value === null || value === "") && fallback !== undefined) return fallback;
  if (!allowed.includes(value)) fail(`${name} must be one of: ${allowed.join(", ")}`);
  return value;
}
function list(value, max, name, { min = 0 } = {}) {
  if (value === undefined || value === null) value = [];
  if (!Array.isArray(value)) fail(`${name} must be a list`);
  if (value.length < min) fail(`${name} needs at least ${min}`);
  if (value.length > max) fail(`${name} holds ${value.length} entries, the limit is ${max}`);
  return value;
}
const ticker = (value, name) => {
  const symbol = clean(value).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.\-=^]{0,11}$/.test(symbol)) fail(`${name} "${clean(value).slice(0, 20)}" is not a ticker`);
  return symbol;
};
function day(value, name) {
  const text = clean(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`)) || new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) !== text)
    fail(`${name} must be a date written YYYY-MM-DD`);
  return text;
}
function sources(value, name, { min = 0 } = {}) {
  return list(value, RISK_LIMITS.sources, name, { min }).map((source, index) => {
    const url = words(source?.url, RISK_LIMITS.url, `${name}[${index}].url`);
    if (!/^https?:\/\/[^\s]+$/i.test(url)) fail(`${name}[${index}].url must be a web address starting with http:// or https://`);
    return { url, title: words(source?.title, RISK_LIMITS.sourceTitle, `${name}[${index}].title`, { required: false }) || null };
  });
}

const given = (value) => value !== undefined && value !== null && value !== "";
function probability(value, name) {
  const p = Number(value);
  if (!Number.isFinite(p) || p < PROBABILITY_RANGE[0] || p > PROBABILITY_RANGE[1]) fail(`${name} must be a probability from ${PROBABILITY_RANGE[0]} to ${PROBABILITY_RANGE[1]} (0.35 means 35%)`);
  return Math.round(p * 1000) / 1000;
}
// The optional probability fields of one event. Returns only the ones that were sent.
function eventProbability(e, where, direction) {
  const out = {};
  if (given(e?.probability)) out.probability = probability(e.probability, `${where}.probability`);
  if (given(e?.moveIfYes)) {
    if (out.probability === undefined) fail(`${where}.moveIfYes needs ${where}.probability as well`);
    const move = Number(e.moveIfYes);
    if (!Number.isFinite(move) || move === 0 || Math.abs(move) > RISK_LIMITS.movePct) fail(`${where}.moveIfYes must be the stock's move in percent if the event happens, between -${RISK_LIMITS.movePct} and ${RISK_LIMITS.movePct} and not 0 (6 means +6%)`);
    if ((direction === "bullish" && move < 0) || (direction === "bearish" && move > 0)) fail(`${where}.moveIfYes ${move} contradicts direction "${direction}": the move is what happens to the stock if the event in the title happens`);
    out.moveIfYes = Math.round(move * 100) / 100;
  }
  if (given(e?.role)) out.role = oneOf(e.role, EVENT_ROLES, `${where}.role`);
  if (given(e?.market)) {
    const link = parseMarketLink(words(e.market, RISK_LIMITS.market, `${where}.market`));
    if (!link) fail(`${where}.market must be a Polymarket market: the "market" value HedgeHub listed, or a polymarket.com/event/... address`);
    out.market = link.marketSlug ? `${link.eventSlug}/${link.marketSlug}` : link.eventSlug;
  }
  return out;
}

// Checks what the AI sent (submit_risk_assessment). Throws an Error whose message tells the AI which field to fix.
// `today` (YYYY-MM-DD) bounds the event dates: none more than 3 days past or beyond the horizon.
export function sanitizeRiskInput(body = {}, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const platform = oneOf(body.platform, RISK_PLATFORMS, "platform", "other");
  const language = oneOf(body.language, RISK_LANGUAGES, "language", "en");
  const earliest = new Date(Date.parse(`${today}T00:00:00Z`) - 3 * DAY).toISOString().slice(0, 10);
  const latest = new Date(Date.parse(`${today}T00:00:00Z`) + RISK_LIMITS.horizonDays * DAY).toISOString().slice(0, 10);
  const seen = new Set();
  const assessments = list(body.assessments, RISK_LIMITS.assessments, "assessments", { min: 1 }).map((a, index) => {
    const at = `assessments[${index}]`;
    const symbol = ticker(a?.symbol, `${at}.symbol`);
    if (seen.has(symbol)) fail(`${at}.symbol ${symbol} appears twice: send one assessment per stock`);
    seen.add(symbol);
    const tailRisk = Number(a?.tailRisk);
    if (!Number.isInteger(tailRisk) || tailRisk < 1 || tailRisk > 5) fail(`${at}.tailRisk must be a whole number from 1 to 5`);
    const events = list(a?.events, RISK_LIMITS.events, `${at}.events`).map((e, i) => {
      const where = `${at}.events[${i}]`;
      const date = day(e?.date, `${where}.date`);
      if (date < earliest || date > latest) fail(`${where}.date ${date} is outside ${earliest} .. ${latest}`);
      const direction = oneOf(e?.direction, EVENT_DIRECTIONS, `${where}.direction`);
      return {
        date,
        kind: oneOf(e?.kind, EVENT_KINDS, `${where}.kind`),
        title: words(e?.title, RISK_LIMITS.title, `${where}.title`),
        direction,
        size: oneOf(e?.size, EVENT_SIZES, `${where}.size`),
        conviction: oneOf(e?.conviction, RISK_CONVICTIONS, `${where}.conviction`),
        reason: words(e?.reason, RISK_LIMITS.eventReason, `${where}.reason`),
        sources: sources(e?.sources, `${where}.sources`, { min: 1 }),
        ...eventProbability(e, where, direction),
      };
    });
    return {
      symbol,
      tailRisk,
      conviction: oneOf(a?.conviction, RISK_CONVICTIONS, `${at}.conviction`),
      reason: words(a?.reason, RISK_LIMITS.reason, `${at}.reason`),
      events: events.sort((x, y) => x.date.localeCompare(y.date)),
      sources: sources(a?.sources, `${at}.sources`),
      ...(given(a?.upProbability) ? { upProbability: probability(a.upProbability, `${at}.upProbability`) } : {}),
    };
  });
  return { platform, language, assessments };
}

const ageDays = (at, now) => (now - new Date(at).getTime()) / DAY;
// 1 for the first 3 days, 0.5 on days 4–7, 0 after (and for a time in the future).
export function freshness(at, now = Date.now()) {
  const age = ageDays(at, now);
  if (!Number.isFinite(age) || age < -0.01 || age > MAX_AGE_DAYS) return 0;
  return age <= FRESH_DAYS ? 1 : 0.5;
}
const plus = (at, days) => new Date(new Date(at).getTime() + days * DAY).toISOString();
const weighted = (items, value, weight) => {
  const total = items.reduce((t, i) => t + weight(i), 0);
  return total > 0 ? items.reduce((t, i) => t + weight(i) * value(i), 0) / total : null;
};

// The assessments that count for one stock now: the newest fresh one of each platform. `assessments` are stored rows
// ({ id, recordedAt, platform, symbol, tailRisk, conviction, reason, detail: { events, sources } }).
export function riskView(assessments = [], { symbol = null, now = Date.now() } = {}) {
  const want = symbol ? String(symbol).toUpperCase() : null;
  const newest = new Map();
  for (const a of [...assessments].sort((x, y) => new Date(y.recordedAt) - new Date(x.recordedAt))) {
    if (want && a.symbol !== want) continue;
    if (newest.has(a.platform) || freshness(a.recordedAt, now) <= 0) continue;
    newest.set(a.platform, a);
  }
  const used = [...newest.values()].map((a) => {
    const fresh = freshness(a.recordedAt, now),
      conviction = CONVICTION_WEIGHT[a.conviction] ?? 0.5;
    return {
      id: a.id,
      platform: a.platform,
      language: a.language ?? "en",
      recordedAt: new Date(a.recordedAt).toISOString(),
      halfFrom: plus(a.recordedAt, FRESH_DAYS),
      expiresAt: plus(a.recordedAt, MAX_AGE_DAYS),
      tailRisk: a.tailRisk,
      conviction: a.conviction,
      reason: a.reason,
      freshness: fresh,
      weight: conviction * fresh,
      points: (TAIL_STEP[a.tailRisk] ?? 0) * conviction * fresh,
      events: a.detail?.events ?? [],
      sources: a.detail?.sources ?? [],
      upProbability: a.detail?.upProbability ?? null,
    };
  });
  if (!used.length) return { symbol: want, asOf: new Date(now).toISOString(), used: [], tolerancePoints: null, tailRisk: null, text: NO_AI_TEXT };
  const points = weighted(used, (u) => u.points, (u) => u.weight);
  const tailRisk = weighted(used, (u) => u.tailRisk, (u) => u.weight);
  const lead = [...used].sort((x, y) => y.weight - x.weight || new Date(y.recordedAt) - new Date(x.recordedAt))[0];
  return {
    symbol: want,
    asOf: new Date(now).toISOString(),
    used,
    tolerancePoints: Math.round(points) || 0,
    tailRisk: Math.round(tailRisk * 10) / 10,
    text: `AI tail risk ${Math.round(tailRisk * 10) / 10} of 5 (${used.length === 1 ? lead.platform : `${used.length} platforms`}): ${lead.reason}`,
  };
}

// What the AI view adds to one row's suggested tail tolerance: null without a fresh assessment.
export function aiToleranceNote(view) {
  if (!view?.used?.length) return null;
  return {
    points: view.tolerancePoints,
    tailRisk: view.tailRisk,
    assessments: view.used.map((u) => ({ id: u.id, platform: u.platform, recordedAt: u.recordedAt, tailRisk: u.tailRisk, conviction: u.conviction })),
  };
}

// Value of one event for the calendar slot (before the row's exposure).
export function eventValue(event, volSensitivity = null) {
  const v = (SIZE_WEIGHT[event.size] ?? 0) * (CONVICTION_WEIGHT[event.conviction] ?? 0) * (DIRECTION_SIGN[event.direction] ?? 0);
  return event.kind === "macro" && volSensitivity > 0 ? v * volSensitivity : v;
}

// Calendar points of one row from the AI view: null without a fresh assessment (the slot then stays unscored).
// `asOf` is the scan time, `expiry` the row's expiry (YYYY-MM-DD), `exposure` its delta per share (−1..+1).
export function calendarFromRisk(view, { asOf = Date.now(), expiry, exposure = 0, volSensitivity = null } = {}) {
  if (!view?.used?.length || !expiry) return null;
  const today = new Date(asOf).toISOString().slice(0, 10);
  const last = String(expiry).slice(0, 10);
  const per = view.used.map((u) => {
    const events = (u.events ?? []).filter((e) => e.date >= today && e.date <= last).map((e) => ({ ...e, platform: u.platform, value: eventValue(e, volSensitivity) }));
    return { freshness: u.freshness, events, sum: events.reduce((t, e) => t + e.value, 0) };
  });
  const sum = weighted(per, (p) => p.sum * p.freshness, (p) => p.freshness) ?? 0;
  const net = sum * clamp(Number(exposure) || 0, -1, 1);
  const points = net < 0 ? Math.max(-CALENDAR_DOWN, Math.round(CALENDAR_DOWN * net)) : Math.min(CALENDAR_UP, Math.round(CALENDAR_UP * net));
  const events = per
    .flatMap((p) => p.events)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 12)
    .map(({ date, kind, title, direction, size, conviction, platform, value, reason }) => ({ date, kind, title, direction, size, conviction, platform, value: Math.round(value * 100) / 100, reason }));
  return { points: points || 0, status: "scored", source: "ai", sum: Math.round(sum * 1000) / 1000, net: Math.round(net * 1000) / 1000, exposure, events, assessmentIds: view.used.map((u) => u.id) };
}

// ---- The admin's list and its rotation ----------------------------------------------------------------------------
export const ROTATION = { batch: 5, maxBatch: 20, cooldownHours: 12, listMax: 200 };

// Tickers typed by the admin ("tsla, nvda brk.b"): cleaned, deduplicated, in order. Throws on one that is not a ticker.
export function cleanTickers(value) {
  const parts = (Array.isArray(value) ? value : String(value ?? "").split(/[\s,;]+/)).map((s) => clean(s)).filter(Boolean);
  return [...new Set(parts.map((part, i) => ticker(part, `ticker ${i + 1}`)))];
}

// Which stocks of the list one platform should assess next. Each platform works through the list on its own: stocks
// it never assessed come first (in the order they were added), then the one it assessed longest ago. A stock it
// assessed in the last `cooldownHours` is not due, so a short list is not assessed again within the same day.
// stocks: [{ symbol, addedAt }]; assessments: stored rows of those stocks (any age).
export function rotationOrder(stocks = [], assessments = [], { platform = "other", batch = ROTATION.batch, cooldownHours = ROTATION.cooldownHours, now = Date.now() } = {}) {
  const last = new Map();
  for (const a of assessments) {
    if (a.platform !== platform) continue;
    const at = new Date(a.recordedAt).getTime();
    if (!(last.get(a.symbol) >= at)) last.set(a.symbol, at);
  }
  const size = Math.min(ROTATION.maxBatch, Math.max(1, Math.trunc(Number(batch)) || ROTATION.batch));
  const ordered = [...stocks]
    .map((s, index) => ({ symbol: s.symbol, index, lastAssessedAt: last.has(s.symbol) ? new Date(last.get(s.symbol)).toISOString() : null }))
    .sort((a, b) => {
      if (a.lastAssessedAt == null || b.lastAssessedAt == null) return (a.lastAssessedAt == null ? 0 : 1) - (b.lastAssessedAt == null ? 0 : 1) || a.index - b.index;
      return a.lastAssessedAt.localeCompare(b.lastAssessedAt) || a.index - b.index;
    });
  const cutoff = now - cooldownHours * 3600_000;
  const eligible = ordered.filter((s) => s.lastAssessedAt == null || new Date(s.lastAssessedAt).getTime() <= cutoff);
  return {
    platform,
    due: eligible.slice(0, size).map(({ symbol, lastAssessedAt }) => ({ symbol, lastAssessedAt })),
    waiting: Math.max(0, eligible.length - size),
    coolingDown: ordered.length - eligible.length,
    listSize: stocks.length,
  };
}
