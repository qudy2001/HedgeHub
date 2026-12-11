import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createPageSnapshotStore, registerPageSnapshotRoutes, PAGE_SNAPSHOT_PATH } from "../server/builder/pageSnapshots.js";
import { sanitizePageSnapshotInput, snapshotDay } from "../shared/pageSnapshots.js";

const page = (extra = {}) => ({
  module: "panel:technicals",
  moduleLabel: "Stock technicals",
  view: "workspace",
  symbol: "tsla",
  html: '<section class="panel"><div data-snap-chart="interactive-chart" data-snap-index="0"></div></section>',
  charts: [{ name: "interactive-chart", props: { label: "TSLA price", candles: [{ date: "2026-12-10", open: 1, high: 2, low: 0.5, close: 1.5 }] } }],
  meta: { path: "/builder", theme: "dark", width: 1180 },
  ...extra,
});

test("input is checked: module, content and chart names are required; symbol and title are tidied", () => {
  const clean = sanitizePageSnapshotInput(page());
  assert.equal(clean.symbol, "TSLA");
  assert.equal(clean.title, "Stock technicals · TSLA");
  assert.equal(clean.meta.theme, "dark");
  assert.throws(() => sanitizePageSnapshotInput(page({ module: "" })), /module/);
  assert.throws(() => sanitizePageSnapshotInput(page({ html: "  " })), /content/);
  assert.throws(() => sanitizePageSnapshotInput(page({ charts: [{ name: "Bad Name", props: {} }] })), /valid name/);
  assert.equal(sanitizePageSnapshotInput(page({ symbol: "not a ticker!" })).symbol, null);
  assert.equal(snapshotDay("2026-12-10T23:30:00Z", "Europe/London"), "2026-12-10");
  assert.equal(snapshotDay("2026-12-10T23:30:00Z", "Asia/Shanghai"), "2026-12-11");
});

test("store keeps snapshots per owner, newest first, with no retention, until deleted", () => {
  let at = Date.parse("2026-01-01T10:00:00Z");
  const store = createPageSnapshotStore(":memory:", { now: () => at });
  const first = store.create("u1", page());
  at += 400 * 86400000; // more than a year later: nothing expires
  const second = store.create("u1", page({ module: "economy", moduleLabel: "Economy", symbol: null, title: "M2 today" }));
  store.create("u2", page());
  assert.deepEqual(store.list("u1").map((s) => s.id), [second.id, first.id]);
  assert.equal(store.list("u1", { module: "economy" }).length, 1);
  assert.equal(store.list("u1", { symbol: "tsla" })[0].id, first.id);
  const full = store.get("u1", first.id);
  assert.match(full.html, /data-snap-chart/);
  assert.equal(full.charts[0].props.label, "TSLA price");
  assert.equal(store.get("u2", first.id), null, "another owner cannot read it");
  assert.equal(store.rename("u1", second.id, "  Renamed  ").title, "Renamed");
  assert.equal(store.remove("u2", first.id), false);
  assert.equal(store.remove("u1", first.id), true);
  assert.deepEqual(store.list("u1").map((s) => s.id), [second.id]);
});

test("routes save a large page, list, open, rename and delete it", async () => {
  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "u1" };
    next();
  });
  registerPageSnapshotRoutes(app, { store: createPageSnapshotStore(":memory:") });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}${PAGE_SNAPSHOT_PATH}`;
  try {
    const big = "<p>" + "x".repeat(3 * 1024 * 1024) + "</p>"; // over express.json()'s default limit
    const saved = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(page({ html: big })) });
    assert.equal(saved.status, 201);
    const { id } = await saved.json();
    const list = await (await fetch(base)).json();
    assert.equal(list.snapshots.length, 1);
    assert.equal(list.snapshots[0].html, undefined, "the list leaves the content out");
    const full = await (await fetch(`${base}/${id}`)).json();
    assert.equal(full.html.length, big.length);
    const renamed = await fetch(`${base}/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Before earnings" }) });
    assert.equal((await renamed.json()).title, "Before earnings");
    const bad = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ html: "<p>x</p>" }) });
    assert.equal(bad.status, 400);
    assert.equal((await fetch(`${base}/${id}`, { method: "DELETE" })).status, 200);
    assert.equal((await fetch(`${base}/${id}`)).status, 404);
  } finally {
    server.close();
  }
});
