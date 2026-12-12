import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createBuilderStore } from "../server/builder/store.js";
import { registerBuilderRoutes } from "../server/builder/service.js";
import { DEFAULT_STRATEGY } from "../shared/builderEngine.js";

test("builder API persists layouts/items, isolates users, excludes unverified evidence and returns background scan results", async () => {
  const store = createBuilderStore(":memory:"),
    app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: req.headers["test-user"] || "a" };
    next();
  });
  const service = registerBuilderRoutes(app, {
    store,
    loadMacro: async () => ({
      events: [{ date: "2025-07-15", title: "CPI" }],
      coveredUntil: "2025-10-01",
    }),
    loadData: async (symbol) => ({
      symbol,
      spot: 220,
      hv: 0.3,
      asOf: "2025-07-01T12:00:00Z",
      bars: [],
      chain: [],
      warnings: [],
      source: "fixture",
    }),
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const root = `http://127.0.0.1:${server.address().port}/api/builder`;
  const send = (method, body, user = "a") => ({
    method,
    headers: { "content-type": "application/json", "test-user": user },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const definition = {
    ...DEFAULT_STRATEGY,
    symbols: ["AAPL"],
    pricingMode: "modeled",
  };
  try {
    const saved = await fetch(
      root + "/strategies/default",
      send("PUT", { definition, layout: { hidden: ["past"] } }),
    );
    assert.equal(saved.status, 200);
    assert.equal(
      (await fetch(root + "/strategies/default", send("GET", null, "b")))
        .status,
      404,
    );
    const item = {
      title: "Rates",
      condition: "US 10Y closes above 6%",
      resolution: "Closes below 6%",
      status: "monitoring",
      sentiment: "Bearish",
      points: -3,
      verified: false,
      sources: [],
    };
    const added = await (
      await fetch(root + "/strategies/default/items", send("POST", item))
    ).json();
    assert.ok(added.id);
    // Reviewed items need no source URL: the AI analysis itself is accepted as the evidence.
    const reviewed = await fetch(
      root + "/strategies/default/items",
      send("POST", { ...item, title: "Rates (reviewed)", verified: true }),
    );
    assert.equal(reviewed.status, 201);
    const reviewedItem = await reviewed.json();
    assert.equal(reviewedItem.verified, true);
    assert.equal(
      (
        await fetch(
          root + "/strategies/default/items",
          send("POST", { ...item, sources: ["javascript:alert(1)"] }),
        )
      ).status,
      400,
    );
    const read = await (await fetch(root + "/strategies/default")).json();
    assert.equal(read.items.length, 2);
    assert.deepEqual(read.layout.hidden, ["past"]);
    const created = await fetch(
      root + "/scan",
      send("POST", { strategy: definition, strategyId: "default" }),
    );
    assert.equal(created.status, 202);
    const j = await created.json();
    assert.equal(
      (await fetch(root + "/jobs/" + j.id, send("GET", null, "b"))).status,
      404,
    );
    let done;
    for (let i = 0; i < 20; i++) {
      done = await (await fetch(root + "/jobs/" + j.id)).json();
      if (done.status === "completed") break;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(done.status, "completed");
    assert.ok(done.result.rows.length >= 6);
    // only the reviewed item counts; the unreviewed one is excluded from scoring
    assert.ok(done.result.rows.every((r) => r.catalystImpact === -3));
    assert.ok(done.result.rows.every((r) => r.riskAdjustment?.calendar.points === 0));
    assert.ok(done.result.rows.every((r) => r.riskAdjustment.calendar.status === "awaiting-ai"));
    assert.ok(done.result.rows.some((r) => r.riskAdjustment.calendar.macro?.length === 1));
    await fetch(root + "/strategies/default/items/" + added.id, send("DELETE"));
    await fetch(root + "/strategies/default/items/" + reviewedItem.id, send("DELETE"));
    assert.equal(
      (await (await fetch(root + "/strategies/default")).json()).items.length,
      0,
    );
    assert.equal(store.strategy("a", "default").definition.dailyResearch, false);
  } finally {
    await new Promise((r) => server.close(r));
    service.close();
  }
});

test("cancelling a job during collection preserves cancelled state and skips subsequent symbols", async () => {
  let release;
  const gate = new Promise((resolve) => {
      release = resolve;
    }),
    calls = [];
  const store = createBuilderStore(":memory:"),
    app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: "a" };
    next();
  });
  const service = registerBuilderRoutes(app, {
    store,
    loadData: async (symbol) => {
      calls.push(symbol);
      await gate;
      return { symbol, spot: 220, hv: 0.3, bars: [], chain: [] };
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const root = `http://127.0.0.1:${server.address().port}/api/builder`;
  const post = (body) => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  try {
    const job = await (
      await fetch(
        root + "/scan",
        post({ strategy: { ...DEFAULT_STRATEGY, pricingMode: "modeled" } }),
      )
    ).json();
    const cancelled = await (
      await fetch(root + "/jobs/" + job.id + "/cancel", post({}))
    ).json();
    assert.equal(cancelled.status, "cancelled");
    release();
    await new Promise((r) => setTimeout(r, 20));
    const read = await (await fetch(root + "/jobs/" + job.id)).json();
    assert.equal(read.status, "cancelled");
    assert.equal(read.result, undefined);
    assert.deepEqual(calls, ["AAPL"]);
  } finally {
    release();
    await new Promise((r) => server.close(r));
    service.close();
  }
});

test("a failing or malformed macro calendar never drops scan rows", async () => {
  for (const loadMacro of [
    async () => {
      throw new Error("calendar down");
    },
    async () => ["not", "an", "object"],
  ]) {
    const store = createBuilderStore(":memory:"),
      app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.user = { id: "a" };
      next();
    });
    const service = registerBuilderRoutes(app, {
      store,
      loadMacro,
      loadData: async (symbol) => ({
        symbol,
        spot: 220,
        hv: 0.3,
        asOf: "2025-07-01T12:00:00Z",
        bars: [],
        chain: [],
        warnings: [],
        source: "fixture",
      }),
    });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const root = `http://127.0.0.1:${server.address().port}/api/builder`;
    try {
      const job = await (
        await fetch(root + "/scan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            strategy: { ...DEFAULT_STRATEGY, symbols: ["AAPL"], pricingMode: "modeled" },
          }),
        })
      ).json();
      let done;
      for (let i = 0; i < 100; i++) {
        done = await (await fetch(root + "/jobs/" + job.id)).json();
        if (done.status !== "queued" && done.status !== "running") break;
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.equal(done.status, "completed");
      assert.ok(done.result.rows.length >= 6);
      assert.ok(done.result.rows.every((r) => r.riskAdjustment.calendar.macro === null));
      assert.ok(done.result.rows.every((r) => Number.isFinite(r.overall) || r.overall === null));
    } finally {
      await new Promise((r) => server.close(r));
      service.close();
    }
  }
});

test("the research language is saved per user, defaults to English and reaches a research run", async () => {
  const store = createBuilderStore(":memory:"),
    app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: req.headers["test-user"] || "a" };
    next();
  });
  const service = registerBuilderRoutes(app, { store });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const root = `http://127.0.0.1:${server.address().port}/api/builder`;
  const send = (method, body, user = "a") => ({
    method,
    headers: { "content-type": "application/json", "test-user": user },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = async (path, init) => (await fetch(root + path, init)).json();
  const realFetch = globalThis.fetch,
    realUrl = process.env.TRADINGAGENTS_URL,
    runs = [];
  try {
    assert.deepEqual(await json("/preferences", send("GET")), { contentLanguage: "en", tailTolerancePct: null });
    assert.deepEqual((await json("/strategies", send("GET"))).preferences, { contentLanguage: "en", tailTolerancePct: null });
    assert.deepEqual(await json("/preferences", send("PUT", { contentLanguage: "zh" })), { contentLanguage: "zh", tailTolerancePct: null });
    // The tail tolerance of the score is saved the same way: clamped to 5–40, null goes back to the suggestion,
    // and saving one setting leaves the other alone.
    assert.deepEqual(await json("/preferences", send("PUT", { tailTolerancePct: 18 })), { contentLanguage: "zh", tailTolerancePct: 18 });
    assert.equal((await json("/preferences", send("PUT", { tailTolerancePct: 99 }))).tailTolerancePct, 40);
    assert.equal((await fetch(root + "/preferences", send("PUT", { tailTolerancePct: "wide" }))).status, 400);
    assert.equal((await fetch(root + "/preferences", send("PUT", {}))).status, 400);
    assert.deepEqual(await json("/preferences", send("PUT", { tailTolerancePct: null })), { contentLanguage: "zh", tailTolerancePct: null });
    // Another user is not affected, and a value that is not a language is refused, not stored.
    assert.deepEqual(await json("/preferences", send("GET", null, "b")), { contentLanguage: "en", tailTolerancePct: null });
    const bad = await fetch(root + "/preferences", send("PUT", { contentLanguage: "fr" }));
    assert.equal(bad.status, 400);
    assert.deepEqual((await json("/strategies", send("GET"))).preferences, { contentLanguage: "zh", tailTolerancePct: null });

    await fetch(root + "/strategies/s1", send("PUT", { definition: { ...DEFAULT_STRATEGY, symbols: ["AAPL"] } }));
    await fetch(root + "/strategies/s1", send("PUT", { definition: { ...DEFAULT_STRATEGY, symbols: ["AAPL"] } }, "b"));
    process.env.TRADINGAGENTS_URL = "http://agents.test";
    globalThis.fetch = async (url, init) => {
      if (!String(url).startsWith("http://agents.test")) return realFetch(url, init);
      runs.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ id: "run" + runs.length, status: "running" }) };
    };
    const started = await json("/strategies/s1/research/AAPL", send("POST", {}));
    assert.equal(runs[0].output_language, "Chinese");
    assert.equal(started.runsBySymbol.AAPL.language, "zh");
    await json("/strategies/s1/research/AAPL", send("POST", {}, "b"));
    assert.equal(runs[1].output_language, "English");
  } finally {
    globalThis.fetch = realFetch;
    if (realUrl == null) delete process.env.TRADINGAGENTS_URL;
    else process.env.TRADINGAGENTS_URL = realUrl;
    await new Promise((r) => server.close(r));
    service.close();
  }
});

test("a scan scores rows with v2: loss numbers, signal points from the stock's signal view, and the user's tail tolerance", async () => {
  const store = createBuilderStore(":memory:"),
    app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: "a" };
    next();
  });
  let closes = 100;
  const bars = Array.from({ length: 700 }, (_, i) => {
    closes *= 1 + 0.015 * Math.sin(i * 1.7) + (i % 97 === 0 ? -0.08 : 0);
    return { date: new Date(Date.parse("2023-01-02") + i * 86400000).toISOString().slice(0, 10), open: closes, high: closes, low: closes, close: closes, volume: 1e6 };
  });
  const asked = [];
  const service = registerBuilderRoutes(app, {
    store,
    loadMacro: async () => ({ events: [], coveredUntil: "2026-01-01" }),
    loadData: async (symbol) => ({ symbol, spot: closes, hv: 0.3, asOf: "2025-07-01T12:00:00Z", bars, chain: [], warnings: [], source: "fixture" }),
    scoreInputs: async (symbol, snapshot, { zones }) => {
      asked.push({ symbol, bars: snapshot.bars.length, zones: Boolean(zones) });
      return {
        signal: { lean: -0.5, direction: "Strong bearish", confidence: 0.8, strongest: { key: "flow", text: "Capital flow: net selling." }, groups: [] },
        support: { low: 90, high: 95, sources: [], missing: [] },
        shapeKind: "down",
      };
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const root = `http://127.0.0.1:${server.address().port}/api/builder`;
  const send = (method, body) => ({ method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const definition = { ...DEFAULT_STRATEGY, symbols: ["AAPL"], pricingMode: "modeled" };
  const scan = async () => {
    const started = await (await fetch(root + "/scan", send("POST", { strategy: definition, strategyId: "s1" }))).json();
    for (let i = 0; i < 100; i++) {
      const job = await (await fetch(root + "/jobs/" + started.id)).json();
      if (job.status === "completed") return job.result;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("scan did not finish");
  };
  try {
    await fetch(root + "/strategies/s1", send("PUT", { definition }));
    const first = await scan();
    assert.deepEqual(asked, [{ symbol: "AAPL", bars: 700, zones: true }]);
    const stock = first.rows.find((r) => r.template === "stock"),
      collar = first.rows.find((r) => r.template === "collar");
    assert.equal(stock.version, "studio-v2");
    assert.equal(stock.v1.version, "studio-v1");
    assert.ok(stock.loss.badCase < 0 && stock.loss.badCase > stock.maxLoss);
    assert.equal(stock.loss.basis.shape, "history");
    assert.equal(stock.signals.points, -18);
    assert.equal(stock.overall, Math.max(0, stock.baseScore - 18 + stock.riskAdjustment.total));
    assert.ok(collar.signals.points > stock.signals.points);
    // Suggested tolerance: 30 − 5 (heavy downside tail) − 10 (strongly bearish signals).
    assert.deepEqual([stock.tolerance.pct, stock.tolerance.suggested, stock.tolerance.custom], [15, 15, false]);
    assert.equal(first.datasets.AAPL.scoreContext.support.low, 90);
    assert.equal(first.datasets.AAPL.scoreContext.signal.direction, "Strong bearish");
    // The user's own tolerance is used at the next scan.
    await fetch(root + "/preferences", send("PUT", { tailTolerancePct: 35 }));
    const second = (await scan()).rows.find((r) => r.template === "stock");
    assert.deepEqual([second.tolerance.pct, second.tolerance.suggested, second.tolerance.custom], [35, 15, true]);
    assert.ok(second.parts.protection >= stock.parts.protection);
  } finally {
    server.close();
    service.close?.();
  }
});
