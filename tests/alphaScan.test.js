import test from "node:test";
import assert from "node:assert/strict";
import { BENCHMARK, HISTORY_SYMBOLS, SCAN_LIMITS, SECTOR_ETFS, UNIVERSE_COLUMNS, buildDataset, buildScans, percentileRank, sectorOf, universeRow, weekKey, worstFall } from "../shared/alphaScan.js";
import { createEngine } from "../shared/alphaBooks.js";

const NOW = Date.parse("2026-12-18T21:00:00Z");
const SECTORS = [
  ["Electronic Technology", "Semiconductors"], ["Technology Services", "Packaged Software"], ["Finance", "Major Banks"], ["Finance", "Real Estate Investment Trusts"], ["Health Technology", "Biotechnology"],
  ["Retail Trade", "Specialty Stores"], ["Consumer Non-Durables", "Beverages"], ["Energy Minerals", "Integrated Oil"], ["Producer Manufacturing", "Industrial Machinery"], ["Process Industries", "Chemicals"],
  ["Utilities", "Electric Utilities"], ["Communications", "Wireless"],
];
// One universe row as the screener sends it: an array in UNIVERSE_COLUMNS order.
const raw = (fields) => UNIVERSE_COLUMNS.map(([, key]) => fields[key] ?? null);
function stock(k, extra = {}) {
  const [sector, industry] = SECTORS[k % SECTORS.length];
  return {
    symbol: `S${String(k).padStart(3, "0")}`, name: `Stock ${k}`, price: 50 + (k % 40), cap: 5e9 + k * 1e9, sector, industry, specs: ["common"], beta1y: 0.4 + (k % 14) * 0.1, avgVolume: 3e6,
    perf1m: (k % 9) - 4, perf3m: (k % 21) - 8, perf6m: (k % 33) - 10, perf1y: (k % 50) - 15, perfAll: 120, volatility: 1.5 + (k % 10) * 0.4, pe: 12 + (k % 30), ps: 2 + (k % 9),
    epsGrowth: (k % 40) - 5, revGrowth: (k % 35) - 3, roic: (k % 28) + 2, netMargin: (k % 25) - 2, fcfMargin: (k % 22) - 1, high52: 60 + (k % 40) * 1.1, high6m: 58 + (k % 40), sma50: 49 + (k % 40), sma200: 46 + (k % 40),
    recommendation: 1 + (k % 5) * 0.4, target: (50 + (k % 40)) * (1 + ((k % 13) - 3) / 40), dividendYield: k % 3 ? (k % 5) * 0.6 : null, nextEarnings: NOW / 1000 + 20 * 86400, listedAt: NOW / 1000 - 4000 * 86400,
    ...extra,
  };
}
const universe = (n, special = []) => [...Array.from({ length: n }, (_, k) => stock(k)), ...special].map((f) => universeRow(raw(f)));

test("a screener row becomes a universe row, and rows without a price or size are left out", () => {
  const row = universeRow(raw(stock(3, { symbol: " abc " })));
  assert.equal(row.symbol, "ABC");
  assert.equal(row.price, 53);
  assert.deepEqual(row.specs, ["common"]);
  assert.equal(universeRow(raw(stock(1, { price: 0 }))), null);
  assert.equal(universeRow(raw(stock(1, { cap: null }))), null);
  assert.equal(universeRow(raw(stock(1, { symbol: "" }))), null);
  assert.equal(universeRow(raw(stock(1, { pe: Number.NaN }))).pe, null);
  assert.equal(new Set(UNIVERSE_COLUMNS.map(([column]) => column)).size, UNIVERSE_COLUMNS.length);
});

test("the screener's sectors map onto the eleven that have a sector ETF", () => {
  const of = (sector, industry, symbol = "X") => sectorOf({ symbol, sector, industry });
  assert.equal(of("Electronic Technology", "Semiconductors"), "Technology");
  assert.equal(of("Electronic Technology", "Aerospace & Defense"), "Industrials");
  assert.equal(of("Finance", "Real Estate Investment Trusts"), "Real Estate");
  assert.equal(of("Finance", "Major Banks"), "Financials");
  assert.equal(of("Retail Trade", "Food Retail"), "Staples");
  assert.equal(of("Retail Trade", "Internet Retail"), "Discretionary");
  assert.equal(of("Consumer Non-Durables", "Apparel/Footwear"), "Discretionary");
  assert.equal(of("Industrial Services", "Oilfield Services/Equipment"), "Energy");
  assert.equal(of("Technology Services", "Internet Software/Services", "GOOGL"), "Communication"); // by ticker
  assert.equal(of("Retail Trade", "Specialty Stores", "COST"), "Staples");
  for (const [sector, industry] of SECTORS) assert.ok(SECTOR_ETFS[of(sector, industry)], `${sector} has no ETF`);
  assert.equal(HISTORY_SYMBOLS[0], BENCHMARK);
  assert.equal(HISTORY_SYMBOLS.length, 12);
});

test("percentile rank runs from 0 to 1, puts a missing value in the middle and can be turned round", () => {
  const list = [{ v: 1 }, { v: 2 }, { v: 3 }, { v: null }];
  const rank = percentileRank(list, (x) => x.v);
  assert.deepEqual(list.map(rank), [0, 0.5, 1, 0.5]);
  assert.deepEqual(list.map(percentileRank(list, (x) => x.v, { higher: false })), [1, 0.5, 0, 0.5]);
});

test("the three scans draw from the liquid universe, each by its own rule", () => {
  const blowOff = stock(900, { symbol: "BOOM", perf3m: 80, perf6m: 160, perf1y: 210, sma200: 30, price: 80, high6m: 90, high52: 90, netMargin: -20, roic: -10, beta1y: 2.2, volatility: 7 });
  const fresh = stock(901, { symbol: "NEWCO", listedAt: NOW / 1000 - 200 * 86400, perfAll: 70, sma200: null, beta1y: 1.8 });
  const thin = stock(902, { symbol: "THIN", avgVolume: 1000 });
  const small = stock(903, { symbol: "SMALL", cap: 5e8 });
  const preferred = stock(904, { symbol: "PREF", specs: ["preferred"] });
  const scans = buildScans(universe(400, [blowOff, fresh, thin, small, preferred]), { now: NOW });
  assert.equal(scans.counts.universe, 403); // SMALL and PREF are not in it
  assert.equal(scans.counts.liquid, 402); // THIN trades too little
  const by = new Map(scans.rows.map((r) => [r.symbol, r]));
  assert.ok(!by.has("THIN") && !by.has("SMALL") && !by.has("PREF"));

  const growth = scans.rows.filter((r) => r.books.includes("g")),
    bear = scans.rows.filter((r) => r.books.includes("b")),
    short = scans.rows.filter((r) => r.books.includes("s"));
  assert.equal(growth.length, SCAN_LIMITS.growth);
  assert.equal(bear.length, SCAN_LIMITS.bear);
  // Every sector can be held from the growth list, and none crowds it.
  const perSector = {};
  for (const r of growth) perSector[r.sectorName] = (perSector[r.sectorName] ?? 0) + 1;
  assert.ok(Object.keys(perSector).length >= 9);
  for (const n of Object.values(perSector)) assert.ok(n >= SCAN_LIMITS.growthPerSector[0] && n <= SCAN_LIMITS.growthPerSector[1], String(n));
  assert.ok(bear.every((r) => r.beta1y < SCAN_LIMITS.bearMaxBeta));
  // Blow-offs: a far run still above its average, and a young listing above its debut.
  assert.ok(by.get("BOOM").books.includes("s") && by.get("BOOM").blowOff);
  assert.ok(by.get("NEWCO").books.includes("s") && by.get("NEWCO").fresh);
  assert.ok(short.every((r) => r.blowOff));
  assert.ok(short.length <= SCAN_LIMITS.short);
  assert.ok(scans.breadth.above200 > 0 && scans.breadth.above200 <= 1);
  for (const r of scans.rows) for (const key of ["scanGrowth", "scanBear", "scanShort"]) assert.ok(r[key] >= 0 && r[key] <= 100);
});

test("what the user holds stays a candidate, and what the desk follows joins the growth list", () => {
  const rows = () => universe(300);
  const plain = buildScans(rows(), { now: NOW });
  const left = plain.rows.map((r) => r.symbol);
  const outsider = Array.from({ length: 300 }, (_, k) => `S${String(k).padStart(3, "0")}`).find((s) => !left.includes(s));
  assert.ok(outsider, "the fixture needs a stock no scan picks");
  const kept = buildScans(rows(), { now: NOW, keep: { bear: [outsider, "GONE"] }, follow: [] });
  const row = kept.rows.find((r) => r.symbol === outsider);
  assert.equal(row.books, "b");
  assert.equal(row.kept, true);
  assert.deepEqual(kept.dropped, ["GONE"]); // no longer in the universe at all
  const followed = buildScans(rows(), { now: NOW, follow: [outsider, "NOPE"] });
  assert.ok(followed.rows.find((r) => r.symbol === outsider).books.includes("g"));
  assert.equal(followed.counts.growth, plain.counts.growth + 1);
});

// Daily bars: `weeks` weeks of five sessions ending on Friday 2026-12-18, compounding `weekly(week)` each week.
function bars(weeks, weekly, start = 100) {
  const out = [];
  let close = start;
  const end = Date.parse("2026-12-18T12:00:00Z");
  for (let w = weeks - 1; w >= 0; w -= 1) {
    close *= 1 + weekly(weeks - 1 - w);
    for (let d = 4; d >= 0; d -= 1) out.push({ date: new Date(end - (w * 7 + d) * 86400e3).toISOString().slice(0, 10), close });
  }
  return out;
}

test("the data set holds weekly returns in basis points, and pads a young listing with its sector ETF", () => {
  const scans = buildScans(universe(300), { now: NOW });
  const [old, young, tiny] = scans.rows;
  const history = Object.fromEntries(HISTORY_SYMBOLS.map((s, k) => [s, bars(262, (w) => (w % 2 ? 0.01 : -0.004) + k * 0.0001)]));
  history[old.symbol] = bars(262, () => 0.005);
  history[young.symbol] = bars(40, () => 0.02);
  history[tiny.symbol] = bars(10, () => 0.01);
  const data = buildDataset({ scans: { ...scans, rows: [old, young, tiny] }, bars: history });
  assert.equal(data.asOf, "2026-12-18");
  assert.equal(data.weeks.length, 261);
  assert.equal(data.weeks.at(-1), "2026-12-18");
  assert.deepEqual(data.skipped, [tiny.symbol]); // under 21 weeks of history
  assert.equal(data.stocks.length, 2);
  const first = data.stocks.find((s) => s.s === old.symbol),
    second = data.stocks.find((s) => s.s === young.symbol);
  assert.equal(first.real, 261);
  assert.ok(first.w.every((v) => v === 50)); // +0.5% a week
  assert.equal(second.real, 39);
  assert.ok(second.w.slice(-39).every((v) => v === 200));
  const etf = SECTOR_ETFS[young.sectorName],
    k = HISTORY_SYMBOLS.indexOf(etf);
  assert.deepEqual(second.w.slice(0, 4), [0, 1, 2, 3].map((w) => Math.round(((w % 2 ? -0.004 : 0.01) + k * 0.0001) * 1e4))); // the ETF's weeks
  assert.equal(first.g, old.sectorName);
  assert.equal(first.books, old.books);
  assert.equal(first.pe, old.pe);
  assert.ok(first.beta != null && first.r6 > 0);
  assert.equal(data.spy.w.length, 261);
  assert.equal(data.funnel.candidates, 2);
  assert.ok("spyVs200" in data.regime && "above200" in data.regime);
  assert.throws(() => buildDataset({ scans, bars: {} }), /benchmark/);
  // What the engine needs is all there.
  const engine = createEngine(data);
  assert.equal(engine.N, 2);
  assert.ok(engine.evaluate(first.books.includes("g") ? "growth" : first.books.includes("b") ? "bear" : "short", [0]));
});

test("weeks run Monday to Sunday and the worst fall is measured from the running peak", () => {
  assert.equal(weekKey("2026-12-18"), "2026-12-14"); // a Friday
  assert.equal(weekKey("2026-12-14"), "2026-12-14");
  assert.equal(weekKey("2026-12-20"), "2026-12-14"); // Sunday
  assert.equal(weekKey("2026-12-21"), "2026-12-21");
  assert.equal(worstFall([{ close: 10 }, { close: 12 }, { close: 9 }, { close: 11 }, { close: 6 }]), -0.5);
});
