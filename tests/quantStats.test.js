import test from "node:test";
import assert from "node:assert/strict";
import {
  alignedLogReturns,
  marketBetaSplit,
  riskSplitVerdict,
  BETA_WINDOW,
} from "../shared/quantStats.js";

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
