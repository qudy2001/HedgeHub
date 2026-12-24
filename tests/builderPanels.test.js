import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { createBuilderStore } from "../server/builder/store.js";
import { createSnapshotStore } from "../server/builder/snapshotStore.js";
import { createStockVolumeStore } from "../server/builder/stockVolumeStore.js";
import { createPanelStore } from "../server/builder/panelStore.js";
import { createScanQueue } from "../server/builder/scanQueue.js";
import { createDailyBarsLoader } from "../server/builder/benchmark.js";
import { createDistributionLoader } from "../server/builder/distributions.js";
import { registerBuilderRoutes } from "../server/builder/service.js";
import { DEFAULT_STRATEGY } from "../shared/builderEngine.js";
import { distribution } from "../shared/optionDistribution.js";
import { loadPanel } from "../src/builder/panelData.js";

const MIN = 60000,
  day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10),
  tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

test("the panel store keeps today's complete copy over a partial one, and lets go of old copies", () => {
  let at = Date.parse("2026-11-10T15:00:00Z");
  const panels = createPanelStore(":memory:", { now: () => at });
  assert.equal(panels.get("k"), null);
  assert.equal(panels.put("k", { n: 1 }, { complete: false }), true, "a partial copy is better than none");
  assert.equal(panels.put("k", { n: 20 }), true);
  assert.equal(panels.put("k", { n: 12 }, { complete: false }), false);
  assert.equal(panels.get("k").data.n, 20);
  assert.equal(panels.stale(at), false);
  assert.equal(panels.stale(at, at + 5 * MIN), false, "the scan that came with this copy");
  assert.equal(panels.stale(at, at + 30 * MIN), true, "a newer scan is on screen");
  const saved = at;
  at += 91 * MIN;
  assert.equal(panels.stale(saved), true);
  at += 86400000;
  assert.equal(panels.put("k", { n: 12 }, { complete: false }), true, "yesterday's chain does not block today's");
  at += 8 * 86400000;
  assert.equal(panels.get("k"), null);
  panels.close();
});

test("a partial chain is retried after a minute instead of being kept for ten", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-10T15:00:00Z") });
  let fail = true;
  const asked = [];
  const load = createDistributionLoader({
    enabled: () => true,
    wait: async () => {},
    readTiger: async (route, q) => {
      if (route.endsWith("expirations")) return { data: [{ date: "2026-11-20" }, { date: "2026-12-18" }] };
      asked.push(q.expiry);
      if (fail && q.expiry === "2026-12-18") throw new Error("Tiger rate limit: retry after 30 seconds");
      return { data: [{ identifier: q.expiry, put_call: "CALL", strike: 100, volume: 1, open_interest: 1 }], fetchedAt: "x" };
    },
  });
  assert.equal((await load("X")).complete, false);
  fail = false;
  assert.equal((await load("X")).complete, false, "not hammered at once");
  t.mock.timers.tick(61000);
  assert.equal((await load("X")).contracts.length, 2);
  const n = asked.length;
  t.mock.timers.tick(5 * MIN);
  await load("X");
  assert.equal(asked.length, n, "a complete chain is reused");
  await load("X", 365, { maxAgeMs: MIN });
  assert.equal(asked.length, n + 2, "Refresh asks again");
});

test("daily closes survive a restart and are renewed before they expire", async () => {
  let at = 0,
    calls = 0;
  const kept = new Map(),
    make = () =>
      createDailyBarsLoader({
        now: () => at,
        saved: { get: (s) => kept.get(s), put: (s, data) => kept.set(s, { at, data }) },
        fetchHistory: async () => {
          calls += 1;
          return { points: [{ date: "2026-11-09", close: 1 }, { date: "2026-11-10", close: 2 }] };
        },
      });
  await make()("SPY");
  at = 3 * 3600000;
  await make()("SPY");
  assert.equal(calls, 1);
  await make()("SPY", { maxAgeMs: 2 * 3600000 });
  assert.equal(calls, 2);
});

test("follow-up work runs after its own scan, behind manual scans, and is not reported as a scan", async () => {
  const q = createScanQueue(),
    order = [],
    add = (name, more = {}) =>
      q.add({ owner: "a", symbol: name, source: "auto", run: async () => { order.push(name); await tick(); }, ...more });
  add("AAA", {
    run: async () => {
      order.push("AAA");
      await tick();
      add("AAA-panels", { followUp: true });
      add("MAN", { source: "manual" });
    },
  });
  add("BBB");
  for (let i = 0; i < 100 && q.busy(); i++) await tick();
  assert.deepEqual(order, ["AAA", "MAN", "AAA-panels", "BBB"]);
  assert.equal(q.state("a").finished["AAA-panels"], undefined);
});

test("a page shows the prebuilt copy first and replaces it when it is out of date", async () => {
  const run = async (answers, options = {}) => {
    const urls = [],
      seen = [];
    await loadPanel(
      async (url) => {
        urls.push(url);
        const a = answers.shift();
        if (a instanceof Error) throw a;
        return a;
      },
      "/p?days=1",
      {
        ...options,
        onData: (d, refreshing) => seen.push([d.n, refreshing]),
        onError: (e, shown) => seen.push([e.message, shown]),
      },
    );
    return { urls, seen };
  };
  assert.deepEqual(await run([{ n: 1, panel: { stale: false } }], { newerThan: "T" }), { urls: ["/p?days=1&newerThan=T"], seen: [[1, false]] });
  assert.deepEqual(await run([{ n: 1, panel: { stale: true } }, { n: 2 }]), { urls: ["/p?days=1", "/p?days=1&refresh=1"], seen: [[1, true], [2, false]] });
  assert.deepEqual((await run([{ n: 1, panel: { stale: true } }, new Error("limit")])).seen, [[1, true], ["limit", true]]);
  assert.deepEqual((await run([new Error("down")])).seen, [["down", false]]);
  assert.deepEqual((await run([{ n: 3 }], { refresh: true })).urls, ["/p?days=1&refresh=1"]);
});

test("the hourly pass prebuilds the panels, and the page is answered from them without a provider call", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "builder-panels-")),
    app = express(),
    calls = { chain: 0, bars: 0, research: 0, closes: [] };
  let partial = false;
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: "a" };
    next();
  });
  const service = registerBuilderRoutes(app, {
    store: createBuilderStore(":memory:"),
    snapshots: createSnapshotStore(":memory:"),
    loadMacro: async () => ({ events: [], coveredUntil: "2030-01-01" }),
    loadData: async (symbol) => ({ symbol, spot: 100, hv: 0.3, asOf: new Date().toISOString(), bars: [{ date: day(-1), close: 99 }], chain: [], warnings: [], source: "fixture" }),
    loadDistribution: async (symbol) => {
      calls.chain += 1;
      const contracts = [90, 100, 110].map((strike) => ({ contractSymbol: `${symbol}${strike}`, optionType: "call", strike, expiration: day(30), openInterest: 10, volume: 5 }));
      return { symbol, source: "fixture", asOf: new Date().toISOString(), contracts: partial ? contracts.slice(0, 1) : contracts, complete: !partial, warnings: partial ? ["1 expiry failed"] : [] };
    },
    loadDailyBars: async (symbol) => {
      calls.closes.push(symbol);
      return { symbol, bars: [] };
    },
    loadPaperOrders: () => [],
    researchService: {
      earningsCoverage: async () => ({}),
      research: async (symbol) => {
        calls.research += 1;
        return { symbol, n: calls.research };
      },
    },
    stockVolumeOptions: {
      store: createStockVolumeStore(path.join(dir, "bars.db")),
      enabled: () => true,
      read: async (_p, q) => {
        calls.bars += 1;
        return { data: [{ time: Date.parse(q.to + "T15:00Z"), close: 100, volume: 50 }] };
      },
    },
    autoScan: { intervalMs: 3600000, firstRoundMs: 3600000, monitored: async () => ["AAA"] },
    resolveOutcomes: false,
    prebuildPanels: true,
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const call = async (route, body, method = body ? "POST" : "GET") => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/builder${route}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json() };
  };
  const idle = async () => {
    for (let i = 0; i < 600 && service.scanQueue.busy(); i++) await tick(10);
    assert.equal(service.scanQueue.busy(), false);
  };
  const definition = { ...DEFAULT_STRATEGY, symbols: ["ZZZ"], pricingMode: "modeled" };
  try {
    await call("/strategies/default", { definition, layout: { stockVolume: { visible: true, interval: "60min", days: 60 } } }, "PUT");
    await call("/scan", { strategy: definition, strategyId: "default" });
    await idle();
    assert.equal(calls.chain, 0, "a manual scan of another stock prebuilds nothing");

    await service.runAutoScanRound();
    await idle();
    assert.equal(calls.chain, 1);
    assert.equal(calls.research, 1);
    assert.ok(calls.bars > 0);
    assert.ok(calls.closes.includes("SPY") && calls.closes.includes("AAA"));

    const before = JSON.stringify([calls.chain, calls.bars, calls.research]);
    const chain = (await call("/distributions/AAA?days=365")).body;
    assert.equal(chain.contracts.length, 3);
    assert.equal(chain.panel.stale, false);
    // The page works out its price ranges from that chain, exactly as the hourly pass did.
    const buckets = distribution(chain.contracts, "volume", { asOf: chain.asOf.slice(0, 10) }).bars.map((b, i) => ({ key: String(i), lowStrike: b.lowStrike, highStrike: b.highStrike }));
    const wanted = { symbol: "AAA", interval: "60min", days: 60, buckets };
    const stock = await call("/stock-volume", wanted);
    assert.equal(stock.body.status, "completed", "answered in one request, no job to poll");
    assert.equal(stock.body.stale, false);
    assert.ok(stock.body.result.totalShares > 0);
    const research = (await call("/research/AAA")).body;
    assert.equal(research.n, 1);
    assert.equal(JSON.stringify([calls.chain, calls.bars, calls.research]), before, "nothing was fetched for the page");

    // A copy older than the scan on screen is still served, marked so that the page asks for a new one.
    const later = encodeURIComponent(new Date(Date.now() + 60 * MIN).toISOString());
    assert.equal((await call(`/research/AAA?newerThan=${later}`)).body.panel.stale, true);
    assert.equal((await call("/research/AAA?refresh=1")).body.n, 2);

    // A refresh that loses expiries does not replace the complete chain, on the page or in the snapshot.
    partial = true;
    const kept = (await call("/distributions/AAA?days=365&refresh=1")).body;
    assert.equal(kept.contracts.length, 3);
    assert.match(kept.warnings.join(" "), /only part of the chain/);
    const [snap] = (await call("/snapshots?symbol=AAA")).body.snapshots;
    const saved = (await call("/snapshots/" + snap.id)).body;
    assert.equal(saved.distribution.contracts.length, 3);
    assert.ok(snap.parts.includes("stockVolume:60min:60") && snap.parts.includes("research"));

    // Other price ranges, or Refresh, start a job as before; the choice is what the next pass prebuilds.
    assert.equal((await call("/stock-volume", { ...wanted, refresh: true })).status, 202);
    assert.equal((await call("/stock-volume", { ...wanted, days: 7 })).status, 202);
    assert.deepEqual(service.store.prefs("a").panels.stockVolume, { interval: "60min", days: 7 });
  } finally {
    server.close();
    service.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
