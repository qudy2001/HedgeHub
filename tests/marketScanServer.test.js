import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { MARKET_SCAN_PATH, createMarketScanStore, createMarketScanner, registerMarketScanRoutes } from "../server/builder/marketScan.js";

const item = (symbol, extra = {}) => ({
  symbol,
  CurPrice: 100,
  PreClosePrice: 100,
  OpenPrice: 100,
  HighPrice: 101,
  LowPrice: 99.5,
  Volume: 1_000_000,
  Amount: 100_000_000,
  MarketValue: 20e9,
  VolumeRatio: 1,
  current_ChangeRate: 0,
  Amplitude: 0.015,
  TurnoverRate: 0.01,
  Week52High: 140,
  Week52Low: 70,
  LargeInflowAmountToday: 0,
  ...extra,
});
const MONDAY_10 = Date.parse("2026-12-14T15:00:30Z"); // 10:00 New York
const at = (hour, minute = 0, day = 14) => Date.parse(`2026-12-${day}T${String(hour + 5).padStart(2, "0")}:${String(minute).padStart(2, "0")}:30Z`);

// A scanner over an in-memory store. `market` holds what the screener returns and may be changed between scans.
function setup({ status = "TRADING", history = null } = {}) {
  const store = createMarketScanStore(":memory:");
  const clock = { now: MONDAY_10 };
  const market = { core: [item("AAA"), item("SPY")], etf: [{ symbol: "SPY" }], status, calls: [], cursors: [], count: null, fail: false };
  const scanner = createMarketScanner({
    store,
    now: () => clock.now,
    sleep: async () => {},
    marketStatus: async () => market.status,
    fetchHistory: history,
    fetchPage: async ({ set, page, cursor }) => {
      market.calls.push(`${set}:${page}`);
      market.cursors.push(cursor ?? null);
      if (market.fail) throw new Error("Tiger rate limit: retry after 30 seconds");
      const all = market[set];
      return { totalPage: Math.max(Math.ceil(all.length / 2), 1), totalCount: market.count ?? all.length, cursor: `${set}-${page}`, items: all.slice(page * 2, page * 2 + 2) };
    },
  });
  return { store, clock, market, scanner };
}

test("a scan reads every page, marks ETFs, tags and scores the rows and keeps them", async () => {
  const { store, market, scanner } = setup();
  market.core = [item("AAA", { VolumeRatio: 8, current_ChangeRate: 0.001 }), item("BBB"), item("SPY", { current_ChangeRate: -0.02 }), item("CCC", { current_ChangeRate: 0.01 }), item("AAA")];
  const run = await scanner.tick();
  assert.deepEqual(market.calls, ["etf:0", "core:0", "core:1", "core:2"]);
  assert.deepEqual([run.status, run.day, run.slot, run.final, run.rows, run.total], ["ok", "2026-12-14", 10, false, 4, 5]);
  assert.equal(run.summary.marketChange, -0.02);
  assert.deepEqual(run.summary.tagCounts, { "surge-flat": 1, "holds-up": 1 });
  const rows = store.rowsOf(run.id);
  assert.deepEqual(rows.map((r) => [r.symbol, r.score, r.etf]), [["AAA", 75, false], ["CCC", 18, false], ["SPY", 6, true], ["BBB", 0, false]]);
  assert.equal(rows[0].tags[0].id, "surge-flat");
  assert.deepEqual(store.rowsOf(run.id, { kind: "stocks", taggedOnly: true }).map((r) => r.symbol), ["AAA", "CCC"]);
  assert.deepEqual(store.rowsOf(run.id, { kind: "etfs" }).map((r) => r.symbol), ["SPY"]);
  // The ETF list is a week old at most: the next scan does not fetch it again.
  market.calls.length = 0;
  await scanner.scan(null);
  assert.deepEqual(market.calls, ["core:0", "core:1", "core:2"]);
});

test("each page hands the next one its cursor, and a walk that comes back short of the list is not kept", async () => {
  const { store, market, scanner } = setup();
  market.core = [item("AAA"), item("BBB"), item("CCC"), item("DDD"), item("SPY")];
  const run = await scanner.scan();
  assert.equal(run.rows, 5);
  // ETF list: one page. Stock list: three pages, each after the first carrying the cursor of the one before.
  assert.deepEqual(market.cursors, [null, null, "core-0", "core-1"]);

  market.count = 50; // the screener says 50 names, the walk only found 5
  const short = await scanner.scan().catch((error) => error);
  assert.match(String(short?.message ?? short?.error ?? ""), /5 of 50/);
  assert.equal(store.latestRun().id, run.id);
});

test("the timer runs each hour's scan once, skips a closed market and gives up on a slot after three failures", async () => {
  const { store, clock, market, scanner } = setup();
  assert.equal((await scanner.tick()).slot, 10);
  assert.equal(await scanner.tick(), null); // already done
  clock.now = at(9, 40, 15);
  assert.equal(await scanner.tick(), null); // before 10:00
  clock.now = at(11, 0, 15);
  market.status = "MARKET_CLOSED"; // a holiday
  assert.equal(await scanner.tick(), null);
  market.status = "TRADING";
  assert.equal(await scanner.tick(), null); // the slot stays skipped
  clock.now = at(12, 0, 15);
  market.fail = true;
  for (let i = 0; i < 4; i += 1) assert.equal(await scanner.tick(), null);
  assert.deepEqual(store.slotState("2026-12-15T12"), { done: false, attempts: 3 });
  assert.equal(store.lastRunOfAnyKind().error, "Tiger rate limit: retry after 30 seconds");
  market.fail = false;
  clock.now = at(13, 0, 15);
  assert.equal((await scanner.tick()).slot, 13);
  clock.now = at(12, 0, 12); // Saturday
  assert.equal(await scanner.tick(), null);
});

test("the closing scan fixes the day's bars; an hour's own volume needs the scan of the hour before", async () => {
  const { store, clock, market, scanner } = setup();
  await scanner.tick(); // 10:00, counts from the open
  assert.equal(store.rowsOf(store.latestRun().id).find((r) => r.symbol === "AAA").hourVolume, 1_000_000);
  clock.now = at(11);
  market.core = [item("AAA", { Volume: 1_600_000 }), item("SPY", { Volume: 900_000 })];
  await scanner.tick();
  const eleven = store.rowsOf(store.latestRun().id);
  assert.equal(eleven.find((r) => r.symbol === "AAA").hourVolume, 600_000);
  assert.equal(eleven.find((r) => r.symbol === "SPY").hourVolume, null); // cumulative volume cannot fall
  clock.now = at(13); // 12:00 was missed
  market.core = [item("AAA", { Volume: 2_500_000 }), item("SPY", { Volume: 2_000_000 })];
  await scanner.tick();
  assert.equal(store.rowsOf(store.latestRun().id).find((r) => r.symbol === "AAA").hourVolume, null);
  assert.equal(store.barsBefore("2026-12-15", "2026-12-01").size, 0); // no bar until the close
  clock.now = at(16, 5);
  assert.equal(await scanner.tick(), null); // the closing scan waits until 16:10
  clock.now = at(16, 12);
  market.status = "POST_HOUR_TRADING";
  market.core = [item("AAA", { CurPrice: 103, HighPrice: 104, LowPrice: 99, Volume: 4_000_000 }), item("SPY")];
  const closing = await scanner.tick();
  assert.equal(closing.final, true);
  assert.deepEqual(store.barsBefore("2026-12-15", "2026-12-01").get("AAA"), [{ symbol: "AAA", day: "2026-12-14", high: 104, low: 99, close: 103, volume: 4_000_000 }]);
});

test("with a week of the same hour on file, an hour far above its usual volume is tagged", async () => {
  const { store, clock, market, scanner } = setup();
  for (let day = 14; day <= 18; day += 1) {
    clock.now = at(10, 0, day);
    market.core = [item("AAA", { Volume: 200_000 }), item("SPY", { Volume: 200_000 })];
    await scanner.tick();
  }
  assert.deepEqual(store.hourBaselines(10, "2026-12-21").get("AAA"), { average: 200_000, days: 5 });
  clock.now = at(10, 0, 21);
  market.core = [item("AAA", { Volume: 900_000 }), item("SPY", { Volume: 210_000 })];
  const run = await scanner.tick();
  assert.deepEqual(run.summary.tagCounts, { "hour-surge": 1 });
  assert.match(store.rowsOf(run.id)[0].tags[0].note, /4\.5× its usual volume/);
});

test("the backfill fetches public bars for symbols short of history and leaves today to the closing scan", async () => {
  const asked = [];
  const bars = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ date: `2026-${String(10 + Math.floor((from + i) / 28)).padStart(2, "0")}-${String(((from + i) % 28) + 1).padStart(2, "0")}`, open: 99, high: 101, low: 98, close: 100, volume: 1_000_000 }));
  const { store, market, scanner } = setup({
    history: async ({ symbol }) => {
      asked.push(symbol);
      if (symbol === "SPY") throw new Error("Request failed with 404");
      return { source: "yahoo", points: [...bars(40, 14), { date: "2026-12-14", close: 105, volume: 5 }] };
    },
  });
  await assert.rejects(scanner.runBackfill(), /Run a scan first/);
  market.core = [item("AAA"), item("BBB"), item("SPY")];
  await scanner.scan(null);
  store.saveBars(bars(36, 20).map((b) => ({ symbol: "BBB", day: b.date, ...b })), null, "yahoo");
  await scanner.runBackfill();
  for (let i = 0; i < 20 && scanner.backfillState().running; i += 1) await new Promise((r) => setTimeout(r, 5));
  const state = scanner.backfillState();
  assert.deepEqual(asked, ["AAA", "SPY"]); // BBB already has the 35 bars the filters need
  assert.deepEqual([state.total, state.done, state.failed, state.saved], [2, 2, 1, 40]);
  assert.match(state.lastError, /SPY: Request failed with 404/);
  assert.equal(store.barsBefore("2026-12-15", "2026-10-01").get("AAA").some((b) => b.day === "2026-12-14"), false);
  // The next scan reads the stored bars: AAA now has its 5- and 20-day changes.
  await scanner.scan(null);
  const row = store.rowsOf(store.latestRun().id).find((r) => r.symbol === "AAA");
  assert.deepEqual(row.history, { bars: 40, change5: 0, change20: 0 });
  assert.equal(store.barCoverage("2026-12-14", "2026-10-01").symbols, 2);
});

test("the page route returns the latest scan; only an admin can start a scan or a backfill", async (t) => {
  const { store, clock, market, scanner } = setup({ history: async () => ({ points: [] }) });
  market.core = [item("AAA", { VolumeRatio: 5 }), item("BBB"), item("SPY", { VolumeRatio: 0.4 })];
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: 1, role: req.headers["x-role"] ?? "user" };
    next();
  });
  registerMarketScanRoutes(app, { store, scanner, now: () => clock.now });
  const server = app.listen(0);
  t.after(() => server.close());
  const call = async (path, { method = "GET", role } = {}) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${MARKET_SCAN_PATH}${path}`, { method, headers: role ? { "x-role": role } : {} });
    return { status: r.status, body: await r.json() };
  };
  const empty = await call("");
  assert.deepEqual([empty.status, empty.body.run, empty.body.rows, empty.body.state.enabled, empty.body.state.scheduled], [200, null, [], true, false]);
  assert.equal((await call("/run", { method: "POST" })).status, 403);
  assert.equal((await call("/run", { method: "POST", role: "admin" })).status, 202);
  for (let i = 0; i < 20 && (await call("/state")).body.running; i += 1) await new Promise((r) => setTimeout(r, 5));
  const page = await call("");
  assert.deepEqual(page.body.rows.map((r) => r.symbol), ["AAA"]); // stocks with a pattern
  assert.deepEqual((await call("?kind=etfs")).body.rows.map((r) => r.symbol), ["SPY"]);
  assert.equal((await call("?all=1&kind=all")).body.rows.length, 3);
  assert.ok(page.body.tags.some((tag) => tag.id === "surge-flat") && page.body.groups.length === 3);
  assert.equal(page.body.state.lastAttempt.status, "ok");
  assert.equal((await call("/backfill", { method: "POST", role: "admin" })).status, 202);
  // Without a scanner the page still reads the store, and the actions say scanning is off.
  const off = express();
  off.use((req, res, next) => ((req.user = { id: 1, role: "admin" }), next()));
  registerMarketScanRoutes(off, { store });
  const offServer = off.listen(0);
  t.after(() => offServer.close());
  const r = await fetch(`http://127.0.0.1:${offServer.address().port}${MARKET_SCAN_PATH}/run`, { method: "POST" });
  assert.equal(r.status, 409);
});
