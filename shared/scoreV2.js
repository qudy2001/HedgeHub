// Builder row score v2 ("studio-v2"). Pure functions, shared by the server and the browser.
//
//   Score = Protection (0–35) + Cost (0–25) + Upside (0–20) + Liquidity (0–20)
//           + Signals (−30..+30) + manual Catalysts (−15..+15) + support/resistance (−10..+8), kept in 0–100.
//
//   Protection = 35 × (1 − average loss in the worst 5% of cases ÷ tail tolerance), where the tail tolerance is
//                a share of the position's value the user sets (suggested here from measured risk).
//   Upside     = 20 × (probability-weighted gain of the row ÷ that of holding the same shares alone).
//   Cost       = unchanged from v1.
//   Liquidity  = unchanged when quotes are live; with real but not live quotes (market closed) the same
//                formula capped at 14, so a closed market still gives one score instead of a range.
//   Signals    = 36 × Lean × the row's share exposure (delta per share), capped at ±30. Lean comes from
//                shared/signalView.js. Tracking items made from AI topics are counted there, not as Catalysts.
//
// The v1 parts are kept on the row under `v1`, so both scores can be compared against real outcomes.
import { payoff, clamp, number } from "./builderEngine.js";
import { priceScenarios, lossNumbers } from "./lossEstimate.js";
import { NO_SIGNAL_TEXT } from "./signalView.js";
import { againstZone } from "./supportZone.js";
import { newYorkClock } from "./stockVolumeProfile.js";
import { aiToleranceNote } from "./riskAssessment.js";

export const SCORE_VERSION = "studio-v2";
export const TOLERANCE = { default: 30, min: 5, max: 40, floor: 10 }; // % of the position's value
export const SIGNAL_CAP = 30;
export const SIGNAL_SCALE = 36;
export const CLOSING_LIQUIDITY_CAP = 14;
export const isV2 = (row) => row?.version === SCORE_VERSION && Boolean(row.loss);

// A weekday between the 09:30 and 16:00 New York bells. Exchange holidays are not known here.
export function regularSession(at = Date.now()) {
  const { date, minutes } = newYorkClock(new Date(at).getTime());
  return ![0, 6].includes(new Date(date).getUTCDay()) && minutes >= 570 && minutes < 960;
}

// The suggested tail tolerance: 30% of the position's value, tightened for what is measured about the stock
// and the weeks ahead. Each step is listed so the suggestion can be read, not just taken. `risk` is the AI risk
// view of the stock (shared/riskAssessment.js riskView) or null: its line is added after the rule lines, and
// `rulesOnly` keeps what the rules alone would suggest.
export function suggestTolerance({ lean = 0, earningsBeforeExpiry = false, shapeKind = null, risk = null } = {}) {
  const notes = [];
  if (earningsBeforeExpiry) notes.push({ label: "Earnings before expiry", points: -5 });
  if (shapeKind === "down") notes.push({ label: "Heavy downside tail in the last year", points: -5 });
  else if (shapeKind === "fat") notes.push({ label: "Fat tails in the last year", points: -3 });
  const bearish = Math.round(10 * clamp(-(Number(lean) || 0) / 0.4, 0, 1));
  if (bearish > 0) notes.push({ label: "Signals lean bearish", points: -bearish });
  const sum = (list) => Math.max(TOLERANCE.floor, TOLERANCE.default + list.reduce((t, n) => t + n.points, 0));
  const rulesOnly = sum(notes);
  const ai = aiToleranceNote(risk);
  if (ai && ai.points < 0) notes.push({ label: "AI risk assessment", points: ai.points, source: "ai" });
  return { pct: sum(notes), notes, rulesOnly, ai };
}

export const cleanTolerance = (value) => {
  const n = number(value);
  return n == null ? null : clamp(Math.round(n), TOLERANCE.min, TOLERANCE.max);
};

const notionalOf = (row) => row.spot * row.lots * 100;
const protectionPart = (row, tailAverage, tolerancePct) => 35 * clamp(1 + tailAverage / ((tolerancePct / 100) * notionalOf(row)), 0, 1);
const widestSpread = (row) => Math.max(...row.legs.map((l) => (l.ask - l.bid) / ((l.ask + l.bid) / 2)));
function totals(parts) {
  const lower = Object.values(parts).reduce((a, v) => a + (v ?? 0), 0);
  return {
    baseScore: parts.liquidity == null ? null : Math.round(lower),
    scoreRange: [Math.round(lower), Math.round(lower + (parts.liquidity == null ? 20 : 0))],
  };
}

// loss: lossNumbers() of the row. stockGain: the probability-weighted gain of holding lots × 100 shares.
export function ratingV2(row, { loss, stockGain, tolerancePct = TOLERANCE.default } = {}) {
  const notional = notionalOf(row);
  const parts = {
    protection: protectionPart(row, loss.tailAverage, tolerancePct),
    cost: 25 * clamp(1 - Math.max(0, row.netDebit + row.fees) / (0.05 * notional), 0, 1),
    upside: stockGain > 0 ? 20 * clamp(loss.expectedGain / stockGain, 0, 1) : 0,
    liquidity: null,
  };
  const quoted = row.legs.every((l) => number(l.bid) != null && l.bid >= 0 && l.ask > 0 && l.ask >= l.bid);
  const live = quoted && row.legs.every((l) => l.verifiedQuote);
  let quoteBasis = "model";
  if (!row.legs.length) {
    parts.liquidity = 20;
    quoteBasis = "none";
  } else if (quoted && (live || !row.modeled)) {
    const full = 20 * clamp(1 - widestSpread(row) / 0.2, 0, 1);
    parts.liquidity = live ? full : Math.min(CLOSING_LIQUIDITY_CAP, full);
    quoteBasis = live ? "live" : regularSession(row.asOf) ? "unverified" : "closing";
  }
  return { parts, ...totals(parts), version: SCORE_VERSION, quoteBasis };
}

// Share exposure of a row: its delta per share of the position (−1..+1).
export const rowExposure = (row) => clamp((number(row.delta) ?? 0) / (row.lots * 100), -1, 1);
export const signalPoints = (lean, row) => clamp(Math.round(SIGNAL_SCALE * (Number(lean) || 0) * rowExposure(row)), -SIGNAL_CAP, SIGNAL_CAP) || 0;

// Rescores a v2 row for another tail tolerance (the user's own, or null for the suggested one). Only the
// Protection part moves; run applyCatalysts() afterwards for the overall score.
export function withTolerance(row, tolerancePct = null) {
  if (!isV2(row) || !row.tolerance) return row;
  const pct = cleanTolerance(tolerancePct) ?? row.tolerance.suggested;
  if (pct === row.tolerance.pct) return row;
  const parts = { ...row.parts, protection: protectionPart(row, row.loss.tailAverage, pct) };
  return { ...row, parts, ...totals(parts), tolerance: { ...row.tolerance, pct, custom: cleanTolerance(tolerancePct) != null } };
}

// Scores one stock's scan rows. `snapshot` is the scan's dataset ({ spot, asOf, bars, chain }); `signal` a
// signalView() result or null; `tolerancePct` the user's own tail tolerance or null. A row whose expiry has
// no usable price set (no volatility at all) is returned as it came, still on v1.
// `risk` is the stock's AI risk view (shared/riskAssessment.js) or null.
export function scoreRows(rows = [], { snapshot, signal = null, shapeKind = null, nextEarnings = null, tolerancePct = null, risk = null } = {}) {
  const sets = new Map();
  const setFor = (row) => {
    if (!sets.has(row.expiry)) {
      const set = priceScenarios({ bars: snapshot?.bars, spot: row.spot, asOf: row.asOf, expiry: row.expiry, chain: snapshot?.chain, fallbackVol: row.iv > 0 ? row.iv : row.hv });
      const stock = set && lossNumbers(set.prices, (price) => row.lots * 100 * (price - row.spot));
      sets.set(row.expiry, set && stock ? { ...set, stockGain: stock.expectedGain } : null);
    }
    return sets.get(row.expiry);
  };
  const own = cleanTolerance(tolerancePct);
  return rows.map((row) => {
    const set = setFor(row);
    const loss = set && lossNumbers(set.prices, (price) => payoff(row, price), { maxLoss: row.maxLoss });
    if (!loss) return row;
    const suggested = suggestTolerance({ lean: signal?.lean, earningsBeforeExpiry: Boolean(nextEarnings && nextEarnings <= row.expiry), shapeKind, risk });
    const tolerance = { pct: own ?? suggested.pct, suggested: suggested.pct, custom: own != null, notes: suggested.notes, rulesOnly: suggested.rulesOnly, ai: suggested.ai };
    const lean = signal?.lean ?? 0;
    return {
      ...row,
      v1: { parts: row.parts, baseScore: row.baseScore, scoreRange: row.scoreRange, version: row.version },
      ...ratingV2(row, { loss, stockGain: set.stockGain, tolerancePct: tolerance.pct }),
      loss: { ...loss, basis: set.basis },
      tolerance,
      signals: {
        points: signalPoints(lean, row),
        exposure: rowExposure(row),
        lean,
        direction: signal?.direction ?? "Neutral",
        confidence: signal?.confidence ?? 0,
        reason: signal?.strongest?.text ?? NO_SIGNAL_TEXT,
      },
    };
  });
}

const dollars = (v) => `$${Math.round(Math.abs(v)).toLocaleString("en-US")}`;
const share = (v) => (v > 0 && v < 0.001 ? "less than 0.1%" : `${v >= 0.1 ? Math.round(v * 100) : (v * 100).toFixed(1)}%`);

// Three plain-language reasons for a v2 row's score: the loss, the strongest signal, and the largest other part.
export function rowReasons(row, { zone = null } = {}) {
  if (!isV2(row)) return [];
  const { loss } = row,
    basis = loss.basis;
  let first;
  if (loss.chanceOfMaxLoss != null && loss.chanceOfMaxLoss >= 0.05)
    first = `Max loss ${dollars(row.maxLoss)} is likely to be reached: about ${share(loss.chanceOfMaxLoss)} of the time.`;
  else if (loss.badCase >= 0) first = "Bad case (1 in 20): no loss at expiry.";
  else {
    const past = basis.shape === "history" ? `${basis.windows.toLocaleString("en-US")} past ${basis.days}-day windows` : "a generic fat-tailed curve (short price history)";
    first =
      `Bad case (1 in 20): about −${dollars(loss.badCase)}.` +
      (row.maxLoss == null
        ? " The loss has no upper limit."
        : loss.chanceOfMaxLoss === 0
          ? ` The ${dollars(row.maxLoss)} max loss was not reached in ${past}.`
          : ` The ${dollars(row.maxLoss)} max loss was reached ${share(loss.chanceOfMaxLoss)} of the time over ${past}.`);
  }
  const place = againstZone(zone, basis.badPrice);
  if (place && loss.badCase < 0) first += ` The bad-case price is ${place} the support zone.`;

  const others = [];
  const upsideLost = 1 - row.parts.upside / 20;
  if (row.parts.upside < 20) others.push({ size: 20 - row.parts.upside, text: `Gives up about ${Math.round(upsideLost * 100)}% of the expected upside of holding the shares.` });
  if (row.parts.cost < 25) others.push({ size: 25 - row.parts.cost, text: `Costs ${dollars(row.netDebit + row.fees)} to put on (${(((row.netDebit + row.fees) / notionalOf(row)) * 100).toFixed(1)}% of the position's value).` });
  if (row.parts.liquidity != null && row.parts.liquidity < 20)
    others.push({
      size: 20 - row.parts.liquidity,
      text:
        row.quoteBasis === "live"
          ? `Wide quotes: the widest leg spread is ${(widestSpread(row) * 100).toFixed(1)}%.`
          : `Scored on ${row.quoteBasis === "closing" ? "closing" : "unverified"} quotes: liquidity is capped at ${CLOSING_LIQUIDITY_CAP} of 20.`,
    });
  const sr = number(row.riskAdjustment?.total) ?? 0;
  if (sr) others.push({ size: Math.abs(sr), text: sr < 0 ? `A sold strike sits on the wrong side of support or resistance (${sr}).` : `Sold strikes sit beyond support or resistance (+${sr}).` });
  const largest = others.sort((a, b) => b.size - a.size)[0];
  return [first, row.signals?.reason ?? NO_SIGNAL_TEXT, largest && largest.size >= 1 ? largest.text : "No other part moves the score by a full point."];
}
