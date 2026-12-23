import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { MARKET_SCAN_PATH, createMarketScanStore, createMarketScanner, registerMarketScanRoutes } from "../server/builder/marketScan.js";
import { marketScanOptionSource, normalizeOptionRow, scanFilterStore, tigerChainOpenInterest } from "../server/builder/scanFilters.js";

const item = (symbol, extra = {}) => ({ symbol, CurPrice: 100, PreClosePrice: 100, OpenPrice: 100, HighPrice: 101, LowPrice: 99.5, Volume: 1_000_000, Amount: 100_000_000, MarketValue: 20e9, VolumeRatio: 1, current_ChangeRate: 0, Amplitude: 0.015, TurnoverRate: 0.01, Week52High: 140, Week52Low: 70, LargeInflowAmountToday: 0, ...extra });
const at = (hour, minute = 0, day = 14) => Date.parse(`2026-12-${day}T${String(hour + 5).padStart(2, "0")}:${String(minute).padStart(2, "0")}:30Z`);
const dayOf = (i) => new Date(Date.UTC(2026, 9, 20) + i * 86400_000).toISOString().slice(0, 10); // 2026-10-20 onwards
const settle = async (done) => {
  for (let i = 0; i < 50 && !done(); i += 1) await new Promise((r) => setTimeout(r, 5));
};

// A scanner over an in-memory store with the option pulls on. `market.options` is the screener's option list,
// `market.chains` each stock's chain.
function setup({ chainNames = 2 } = {}) {
  const store = createMarketScanStore(":memory:");
  const clock = { now: at(10) };
  const market = {
    core: [item("AAA"), item("BBB"), item("CCC"), item("SPY")],
    etf: [{ symbol: "SPY" }],
    options: [{ symbol: "AAA", totalOI: 9000, putCallOiRatio: 0.5 }, { symbol: "BBB", totalOI: 30_000, putCallOiRatio: 2 }, { symbol: "SPY", totalOI: 500_000, putCallOiRatio: 1.5 }, { symbol: "ZZZ", totalOI: 1 }, { symbol: "", totalOI: 5 }, { symbol: "BAD", totalOI: null }],
    chains: {
      BBB: { contracts: [{ optionType: "call", strike: 110, openInterest: 6000 }, { optionType: "call", strike: 90, openInterest: 4000 }, { optionType: "put", strike: 90, openInterest: 15_000 }, { optionType: "put", strike: 120, openInterest: 5000 }], expiries: 9, available: 9, complete: true },
      SPY: { contracts: [{ optionType: "call", strike: 105, openInterest: 200_000 }, { optionType: "put", strike: 95, openInterest: 300_000 }], expiries: 24, available: 31, complete: false },
    },
    calls: [],
    chainCalls: [],
    pauses: 0,
  };
  const scanner = createMarketScanner({
    store,
    now: () => clock.now,
    sleep: async () => {},
    marketStatus: async () => "TRADING",
    fetchPage: async ({ set, page }) => {
      market.calls.push(`${set}:${page}`);
      const all = market[set];
      if (!all) throw new Error("Tiger request failed");
      return { totalPage: Math.max(Math.ceil(all.length / 3), 1), totalCount: all.length, cursor: `${set}-${page}`, items: all.slice(page * 3, page * 3 + 3) };
    },
    options: {
      chainNames,
      fetchChain: async ({ symbol, maxExpiries, pause }) => {
        market.chainCalls.push(`${symbol}:${maxExpiries}`);
        await pause();
        market.pauses += 1;
        if (!market.chains[symbol]) throw new Error("No option expiries listed");
        return market.chains[symbol];
      },
    },
  });
  return { store, filters: scanFilterStore(store), clock, market, scanner };
}

test("the first scan of a day reads the day's open interest once, then the chains of the largest names", async () => {
  const { store, filters, clock, market, scanner } = setup();
  await scanner.tick();
  assert.deepEqual(market.calls, ["etf:0", "core:0", "core:1", "options:0", "options:1"]);
  assert.equal(filters.optionDayCount("2026-12-14"), 4); // the rows without a symbol or a count are dropped
  assert.deepEqual(filters.optionHistory("2026-12-01", "2026-12-14").get("BBB"), [{ day: "2026-12-14", totalOI: 30_000, pcRatio: 2 }]);
  assert.equal(filters.optionHistory("2026-12-01", "2026-12-14").get("ZZZ")[0].pcRatio, null);
  await settle(() => !scanner.chainState().running);
  // Two names by open interest: SPY and BBB. Each chain is counted against the scan's price of 100.
  assert.deepEqual(market.chainCalls, ["SPY:24", "BBB:24"]);
  assert.equal(market.pauses, 2);
  const chains = filters.chainHistory("2026-12-01", "2026-12-14");
  assert.deepEqual({ ...chains.get("BBB")[0], fetchedAt: 0 }, { day: "2026-12-14", spot: 100, otmCall: 6000, itmCall: 4000, otmPut: 15_000, itmPut: 5000, expiries: 9, complete: true, fetchedAt: 0 });
  assert.deepEqual([chains.get("SPY")[0].otmCall, chains.get("SPY")[0].complete, chains.has("AAA")], [200_000, false, false]);
  const state = scanner.chainState();
  assert.deepEqual([state.day, state.total, state.done, state.failed, state.names, state.enabled], ["2026-12-14", 2, 2, 0, 2, true]);
  // The next hour's scan does not read the option list again, and nor does the day's chain pull start over.
  market.calls.length = 0;
  clock.now = at(11);
  await scanner.tick();
  assert.deepEqual(market.calls, ["core:0", "core:1"]);
  assert.deepEqual(market.chainCalls, ["SPY:24", "BBB:24"]);
  // The next day is read again.
  clock.now = at(10, 0, 15);
  await scanner.tick();
  assert.equal(filters.optionDayCount("2026-12-15"), 4);
  assert.equal(filters.optionHistory("2026-12-01", "2026-12-15").get("AAA").length, 2);
  assert.equal(store.latestRun().day, "2026-12-15");
});

test("a failed option pull leaves the scan in place and is tried again with the next scan; a failed chain is counted", async () => {
  const { store, filters, clock, market, scanner } = setup({ chainNames: 5 });
  const options = market.options;
  market.options = null;
  const run = await scanner.tick();
  assert.deepEqual([run.status, run.rows], ["ok", 4]);
  assert.equal(filters.latestOptionDay(), null);
  assert.throws(() => scanner.startChains(), /open interest first/);
  market.options = [];
  clock.now = at(11);
  assert.equal((await scanner.tick()).status, "ok"); // an empty list is not stored as a day
  assert.equal(filters.latestOptionDay(), null);
  market.options = options;
  clock.now = at(12);
  await scanner.tick();
  assert.equal(filters.latestOptionDay(), "2026-12-14");
  await settle(() => !scanner.chainState().running);
  // ZZZ is not in the scan, so it has no price to count against; AAA has no chain.
  assert.deepEqual(market.chainCalls, ["SPY:24", "BBB:24", "AAA:24"]);
  const state = scanner.chainState();
  assert.deepEqual([state.total, state.done, state.failed], [3, 3, 1]);
  assert.match(state.lastError, /AAA: No option expiries listed/);
  // Asked again, only the stock that is still missing is read.
  market.chains.AAA = { contracts: [{ optionType: "call", strike: 150, openInterest: 9000 }], expiries: 3, available: 3, complete: true };
  scanner.startChains();
  await settle(() => !scanner.chainState().running);
  assert.deepEqual(market.chainCalls.slice(3), ["AAA:24"]);
  assert.equal(filters.chainSymbols("2026-12-14").size, 3);
  assert.equal(store.latestRun().status, "ok");
});

test("without the option source the scanner reads nothing more than before", async () => {
  const store = createMarketScanStore(":memory:");
  const calls = [];
  const scanner = createMarketScanner({ store, now: () => at(10), sleep: async () => {}, marketStatus: async () => "TRADING", fetchPage: async ({ set }) => (calls.push(set), { totalPage: 1, totalCount: 1, items: [set === "etf" ? { symbol: "SPY" } : item("AAA")] }) });
  await scanner.tick();
  assert.deepEqual(calls, ["etf", "core"]);
  assert.deepEqual([scanner.startChains, scanner.chainState], [null, null]);
  assert.deepEqual(marketScanOptionSource({}).chainNames, 120);
  assert.deepEqual(marketScanOptionSource({ MARKET_SCAN_CHAIN_NAMES: "0" }), { fetchChain: null, chainNames: 0 });
  assert.equal(marketScanOptionSource({ MARKET_SCAN_CHAIN_NAMES: "9999" }).chainNames, 500);
  assert.equal(marketScanOptionSource({ MARKET_SCAN_CHAIN_NAMES: "40" }).fetchChain, tigerChainOpenInterest);
});

test("a screener option item becomes a row; a Tiger chain is read expiry by expiry from today on", async () => {
  assert.deepEqual(normalizeOptionRow({ symbol: " aapl ", totalOI: 4_200_000, putCallOiRatio: 0.71 }), { symbol: "AAPL", totalOI: 4_200_000, pcRatio: 0.71 });
  assert.deepEqual(normalizeOptionRow({ symbol: "X", totalOI: 0, putCallOiRatio: -1 }), { symbol: "X", totalOI: 0, pcRatio: null });
  for (const bad of [null, { symbol: "X" }, { symbol: "X", totalOI: "many" }, { symbol: "X", totalOI: null }, { symbol: "X", totalOI: -5 }, { totalOI: 5 }]) assert.equal(normalizeOptionRow(bad), null);

  const asked = [];
  let pauses = 0;
  const read = async (path, params) => {
    asked.push(`${path}:${params.expiry ?? ""}`);
    if (path === "/options/expirations") return { data: ["2026-12-11", "2026-12-18", "2026-12-18", "2027-01-15", "2027-03-19", "2027-06-18"].map((date) => ({ date })) };
    if (params.expiry === "2027-01-15") throw new Error("Tiger request failed");
    if (params.expiry === "2027-03-19") return { data: [] };
    return { data: [{ put_call: "CALL", strike: 110, open_interest: 12 }, { put_call: "PUT", strike: 90, open_interest: null }] };
  };
  const chain = await tigerChainOpenInterest({ symbol: "AAA", maxExpiries: 3, read, now: () => at(10), pause: async () => void (pauses += 1) });
  // The expiry before today is left out; three of the four later ones are asked for and one of those fails.
  assert.deepEqual(asked, ["/options/expirations:", "/options/chain:2026-12-18", "/options/chain:2027-01-15", "/options/chain:2027-03-19"]);
  assert.equal(pauses, 3);
  assert.deepEqual(chain, { contracts: [{ optionType: "call", strike: 110, openInterest: 12 }, { optionType: "put", strike: 90, openInterest: null }], expiries: 1, available: 4, complete: false });
  await assert.rejects(tigerChainOpenInterest({ symbol: "AAA", read: async () => ({ data: [] }), now: () => at(10) }), /No option expiries/);
  await assert.rejects(tigerChainOpenInterest({ symbol: "AAA", read: async (path) => (path === "/options/expirations" ? { data: [{ date: "2026-12-18" }] } : Promise.reject(new Error("Tiger rate limit"))), now: () => at(10) }), /Tiger rate limit/);
});

test("the filter routes run a set over the latest scan joined with bars, open interest and chains", async (t) => {
  const { store, filters, clock, market, scanner } = setup();
  market.core = [item("AAA", { VolumeRatio: 4 }), item("BBB", { CurPrice: 50 }), item("CCC"), item("SPY")];
  // 40 sessions of bars: AAA's last three trade three times its usual volume, CCC has too few bars.
  const bars = (symbol, n, surge = 1) => Array.from({ length: n }, (_, i) => ({ symbol, day: dayOf(i), high: 101, low: 99, close: 100, volume: i >= n - 3 ? 1_000_000 * surge : 1_000_000 }));
  store.saveBars([...bars("AAA", 40, 3), ...bars("BBB", 40), ...bars("CCC", 20), ...bars("SPY", 40, 2.5)], null, "yahoo");
  // Six earlier days of open interest and chains, so the averages exist; today's come with the scan.
  for (let i = 6; i >= 1; i -= 1) {
    const day = `2026-12-${String(14 - i).padStart(2, "0")}`;
    filters.saveOptionDay(day, [{ symbol: "BBB", totalOI: 20_000, pcRatio: 2 }, { symbol: "SPY", totalOI: 500_000, pcRatio: 1.5 }]);
    filters.saveChain("BBB", day, { spot: 50, otmCall: 3000, itmCall: 4000, otmPut: 15_000, itmPut: 5000, expiries: 9, complete: true }, 1);
  }
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (req.headers["x-user"] !== "none") req.user = { id: Number(req.headers["x-user"] ?? 1), role: req.headers["x-role"] ?? "user" };
    next();
  });
  registerMarketScanRoutes(app, { store, scanner, now: () => clock.now });
  const server = app.listen(0);
  t.after(() => server.close());
  const call = async (path, { method = "GET", body, user, role } = {}) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${MARKET_SCAN_PATH}/filters${path}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": String(user) } : {}), ...(role ? { "x-role": role } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };

  // Before any scan the page loads with nothing to filter.
  const empty = await call("");
  assert.deepEqual([empty.status, empty.body.run, empty.body.builtIn.length, empty.body.builtIn[0].matched, empty.body.sets], [200, null, 6, 0, []]);
  assert.equal((await call("", { user: "none" })).status, 401);

  await scanner.tick();
  await settle(() => !scanner.chainState().running);
  const page = await call("");
  assert.deepEqual([page.body.run.day, page.body.run.rows, page.body.fields.length > 30, page.body.groups.length, page.body.limits.conditions], ["2026-12-14", 4, true, 5, 12]);
  const counts = Object.fromEntries(page.body.builtIn.map((s) => [s.id, s.matched]));
  assert.equal(counts["volume-surge-3d"], 1); // AAA; SPY is an ETF and the page starts on stocks
  assert.equal(counts["heavy-volume-flat"], 1);
  assert.equal((await call("?kind=all")).body.builtIn[0].matched, 2);
  assert.deepEqual(page.body.coverage.bars, { names: 3, day: dayOf(39) });
  assert.deepEqual(page.body.coverage.options, { names: 3, day: "2026-12-14", baselineDays: 6, withAverage: 2 });
  assert.deepEqual([page.body.coverage.chain.names, page.body.coverage.chain.day, page.body.coverage.chain.smallestTotalOI, page.body.coverage.chain.incomplete], [2, "2026-12-14", 30_000, 1]);
  assert.deepEqual(page.body.coverage.ratio, { reading: "put/call", checked: 0 }); // two chains do not settle it
  assert.equal(page.body.distribution.volume3v30.known, 2);
  assert.equal(page.body.chains.running, false);

  // A set that is not saved runs as it is posted.
  const surge = { match: "all", conditions: [{ field: "volume3v30", op: "gte", value: 2 }] };
  const run = await call("/run", { method: "POST", body: { set: surge, kind: "all" } });
  assert.deepEqual([run.status, run.body.pool, run.body.matched, run.body.rows.map((r) => [r.symbol, r.volume3v30])], [200, 4, 2, [["AAA", 3], ["SPY", 2.5]]]);
  assert.deepEqual(run.body.conditions, [{ field: "volume3v30", known: 3, passing: 2 }]);
  assert.deepEqual((await call("/run", { method: "POST", body: { set: surge, kind: "all", limit: 1 } })).body.rows.length, 1);
  // BBB: 30,000 contracts with puts twice the calls, against 20,000 on the six days before; its chain is counted at 50.
  const building = await call("/run", { method: "POST", body: { set: { conditions: [{ field: "putOIvsAvg", op: "gte", value: 1.4 }, { field: "otmCallOIvsAvg", op: "gte", value: 1.9 }, { field: "oiSharesToVolume", op: "gte", value: 2.5 }] } } });
  assert.deepEqual(building.body.rows.map((r) => [r.symbol, r.totalOI, r.callOI, r.putOI, r.otmCallOI, r.itmCallOI, r.chainDay]), [["BBB", 30_000, 10_000, 20_000, 10_000, 0, "2026-12-14"]]);
  assert.ok(Math.abs(building.body.rows[0].putOIvsAvg - 1.5) < 1e-9 && Math.abs(building.body.rows[0].oiSharesToVolume - 3) < 1e-9);
  const bad = await call("/run", { method: "POST", body: { set: { conditions: [{ field: "drop table", op: "gte", value: 1 }] } } });
  assert.deepEqual([bad.status, /Unknown field/.test(bad.body.error)], [400, true]);
  assert.equal((await call("/run", { method: "POST", body: {} })).status, 400);

  // Saved sets belong to their user.
  const created = await call("/sets", { method: "POST", body: { name: "My surge", ...surge } });
  assert.deepEqual([created.status, created.body.name, created.body.match, created.body.conditions], [201, "My surge", "all", [{ field: "volume3v30", op: "gte", value: 2, on: true }]]);
  assert.equal((await call("/sets", { method: "POST", body: { name: "", ...surge } })).status, 400);
  const mine = await call("");
  assert.deepEqual(mine.body.sets.map((s) => [s.id, s.name, s.matched]), [[created.body.id, "My surge", 1]]);
  assert.deepEqual((await call("", { user: 2 })).body.sets, []);
  const id = created.body.id;
  assert.equal((await call(`/sets/${id}`, { method: "PUT", user: 2, body: { name: "Theirs", ...surge } })).status, 404);
  assert.equal((await call(`/sets/${id}`, { method: "DELETE", user: 2 })).status, 404);
  const changed = await call(`/sets/${id}`, { method: "PUT", body: { name: "My surge 3×", match: "any", conditions: [{ field: "volume3v30", op: "gte", value: 3 }, { field: "absMove3", op: "lte", value: 0.02, on: false }] } });
  assert.deepEqual([changed.status, changed.body.name, changed.body.match, changed.body.conditions[1].on], [200, "My surge 3×", "any", false]);
  assert.equal((await call(`/sets/${id}`, { method: "PUT", body: { name: "x", conditions: [] } })).status, 400);
  assert.deepEqual((await call(`/sets/${id}`, { method: "DELETE" })).body, { deleted: true });
  assert.equal((await call(`/sets/${id}`, { method: "DELETE" })).status, 404);
  assert.deepEqual(filters.sets(1), []);

  // Only an admin starts the chain pull by hand.
  assert.equal((await call("/chains", { method: "POST" })).status, 403);
  const started = await call("/chains", { method: "POST", role: "admin" });
  assert.deepEqual([started.status, started.body.total], [202, 0]); // today's two chains are in already

  // After the closing scan the day's own bar counts as a completed session.
  clock.now = at(16, 15);
  market.core = [item("AAA", { Volume: 9_000_000 }), item("BBB"), item("CCC"), item("SPY")];
  await scanner.tick();
  const closed = await call("/run", { method: "POST", body: { set: { conditions: [{ field: "volume1v30", op: "gte", value: 5 }] } } });
  assert.deepEqual([closed.body.rows.map((r) => r.symbol), (await call("")).body.coverage.bars.day], [["AAA"], "2026-12-14"]);
});

test("a user keeps 50 sets at most, and the reading of Tiger's ratio follows the chains once ten agree", async (t) => {
  const { store, filters, market, scanner } = setup({ chainNames: 20 });
  for (let i = 0; i < 50; i += 1) filters.createSet(7, { name: `Set ${String(i).padStart(2, "0")}`, match: "all", conditions: [{ field: "price", op: "gte", value: i, on: true }] }, i);
  assert.throws(() => filters.createSet(7, { name: "One more", match: "all", conditions: [] }, 99), /50 filter sets/);
  assert.deepEqual([filters.sets(7).length, filters.sets(7)[49].name, filters.sets(8).length], [50, "Set 49", 0]);

  // Twelve stocks whose chains hold twice as many calls as puts while the screener's ratio says 2: it is calls over puts.
  const names = Array.from({ length: 12 }, (_, i) => `N${String(i).padStart(2, "0")}`);
  market.core = [...names.map((n) => item(n)), item("SPY")];
  market.options = names.map((symbol) => ({ symbol, totalOI: 3000, putCallOiRatio: 2 }));
  for (const n of names) market.chains[n] = { contracts: [{ optionType: "call", strike: 110, openInterest: 2000 }, { optionType: "put", strike: 90, openInterest: 1000 }], expiries: 5, available: 5, complete: true };
  await scanner.tick();
  await settle(() => !scanner.chainState().running);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => ((req.user = { id: 1, role: "user" }), next()));
  registerMarketScanRoutes(app, { store, scanner });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}${MARKET_SCAN_PATH}/filters`;
  const page = await (await fetch(base)).json();
  assert.deepEqual(page.coverage.ratio, { reading: "call/put", checked: 12 });
  const run = await (await fetch(`${base}/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ set: { conditions: [{ field: "callOI", op: "gte", value: 1 }] }, limit: 1 }) })).json();
  assert.deepEqual([run.matched, run.rows[0].callOI, run.rows[0].putOI], [12, 2000, 1000]);
});
