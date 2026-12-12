// Quant engine item 5: sigmoid and cross-entropy (calibration). Pure functions only, shared by the server and
// the browser. Roadmap: docs/topology/06-quant-engine/ROADMAP.md
//
// Step 1 is recording: every scored Builder row is kept as a small outcome entry (score, its parts and the
// position), and once its expiry has passed the stock's close on that day gives the row's real P&L. Snapshots
// are pruned after 30 days; the entries are not. Step 2 maps the score to a probability with a logistic
// regression fitted on resolved entries, and cross-entropy says how good that probability is.
import { payoff, DAY } from "./builderEngine.js";

export const OUTCOME_LABELS = ["profit", "beatStock", "withinTolerance"];
// A holiday on the expiry day: the last close at most this many calendar days before it stands in.
export const EXPIRY_CLOSE_SLACK_DAYS = 4;
export const CALIBRATION_MIN_RESOLVED = 100; // fewer resolved entries than this and no fit is reported
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);

// The record kept for one scored row on one market day. Only what the score saw and what the payoff needs.
// A row whose quotes are not verified has no single score, only a range (the liquidity part is unknown); it is
// kept with the bottom of its adjusted range as the score and `scored: false`, since most option rows are like
// that and leaving them out would leave little to fit.
export function rowScore(row) {
  const overall = num(row?.overall);
  if (overall != null) return { score: overall, scored: true };
  const floor = num(row?.adjustedRange?.[0]);
  return floor == null ? null : { score: floor, scored: false };
}
// `live` says whether the scan ran during the regular session (the ledger prefers those rows for a day).
// A v2 row (shared/scoreV2.js) also keeps its loss numbers, signal points, tail tolerance, the score it would
// have without signals and its v1 score, so the two formulas can be compared against the same outcome.
const pick = (source, keys) => (source ? Object.fromEntries(keys.map((key) => [key, source[key] ?? null])) : null);
function v2Features(row) {
  if (row?.version !== "studio-v2" || !row.loss) return {};
  const risk = num(row.riskAdjustment?.total) ?? 0;
  const bare = (base) => Math.max(0, Math.min(100, Math.round(base + (num(row.catalystImpact) ?? 0) + risk)));
  const old = row.v1 ? (num(row.v1.overall) ?? num(row.v1.adjustedRange?.[0])) : null;
  return {
    quoteBasis: row.quoteBasis ?? null,
    loss: {
      ...pick(row.loss, ["badCase", "extremeCase", "tailAverage", "chanceOfMaxLoss", "chanceOfLoss", "expectedGain", "expectedPnl"]),
      basis: pick(row.loss.basis, ["days", "windows", "shape", "volatility", "volatilitySource", "leftScale", "badPrice", "extremePrice"]),
    },
    signals: pick(row.signals, ["points", "exposure", "lean", "direction", "confidence"]),
    tolerance: pick(row.tolerance, ["pct", "suggested", "custom", "rulesOnly"]),
    // The AI risk assessment's line in the tail tolerance (null without a fresh one), so it can be checked later.
    aiRisk: row.tolerance?.ai
      ? {
          points: num(row.tolerance.ai.points),
          tailRisk: num(row.tolerance.ai.tailRisk),
          ids: (row.tolerance.ai.assessments ?? []).map((a) => a.id),
          platforms: (row.tolerance.ai.assessments ?? []).map((a) => a.platform),
        }
      : null,
    scoreWithoutSignals: num(row.baseScore) != null ? bare(row.baseScore) : num(row.scoreRange?.[0]) != null ? bare(row.scoreRange[0]) : null,
    v1: row.v1 && old != null ? { score: old, scored: num(row.v1.overall) != null, baseScore: num(row.v1.baseScore), parts: row.v1.parts ?? null, catalystImpact: num(row.v1.catalystImpact) } : null,
  };
}
export function outcomeEntry(row, { owner, day, capturedAt, live = null }) {
  const s = rowScore(row);
  if (!row?.id || !row.symbol || !row.expiry || !s || !(row.spot > 0)) return null;
  return {
    owner: String(owner),
    rowKey: String(row.id),
    day,
    capturedAt,
    symbol: row.symbol,
    template: row.template ?? null,
    expiry: String(row.expiry).slice(0, 10),
    score: s.score,
    features: {
      scored: s.scored,
      scoreRange: Array.isArray(row.adjustedRange) ? row.adjustedRange.map(num) : null,
      baseScore: num(row.baseScore),
      parts: row.parts ?? null,
      catalystImpact: num(row.catalystImpact),
      riskAdjustment: num(row.riskAdjustment?.total),
      calendar: row.riskAdjustment?.calendar
        ? {
            points: num(row.riskAdjustment.calendar.points),
            status: row.riskAdjustment.calendar.status ?? null,
            net: num(row.riskAdjustment.calendar.net),
            ids: row.riskAdjustment.calendar.assessmentIds ?? [],
            events: (row.riskAdjustment.calendar.events ?? []).length,
          }
        : null,
      dte: num(row.dte),
      iv: num(row.iv),
      hv: num(row.hv),
      ivRank: num(row.ivRank),
      delta: num(row.delta),
      liquidity: num(row.liquidity),
      evPerBp: num(row.evPerBp),
      annRetPct: num(row.annRetPct),
      earnings: row.earnings ?? null,
      version: row.version ?? null,
      live: live == null ? null : Boolean(live),
      ...v2Features(row),
    },
    position: {
      spot: row.spot,
      shares: num(row.shares) ?? 0,
      lots: num(row.lots) ?? 1,
      fees: num(row.fees) ?? 0,
      netDebit: num(row.netDebit) ?? 0,
      capital: num(row.capital),
      maxLoss: num(row.maxLoss),
      expiry: String(row.expiry).slice(0, 10),
      legs: (row.legs ?? []).map((l) => ({
        type: l.type,
        strike: l.strike,
        quantity: l.quantity,
        price: l.price,
        iv: l.iv ?? null,
        ...(l.expiry ? { expiry: l.expiry } : {}),
      })),
      binary: row.binary ?? null,
    },
  };
}

// The close on the expiry day (or the last close shortly before it, for a holiday), once a bar on or after the
// expiry exists. Returns null while the outcome is not known yet.
export function expiryClose(bars = [], expiry) {
  const clean = bars
    .filter((b) => b?.date && b.close > 0)
    .map((b) => ({ date: String(b.date).slice(0, 10), close: b.close }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (!clean.length || clean.at(-1).date < expiry) return null;
  const before = clean.filter((b) => b.date <= expiry).at(-1);
  if (!before || (Date.parse(expiry) - Date.parse(before.date)) / DAY > EXPIRY_CLOSE_SLACK_DAYS) return null;
  return before;
}

// The real result of an entry at its expiry: the position's P&L at the expiry close, what holding the same
// number of shares alone would have made, and the lowest close on the way (how far the stock fell).
export function resolveOutcome(entry, bars = []) {
  const p = entry?.position;
  if (!p) return null;
  const close = expiryClose(bars, p.expiry);
  if (!close) return null;
  const from = String(entry.day).slice(0, 10);
  const path = bars.filter((b) => {
    const d = String(b.date).slice(0, 10);
    return b.close > 0 && d > from && d <= close.date;
  });
  const row = { ...p, legs: p.legs.map((l) => ({ ...l })) };
  const pnl = payoff(row, close.close, p.expiry);
  const shares = p.shares || p.lots * 100;
  const stockPnl = shares * (close.close - p.spot);
  const lowClose = Math.min(close.close, ...path.map((b) => b.close));
  return {
    closeDate: close.date,
    close: close.close,
    pnl,
    stockPnl,
    returnOnCapital: p.capital > 0 ? pnl / p.capital : null,
    stockReturn: close.close / p.spot - 1,
    lowReturn: lowClose / p.spot - 1,
  };
}

// The yes/no answers a probability can be fitted to: profit (the position made money at expiry), beatStock (it
// did better than the same shares held alone; only for rows with option legs) and withinTolerance (the loss at
// expiry stayed inside the tail tolerance the row was scored with: the hedge kept the tail as thin as asked;
// only for rows that carry a tolerance).
export function outcomeLabels(entry, outcome) {
  if (!outcome) return null;
  const hasLegs = (entry?.position?.legs?.length ?? 0) > 0 || Boolean(entry?.position?.binary);
  const tolerance = num(entry?.features?.tolerance?.pct),
    p = entry?.position;
  return {
    profit: outcome.pnl > 0 ? 1 : 0,
    beatStock: hasLegs ? (outcome.pnl >= outcome.stockPnl ? 1 : 0) : null,
    withinTolerance: tolerance > 0 && p?.spot > 0 ? (outcome.pnl >= -(tolerance / 100) * p.spot * (p.lots || 1) * 100 ? 1 : 0) : null,
  };
}

export const sigmoid = (z) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));

// Mean cross-entropy (log loss) in nats. Probabilities are clipped so one confident miss is large but finite.
export function crossEntropy(probabilities = [], labels = [], { eps = 1e-6 } = {}) {
  const pairs = probabilities.map((p, i) => [p, labels[i]]).filter(([p, y]) => Number.isFinite(p) && (y === 0 || y === 1));
  if (!pairs.length) return null;
  return (
    pairs.reduce((t, [p, y]) => {
      const q = Math.min(1 - eps, Math.max(eps, p));
      return t - (y * Math.log(q) + (1 - y) * Math.log(1 - q));
    }, 0) / pairs.length
  );
}

export function brierScore(probabilities = [], labels = []) {
  const pairs = probabilities.map((p, i) => [p, labels[i]]).filter(([p, y]) => Number.isFinite(p) && (y === 0 || y === 1));
  if (!pairs.length) return null;
  return pairs.reduce((t, [p, y]) => t + (p - y) ** 2, 0) / pairs.length;
}

// One-feature logistic regression p = σ(w·x + b), fitted by Newton's method on the mean cross-entropy. x is
// centred and scaled to unit spread inside the fit, so w is reported per unit of x. A small ridge term keeps the
// fit finite when the classes separate perfectly. Also reports the base rate's cross-entropy (a constant
// probability), so the gain from the score can be read off directly.
export function fitLogistic(xs = [], ys = [], { l2 = 1e-3, iterations = 50 } = {}) {
  const pairs = xs.map((x, i) => [Number(x), ys[i]]).filter(([x, y]) => Number.isFinite(x) && (y === 0 || y === 1));
  const n = pairs.length;
  if (n < 2) return null;
  const mx = pairs.reduce((t, [x]) => t + x, 0) / n;
  const sx = Math.sqrt(pairs.reduce((t, [x]) => t + (x - mx) ** 2, 0) / n) || 1;
  const z = pairs.map(([x]) => (x - mx) / sx),
    y = pairs.map(([, v]) => v);
  let w = 0,
    b = 0;
  for (let k = 0; k < iterations; k += 1) {
    let gw = l2 * w,
      gb = 0,
      hww = l2,
      hwb = 0,
      hbb = 0;
    for (let i = 0; i < n; i += 1) {
      const p = sigmoid(w * z[i] + b),
        r = p - y[i],
        s = p * (1 - p);
      gw += (r * z[i]) / n;
      gb += r / n;
      hww += (s * z[i] * z[i]) / n;
      hwb += (s * z[i]) / n;
      hbb += s / n;
    }
    hbb += 1e-9;
    const det = hww * hbb - hwb * hwb;
    if (!(Math.abs(det) > 1e-15)) break;
    const dw = (hbb * gw - hwb * gb) / det,
      db = (hww * gb - hwb * gw) / det;
    w -= dw;
    b -= db;
    if (Math.abs(dw) + Math.abs(db) < 1e-10) break;
  }
  const slope = w / sx,
    intercept = b - (w * mx) / sx;
  const fitted = pairs.map(([x]) => sigmoid(slope * x + intercept));
  const base = y.reduce((t, v) => t + v, 0) / n;
  return {
    n,
    slope,
    intercept,
    baseRate: base,
    crossEntropy: crossEntropy(fitted, y),
    baseCrossEntropy: crossEntropy(y.map(() => base), y),
    brier: brierScore(fitted, y),
    predict: (x) => sigmoid(slope * x + intercept),
  };
}

// Resolved entries grouped by score band: how many, how many were "yes", and the average score.
export function calibrationBins(points = [], { width = 10 } = {}) {
  const bins = new Map();
  for (const { score, label } of points) {
    if (!Number.isFinite(score) || (label !== 0 && label !== 1)) continue;
    const lo = Math.min(100 - width, Math.floor(score / width) * width);
    const bin = bins.get(lo) ?? { from: lo, to: lo + width, count: 0, yes: 0, scoreSum: 0 };
    bin.count += 1;
    bin.yes += label;
    bin.scoreSum += score;
    bins.set(lo, bin);
  }
  return [...bins.values()]
    .sort((a, b) => a.from - b.from)
    .map(({ scoreSum, ...b }) => ({ ...b, rate: b.yes / b.count, meanScore: scoreSum / b.count }));
}
