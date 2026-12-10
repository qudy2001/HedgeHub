import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import express from "express";

// The Topic Radar page's endpoint against a throwaway Postgres database (see tests/analysisTaskClaim.test.js for
// the setup). Needs DB_TYPE=postgres and DATABASE_URL pointing at the same test database, because the route reads
// through server/db.js; skipped otherwise.
const testUrl = process.env.HEDGEHUB_TEST_DATABASE_URL;
const hasPsql = spawnSync("psql", ["--version"]).status === 0;
const wired = process.env.DB_TYPE === "postgres" && process.env.DATABASE_URL === testUrl;
const skip = !testUrl || !hasPsql || !wired ? "set HEDGEHUB_TEST_DATABASE_URL, DATABASE_URL (same value) and DB_TYPE=postgres, and install psql" : false;

test("GET /api/builder/topic-radar returns what the page's charts are built from", { skip }, async () => {
  assert.match(new URL(testUrl).pathname, /test/i, "refusing to run against a database whose name does not contain 'test'");
  const db = await import("../server/db-postgres.js");
  const { createBuilderStore } = await import("../server/builder/store.js");
  const { registerBuilderRoutes } = await import("../server/builder/service.js");
  const { sanitizeMarketTopicInput } = await import("../shared/marketTopics.js");
  const { linkSnapshotTopics, sanitizeTopicSnapshotInput } = await import("../shared/topicSnapshots.js");
  const radar = await import("../shared/topicRadar.js");

  const psql = (sql) => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", testUrl, "-c", sql], { encoding: "utf8" });
  const app = express();
  app.use((req, res, next) => {
    req.user = { id: "a" };
    next();
  });
  registerBuilderRoutes(app, { store: createBuilderStore(":memory:"), loadMacro: async () => ({ events: [] }), loadData: async () => ({}) });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const read = async () => (await fetch(`http://127.0.0.1:${server.address().port}/api/builder/topic-radar`)).json();
  const fields = { weight: 60, bullishScore: 55, bearishScore: 30, summary: "As of today." };
  const ids = [];
  try {
    const launch = db.createMarketTopic(sanitizeMarketTopicInput({ title: "Social: radar api launch", ...fields, category: "social", symbols: ["TSLA"] }));
    const probe = db.createMarketTopic(sanitizeMarketTopicInput({ title: "News: radar api probe", ...fields, category: "ticker", symbols: ["TSLA"] }));
    const bare = db.createMarketTopic(sanitizeMarketTopicInput({ title: "TSLA: radar api no analysis", ...fields, category: "ticker", symbols: ["TSLA"] }));
    ids.push(launch.id, probe.id, bare.id);
    const file = (topic, body) => db.createMarketTopicSnapshot(topic.id, linkSnapshotTopics(sanitizeTopicSnapshotInput(body), db.listMarketTopics(), topic));
    const base = { platform: "grok", sourceType: "social", stage: "developing", analysis: "Detailed read." };
    const filed = [
      file(launch, { ...base, attention: 30, netSentiment: 10 }),
      file(launch, { ...base, attention: 42, netSentiment: 18 }),
      file(launch, { ...base, attention: 55, netSentiment: 26, newVersion: true, versionTitle: "Date confirmed", versionReason: "Company statement." }),
      file(launch, {
        ...base,
        attention: 61,
        netSentiment: 30,
        stage: "active",
        outlook: { attention: "rising", sentiment: "steady", conviction: "high", reason: "Second city next week." },
        confirmed: [{ text: "Launch date confirmed.", source: "Company statement", url: "https://example.com/statement" }],
        events: [{ date: new Date().toISOString().slice(0, 10), label: "First paid rides" }],
        relations: [
          { target: "TSLA", targetType: "ticker", direction: "supports", strength: 80, reason: "Main catalyst." },
          { target: "News: radar api probe", targetType: "topic", direction: "opposes", strength: 55, reason: "The counter-argument." },
          { target: "Radar api theme nobody holds", targetType: "topic", direction: "supports", strength: 30, reason: "Mentioned alongside." }
        ]
      })
    ];
    file(probe, { ...base, platform: "gemini", sourceType: "news", attention: 35, netSentiment: -28 });
    // Spread the launch runs over four days, oldest first, as daily runs would be.
    filed.forEach((snapshot, index) =>
      psql(`UPDATE market_topic_snapshots SET recorded_at = NOW() - INTERVAL '${(3 - index) * 24 + 1} hours' WHERE id = ${Number(snapshot.id)}`)
    );

    const body = await read();
    assert.equal(body.available, true);
    assert.equal(body.days, radar.RADAR_FETCH_DAYS);
    assert.ok(!Number.isNaN(Date.parse(body.generatedAt)));
    const mine = body.topics.filter((topic) => ids.includes(topic.id));
    assert.deepEqual(mine.map((topic) => topic.title).sort(), ["News: radar api probe", "Social: radar api launch"]); // none for the topic without analysis
    assert.ok(body.topicIndex.some((topic) => topic.id === bare.id && topic.title === bare.title));
    const sent = mine.find((topic) => topic.id === launch.id);
    assert.deepEqual(sent.snapshots.map((snapshot) => snapshot.attention), [30, 42, 55, 61]);
    assert.deepEqual(sent.snapshots.map((snapshot) => snapshot.version), [1, 1, 2, 2]);
    assert.equal(sent.snapshots[0].analysis, undefined);
    assert.equal(sent.snapshots[3].analysis, "Detailed read.");
    assert.equal(sent.snapshots[3].detail.confirmed[0].url, "https://example.com/statement");

    // The page's own models read the response as it is.
    const now = Date.parse(body.generatedAt);
    const prepared = radar.prepareRadar(mine, { now, days: 30 });
    assert.equal(prepared.length, 2);
    const stream = radar.streamModel(prepared, { now, days: 30 });
    assert.equal(stream.bands.find((band) => band.id === launch.id).values.at(-1), 61);
    assert.deepEqual(stream.events.map((event) => event.label), ["First paid rides"]);
    const point = radar.quadrantModel(prepared, { now }).topics.find((topic) => topic.id === launch.id);
    assert.equal(point.trail.length, 4);
    assert.equal(point.x, 61 - 30);
    assert.equal(point.blend.basis, "blend");
    assert.equal(point.blend.aiWeight, radar.AI_OUTLOOK_WEIGHT.high);
    const network = radar.networkAt(prepared, body.topicIndex, now);
    const kinds = Object.fromEntries(network.nodes.map((node) => [node.label, node.kind]));
    assert.equal(kinds["Social: radar api launch"], "social");
    assert.equal(kinds["News: radar api probe"], "news");
    assert.equal(kinds.TSLA, "ticker");
    assert.equal(kinds["Radar api theme nobody holds"], "unresearched");
    assert.equal(network.edges.find((edge) => edge.target === `t:${probe.id}` || edge.source === `t:${probe.id}`).value, -0.55);
    const lane = radar.timelineModel(prepared, { now }).lanes.find((item) => item.id === launch.id);
    assert.deepEqual(lane.versions.map((version) => [version.version, version.title, version.reason]), [
      [1, "Initial version", null],
      [2, "Date confirmed", "Company statement."]
    ]);
  } finally {
    if (ids.length) psql(`DELETE FROM market_topics WHERE id IN (${ids.map(Number).join(",")})`);
    await new Promise((resolve) => server.close(resolve));
  }
});
