import test from "node:test";
import assert from "node:assert/strict";
import { impliedPutSkew, putPricingVerdict, returnShape, shapeVerdict } from "../shared/quantStats.js";

// Bars from a list of daily log returns, starting at 100.
const barsFrom = (returns) => {
  let close = 100;
  const out = [{ date: "2025-01-01", close }];
  returns.forEach((r, i) => {
    close *= Math.exp(r);
    out.push({ date: new Date(Date.parse("2025-01-01") + (i + 1) * 86400000).toISOString().slice(0, 10), close });
  });
  return out;
};
// Symmetric two-point returns: skew 0, kurtosis 1 (no tails at all).
const flat = Array.from({ length: 200 }, (_, i) => (i % 2 ? 0.01 : -0.01));

test("skew and kurtosis use mean(z³) and mean(z⁴): symmetric two-point returns give 0 and 1", () => {
  const s = returnShape(barsFrom(flat));
  assert.equal(s.available, true);
  assert.equal(s.observations, 200);
  assert.ok(Math.abs(s.skew) < 1e-9);
  assert.ok(Math.abs(s.kurtosis - 1) < 1e-9);
  assert.ok(Math.abs(s.skewSE - Math.sqrt(6 / 200)) < 1e-12);
  assert.equal(s.bins.reduce((t, b) => t + b.count, 0), 200);
  assert.ok(Math.abs(s.bins.reduce((t, b) => t + b.normal, 0) - 200) < 1e-6);
  assert.equal(s.verdict.kind, "normal");
});

test("a few large drops make a heavy downside tail; matching jumps up make fat tails both ways", () => {
  const crashes = flat.map((r, i) => (i % 50 === 25 ? -0.12 : r));
  const down = returnShape(barsFrom(crashes));
  assert.ok(down.skew < -1, `skew ${down.skew}`);
  assert.ok(down.kurtosis > 6);
  assert.equal(down.downTailDays, 4);
  assert.equal(down.upTailDays, 0);
  assert.ok(Math.abs(down.worstDay.r + 0.12) < 1e-12);
  assert.equal(down.verdict.kind, "down");

  const both = flat.map((r, i) => (i % 50 === 25 ? -0.12 : i % 50 === 10 ? 0.12 : r));
  const fat = returnShape(barsFrom(both));
  assert.ok(Math.abs(fat.skew) < 0.2);
  assert.equal(fat.verdict.kind, "fat");

  const jumps = returnShape(barsFrom(flat.map((r, i) => (i % 50 === 25 ? 0.12 : r))));
  assert.equal(jumps.verdict.kind, "up");
  assert.match(jumps.verdict.text, /Tails are fat as well/);
});

test("too little history is reported, not guessed", () => {
  const s = returnShape(barsFrom(flat.slice(0, 30)));
  assert.equal(s.available, false);
  assert.match(s.reason, /at least 60/);
  assert.equal(shapeVerdict(s), null);
  assert.equal(returnShape(barsFrom(Array(100).fill(0))).available, false);
});

test("implied put skew: 90% put IV minus at-the-money IV at the expiry nearest 30 days", () => {
  const c = (expiration, optionType, strike, impliedVolatility) => ({ expiration, optionType, strike, impliedVolatility });
  const chain = [
    c("2026-12-18", "put", 90, 0.5), // 7 days: allowed but farther from 30
    c("2027-01-15", "put", 90, 0.34),
    c("2027-01-15", "put", 100, 0.28),
    c("2027-01-15", "call", 100, 0.26),
    c("2027-01-15", "call", 110, 0.24),
    c("2027-06-18", "put", 90, 0.3), // past 120 days
  ];
  const k = impliedPutSkew(chain, 100, "2026-12-11");
  assert.equal(k.expiry, "2027-01-15");
  assert.equal(k.days, 35);
  assert.equal(k.otmStrike, 90);
  assert.ok(Math.abs(k.atmIv - 0.27) < 1e-12);
  assert.ok(Math.abs(k.skew - 0.07) < 1e-12);
  assert.equal(impliedPutSkew(chain.filter((x) => x.strike !== 90), 100, "2026-12-11"), null, "no put near 90%");
  assert.equal(impliedPutSkew(chain, 0, "2026-12-11"), null);

  const down = { available: true, skew: -1, verdict: { kind: "down" } },
    normal = { available: true, skew: 0, verdict: { kind: "normal" } };
  assert.equal(putPricingVerdict(down, { skew: 0.01 }).kind, "cheap");
  assert.equal(putPricingVerdict(normal, { skew: 0.1 }).kind, "rich");
  assert.equal(putPricingVerdict(normal, { skew: 0.05 }).kind, "fair");
  assert.equal(putPricingVerdict(down, null), null);
});

test("a benchmark can be cut to the stock's last day with until", () => {
  const bars = barsFrom(flat);
  const all = returnShape(bars),
    cut = returnShape(bars, { until: bars[150].date });
  assert.equal(all.to, bars.at(-1).date);
  assert.equal(cut.to, bars[150].date);
  assert.equal(cut.observations, 150);
});

test("every tail and put pricing verdict has a Chinese label and text", () => {
  const kinds = new Set();
  const check = (v) => {
    assert.ok(v.labelZh && v.textZh, `${v.kind} has Chinese text`);
    kinds.add(v.kind);
  };
  const base = { available: true, skewSE: 0.1, expectedTailDays: 0.3, downTailDays: 0, upTailDays: 0 };
  check(shapeVerdict({ ...base, skew: -1, kurtosis: 4 }));
  check(shapeVerdict({ ...base, skew: 1, kurtosis: 8 }));
  check(shapeVerdict({ ...base, skew: 0, kurtosis: 8 }));
  check(shapeVerdict({ ...base, skew: 0, kurtosis: 3 }));
  const down = { available: true, skew: -1, verdict: { kind: "down" } },
    calm = { available: true, skew: 0, verdict: { kind: "normal" } };
  check(putPricingVerdict(down, { skew: 0.01 }));
  check(putPricingVerdict(calm, { skew: 0.1 }));
  check(putPricingVerdict(calm, { skew: 0.05 }));
  assert.deepEqual([...kinds].sort(), ["cheap", "down", "fair", "fat", "normal", "rich", "up"]);
});

test("each bin counts its days by month, adding up to the bin's total", () => {
  const rs = Array.from({ length: 200 }, (_, i) => Math.sin(i * 1.7) * 0.02);
  const s = returnShape(barsFrom(rs));
  for (const b of s.bins) assert.equal(Object.values(b.months).reduce((a, c) => a + c, 0), b.count);
  assert.equal(s.bins.reduce((a, b) => a + b.count, 0), s.observations);
  assert.ok(Object.keys(s.bins.find((b) => b.count).months)[0].match(/^\d{4}-\d{2}$/));
});
