// Platform probability against market probability, for questions about one stock's price. Pure functions, shared
// by the server and the browser. Nothing here is a trading signal: the numbers are recorded (server/
// probabilityLog.js) and judged against real outcomes later.
//
// For one question ("NVDA closes above $135 on Friday") three probabilities are kept side by side:
//   market    Polymarket's bid and ask for Yes
//   baseline  what the option chain implies for the same question (P0)
//   platform  the baseline moved by HedgeHub's own view of the stock and by linked events
//
//   view      z = VIEW_K × Lean, Lean being the signal view (shared/signalView.js) plus option positioning
//             P(view) = Φ(Φ⁻¹(P0) + z)
//   events    For an event with Polymarket probability p, AI probability q and move m (the stock's move if it
//             happens, in standard deviations of the stock until the question resolves, bullish positive):
//               mix(w) = w × Φ(Φ⁻¹(P0) + z + (1 − p) × m) + (1 − w) × Φ(Φ⁻¹(P0) + z − p × m)
//             Options are taken to price the event at Polymarket's probability already, so mix(p) is the baseline
//             as the market sees it and mix(q) is the same with the platform's probability. The platform number is
//             P(view) moved by the gap between the two, Φ(Φ⁻¹(P(view)) + Φ⁻¹(mix(q)) − Φ⁻¹(mix(p))): with q = p
//             an event changes nothing. Several events are independent stories (one per Polymarket event, at most
//             MAX_STORIES), every yes/no combination weighted by its probability.
//   Bayes     eventPosterior: what a move of the stock alone says about an event's probability.
//
// VIEW_K and "options price the event at Polymarket's probability" are assumptions. Every input is recorded, so
// another formula can be tried on the same records.
import { normalCdf } from "./optionMath.js";

export const MODEL_VERSION = "pp-1";
export const VIEW_K = 0.25;
export const MAX_STORIES = 3;
export const POSITIONING_CAP = 0.6; // weight of the option positioning group, the same as capital flow
export const POSITIONING_MIN_DAYS = 8; // days of the stock's own history before positioning gets a direction
export const RATE = 0.0425;
export const SESSIONS_PER_YEAR = 252;
export const UP_HORIZON_SESSIONS = 5;
export const QUESTION_KINDS = ["closeAbove", "closeBucket", "upDown", "hit", "upIn5"];
export const EVENT_ROLES = ["company", "supporting"];

const DAY = 86400000;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const finite = (v) => v != null && v !== "" && Number.isFinite(Number(v));

// ---- New York market calendar ---------------------------------------------------------------------------------
// Full-day closures and 13:00 closes of the US stock market. Past the last year listed only weekends are known.
export const MARKET_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
export const EARLY_CLOSES = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);
const OPEN_MINUTE = 570; // 09:30
const nyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
// The New York calendar day and minute of the day of an instant.
export function nyClock(at) {
  const parts = Object.fromEntries(nyFormat.formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}
const shiftDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export function isTradingDay(day) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !MARKET_HOLIDAYS.has(day);
}
export const closeMinute = (day) => (EARLY_CLOSES.has(day) ? 780 : 960);
export function lastTradingDay(day) {
  let d = day;
  for (let i = 0; i < 10 && !isTradingDay(d); i += 1) d = shiftDay(d, -1);
  return d;
}
// The n-th trading day after `day` (n = 1: the next one).
export function addTradingDays(day, n) {
  let d = day;
  for (let left = n; left > 0; ) {
    d = shiftDay(d, 1);
    if (isTradingDay(d)) left -= 1;
  }
  return d;
}
// Trading sessions from `at` to the close of `day`: what is left of today's session (1 before the open, 0 after
// the close) plus one for every trading day after today up to and including `day`. Negative once `day` is over.
export function sessionsUntil(at, day) {
  const now = nyClock(at);
  if (day < now.day) return -1;
  let total = 0;
  if (isTradingDay(now.day)) {
    const close = closeMinute(now.day);
    total = clamp((close - Math.max(now.minute, OPEN_MINUTE)) / (close - OPEN_MINUTE), 0, 1);
    if (day === now.day) return now.minute >= close ? -1 : total;
  } else if (day === now.day) return -1;
  for (let d = shiftDay(now.day, 1); d <= day; d = shiftDay(d, 1)) if (isTradingDay(d)) total += 1;
  return total;
}

// ---- Reading a Polymarket question ----------------------------------------------------------------------------
const money = (text) => Number(String(text).replace(/,/g, ""));
const TICKER = /\(([A-Z][A-Z.]{0,5})\)/;
// A dollar price, but not an amount such as $4T or $119B (a market value or a revenue figure).
const PRICE = "\\$([\\d,]+(?:\\.\\d+)?)(?![\\d.,]*[A-Za-z])";
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const laterDay = (a, b) => (a && b ? (a > b ? a : b) : (a ?? b ?? null));
// The first day of the period a hit question names: "... in December?" (the month that ends at `resolveDay`) or
// "... Week of December 21 2026?". Null where it names none ("... before 2028?"). Polymarket's rule for these
// markets is "at any point after market creation and during <the period>", and a monthly market is created some
// days before its month begins.
export function hitPeriodStart(question, resolveDay) {
  const text = String(question ?? "");
  const day = (year, month, date) => `${year}-${String(month + 1).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
  let m;
  if ((m = /\bweek of ([a-z]+) (\d{1,2}),? (\d{4})/i.exec(text))) {
    const month = MONTH_NAMES.indexOf(m[1].toLowerCase());
    return month < 0 ? null : day(m[3], month, m[2]);
  }
  if ((m = /\bin ([a-z]+)(?: (\d{4}))?\s*\?*\s*$/i.exec(text))) {
    const month = MONTH_NAMES.indexOf(m[1].toLowerCase());
    if (month < 0 || !/^\d{4}-\d{2}/.test(String(resolveDay ?? ""))) return null;
    return day(m[2] ? Number(m[2]) : Number(resolveDay.slice(0, 4)) - (month + 1 > Number(resolveDay.slice(5, 7)) ? 1 : 0), month, 1);
  }
  return null;
}

// What one Polymarket market asks about a stock, or null when it is not a question this module can price (an
// intraday or opening-price market, a market without a ticker, an event market). `market` needs question and
// endDate, and for a hit market startDate (it counts from the market's creation, and not before the period it
// names); `eventTitle` is the fallback for the ticker.
export function parseStockQuestion(market = {}, eventTitle = "") {
  const question = String(market.question ?? "").replace(/\s+/g, " ").trim();
  const symbol = (TICKER.exec(question) ?? TICKER.exec(String(eventTitle)))?.[1] ?? null;
  const end = Date.parse(market.endDate);
  if (!symbol || !question || !Number.isFinite(end)) return null;
  if (/Up or Down - /i.test(question) || /Opens Up or Down/i.test(question)) return null;
  const resolveDay = lastTradingDay(nyClock(end).day);
  const base = { symbol, question, resolveDay, direction: "up", target: null, lower: null, upper: null, windowStart: null };
  let m;
  if (/Up or Down on /i.test(question)) return { ...base, kind: "upDown" };
  if ((m = new RegExp(`hit \\((HIGH|LOW)\\) ${PRICE}`, "i").exec(question))) {
    // The market counts prices from its creation, and only inside the period it names ("in December"). Daily bars
    // cannot split a day, so a market created after the open counts from the next day (Polymarket's own answer,
    // kept beside this one, settles the rare difference).
    const start = Date.parse(market.startDate ?? market.createdAt);
    const clock = Number.isFinite(start) ? nyClock(start) : null;
    const created = clock && (clock.minute <= OPEN_MINUTE ? clock.day : shiftDay(clock.day, 1));
    return { ...base, kind: "hit", direction: m[1].toUpperCase() === "LOW" ? "down" : "up", target: money(m[2]), windowStart: created && laterDay(created, hitPeriodStart(question, resolveDay)) };
  }
  if (/close at /i.test(question)) {
    if ((m = new RegExp(`close at <\\s*${PRICE}`, "i").exec(question))) return { ...base, kind: "closeBucket", upper: money(m[1]) };
    if ((m = new RegExp(`close at >\\s*${PRICE}`, "i").exec(question))) return { ...base, kind: "closeBucket", lower: money(m[1]) };
    if ((m = new RegExp(`close at ${PRICE}\\s*[-–]\\s*${PRICE}`, "i").exec(question))) return { ...base, kind: "closeBucket", lower: money(m[1]), upper: money(m[2]) };
    return null;
  }
  if ((m = new RegExp(`(?:close|closes|finish|finishes)\\b[^$]*\\babove ${PRICE}`, "i").exec(question))) return { ...base, kind: "closeAbove", target: money(m[1]) };
  return null;
}

// "https://polymarket.com/event/<event>/<market>", "<event>/<market>" or "<event>": the parts of a market link,
// or null for anything else.
export function parseMarketLink(value) {
  const text = String(value ?? "").trim().replace(/^https?:\/\/(www\.)?polymarket\.com\/(event|market)\//i, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  const [eventSlug, marketSlug = null] = text.split("/");
  return /^[a-z0-9][a-z0-9-]{2,160}$/.test(eventSlug ?? "") && (marketSlug == null || /^[a-z0-9][a-z0-9-]{2,160}$/.test(marketSlug)) ? { eventSlug, marketSlug } : null;
}

// HedgeHub's own question for every stock, with no Polymarket market behind it: does the stock close higher
// UP_HORIZON_SESSIONS trading days after `refDay` than it closed on `refDay`? It gives the stocks Polymarket does
// not list an outcome to be judged on, and matches the horizon of the AI's own upProbability.
export function upQuestion(symbol, refDay, refClose) {
  return {
    id: `own:${symbol}:${refDay}:up${UP_HORIZON_SESSIONS}`,
    symbol,
    kind: "upIn5",
    direction: "up",
    target: refClose,
    lower: null,
    upper: null,
    windowStart: null,
    resolveDay: addTradingDays(refDay, UP_HORIZON_SESSIONS),
    question: `${symbol} closes above ${refClose} (its ${refDay} close) on the fifth trading day after`,
  };
}

// The real answer of a question from daily bars ({ date, high, low, close }): 1 yes, 0 no, 0.5 a tie on an up/down
// market, null while the bars do not reach the resolve day (or a hit window's start is unknown). A hit is read
// from daily highs and lows, which stand in for the one-minute candles of the regular session; days before the
// period the question names never count, whatever window start was stored with it.
export function resolveQuestion(q, bars = []) {
  const clean = bars
    .filter((b) => b?.date && b.close > 0)
    .map((b) => ({ date: String(b.date).slice(0, 10), high: Number(b.high) || b.close, low: Number(b.low) || b.close, close: b.close }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const last = clean.filter((b) => b.date <= q.resolveDay).at(-1);
  if (q.kind === "hit") {
    if (!q.windowStart) return null;
    const from = laterDay(q.windowStart, hitPeriodStart(q.question, q.resolveDay));
    const window = clean.filter((b) => b.date >= from && b.date <= q.resolveDay);
    const touched = window.find((b) => (q.direction === "down" ? b.low <= q.target : b.high >= q.target));
    if (touched) return { outcome: 1, close: touched.close, day: touched.date };
    return clean.length && clean.at(-1).date >= q.resolveDay && last ? { outcome: 0, close: last.close, day: last.date } : null;
  }
  if (!last || last.date !== q.resolveDay) return null;
  const answer = (outcome) => ({ outcome, close: last.close, day: last.date });
  if (q.kind === "closeBucket") return answer((q.lower == null || last.close >= q.lower) && (q.upper == null || last.close < q.upper) ? 1 : 0);
  if (q.kind === "upDown") {
    const before = clean.filter((b) => b.date < q.resolveDay).at(-1);
    if (!before) return null;
    return answer(last.close > before.close ? 1 : last.close < before.close ? 0 : 0.5);
  }
  return answer(last.close > q.target ? 1 : 0);
}

// ---- The option chain's answer --------------------------------------------------------------------------------
// The smile of each expiry, worked out from option prices, not from the provider's implied volatilities (those can
// disagree between a put and a call of one strike when the stock has moved and the option quotes have not):
//   1. forward  from put-call parity at the strikes nearest the stock price that quote both a call and a put
//   2. points   the volatility each out-of-the-money mid price implies against that forward (a put below the
//               forward, a call above), as a standard deviation over the whole time to expiry
//   3. curve    a parabola through the points in log-moneyness, near-the-money points weighing most, one pass that
//               drops points far off the curve; flat beyond the outermost strikes
// An expiry with too few two-sided quotes falls back to the provider's volatilities (`provider: true`).
// `sd(strike, sessions)` is the standard deviation of the stock's log return over that many trading sessions at
// that strike: variance grows evenly per session up to the first expiry and between expiries. `forwardGap` is how
// far the nearest expiry's forward is from the stock price given, as a share of one day's usual move: far from 0
// the option quotes are stale against the stock and the numbers are not to be trusted.
export const SMILE_MIN_POINTS = 4;
// The middle of a two-sided quote, or null: one side missing, a spread wider than 60% of the price, or a price of a
// few cents where one tick is a large share of it.
function midPrice(c) {
  if (!(c?.bid > 0 && c?.ask >= c.bid)) return null;
  const mid = (c.bid + c.ask) / 2,
    spread = c.ask - c.bid;
  if (spread > Math.max(0.6 * mid, 0.05) || (c.bid < 0.05 && spread > 0.15 * mid)) return null;
  return mid;
}
const median = (values) => {
  const v = [...values].sort((a, b) => a - b);
  return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null;
};
// Standard deviation to expiry implied by an undiscounted option price against the forward. Null when the price
// is outside what any volatility can give.
export function impliedSd(fwd, strike, price, type) {
  const call = type === "put" ? price + fwd - strike : price;
  if (!(fwd > 0 && strike > 0) || !(call > Math.max(fwd - strike, 0) + 1e-9) || !(call < fwd)) return null;
  let lo = 1e-5,
    hi = 4;
  if (callValue(fwd, strike, hi) < call) return null;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (callValue(fwd, strike, mid) < call) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
// Weighted parabola y = a + b·x + c·x² through { x, y, w }, or a weighted mean with too few points.
function fitCurve(points) {
  const total = points.reduce((t, p) => t + p.w, 0);
  const flat = { a: points.reduce((t, p) => t + p.w * p.y, 0) / total, b: 0, c: 0 };
  if (points.length < SMILE_MIN_POINTS) return flat;
  const m = [0, 0, 0, 0, 0],
    r = [0, 0, 0];
  for (const p of points) {
    for (let i = 0; i < 5; i += 1) m[i] += p.w * p.x ** i;
    for (let i = 0; i < 3; i += 1) r[i] += p.w * p.y * p.x ** i;
  }
  const det = (a, b, c, d, e, f, g, h, i) => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const D = det(m[0], m[1], m[2], m[1], m[2], m[3], m[2], m[3], m[4]);
  if (!(Math.abs(D) > 1e-18)) return flat;
  return {
    a: det(r[0], m[1], m[2], r[1], m[2], m[3], r[2], m[3], m[4]) / D,
    b: det(m[0], r[0], m[2], m[1], r[1], m[3], m[2], r[2], m[4]) / D,
    c: det(m[0], m[1], r[0], m[1], m[2], r[1], m[2], m[3], r[2]) / D,
  };
}
function expirySmile(expiry, list, spot, at) {
  const sessions = sessionsUntil(at, lastTradingDay(expiry));
  const years = Math.max((Date.parse(`${expiry}T21:00:00Z`) - new Date(at).getTime()) / (365 * DAY), 1 / (365 * 24));
  if (!(sessions > 0)) return null;
  const growth = Math.exp(RATE * years);
  const strikes = new Map();
  for (const c of list) {
    const strike = Number(c.strike),
      type = String(c.optionType).toLowerCase();
    if (!(strike > 0) || (type !== "put" && type !== "call")) continue;
    const row = strikes.get(strike) ?? strikes.set(strike, { strike }).get(strike);
    row[type] = midPrice(c);
    row[`${type}Iv`] = Number(c.impliedVolatility) > 0.01 && Number(c.impliedVolatility) < 5 ? Number(c.impliedVolatility) : null;
    row[`${type}Quoted`] = c.bid > 0;
  }
  const rows = [...strikes.values()].sort((a, b) => a.strike - b.strike);
  // 1. The forward the option prices agree on.
  const both = rows.filter((r) => r.call != null && r.put != null).sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot)).slice(0, 5);
  const fwd = both.length ? median(both.map((r) => r.strike + (r.call - r.put) * growth)) : spot * growth;
  // 2. One point per strike from its out-of-the-money price.
  let points = [];
  for (const r of rows) {
    const type = r.strike < fwd ? "put" : "call";
    const y = r[type] == null ? null : impliedSd(fwd, r.strike, r[type] * growth, type);
    if (y > 0) points.push({ x: Math.log(r.strike / fwd), y });
  }
  let provider = false;
  if (points.length < SMILE_MIN_POINTS) {
    // Too few two-sided quotes: the provider's volatilities, out-of-the-money and quoted contracts preferred.
    provider = true;
    points = [];
    for (const r of rows) {
      const order = r.strike <= spot ? ["put", "call"] : ["call", "put"];
      const pick = order.find((t) => r[`${t}Iv`] != null && r[`${t}Quoted`]) ?? order.find((t) => r[`${t}Iv`] != null);
      if (pick) points.push({ x: Math.log(r.strike / (spot * growth)), y: r[`${pick}Iv`] * Math.sqrt(years) });
    }
  }
  if (points.length < 2) return null;
  // 3. The curve. Weights fall off with distance from the money, measured in the at-the-money standard deviation.
  const atm = median([...points].sort((a, b) => Math.abs(a.x) - Math.abs(b.x)).slice(0, 3).map((p) => p.y));
  const weigh = (list) => list.map((p) => ({ ...p, w: Math.max(Math.exp(-0.5 * (p.x / (2 * atm)) ** 2), 0.02) }));
  let used = weigh(points),
    curve = fitCurve(used);
  const value = (c, x) => c.a + c.b * x + c.c * x * x;
  const spread = median(used.map((p) => Math.abs(p.y - value(curve, p.x))));
  const kept = used.filter((p) => Math.abs(p.y - value(curve, p.x)) <= Math.max(4 * spread, 0.1 * atm));
  if (kept.length >= SMILE_MIN_POINTS && kept.length < used.length) {
    used = kept;
    curve = fitCurve(used);
  }
  const lo = Math.min(...used.map((p) => p.x)),
    hi = Math.max(...used.map((p) => p.x));
  const base = provider ? spot * growth : fwd;
  return { expiry, sessions, years, provider, fwd: base, gap: provider ? null : fwd / (spot * growth) - 1, atm, strikes: used.length, sdAt: (strike) => Math.max(value(curve, clamp(Math.log(strike / base), lo, hi)), 0.2 * atm) };
}
export function buildSmile(contracts = [], spot, at = Date.now()) {
  const byExpiry = new Map();
  for (const c of contracts) if (c?.expiration) (byExpiry.get(c.expiration) ?? byExpiry.set(c.expiration, []).get(c.expiration)).push(c);
  const expiries = [...byExpiry.entries()]
    .map(([expiry, list]) => expirySmile(expiry, list, spot, at))
    .filter(Boolean)
    .sort((a, b) => a.sessions - b.sessions);
  const variance = (e, strike) => e.sdAt(strike) ** 2;
  function sd(strike, sessions) {
    if (!expiries.length || !(sessions > 0)) return null;
    const first = expiries[0],
      last = expiries.at(-1);
    let v;
    if (sessions <= first.sessions) v = (variance(first, strike) * sessions) / first.sessions;
    else if (sessions >= last.sessions) v = (variance(last, strike) * sessions) / last.sessions;
    else {
      const i = expiries.findIndex((e) => e.sessions >= sessions);
      const a = expiries[i - 1],
        b = expiries[i];
      const va = variance(a, strike),
        vb = Math.max(variance(b, strike), va);
      v = va + ((vb - va) * (sessions - a.sessions)) / (b.sessions - a.sessions);
    }
    return Math.sqrt(v);
  }
  const priced = expiries.find((e) => !e.provider) ?? null;
  const day = expiries.length ? sd(spot, 1) : null;
  return {
    spot,
    usable: expiries.length > 0,
    expiries: expiries.map((e) => ({ expiry: e.expiry, sessions: e.sessions, strikes: e.strikes, provider: e.provider })),
    lastSessions: expiries.at(-1)?.sessions ?? null,
    // The nearest priced expiry's forward against the stock price, in days of usual move.
    forwardGap: priced && day > 0 ? priced.gap / day : null,
    sd,
  };
}

const forward = (spot, sessions) => spot * Math.exp((RATE * sessions) / SESSIONS_PER_YEAR);
function callValue(fwd, strike, sd) {
  if (!(sd > 0)) return Math.max(fwd - strike, 0);
  const d1 = (Math.log(fwd / strike) + (sd * sd) / 2) / sd;
  return fwd * normalCdf(d1) - strike * normalCdf(d1 - sd);
}
// Probability that the stock is above `strike` after `sessions`, read off the smile as a narrow call spread, so
// the slope of the smile (the skew) counts.
export function probabilityAbove(smile, strike, sessions) {
  if (!(strike > 0)) return 1;
  const fwd = forward(smile.spot, sessions);
  const h = Math.max(strike * 0.0025, 0.01);
  const lo = smile.sd(strike - h, sessions),
    hi = smile.sd(strike + h, sessions);
  if (lo == null || hi == null) return null;
  return clamp((callValue(fwd, strike - h, lo) - callValue(fwd, strike + h, hi)) / (2 * h), 0, 1);
}
// Probability that the stock touches `barrier` within `sessions` (reflection principle, volatility read at the
// barrier). Watching is treated as continuous.
export function probabilityTouch(smile, barrier, direction, sessions) {
  const up = direction !== "down";
  if (up ? smile.spot >= barrier : smile.spot <= barrier) return 1;
  const s = smile.sd(barrier, sessions);
  if (s == null) return null;
  const b = Math.log(barrier / smile.spot),
    mu = (RATE * sessions) / SESSIONS_PER_YEAR - (s * s) / 2;
  const sign = up ? -1 : 1;
  return clamp(normalCdf((sign * (b - mu)) / s) + Math.exp((2 * mu * b) / (s * s)) * normalCdf((sign * (b + mu)) / s), 0, 1);
}

// The baseline of one question: { probability, tails, sessions, sd, extrapolated } or null when it cannot be
// priced (no usable chain, the question's day is over, no previous close for an up/down question). `sd` is the
// stock's standard deviation until the question resolves, read at the money: the unit the events' moves are
// measured in. `tails` are the two "above" probabilities of a bucket, kept because the view moves each of them.
export function baselineProbability(q, { smile, prevClose = null, at = Date.now() } = {}) {
  if (!smile?.usable) return null;
  const sessions = sessionsUntil(at, q.resolveDay);
  if (!(sessions > 0)) return null;
  const above = (strike) => probabilityAbove(smile, strike, sessions);
  let probability,
    tails = null;
  if (q.kind === "hit") probability = probabilityTouch(smile, q.target, q.direction, sessions);
  else if (q.kind === "closeBucket") {
    tails = { lower: q.lower == null ? 1 : above(q.lower), upper: q.upper == null ? 0 : above(q.upper) };
    probability = tails.lower == null || tails.upper == null ? null : Math.max(tails.lower - tails.upper, 0);
  } else if (q.kind === "upDown") {
    // On the day itself the level to beat is yesterday's close. Before that day it is a close not yet known, so
    // the question is one session's move from wherever the stock will be.
    if (q.resolveDay > nyClock(at).day) {
      const one = smile.sd(smile.spot, 1);
      probability = one > 0 ? normalCdf((RATE / SESSIONS_PER_YEAR - (one * one) / 2) / one) : null;
    } else probability = prevClose > 0 ? above(prevClose) : null;
  } else probability = above(q.target);
  if (probability == null) return null;
  return { probability, tails, sessions, sd: smile.sd(smile.spot, sessions), extrapolated: sessions > smile.lastSessions };
}

// ---- The platform's answer ------------------------------------------------------------------------------------
// Inverse of the normal distribution function (Acklam's approximation, good to about 1e-9).
export function probit(p) {
  const x = clamp(Number(p), 1e-9, 1 - 1e-9);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (x < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(x));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (x > 1 - 0.02425) return -probit(1 - x);
  const q = x - 0.5,
    r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
export const shiftProbability = (p, shift) => normalCdf(probit(p) + shift);

// The baseline moved by `shift` standard deviations in the stock's favour. A fall-to-touch question moves the
// other way, and a bucket moves through its two tails.
export function shifted(q, baseline, shift) {
  if (q.kind === "closeBucket" && baseline.tails) return Math.max(shiftProbability(baseline.tails.lower, shift) - shiftProbability(baseline.tails.upper, shift), 0);
  return shiftProbability(baseline.probability, q.kind === "hit" && q.direction === "down" ? -shift : shift);
}

// Option positioning of one stock from its chain: the calls' share of today's option volume and of the open
// positions, and the skew (how much dearer a put one standard deviation below the stock is than a call one above,
// as a share of at-the-money volatility, over 20 sessions). Recorded raw: the level differs from stock to stock.
export function positioningReading(contracts = [], smile = null) {
  const sum = (type, field) => contracts.filter((c) => String(c.optionType).toLowerCase() === type).reduce((t, c) => t + (Number(c[field]) > 0 ? Number(c[field]) : 0), 0);
  const share = (calls, puts) => (calls + puts > 0 ? calls / (calls + puts) : null);
  const callVolume = sum("call", "volume"),
    putVolume = sum("put", "volume");
  let skew = null;
  if (smile?.usable) {
    const atm = smile.sd(smile.spot, 20);
    if (atm > 0) skew = (smile.sd(smile.spot * Math.exp(-atm), 20) - smile.sd(smile.spot * Math.exp(atm), 20)) / atm;
  }
  return { callVolume, putVolume, callVolumeShare: share(callVolume, putVolume), callOpenInterestShare: share(sum("call", "openInterest"), sum("put", "openInterest")), skew };
}
// Direction of today's positioning against the stock's own recent days (`history`: earlier readings, one per day):
// more call volume than usual is bullish, a steeper put skew than usual bearish. Null until there are
// POSITIONING_MIN_DAYS days to compare with.
export function positioningDirection(current, history = []) {
  const z = (field) => {
    const past = history.map((h) => h?.[field]).filter(finite).map(Number);
    if (!finite(current?.[field]) || past.length < POSITIONING_MIN_DAYS) return null;
    const mean = past.reduce((t, v) => t + v, 0) / past.length;
    const spread = Math.sqrt(past.reduce((t, v) => t + (v - mean) ** 2, 0) / past.length);
    return spread > 1e-9 ? clamp((Number(current[field]) - mean) / spread, -3, 3) : 0;
  };
  const volume = z("callVolumeShare"),
    skew = z("skew");
  if (volume == null && skew == null) return null;
  const parts = [volume, skew == null ? null : -skew].filter((v) => v != null);
  return { direction: clamp(parts.reduce((t, v) => t + v, 0) / parts.length / 2, -1, 1), weight: POSITIONING_CAP * (parts.length / 2), volumeZ: volume, skewZ: skew };
}

// The view of one stock: the groups of the signal view (shared/signalView.js) and, when it has a direction, option
// positioning, combined the way the signal view combines its own groups: Lean = Σ(W × d) ÷ (1 + ΣW).
export function stockView(signal = null, positioning = null) {
  const groups = (signal?.groups ?? []).map((g) => ({ key: g.key, weight: g.weight, direction: g.direction }));
  if (positioning && positioning.weight > 0) groups.push({ key: "positioning", weight: positioning.weight, direction: positioning.direction });
  const total = groups.reduce((t, g) => t + g.weight, 0);
  const lean = total > 0 ? groups.reduce((t, g) => t + g.weight * g.direction, 0) / (1 + total) : 0;
  return { lean, z: VIEW_K * lean, groups };
}

// The linked events that count for one question, as independent stories. `events`: [{ story, role, date, q,
// movePct, p }] with p Polymarket's probability (null when the event has no market, which leaves it out: without a
// market price there is no gap to act on). Only events dated from `today` to the question's resolve day count.
// Events of one story (one Polymarket event) are averaged. The MAX_STORIES with the largest |q − p| × |m| stay.
export function storiesFor(q, events = [], { sd, today, roles = EVENT_ROLES } = {}) {
  if (!(sd > 0)) return [];
  const groups = new Map();
  for (const e of events) {
    if (!roles.includes(e.role) || !finite(e.q) || !finite(e.p) || !finite(e.movePct) || Number(e.movePct) === 0) continue;
    if (!(e.p > 0 && e.p < 1 && e.q > 0 && e.q < 1) || !e.date || e.date < today || e.date > q.resolveDay) continue;
    const key = e.story ?? `${e.date}:${e.title}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(e);
  }
  const mean = (list, field) => list.reduce((t, e) => t + Number(e[field]), 0) / list.length;
  return [...groups.entries()]
    .map(([story, list]) => ({ story, role: list.some((e) => e.role === "company") ? "company" : "supporting", p: mean(list, "p"), q: mean(list, "q"), movePct: mean(list, "movePct"), m: Math.log(1 + clamp(mean(list, "movePct"), -90, 400) / 100) / sd, count: list.length }))
    .sort((a, b) => Math.abs((b.q - b.p) * b.m) - Math.abs((a.q - a.p) * a.m))
    .slice(0, MAX_STORIES);
}
function mix(q, baseline, z, stories, weight) {
  let total = 0;
  for (let mask = 0; mask < 1 << stories.length; mask += 1) {
    let w = 1,
      shift = z;
    stories.forEach((s, i) => {
      const yes = (mask >> i) & 1;
      w *= yes ? weight(s) : 1 - weight(s);
      shift += (yes ? 1 - s.p : -s.p) * s.m;
    });
    total += w * shifted(q, baseline, shift);
  }
  return total;
}

// The four versions of the platform's probability for one question, each adding one input, so the outcome can say
// which input helped: baseline (options only), view (+ the stock's view), company (+ events about the company),
// full (+ supporting events).
export function platformProbabilities(q, baseline, { z = 0, events = [], today } = {}) {
  const view = shifted(q, baseline, z);
  const withEvents = (roles) => {
    const stories = storiesFor(q, events, { sd: baseline.sd, today, roles });
    if (!stories.length) return { probability: view, stories };
    const gap = probit(mix(q, baseline, z, stories, (s) => s.q)) - probit(mix(q, baseline, z, stories, (s) => s.p));
    return { probability: shiftProbability(view, gap), stories };
  };
  const company = withEvents(["company"]),
    full = withEvents(EVENT_ROLES);
  return { baseline: baseline.probability, view, company: company.probability, full: full.probability, stories: full.stories };
}

// What a move of the stock alone says about an event (Bayes): `p` the event's probability before, `m` its move in
// standard deviations, `r` the stock's move since then in the same unit. The two cases are the stock with and
// without the event, each a normal curve one standard deviation wide.
export function eventPosterior({ p, m, r }) {
  if (![p, m, r].every(finite) || !(p > 0 && p < 1)) return null;
  const density = (x) => Math.exp(-(x * x) / 2);
  const yes = p * density(r - (1 - p) * m),
    no = (1 - p) * density(r + p * m);
  return yes + no > 0 ? yes / (yes + no) : p;
}

// Polymarket's taker fee per share at price `price` (rate × price × (1 − price)), and what is left of the gap
// after paying the ask and the fee, for Yes and for No. Not a signal: a number to judge after the outcomes are in.
export const takerFee = (price, rate = 0) => (finite(price) && rate > 0 ? rate * price * (1 - price) : 0);
export function netGaps(probability, { bid = null, ask = null, feeRate = 0 } = {}) {
  return {
    yes: finite(ask) && ask > 0 && ask < 1 ? probability - ask - takerFee(ask, feeRate) : null,
    no: finite(bid) && bid > 0 && bid < 1 ? bid - probability - takerFee(1 - bid, feeRate) : null,
  };
}

// ---- Judging the records ---------------------------------------------------------------------------------------
// Brier score and log loss of a list of { probability, outcome } (outcome 1 or 0; ties are left out).
export function accuracy(points = []) {
  const used = points.filter((x) => finite(x.probability) && (x.outcome === 1 || x.outcome === 0));
  if (!used.length) return { n: 0, brier: null, logLoss: null };
  const brier = used.reduce((t, x) => t + (x.probability - x.outcome) ** 2, 0) / used.length;
  const logLoss = -used.reduce((t, x) => t + Math.log(clamp(x.outcome ? x.probability : 1 - x.probability, 1e-6, 1)), 0) / used.length;
  return { n: used.length, brier, logLoss };
}
