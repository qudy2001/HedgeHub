import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import express from "express";

// Possible duplicates and merge decisions against a throwaway Postgres database (see tests/topicRadarApi.test.js
// for the setup): the decisions table, the helpers the AI routes use, and the page's two routes.
const testUrl = process.env.HEDGEHUB_TEST_DATABASE_URL;
const hasPsql = spawnSync("psql", ["--version"]).status === 0;
const wired = process.env.DB_TYPE === "postgres" && process.env.DATABASE_URL === testUrl;
const skip = !testUrl || !hasPsql || !wired ? "set HEDGEHUB_TEST_DATABASE_URL, DATABASE_URL (same value) and DB_TYPE=postgres, and install psql" : false;

test("possible duplicates are offered, decided by an admin or the AI, and a merge is final", { skip }, async () => {
  assert.match(new URL(testUrl).pathname, /test/i, "refusing to run against a database whose name does not contain 'test'");
  const db = await import("../server/db-postgres.js");
  const merges = await import("../server/topicMerges.js");
  const { createBuilderStore } = await import("../server/builder/store.js");
  const { registerBuilderRoutes } = await import("../server/builder/service.js");
  const { sanitizeMarketTopicInput } = await import("../shared/marketTopics.js");
  const { linkSnapshotTopics, sanitizeTopicSnapshotInput } = await import("../shared/topicSnapshots.js");
  const { pairKey } = await import("../shared/topicSimilarity.js");

  const psql = (sql) => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", testUrl, "-c", sql], { encoding: "utf8" });
  let user = { id: "a", username: "reader", role: "user" };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = user;
    next();
  });
  registerBuilderRoutes(app, { store: createBuilderStore(":memory:"), loadMacro: async () => ({ events: [] }), loadData: async () => ({}) });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/builder/topic-radar`;
  const read = async () => (await fetch(base)).json();
  const decide = async (body) => {
    const response = await fetch(`${base}/merge-decision`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const fields = { weight: 60, bullishScore: 55, bearishScore: 30, summary: "As of today." };
  const ids = [];
  try {
    const make = (title) => {
      const topic = db.createMarketTopic(sanitizeMarketTopicInput({ title, ...fields, category: "social", symbols: ["TSLA"] }));
      ids.push(topic.id);
      return topic;
    };
    const demo = make("Social: mergetest humanoid robot demo");
    const showcase = make("News: mergetest humanoid robot showcase");
    const clip = make("Social: mergetest humanoid robot clip");
    const probe = make("News: mergetest regulator probe");
    const file = (topic, body) => db.createMarketTopicSnapshot(topic.id, linkSnapshotTopics(sanitizeTopicSnapshotInput(body), db.listMarketTopics(), topic));
    const snap = { platform: "grok", sourceType: "social", stage: "new", attention: 30, netSentiment: 5 };
    const robot = "A clip of the humanoid robot folding laundry at the mergetest demo is spreading; no independent observer was present and no production date was given.";
    file(demo, { ...snap, analysis: robot, referenceName: "Mergetest humanoid robot demo" });
    file(showcase, { ...snap, sourceType: "news", analysis: robot, referenceName: "Mergetest humanoid robot showcase" });
    file(clip, { ...snap, analysis: robot, referenceName: "Mergetest humanoid robot clip" });
    file(probe, { ...snap, sourceType: "news", analysis: "The regulator opened a mergetest inquiry into braking complaints and asked for records." });
    const mine = (pairs) => pairs.filter((pair) => ids.includes(pair.a.id) && ids.includes(pair.b.id));
    const mineDecisions = (decisions) => decisions.filter((decision) => ids.includes(decision.topicAId) && ids.includes(decision.topicBId));

    // The three robot topics are offered against one another; the probe against nothing.
    let body = await read();
    assert.deepEqual(mine(body.similar).map((pair) => pair.key).sort(), [pairKey(demo.id, showcase.id), pairKey(demo.id, clip.id), pairKey(showcase.id, clip.id)].sort());
    assert.ok(mine(body.similar).every((pair) => pair.score >= 0.35 && pair.shared.tickers.includes("TSLA")));
    assert.deepEqual(mineDecisions(body.mergeDecisions), []);
    // The reference name travels with every snapshot, so the page can compare by it.
    assert.equal(body.topics.find((topic) => topic.id === demo.id).snapshots.at(-1).detail.referenceName, "Mergetest humanoid robot demo");

    // What the AI is told about one topic: the others it may duplicate, seen from that topic.
    let state = merges.loadMergeState();
    assert.deepEqual(merges.duplicatesOf(state, demo.id).map((item) => item.title).sort(), [clip.title, showcase.title].sort());
    assert.deepEqual(merges.duplicatesOf(state, probe.id), []);
    assert.equal(merges.mergedInto(state, demo.id), null);

    // Only an admin may decide on the page.
    assert.equal((await decide({ topicId: demo.id, otherTopicId: clip.id, decision: "separate" })).status, 403);
    user = { id: "b", username: "ray", role: "admin" };
    assert.equal((await decide({ topicId: demo.id, otherTopicId: clip.id, decision: "maybe" })).status, 400);
    assert.equal((await decide({ topicId: demo.id, otherTopicId: demo.id, decision: "merged" })).status, 409);
    assert.equal((await decide({ topicId: demo.id, otherTopicId: 2_000_000_000, decision: "separate" })).status, 409);

    // Kept separate: recorded with the score at that moment, and the pair is not offered again.
    const apart = await decide({ topicId: demo.id, otherTopicId: clip.id, decision: "separate" });
    assert.equal(apart.status, 200);
    assert.deepEqual(
      [apart.body.decision.decision, apart.body.decision.intoTopicId, apart.body.decision.decidedBy, apart.body.decision.decider],
      ["separate", null, "person", "ray"]
    );
    assert.ok(apart.body.decision.score >= 0.35);
    body = await read();
    assert.ok(!mine(body.similar).some((pair) => pair.key === pairKey(demo.id, clip.id)));
    assert.equal(mineDecisions(body.mergeDecisions).length, 1);

    // The AI merges by filing the other topic as a "merged" predecessor: here the showcase is folded into the demo.
    state = merges.loadMergeState();
    assert.equal(merges.mergeBlockedReason(state, demo.id, showcase.id), null);
    const [byAi] = merges.recordMergeDecisions(state, demo.id, [{ otherTopicId: showcase.id, decision: "merged", reason: "Same demo." }], { decidedBy: "ai", decider: "grok" });
    assert.deepEqual([byAi.decision, byAi.intoTopicId, byAi.decidedBy, byAi.decider, byAi.reason], ["merged", demo.id, "ai", "grok", "Same demo."]);
    state = merges.loadMergeState();
    assert.deepEqual([merges.mergedInto(state, showcase.id).topicId, merges.mergedInto(state, showcase.id).title], [demo.id, demo.title]);
    assert.deepEqual(merges.duplicatesOf(state, showcase.id), []);
    body = await read();
    assert.deepEqual(mine(body.similar), []); // demo|clip was dismissed, and the showcase is gone

    // A merge is final, a folded topic cannot be folded again or take another one in, and a pair once kept separate
    // can still be merged.
    assert.equal(db.recordTopicMergeDecision({ topicId: showcase.id, otherTopicId: demo.id, decision: "separate", decidedBy: "person" }), null);
    assert.match(merges.mergeBlockedReason(state, demo.id, showcase.id), /is already merged into/);
    assert.match(merges.mergeBlockedReason(state, clip.id, showcase.id), /was already merged into "Social: mergetest humanoid robot demo"/);
    assert.match(merges.mergeBlockedReason(state, showcase.id, clip.id), /was itself merged into/);
    assert.equal((await decide({ topicId: clip.id, otherTopicId: showcase.id, decision: "merged" })).status, 409);
    const later = await decide({ topicId: demo.id, otherTopicId: clip.id, decision: "merged" });
    assert.equal(later.status, 200);
    assert.deepEqual([later.body.decision.decision, later.body.decision.intoTopicId], ["merged", demo.id]);
    assert.equal((await decide({ topicId: clip.id, otherTopicId: demo.id, decision: "merged" })).status, 409);
    assert.equal(mineDecisions(db.listTopicMergeDecisions()).length, 2);

    // The table refuses rows that make no sense, whatever the caller does.
    const [low, high] = [demo.id, probe.id].sort((x, y) => x - y);
    assert.notEqual(psql(`INSERT INTO market_topic_merge_decisions (topic_a_id, topic_b_id, decision, decided_by) VALUES (${high}, ${low}, 'separate', 'ai')`).status, 0);
    assert.notEqual(psql(`INSERT INTO market_topic_merge_decisions (topic_a_id, topic_b_id, decision, decided_by) VALUES (${low}, ${high}, 'merged', 'ai')`).status, 0);
    assert.notEqual(psql(`INSERT INTO market_topic_merge_decisions (topic_a_id, topic_b_id, decision, into_topic_id, decided_by) VALUES (${low}, ${high}, 'merged', ${clip.id}, 'ai')`).status, 0);
  } finally {
    if (ids.length) psql(`DELETE FROM market_topics WHERE id IN (${ids.map(Number).join(",")})`);
    await new Promise((resolve) => server.close(resolve));
  }
});
