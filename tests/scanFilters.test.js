import test from "node:test";
import assert from "node:assert/strict";
import {
  BUILT_IN_SETS,
  FILTER_FIELDS,
  FILTER_GROUPS,
  chainMoneyness,
  describeCondition,
  evaluateSet,
  fieldDistribution,
  fieldSource,
  filterField,
  formatFilterValue,
  optionCoverage,
  ratioReading,
  runFilterSet,
  sanitizeFilterSet,
  scanMetrics,
  splitOpenInterest,
  volumeStats,
} from "../shared/scanFilters.js";
import { sampleFilterUniverse } from "../src/builder/scanFilterSample.js";

const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const dayOf = (i) => new Date(Date.UTC(2026, 9, 1) + i * 86400_000).toISOString().slice(0, 10);
// `n` sessions at 1,000,000 shares and a close of 100, then `last` as the latest sessions.
const bars = (n, last = []) => [...Array.from({ length: n }, () => ({ close: 100, high: 101, low: 99, volume: 1_000_000 })), ...last].map((b, i) => ({ day: dayOf(i), ...b }));

test("three sessions are compared with the 30 before them, and nothing is said on fewer than 33 bars", () => {
  assert.equal(volumeStats(bars(32)), null);
  assert.equal(volumeStats(null), null);
  const stats = volumeStats(bars(30, [{ close: 101, high: 102, low: 100, volume: 2_000_000 }, { close: 102, high: 103, low: 100.5, volume: 3_000_000 }, { close: 101, high: 104, low: 100, volume: 4_000_000 }]));
  assert.equal(stats.bars, 33);
  near(stats.volume3v30, 3); // (2 + 3 + 4) / 3 million against 1 million
  near(stats.minDay3v30, 2);
  near(stats.volume1v30, 4_000_000 / ((28 * 1_000_000 + 2_000_000 + 3_000_000) / 30));
  assert.equal(stats.volume5v30, null); // five against thirty needs 35 bars
  near(stats.move3, 0.01);
  near(stats.absMove3, 0.01);
  near(stats.range3, 0.04); // high 104, low 100, against the close of 100 before the three days
  near(stats.avgVolume30, (27 * 1_000_000 + 9_000_000) / 30);
  // The base is the 30 sessions before the 3, not the 30 that include them: an old heavy day outside it changes nothing.
  const older = bars(31, [{ close: 100, high: 101, low: 99, volume: 2_000_000 }, { close: 100, high: 101, low: 99, volume: 2_000_000 }, { close: 100, high: 101, low: 99, volume: 2_000_000 }]);
  older[0].volume = 50_000_000;
  near(volumeStats(older).volume3v30, 2);
  // A falling price keeps its sign in move3 and loses it in absMove3; bars without a high and low give no band.
  const down = volumeStats(bars(34, [{ close: 97, volume: 1_000_000 }]));
  near(down.move3, -0.03);
  near(down.absMove3, 0.03);
  assert.equal(down.range3, null);
  near(down.volume5v30, 1);
  // Bars without a close or a volume are not counted.
  assert.equal(volumeStats([...bars(32), { day: "x", close: null, volume: 5 }, { day: "y", close: 100, volume: null }]), null);
});

test("total open interest is split by the put/call ratio, whichever way round Tiger writes it", () => {
  assert.deepEqual(splitOpenInterest(3000, 0.5), { callOI: 2000, putOI: 1000 });
  assert.deepEqual(splitOpenInterest(3000, 0.5, "call/put"), { callOI: 1000, putOI: 2000 });
  assert.deepEqual(splitOpenInterest(3000, 0), { callOI: 3000, putOI: 0 });
  assert.deepEqual(splitOpenInterest(3000, null), { callOI: null, putOI: null });
  // Chains settle the reading: ten clear pairs and four in five agreeing; ratios near 1 say nothing.
  const pair = (ratio, callOI, putOI) => ({ ratio, callOI, putOI });
  assert.equal(ratioReading(Array.from({ length: 9 }, () => pair(0.5, 2000, 1000))), null);
  assert.deepEqual(ratioReading(Array.from({ length: 12 }, () => pair(0.5, 2000, 1050))), { reading: "put/call", checked: 12 });
  assert.deepEqual(ratioReading(Array.from({ length: 12 }, () => pair(2, 2000, 1050))), { reading: "call/put", checked: 12 });
  assert.equal(ratioReading(Array.from({ length: 30 }, () => pair(1.01, 1000, 1000))), null);
  assert.equal(ratioReading([...Array.from({ length: 6 }, () => pair(0.5, 2000, 1000)), ...Array.from({ length: 6 }, () => pair(2, 2000, 1000))]), null);
});

test("a chain is counted into four corners by strike against the stock price", () => {
  const chain = [
    { optionType: "call", strike: 90, openInterest: 10 },
    { optionType: "call", strike: 100, openInterest: 20 }, // at the price: out of the money
    { optionType: "CALL", strike: 110, openInterest: 30 },
    { optionType: "put", strike: 90, openInterest: 40 },
    { optionType: "put", strike: 100, openInterest: 50 },
    { optionType: "put", strike: 110, openInterest: 60 },
    { optionType: "put", strike: 120, openInterest: null },
    { optionType: "future", strike: 100, openInterest: 5 },
  ];
  assert.deepEqual(chainMoneyness(chain, 100), { otmCall: 50, itmCall: 10, otmPut: 90, itmPut: 60, contracts: 6 });
  assert.equal(chainMoneyness(chain, 0), null);
  assert.equal(chainMoneyness([], 100), null);
});

const row = { symbol: "AAA", etf: false, price: 100, change: -0.02, volumeRatio: 3, amount: 5e8, marketCap: 2e10, largeFlow: 2.5e7, score: 60 };
const optionDays = (n, total = 10_000, last = total) => Array.from({ length: n }, (_, i) => ({ day: dayOf(60 + i), totalOI: i === n - 1 ? last : total, pcRatio: 1 }));
const chainDays = (n, last = {}) => Array.from({ length: n }, (_, i) => ({ day: dayOf(60 + i), otmCall: 4000, itmCall: 1000, otmPut: 3000, itmPut: 2000, expiries: 12, complete: true, ...(i === n - 1 ? last : {}) }));

test("one record joins the scan row, the bars, the option rows and the chain", () => {
  const m = scanMetrics({ row, bars: bars(40), options: optionDays(7, 10_000, 15_000), chains: chainDays(7, { otmCall: 8000, complete: false }), asOfDay: dayOf(67) });
  assert.deepEqual([m.symbol, m.price, m.change, m.absChange, m.flowShare], ["AAA", 100, -0.02, 0.02, 0.05]);
  near(m.volume3v30, 1);
  assert.deepEqual([m.optionDay, m.optionDays, m.totalOI, m.callOI, m.putOI, m.putCallOI], [dayOf(66), 7, 15_000, 7500, 7500, 1]);
  near(m.totalOIvsAvg, 1.5);
  near(m.callOIvsAvg, 1.5);
  near(m.totalOIChange, 0.5);
  near(m.oiSharesToVolume, 1.5); // 15,000 contracts × 100 shares against 1,000,000 shares a day
  near(m.callOISharesToVolume, 0.75);
  assert.deepEqual([m.chainDay, m.otmCallOI, m.itmCallOI, m.otmPutOI, m.itmPutOI, m.chainComplete, m.chainExpiries], [dayOf(66), 8000, 1000, 3000, 2000, false, 12]);
  near(m.otmCallOIvsAvg, 2);
  near(m.itmPutOIvsAvg, 1);
  near(m.otmCallShare, 8 / 9);
  near(m.otmPutShare, 0.6);
});

test("an average needs five earlier days; old option data and missing sources leave their fields out", () => {
  const few = scanMetrics({ row, options: optionDays(5, 10_000, 20_000), chains: chainDays(5), asOfDay: dayOf(65) });
  assert.equal(few.totalOIvsAvg, null); // four earlier days
  near(few.totalOIChange, 1);
  assert.equal(few.otmCallOIvsAvg, null);
  assert.equal(few.oiSharesToVolume, null); // no bars, so no average share volume
  assert.equal(few.volume3v30, undefined);
  near(scanMetrics({ row, options: optionDays(6, 10_000, 20_000), asOfDay: dayOf(66) }).totalOIvsAvg, 2);
  // The average reads the 20 days before the latest, no further back.
  const long = [...optionDays(10, 90_000), ...optionDays(21, 10_000, 30_000).map((o, i) => ({ ...o, day: dayOf(80 + i) }))];
  near(scanMetrics({ row, options: long, asOfDay: dayOf(100) }).totalOIvsAvg, 3);
  // Six calendar days after its last row a stock's option data is no longer current.
  const stale = scanMetrics({ row, options: optionDays(7), chains: chainDays(7), asOfDay: dayOf(72) });
  assert.equal(stale.totalOI, undefined);
  assert.equal(stale.otmCallOI, undefined);
  assert.equal(scanMetrics({ row, options: optionDays(7), asOfDay: dayOf(71) }).totalOI, 10_000);
  // The call/put reading turns the split round.
  const turned = scanMetrics({ row, options: [{ day: dayOf(1), totalOI: 3000, pcRatio: 0.5 }], reading: "call/put" });
  assert.deepEqual([turned.callOI, turned.putOI, turned.putCallOI], [1000, 2000, 2]);
});

test("a filter set is checked before it is stored or run", () => {
  const set = sanitizeFilterSet({ name: "  My   surge ", match: "any", extra: 1, conditions: [{ field: "volume3v30", op: "gte", value: "2.5", on: false, junk: true }, { field: "absMove3", op: "lte", value: 0.02 }] });
  assert.deepEqual(set, { name: "My surge", match: "any", conditions: [{ field: "volume3v30", op: "gte", value: 2.5, on: false }, { field: "absMove3", op: "lte", value: 0.02, on: true }] });
  assert.equal(sanitizeFilterSet({ name: "x", conditions: [{ field: "price", op: "gte", value: 1 }] }).match, "all");
  const one = { field: "price", op: "gte", value: 1 };
  assert.throws(() => sanitizeFilterSet({ name: " ", conditions: [one] }), /name/);
  assert.throws(() => sanitizeFilterSet({ name: "x".repeat(61), conditions: [one] }), /60 characters/);
  assert.throws(() => sanitizeFilterSet({ name: "x", conditions: [] }), /at least one condition/);
  assert.throws(() => sanitizeFilterSet({ name: "x", conditions: Array(13).fill(one) }), /12 conditions/);
  assert.throws(() => sanitizeFilterSet({ name: "x", conditions: [{ ...one, field: "constructor" }] }), /Unknown field/);
  assert.throws(() => sanitizeFilterSet({ name: "x", conditions: [{ ...one, op: "eq" }] }), /at least/);
  for (const value of ["", "abc", null, NaN, Infinity]) assert.throws(() => sanitizeFilterSet({ name: "x", conditions: [{ ...one, value }] }), /must be a number/);
});

const universe = [
  { symbol: "AAA", etf: false, volume3v30: 3, absMove3: 0.01, otmCallOI: 500 },
  { symbol: "BBB", etf: false, volume3v30: 2, absMove3: 0.05 },
  { symbol: "CCC", etf: false, volume3v30: 1.2, absMove3: 0.001, otmCallOI: 9000 },
  { symbol: "DDD", etf: false, absMove3: 0.0 }, // too few bars: no volume ratio
  { symbol: "EEE", etf: true, volume3v30: 5, absMove3: 0.0 },
];
const surgeFlat = { name: "s", match: "all", conditions: [{ field: "volume3v30", op: "gte", value: 2, on: true }, { field: "absMove3", op: "lte", value: 0.02, on: true }] };

test("conditions combine with every or any; a value that is not known fails its condition", () => {
  assert.deepEqual(evaluateSet(universe[0], surgeFlat), { match: true, checks: [{ field: "volume3v30", value: 3, pass: true }, { field: "absMove3", value: 0.01, pass: true }] });
  assert.equal(evaluateSet(universe[1], surgeFlat).match, false);
  assert.deepEqual(evaluateSet(universe[3], surgeFlat).checks[0], { field: "volume3v30", value: null, pass: false });
  assert.equal(evaluateSet(universe[3], { ...surgeFlat, match: "any" }).match, true);
  // A condition that is switched off is not read; a set with none switched on matches nothing.
  const off = { ...surgeFlat, conditions: surgeFlat.conditions.map((c, i) => ({ ...c, on: i === 0 })) };
  assert.equal(evaluateSet(universe[1], off).match, true);
  assert.equal(evaluateSet(universe[0], { ...surgeFlat, conditions: surgeFlat.conditions.map((c) => ({ ...c, on: false })) }).match, false);
  // The threshold itself passes, either way.
  assert.equal(evaluateSet({ volume3v30: 2, absMove3: 0.02 }, surgeFlat).match, true);
});

test("a run returns the matches strongest first with what each condition did on its own", () => {
  const run = runFilterSet(universe, surgeFlat);
  assert.deepEqual([run.pool, run.matched, run.rows.map((r) => r.symbol)], [4, 1, ["AAA"]]);
  assert.deepEqual(run.conditions, [{ field: "volume3v30", known: 3, passing: 2 }, { field: "absMove3", known: 4, passing: 3 }]);
  assert.deepEqual(runFilterSet(universe, surgeFlat, { kind: "etfs" }).rows.map((r) => r.symbol), ["EEE"]);
  assert.deepEqual(runFilterSet(universe, { ...surgeFlat, match: "any" }, { kind: "all" }).rows.map((r) => r.symbol), ["EEE", "AAA", "BBB", "CCC", "DDD"]);
  // "At most" as the first condition sorts smallest first; the limit cuts the rows, not the count.
  const flat = runFilterSet(universe, { name: "f", match: "all", conditions: [{ field: "absMove3", op: "lte", value: 0.02, on: true }] }, { limit: 2 });
  assert.deepEqual([flat.matched, flat.rows.map((r) => r.symbol)], [3, ["DDD", "CCC"]]);
  assert.equal(runFilterSet(universe, surgeFlat, { limit: 0 }).matched, 1);
  assert.deepEqual(runFilterSet([], surgeFlat), { pool: 0, matched: 0, conditions: [{ field: "volume3v30", known: 0, passing: 0 }, { field: "absMove3", known: 0, passing: 0 }], rows: [] });
});

test("the distribution and the coverage describe the market the thresholds are set against", () => {
  const records = Array.from({ length: 100 }, (_, i) => ({ symbol: `S${i}`, etf: i >= 90, volume3v30: i < 80 ? (i + 1) / 10 : null }));
  const d = fieldDistribution(records, { kind: "all" }).volume3v30;
  assert.deepEqual(d, { known: 80, p10: 0.9, p50: 4.1, p90: 7.3, p99: 8 });
  assert.equal(fieldDistribution(records, { kind: "etfs" }).volume3v30.known, 0);
  assert.equal(fieldDistribution(records).totalOI.p50, null);
  const coverage = optionCoverage([
    { symbol: "A", totalOI: 500, optionDay: "2026-12-10", optionDays: 3, totalOIvsAvg: null, otmCallOI: 100, chainDay: "2026-12-09", chainDays: 2, chainComplete: false },
    { symbol: "B", totalOI: 900, optionDay: "2026-12-10", optionDays: 7, totalOIvsAvg: 1.1, otmCallOI: 300, otmCallOIvsAvg: 1.2, chainDay: "2026-12-10", chainDays: 7 },
    { symbol: "C", totalOI: 100, optionDay: "2026-12-10", optionDays: 7, totalOIvsAvg: 1 },
    { symbol: "D" },
  ]);
  assert.deepEqual(coverage, {
    names: 4,
    options: { names: 3, day: "2026-12-10", baselineDays: 6, withAverage: 2 },
    chain: { names: 2, day: "2026-12-10", oldestDay: "2026-12-09", baselineDays: 6, withAverage: 1, incomplete: 1, smallestTotalOI: 500 },
  });
  assert.equal(optionCoverage([]).chain.smallestTotalOI, null);
});

test("every field names its window and unit, and the built-in sets are valid and cover the request", () => {
  const groups = new Set(FILTER_GROUPS.map((g) => g.id));
  assert.equal(new Set(FILTER_FIELDS.map((f) => f.id)).size, FILTER_FIELDS.length);
  for (const f of FILTER_FIELDS) {
    assert.ok(groups.has(f.group) && f.label && f.window.length > 20, f.id);
    assert.ok(["times", "percent", "contracts", "shares", "usd", "points"].includes(f.unit), f.id);
  }
  assert.equal(fieldSource("otmPutOI"), "chain");
  assert.equal(fieldSource("callOI"), "options");
  assert.equal(fieldSource("volume3v30"), "bars");
  assert.equal(filterField("nope"), null);
  assert.deepEqual(BUILT_IN_SETS.map((s) => s.id), ["volume-surge-3d", "heavy-volume-flat", "call-oi-building", "put-oi-building", "options-larger-than-stock", "moneyness-split"]);
  for (const set of BUILT_IN_SETS) {
    const clean = sanitizeFilterSet(set);
    assert.deepEqual(clean.conditions, set.conditions, set.id);
    assert.ok(set.finds && set.silent, set.id);
  }
  // The owner's three examples, as the defaults stand.
  assert.deepEqual(BUILT_IN_SETS[0].conditions, [{ field: "volume3v30", op: "gte", value: 2, on: true }]);
  assert.deepEqual(BUILT_IN_SETS[4].conditions[0], { field: "oiSharesToVolume", op: "gte", value: 10, on: true });
  assert.deepEqual(BUILT_IN_SETS[5].conditions.map((c) => c.field), ["otmCallOI", "itmCallOI", "otmPutOI", "itmPutOI"]);
  assert.equal(BUILT_IN_SETS[5].match, "any");
});

test("values and conditions are written with their units", () => {
  assert.equal(formatFilterValue(2, "times"), "2.00×");
  assert.equal(formatFilterValue(12.34, "times"), "12.3×");
  assert.equal(formatFilterValue(0.025, "percent"), "2.5%");
  assert.equal(formatFilterValue(-0.031, "percent"), "−3.1%");
  assert.equal(formatFilterValue(84_500, "contracts"), "84,500 contracts");
  assert.equal(formatFilterValue(2_400_000, "shares"), "2.4M shares");
  assert.equal(formatFilterValue(3.1e10, "usd"), "$31.0B");
  assert.equal(formatFilterValue(31.42, "usd"), "$31.42");
  assert.equal(formatFilterValue(null, "times"), "–");
  assert.equal(describeCondition({ field: "volume3v30", op: "gte", value: 2 }), "3-day volume against the 30-day average at least 2.00×");
  assert.equal(describeCondition({ field: "absMove3", op: "lte", value: 0.02 }), "Size of the 3-day price move at most 2.0%");
});

test("the demo's sample records give every built-in set something to show", () => {
  const records = sampleFilterUniverse();
  assert.equal(records.length, 14);
  for (const set of BUILT_IN_SETS) assert.ok(runFilterSet(records, set, { kind: "all" }).matched > 0, set.id);
  assert.deepEqual(runFilterSet(records, BUILT_IN_SETS[1]).rows.map((r) => r.symbol), ["TEVA", "WCN", "NSA"]);
  const coverage = optionCoverage(records);
  assert.deepEqual([coverage.options.names, coverage.chain.names, coverage.options.baselineDays], [13, 7, 7]);
});
