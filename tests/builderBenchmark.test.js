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
