import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createBenchmarkLoader } from "../server/builder/benchmark.js";
import { createBuilderStore } from "../server/builder/store.js";
import { registerBuilderRoutes } from "../server/builder/service.js";

const points = [
  { date: "2025-01-02T00:00:00Z", close: 590, open: 588 },
  { date: "2025-01-03", close: 0 },
  { date: "2025-01-06", close: 595 },
];

test("benchmark bars are fetched once, shared by concurrent callers and kept until they expire", async () => {
  let calls = 0,
    clock = 0;
  const load = createBenchmarkLoader({
    fetchHistory: async ({ symbol }) => {
      calls += 1;
      assert.equal(symbol, "SPY");
      return { points, source: "fixture" };
    },
    ttlMs: 1000,
    now: () => clock,
  });
  const [a, b] = await Promise.all([load(), load()]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.deepEqual(a.bars, [
    { date: "2025-01-02", close: 590 },
    { date: "2025-01-06", close: 595 },
  ]);
  clock = 999;
  await load();
  assert.equal(calls, 1);
  clock = 1000;
  await load();
  assert.equal(calls, 2);
});

test("a failed benchmark fetch is not kept", async () => {
  let calls = 0;
  const load = createBenchmarkLoader({
    fetchHistory: async () => {
      calls += 1;
      if (calls === 1) throw new Error("provider down");
      return { points };
    },
  });
  await assert.rejects(load(), /provider down/);
  assert.equal((await load()).bars.length, 2);
  assert.equal(calls, 2);
});

test("GET /api/builder/benchmark returns the bars, or 503 when they cannot be loaded", async () => {
  let fail = false;
  const app = express();
  app.use((req, res, next) => {
    req.user = { id: "a" };
    next();
  });
  registerBuilderRoutes(app, {
    store: createBuilderStore(":memory:"),
    loadBenchmark: async () => {
      if (fail) throw new Error("No SPY daily bars available");
      return { symbol: "SPY", bars: [{ date: "2025-01-02", close: 590 }] };
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${server.address().port}/api/builder/benchmark`;
  try {
    const ok = await fetch(url);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).symbol, "SPY");
    fail = true;
    const down = await fetch(url);
    assert.equal(down.status, 503);
    assert.match((await down.json()).error, /SPY/);
  } finally {
    server.close();
  }
});

test("GET /api/builder/portfolio-risk counts the user's open paper orders and adds requested symbols", async () => {
  const day = (i) => new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10);
  const series = (k) => Array.from({ length: 300 }, (_, i) => ({ date: day(i), close: 100 * Math.exp(0.01 * Math.sin(i * k) + i * 0.0001) }));
  const seen = [];
  const app = express();
  app.use((req, res, next) => {
    req.user = { id: "owner-1" };
    next();
  });
  registerBuilderRoutes(app, {
    store: createBuilderStore(":memory:"),
    loadDailyBars: async (s) => ({ symbol: s, bars: series({ SPY: 0.3, AAPL: 0.7, NVDA: 1.1 }[s] ?? 0.5) }),
    loadPaperOrders: (owner) => {
      seen.push(owner);
      return [
        { id: 1, position: { status: "open", marketContext: { proxySymbol: "AAPL" }, legs: [{ kind: "stock", action: "LONG", quantity: 50, status: "open" }] } },
        { id: 2, position: { status: "closed", marketContext: { proxySymbol: "TSLA" }, legs: [{ kind: "stock", action: "LONG", quantity: 5 }] } },
      ];
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/builder/portfolio-risk?with=NVDA`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(seen, ["owner-1"]);
    assert.deepEqual(body.holdings.map((h) => [h.orderId, h.symbol, h.deltaShares]), [[1, "AAPL", 50]]);
    assert.deepEqual([...body.matrix.symbols].sort(), ["AAPL", "NVDA", "SPY"]);
    assert.ok(body.risk.dailyVol > 0);
    assert.equal(body.risk.contributions[0].symbol, "AAPL");
  } finally {
    server.close();
  }
});
