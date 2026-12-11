import test from "node:test";
import assert from "node:assert/strict";
import {
  alignedLogReturns,
  marketBetaSplit,
  riskSplitVerdict,
  BETA_WINDOW,
  concentration,
} from "../shared/quantStats.js";
import { distribution } from "../shared/optionDistribution.js";

// Deterministic pseudo-random numbers in [-0.5, 0.5).
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32 - 0.5;
  };
}
const day = (i) => new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10);
// Builds price bars from daily log returns.
function bars(returns, start = 100) {
  let close = start;
  return [{ date: day(0), close }, ...returns.map((r, i) => ({ date: day(i + 1), close: (close *= Math.exp(r)) }))];
}

test("a stock that is exactly 1.5 times the market has beta 1.5 and no specific risk", () => {
  const next = rng(1),
    m = Array.from({ length: 300 }, () => next() * 0.03);
  const split = marketBetaSplit(bars(m.map((r) => 0.0001 + 1.5 * r)), bars(m, 500));
  assert.equal(split.available, true);
  assert.equal(split.observations, BETA_WINDOW);
  assert.ok(Math.abs(split.beta - 1.5) < 1e-9);
  assert.ok(Math.abs(split.marketShare - 1) < 1e-9);
  assert.ok(split.specificVol < 1e-6);
  assert.equal(split.verdict.kind, "index");
});

test("beta, R² and the variance split match a direct calculation", () => {
  const next = rng(7),
    m = Array.from({ length: 400 }, () => next() * 0.02),
    s = Array.from({ length: 400 }, () => next() * 0.04);
  const split = marketBetaSplit(bars(m.map((r, i) => 0.8 * r + s[i])), bars(m, 400));
  // Independent calculation over the same last 252 returns.
  const x = m.slice(-252),
    y = m.map((r, i) => 0.8 * r + s[i]).slice(-252),
    mean = (a) => a.reduce((t, v) => t + v, 0) / a.length,
    mx = mean(x),
    my = mean(y),
    cov = x.reduce((t, v, i) => t + (v - mx) * (y[i] - my), 0),
    vx = x.reduce((t, v) => t + (v - mx) ** 2, 0),
    vy = y.reduce((t, v) => t + (v - my) ** 2, 0);
  assert.ok(Math.abs(split.beta - cov / vx) < 1e-9);
  assert.ok(Math.abs(split.marketShare - cov ** 2 / (vx * vy)) < 1e-9);
  assert.ok(Math.abs(split.marketShare + split.specificShare - 1) < 1e-12);
  // Total variance is the market part plus the specific part.
  assert.ok(Math.abs(split.totalVol ** 2 - (split.marketVol ** 2 + split.specificVol ** 2)) < 1e-12);
  assert.ok(Math.abs(split.totalVol - Math.sqrt((vy / 251) * 252)) < 1e-12);
  // Specific noise is twice the market's swing, so most of the risk is the stock's own.
  assert.equal(split.verdict.kind, "stock");
  assert.ok(split.betaStdErr > 0 && split.betaStdErr < 0.3);
  assert.equal(split.latest.date, day(400));
});

test("returns pair only dates both series have, and stop at the stock's last bar", () => {
  const stock = [
    { date: "2025-01-02", close: 10 },
    { date: "2025-01-03", close: 11 },
    { date: "2025-01-06", close: 12 },
    { date: "2025-01-07", close: 12.5 },
  ];
  const market = [
    { date: "2025-01-02", close: 100 },
    // 2025-01-03 missing on the market side
    { date: "2025-01-06", close: 102 },
    { date: "2025-01-07", close: 101 },
    { date: "2025-01-08", close: 99 },
  ];
  const r = alignedLogReturns(stock, market);
  assert.deepEqual(
    r.map((p) => p.date),
    ["2025-01-06", "2025-01-07"],
  );
  assert.ok(Math.abs(r[0].stock - Math.log(12 / 10)) < 1e-12);
  assert.ok(Math.abs(r[0].market - Math.log(102 / 100)) < 1e-12);
});

test("too little shared history is reported, not guessed", () => {
  const next = rng(3),
    m = Array.from({ length: 30 }, () => next() * 0.02);
  const split = marketBetaSplit(bars(m), bars(m));
  assert.equal(split.available, false);
  assert.equal(split.observations, 30);
  assert.match(split.reason, /at least 60/);
});

test("verdict thresholds: 0.6 and above is index, 0.3 and below is stock", () => {
  assert.equal(riskSplitVerdict(0.6).kind, "index");
  assert.equal(riskSplitVerdict(0.59).kind, "mixed");
  assert.equal(riskSplitVerdict(0.31).kind, "mixed");
  assert.equal(riskSplitVerdict(0.3).kind, "stock");
  assert.equal(riskSplitVerdict(NaN), null);
});

test("concentration: evenly spread is 0, all in one place is 100", () => {
  const even = concentration([1, 2, 3, 4].map((key) => ({ key, value: 250 })));
  assert.equal(even.score, 0);
  assert.ok(Math.abs(even.entropy - 2) < 1e-12);
  assert.ok(Math.abs(even.effectiveCount - 4) < 1e-9);
  assert.ok(Math.abs(even.gini - 0.75) < 1e-12);
  const one = concentration([{ key: 100, value: 900 }, { key: 105, value: 0 }]);
  assert.equal(one.score, 100);
  assert.equal(one.count, 1);
  assert.equal(one.gini, 0);
  assert.equal(concentration([{ key: 1, value: 0 }]), null);
});

test("concentration matches the entropy and Gini formulas on uneven weights", () => {
  const c = concentration([
    { key: "a", value: 50 },
    { key: "b", value: 25 },
    { key: "c", value: 25 },
  ]);
  // H = 0.5·1 + 2·0.25·2 = 1.5 bits; log2 3 = 1.585
  assert.ok(Math.abs(c.entropy - 1.5) < 1e-12);
  assert.equal(c.score, Math.round(100 * (1 - 1.5 / Math.log2(3))));
  assert.ok(Math.abs(c.effectiveCount - 2 ** 1.5) < 1e-9);
  assert.ok(Math.abs(c.gini - (1 - (0.25 + 0.0625 + 0.0625))) < 1e-12);
  assert.deepEqual(c.top.map((t) => t.key), ["a", "b", "c"]);
  assert.equal(c.topShare, 1);
});

test("option distribution reports concentration over individual strikes, calls and puts together", () => {
  const contract = (strike, optionType, openInterest) => ({
    optionType,
    strike,
    expiration: "2027-01-15",
    openInterest,
    contractSymbol: `${strike}${optionType}`,
  });
  const model = distribution(
    [contract(100, "call", 300), contract(100, "put", 300), contract(110, "call", 200), contract(120, "put", 200)],
    "openInterest",
    { asOf: "2026-12-11", maxBars: 1 },
  );
  // All strikes are grouped into one bar, but the measure still sees three strikes: 600, 200, 200.
  assert.equal(model.bars.length, 1);
  assert.equal(model.concentration.count, 3);
  assert.equal(model.concentration.top[0].key, 100);
  assert.ok(Math.abs(model.concentration.top[0].share - 0.6) < 1e-12);
});

import { covarianceMatrix, portfolioRisk, tradeImpact, rowExposure } from "../shared/quantStats.js";

function correlatedBars(seed, n = 300) {
  const next = rng(seed),
    m = Array.from({ length: n }, () => next() * 0.02),
    a = m.map((r) => 1.2 * r + next() * 0.01),
    b = m.map((r) => -0.5 * r + next() * 0.02);
  return { SPY: bars(m, 500), AAA: bars(a, 100), BBB: bars(b, 50), m, a, b };
}

test("covariance matrix matches a direct calculation and is symmetric", () => {
  const d = correlatedBars(11);
  const mx = covarianceMatrix({ SPY: d.SPY, AAA: d.AAA, BBB: d.BBB });
  assert.equal(mx.available, true);
  assert.equal(mx.observations, 252);
  const x = d.m.slice(-252),
    y = d.a.slice(-252),
    mean = (v) => v.reduce((t, w) => t + w, 0) / v.length,
    cov = x.reduce((t, v, i) => t + (v - mean(x)) * (y[i] - mean(y)), 0) / 251 * 252;
  const i = mx.symbols.indexOf("SPY"),
    j = mx.symbols.indexOf("AAA");
  assert.ok(Math.abs(mx.cov[i][j] - cov) < 1e-12);
  assert.equal(mx.cov[i][j], mx.cov[j][i]);
  assert.ok(Math.abs(mx.corr[i][i] - 1) < 1e-12);
  assert.ok(mx.corr[i][j] > 0.8);
  assert.ok(mx.corr[i][mx.symbols.indexOf("BBB")] < 0);
});

test("a symbol with too little history is left out instead of shrinking everyone's window", () => {
  const d = correlatedBars(5);
  const mx = covarianceMatrix({ SPY: d.SPY, AAA: d.AAA, NEW: d.BBB.slice(-30) });
  assert.deepEqual(mx.symbols.sort(), ["AAA", "SPY"]);
  assert.equal(mx.excluded[0].symbol, "NEW");
  assert.equal(mx.observations, 252);
});

test("portfolio variance is xᵀΣx, contributions add to 1 and a short hedge lowers risk", () => {
  const d = correlatedBars(9);
  const mx = covarianceMatrix({ SPY: d.SPY, AAA: d.AAA, BBB: d.BBB });
  const k = (s) => mx.symbols.indexOf(s);
  const x = { AAA: 10000, BBB: 5000 };
  const r = portfolioRisk(x, mx);
  const direct =
    10000 ** 2 * mx.cov[k("AAA")][k("AAA")] +
    5000 ** 2 * mx.cov[k("BBB")][k("BBB")] +
    2 * 10000 * 5000 * mx.cov[k("AAA")][k("BBB")];
  assert.ok(Math.abs(r.variance - direct) < 1e-6);
  assert.ok(Math.abs(r.dailyVol - Math.sqrt(direct / 252)) < 1e-9);
  assert.ok(Math.abs(r.contributions.reduce((t, c) => t + c.share, 0) - 1) < 1e-12);
  assert.ok(r.marketShare > 0 && r.marketShare <= 1);
  const hedge = tradeImpact(x, { SPY: -10000 }, mx);
  assert.ok(hedge.change < 0);
  assert.deepEqual(tradeImpact(x, { ZZZ: 100 }, mx).missing, ["ZZZ"]);
});

test("a Builder row's exposure is shares plus option deltas, times spot; Polymarket legs are counted, not converted", () => {
  const stock = rowExposure({ symbol: "AAPL", spot: 200, shares: 100, legs: [] });
  assert.deepEqual(stock.exposures, { AAPL: 20000 });
  // A protective put lowers the exposure; a deep in-the-money put takes off nearly all of it.
  const hedged = rowExposure({
    symbol: "AAPL", spot: 200, shares: 100, asOf: "2026-12-11", expiry: "2027-01-15",
    legs: [{ type: "put", strike: 300, quantity: 1, iv: 0.3 }],
  });
  assert.ok(hedged.deltaShares < 5 && hedged.deltaShares > -1);
  // An expired leg adds nothing.
  const expired = rowExposure({ symbol: "AAPL", spot: 200, shares: 0, asOf: "2026-12-11", legs: [{ type: "put", strike: 210, quantity: 1, expiry: "2026-12-01", iv: 0.3 }] });
  assert.equal(expired.deltaShares, 0);
  assert.equal(rowExposure({ symbol: "SPY", spot: 600, shares: 0, legs: [], binary: { quantity: 5 } }).binaryLegs, 1);
});
