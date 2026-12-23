import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ALPHA_BOOKS_PATH, cleanSettings, portfolioStocksForAi, registerAlphaBookRoutes } from "../server/builder/alphaBooks.js";
import { createAlphaRefresher, createAlphaStore } from "../server/builder/alphaData.js";
import { createAlphaDesk } from "../server/alphaDesk.js";
import { HISTORY_SYMBOLS, UNIVERSE_COLUMNS, universeRow } from "../shared/alphaScan.js";
import { sampleAlphaData } from "../shared/alphaBooksSample.js";
import { TRACKED_BY } from "../shared/alphaDesk.js";

const MONDAY_NOON = Date.parse("2026-12-14T17:00:00Z"); // 12:00 New York
const at = (hour, minute = 0, day = 14) => Date.UTC(2026, 11, day, hour + 5, minute); // New York time in December

// ---- the store ---------------------------------------------------------------------------------------------
test("picks are kept per user and book, and only an admin's are followed", () => {
  const store = createAlphaStore(":memory:");
  assert.deepEqual(store.picks("u1"), { growth: [], bear: [], short: [] });
  assert.deepEqual(store.setPicks("u1", "growth", ["nvda", "MSFT", "nvda", "bad ticker!"], { at: 1000, tracked: true }), { added: ["NVDA", "MSFT"], removed: [] });
  assert.deepEqual(store.setPicks("u1", "growth", ["MSFT", "LLY"], { at: 2000, tracked: true }), { added: ["LLY"], removed: ["NVDA"] });
  assert.deepEqual(store.setPicks("u1", "short", ["MRNA"], { at: 3000, tracked: true }), { added: ["MRNA"], removed: [] });
  assert.deepEqual(store.setPicks("u2", "growth", ["MSFT", "KO"], { at: 4000, tracked: false }), { added: ["MSFT", "KO"], removed: [] });
  assert.deepEqual(store.picks("u1"), { growth: ["MSFT", "LLY"], bear: [], short: ["MRNA"] }); // in the order picked
  assert.deepEqual(store.picks("u2").growth, ["MSFT", "KO"]);
  assert.throws(() => store.setPicks("u1", "value", ["KO"]), /book must be one of/);

  // The AI lanes follow u1's picks only; MSFT keeps the time it was first picked.
  assert.deepEqual(store.tracked(), [{ symbol: "MSFT", book: "growth", pickedAt: 1001 }, { symbol: "LLY", book: "growth", pickedAt: 2000 }, { symbol: "MRNA", book: "short", pickedAt: 3000 }]);
  assert.deepEqual(store.trackedSince("u1"), { LLY: 2000, MRNA: 3000, MSFT: 1001 });
  assert.deepEqual(store.trackedSince("u2"), {});
  assert.equal(store.isHeld("MSFT"), true);
  assert.equal(store.isHeld("KO"), false); // held, but by a user who is not followed
  assert.deepEqual(store.heldByBook().growth.sort(), ["KO", "LLY", "MSFT"]);

  assert.deepEqual(store.settings("u1"), {});
  store.saveSettings("u1", { mode: "risk" });
  assert.deepEqual(store.settings("u1"), { mode: "risk" });
  assert.equal(store.dataset(), null);
  store.saveDataset({ asOf: "2026-12-11", stocks: [] }, 5000, "2026-12-11");
  assert.deepEqual(store.dataset(), { builtAt: 5000, slot: "2026-12-11", dataset: { asOf: "2026-12-11", stocks: [] } });
  store.close();
});

test("settings are clamped to what the page offers", () => {
  assert.deepEqual(cleanSettings(), { target: { growth: 20, bear: 20, short: 15 }, mode: "equal", minCap: 0 });
  assert.deepEqual(cleanSettings({ target: { growth: 99, bear: 3, short: "x" }, mode: "fancy", minCap: 7 }, { mode: "risk", minCap: 50 }), { target: { growth: 30, bear: 10, short: 15 }, mode: "risk", minCap: 50 });
  assert.deepEqual(cleanSettings({ mode: "risk", minCap: 200 }, { target: { growth: 25 } }), { target: { growth: 25, bear: 20, short: 15 }, mode: "risk", minCap: 200 });
});

// ---- the daily refresh ---------------------------------------------------------------------------------------
const row = (k, extra = {}) => {
  const fields = {
    symbol: `S${String(k).padStart(3, "0")}`, name: `Stock ${k}`, price: 40 + (k % 30), cap: 4e9 + k * 1e9, sector: ["Finance", "Health Technology", "Utilities", "Energy Minerals", "Technology Services"][k % 5], industry: "Any", specs: ["common"],
    beta1y: 0.4 + (k % 12) * 0.1, avgVolume: 4e6, perf1m: (k % 7) - 3, perf3m: (k % 19) - 6, perf6m: (k % 31) - 8, perf1y: (k % 44) - 10, perfAll: 90, volatility: 2 + (k % 8) * 0.3, pe: 14 + (k % 20), ps: 3,
    epsGrowth: k % 30, revGrowth: k % 25, roic: k % 20, netMargin: k % 18, fcfMargin: k % 15, high52: 80, high6m: 78, sma50: 50, sma200: 45, recommendation: 2, target: 60, dividendYield: 1, nextEarnings: null, listedAt: 1e9, ...extra,
  };
  return universeRow(UNIVERSE_COLUMNS.map(([, key]) => fields[key] ?? null));
};
const dailyBars = (weekly = 0.004) => {
  const out = [];
  let close = 50;
  const end = Date.parse("2026-12-11T12:00:00Z");
  for (let w = 129; w >= 0; w -= 1) {
    close *= 1 + weekly * (w % 3 ? 1 : -0.5);
    for (let d = 4; d >= 0; d -= 1) out.push({ date: new Date(end - (w * 7 + d) * 86400e3).toISOString().slice(0, 10), close });
  }
  return out;
};
function refresherSetup({ universe = () => Array.from({ length: 320 }, (_, k) => row(k)), bars = async () => dailyBars(), follow = () => [] } = {}) {
  const store = createAlphaStore(":memory:");
  const clock = { now: MONDAY_NOON };
  const calls = { universe: 0, bars: [] };
  const refresher = createAlphaRefresher({
    store,
    now: () => clock.now,
    sleep: async () => {},
    follow,
    fetchUniverse: async () => {
      calls.universe += 1;
      return universe();
    },
    fetchBars: async ({ symbol }) => {
      calls.bars.push(symbol);
      return bars(symbol);
    },
  });
  return { store, clock, calls, refresher };
}

test("the first refresh builds the data set, then one refresh a day after the close", async () => {
  const { store, clock, calls, refresher } = refresherSetup();
  assert.deepEqual(refresher.dueSlot(), { key: "first-2026-12-14", day: "2026-12-14" }); // nothing stored yet: due at any hour
  await refresher.tick();
  const first = store.dataset();
  assert.ok(first.dataset.stocks.length > 100, String(first.dataset.stocks.length));
  assert.equal(first.slot, null); // built at noon: not today's after-close scan
  assert.equal(calls.universe, 1);
  assert.deepEqual(calls.bars.slice(0, 12), HISTORY_SYMBOLS); // the benchmark and the sector ETFs come first
  assert.equal(refresher.state().running, false);
  assert.equal(refresher.state().done, refresher.state().total);

  assert.equal(await refresher.tick(), null); // 12:00: not due
  clock.now = at(17, 29);
  assert.equal(refresher.dueSlot(), null);
  clock.now = at(17, 31);
  assert.deepEqual(refresher.dueSlot(), { key: "2026-12-14", day: "2026-12-14" });
  await refresher.tick();
  assert.equal(store.dataset().slot, "2026-12-14");
  assert.equal(calls.universe, 2);
  assert.equal(await refresher.tick(), null); // done for today
  clock.now = at(23, 0);
  assert.equal(refresher.dueSlot(), null);
  clock.now = at(18, 0, 19); // Saturday
  assert.equal(refresher.dueSlot(), null);
  clock.now = at(18, 0, 15); // Tuesday evening
  assert.equal(refresher.dueSlot().key, "2026-12-15");
});

test("a failed refresh keeps the last data set and stops after three tries that day", async () => {
  let fail = false;
  const { store, clock, calls, refresher } = refresherSetup({ universe: () => (fail ? [] : Array.from({ length: 320 }, (_, k) => row(k))) });
  await refresher.tick();
  const built = store.dataset().builtAt;
  fail = true;
  clock.now = at(17, 45);
  for (let i = 0; i < 5; i += 1) await refresher.tick();
  assert.equal(calls.universe, 4); // the first build, then three tries
  assert.equal(store.dataset().builtAt, built);
  assert.match(refresher.state().lastError, /screener returned 0 stocks/);
  await assert.rejects(() => refresher.refresh(), /screener returned 0 stocks/); // an admin's manual run says why
});

test("a refresh without enough price history is not kept, and holdings stay candidates", async () => {
  const thin = refresherSetup({ bars: async (symbol) => (HISTORY_SYMBOLS.includes(symbol) || symbol < "S100" ? dailyBars() : []) });
  await thin.refresher.tick();
  assert.equal(thin.store.dataset(), null);
  assert.match(thin.refresher.state().lastError, /Price history arrived for \d+ of \d+ candidates/);

  const { store, refresher } = refresherSetup({ follow: () => ["S007"] });
  await refresher.tick();
  const candidates = new Set(store.dataset().dataset.stocks.map((s) => s.s));
  const outsider = Array.from({ length: 320 }, (_, k) => `S${String(k).padStart(3, "0")}`).find((s) => !candidates.has(s));
  store.setPicks("u1", "bear", [outsider], { tracked: true });
  await refresher.refresh();
  const kept = store.dataset().dataset.stocks.find((s) => s.s === outsider);
  assert.equal(kept.books, "b");
  assert.equal(kept.kept, true);
  assert.ok(store.dataset().dataset.stocks.find((s) => s.s === "S007").books.includes("g")); // what the desk follows
});

// ---- the routes ------------------------------------------------------------------------------------------------
async function server({ dataset = sampleAlphaData(), refresher = null, riskList = [] } = {}) {
  const store = createAlphaStore(":memory:");
  if (dataset) store.saveDataset(dataset, MONDAY_NOON, null);
  const topics = [
    { id: 1, title: "NVDA: overall outlook", category: "ticker", symbols: ["NVDA"], status: "active", weight: 80, bullishScore: 20, bearishScore: 80, updatedAt: new Date(MONDAY_NOON - 86400e3).toISOString() },
    { id: 2, title: "US market risk regime", category: "general", symbols: [], status: "active", weight: 90, bullishScore: 60, bearishScore: 45, updatedAt: new Date(MONDAY_NOON).toISOString() },
  ];
  const desk = createAlphaDesk({
    now: () => MONDAY_NOON,
    ttlMs: 0,
    read: {
      topics: () => topics, snapshots: () => [], ratingRows: () => [], ratingChanges: () => [], briefs: () => [], risks: () => [],
      riskList: () => riskList,
      addToRiskList: (symbols, by) => symbols.map((symbol) => (riskList.push({ symbol, addedBy: by }), { symbol })),
      removeFromRiskList: (symbol) => {
        const k = riskList.findIndex((s) => s.symbol === symbol);
        return k >= 0 && Boolean(riskList.splice(k, 1));
      },
    },
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const [id, role] = String(req.headers["x-user"] ?? "admin1:admin").split(":");
    req.user = { id, role, username: id };
    next();
  });
  registerAlphaBookRoutes(app, { store, refresher, desk });
  const listener = await new Promise((resolve) => {
    const l = app.listen(0, "127.0.0.1", () => resolve(l));
  });
  const call = async (path = "", { method = "GET", body, user = "admin1:admin" } = {}) => {
    const response = await fetch(`http://127.0.0.1:${listener.address().port}${ALPHA_BOOKS_PATH}${path}`, { method, headers: { "content-type": "application/json", "x-user": user }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { store, desk, riskList, call, close: () => listener.close() };
}

test("the page gets the data set, its picks and what the desk knows", async () => {
  const { call, close } = await server();
  try {
    const { status, body } = await call();
    assert.equal(status, 200);
    assert.equal(body.data.stocks.length, sampleAlphaData().stocks.length);
    assert.deepEqual(body.picks, { growth: [], bear: [], short: [] });
    assert.deepEqual(body.settings, { target: { growth: 20, bear: 20, short: 15 }, mode: "equal", minCap: 0 });
    assert.equal(body.desk.available, true);
    assert.equal(body.desk.canTrack, true);
    assert.ok(body.desk.signals.NVDA.lean < 0);
    assert.deepEqual(Object.keys(body.desk.signals), ["NVDA"]);
    assert.equal(body.desk.regime.bull, 60);
    assert.deepEqual(body.desk.tracking, {});
    assert.equal(body.state.enabled, false);
    assert.equal(body.state.builtAt, new Date(MONDAY_NOON).toISOString());
    const polled = await call("/desk");
    assert.deepEqual(Object.keys(polled.body), ["desk", "state"]);
  } finally {
    close();
  }
});

test("an admin's pick starts tracking: it joins the risk list and the AI lanes' list", async () => {
  const { call, store, desk, riskList, close } = await server({ riskList: [{ symbol: "MSFT", addedBy: "someone" }] });
  try {
    const first = await call("/picks", { method: "PUT", body: { book: "growth", symbols: ["nvda", "MSFT"] } });
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.picks.growth, ["NVDA", "MSFT"]);
    assert.deepEqual(first.body.changed, { added: ["NVDA", "MSFT"], removed: [] });
    assert.deepEqual(first.body.tracking, { tracked: true, riskAdded: ["NVDA"], riskError: null, riskRemoved: [] }); // MSFT was on the list already
    assert.deepEqual(riskList.find((s) => s.symbol === "NVDA"), { symbol: "NVDA", addedBy: TRACKED_BY });
    assert.deepEqual(Object.keys(first.body.desk.tracking).sort(), ["MSFT", "NVDA"]);
    assert.equal(first.body.desk.tracking.NVDA.riskList, true);

    // The lanes now see both, NVDA's research already a day old, MSFT never covered: MSFT first.
    const lane = portfolioStocksForAi({ store, desk, lane: "research", batch: 5 });
    assert.deepEqual(lane.stocks.map((s) => s.symbol), ["MSFT"]);
    assert.equal(lane.stocks[0].name, "Microsoft Corporation");
    assert.deepEqual(lane.rotation, { due: 1, waiting: 1, listSize: 2 });
    assert.deepEqual(portfolioStocksForAi({ store, desk, lane: "social" }).stocks.map((s) => s.symbol), ["NVDA", "MSFT"]);

    // Dropping both: only the stock this feature put on the risk list comes off it again.
    const cleared = await call("/picks", { method: "PUT", body: { book: "growth", symbols: [] } });
    assert.deepEqual(cleared.body.tracking.riskRemoved, ["NVDA"]);
    assert.deepEqual(riskList.map((s) => s.symbol), ["MSFT"]);
    assert.deepEqual(portfolioStocksForAi({ store, desk }).stocks, []);
  } finally {
    close();
  }
});

test("another user's picks are saved but not followed, and a shared stock stays tracked until nobody follows it", async () => {
  const { call, store, riskList, close } = await server();
  try {
    const mine = await call("/picks", { method: "PUT", body: { book: "bear", symbols: ["KO", "PG"] }, user: "u2:user" });
    assert.deepEqual(mine.body.tracking, { tracked: false, riskAdded: [], riskError: null, riskRemoved: [] });
    assert.equal(mine.body.desk.canTrack, false);
    assert.deepEqual(store.tracked(), []);
    assert.deepEqual(riskList, []);
    assert.deepEqual((await call("", { user: "u2:user" })).body.picks.bear, ["KO", "PG"]);
    assert.deepEqual((await call("")).body.picks.bear, []); // each user has their own books

    await call("/picks", { method: "PUT", body: { book: "bear", symbols: ["KO"] } }); // admin1
    await call("/picks", { method: "PUT", body: { book: "bear", symbols: ["KO"] }, user: "admin2:admin" });
    const dropped = await call("/picks", { method: "PUT", body: { book: "bear", symbols: [] } });
    assert.deepEqual(dropped.body.tracking.riskRemoved, []); // admin2 still holds it
    assert.deepEqual(riskList.map((s) => s.symbol), ["KO"]);
    const last = await call("/picks", { method: "PUT", body: { book: "bear", symbols: [] }, user: "admin2:admin" });
    assert.deepEqual(last.body.tracking.riskRemoved, ["KO"]);
  } finally {
    close();
  }
});

test("picks must be candidates of their book, and bad requests say what is wrong", async () => {
  const { call, close } = await server();
  try {
    const wrongBook = await call("/picks", { method: "PUT", body: { book: "growth", symbols: ["KO"] } }); // a bear candidate only
    assert.equal(wrongBook.status, 400);
    assert.match(wrongBook.body.error, /Not a candidate of the Growth book: KO/);
    assert.match((await call("/picks", { method: "PUT", body: { book: "value", symbols: [] } })).body.error, /book must be one of/);
    assert.match((await call("/picks", { method: "PUT", body: { book: "growth" } })).body.error, /symbols must be a list/);
    const saved = await call("/settings", { method: "PUT", body: { mode: "risk", target: { short: 12 }, minCap: 50 } });
    assert.deepEqual(saved.body.settings, { target: { growth: 20, bear: 20, short: 12 }, mode: "risk", minCap: 50 });
    assert.deepEqual((await call()).body.settings, saved.body.settings);
  } finally {
    close();
  }
  const empty = await server({ dataset: null });
  try {
    assert.equal((await empty.call()).body.data, null);
    const early = await empty.call("/picks", { method: "PUT", body: { book: "growth", symbols: ["NVDA"] } });
    assert.equal(early.status, 409);
    assert.match(early.body.error, /no scan data yet/);
  } finally {
    empty.close();
  }
});

test("only an admin can start a refresh, and only where the scan is on", async () => {
  const off = await server();
  try {
    assert.equal((await off.call("/refresh", { method: "POST", user: "u2:user" })).status, 403);
    const none = await off.call("/refresh", { method: "POST" });
    assert.equal(none.status, 409);
    assert.match(none.body.error, /scan is off/);
  } finally {
    off.close();
  }
  let started = 0;
  const refresher = { refresh: async () => (started += 1), isRunning: () => started > 0, state: () => ({ running: started > 0 }), schedule: () => () => {} };
  const on = await server({ refresher });
  try {
    const run = await on.call("/refresh", { method: "POST" });
    assert.equal(run.status, 202);
    assert.equal(run.body.state.enabled, true);
    assert.equal(started, 1);
    assert.equal((await on.call("/refresh", { method: "POST" })).status, 409); // already running
  } finally {
    on.close();
  }
});
