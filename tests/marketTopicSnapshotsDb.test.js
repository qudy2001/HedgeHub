import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Integration test against a throwaway Postgres database (see tests/analysisTaskClaim.test.js for the setup).
// Skipped unless HEDGEHUB_TEST_DATABASE_URL is set and psql is installed. Run the integration files one at a time
// (node --test --test-concurrency=1 ...): each one bootstraps the schema when it imports db-postgres.js.
const testUrl = process.env.HEDGEHUB_TEST_DATABASE_URL;
const hasPsql = spawnSync("psql", ["--version"]).status === 0;
const skip = !testUrl || !hasPsql ? "set HEDGEHUB_TEST_DATABASE_URL (database name must contain 'test') and install psql" : false;

test("topic snapshots are stored in full, versions are numbered by HedgeHub, and the topic itself is untouched", { skip }, async () => {
  assert.match(new URL(testUrl).pathname, /test/i, "refusing to run against a database whose name does not contain 'test'");
  process.env.DATABASE_URL = testUrl; // read by db-postgres.js at import time
  const db = await import("../server/db-postgres.js");
  const { sanitizeMarketTopicInput } = await import("../shared/marketTopics.js");
  const { linkSnapshotTopics, sanitizeTopicSnapshotInput, withAttentionChange } = await import("../shared/topicSnapshots.js");
  const { radarPayload } = await import("../shared/topicRadar.js");

  const psql = (sql) => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", testUrl, "-c", sql], { encoding: "utf8" });
  const fields = { weight: 60, bullishScore: 55, bearishScore: 30, summary: "As of today." };
  const ids = [];
  const base = { platform: "grok", sourceType: "social", attention: 40, netSentiment: 20, stage: "new", analysis: "First read." };
  const file = (topic, body) =>
    db.createMarketTopicSnapshot(topic.id, linkSnapshotTopics(sanitizeTopicSnapshotInput(body), db.listMarketTopics(), topic));

  try {
    const topic = db.createMarketTopic(
      sanitizeMarketTopicInput({ title: "Social: snapshot test robotaxi", ...fields, category: "social", symbols: ["TSLA"] })
    );
    const other = db.createMarketTopic(sanitizeMarketTopicInput({ title: "TSLA: snapshot test outlook", ...fields, category: "ticker", symbols: ["TSLA"] }));
    ids.push(topic.id, other.id);
    assert.deepEqual(db.listMarketTopicSnapshots(topic.id), []);

    // The first snapshot opens version 1, whatever the AI says about versions.
    const first = file(topic, base);
    assert.equal(first.topicId, topic.id);
    assert.equal(first.version, 1);
    assert.equal(first.versionTitle, "Initial version");
    assert.equal(first.versionReason, null);
    assert.equal(first.platform, "grok");
    assert.equal(first.attentionBasis, "estimated");
    assert.equal(first.manipulationRisk, "low");
    assert.equal(first.attentionOutlook, null);
    assert.deepEqual(first.detail, { confirmed: [], unconfirmed: [], voices: [], events: [], relations: [], predecessors: [] });
    assert.ok(!Number.isNaN(Date.parse(first.recordedAt)));

    // A later one stays in the version and carries its name forward. Text with quotes, backslashes, dollar signs and
    // Chinese comes back exactly as sent, in columns and inside the JSON detail alike.
    const awkward = `It's "priced in" \\ $TSLA $$ 热度回落; DROP TABLE market_topics; --\nsecond line`;
    const second = file(topic, {
      ...base,
      attention: 58,
      netSentiment: 34,
      stage: "developing",
      attentionBasis: "observed",
      manipulationRisk: "high",
      analysis: awkward,
      outlook: { attention: "rising", sentiment: "improving", conviction: "medium", reason: awkward },
      confirmed: [{ text: awkward, source: "Company statement", date: "2026-12-08", url: "https://example.com/pr?a=1&b='x'" }],
      unconfirmed: [{ text: "Fleet of 500 at launch." }],
      voices: [{ name: "@o'brien", kind: "account", note: "First thread." }],
      events: [{ date: "2026-12-18", label: "Launch event" }],
      relations: [
        { target: "tsla: SNAPSHOT test outlook", targetType: "topic", direction: "supports", strength: 70, reason: awkward, sources: ["Reuters, 2026-12-08"] },
        { target: "nvda", targetType: "ticker", direction: "opposes", strength: 20, reason: "Rotation." },
        { target: "Snapshot test theme with no topic", targetType: "topic", direction: "supports", strength: 35, reason: "Same crowd." }
      ],
      predecessors: [{ title: "Social: snapshot test long gone", relation: "split" }]
    });
    assert.equal(second.version, 1);
    assert.equal(second.versionTitle, "Initial version");
    assert.equal(second.analysis, awkward);
    assert.equal(second.outlookReason, awkward);
    assert.equal(second.attentionOutlook, "rising");
    assert.equal(second.sentimentOutlook, "improving");
    assert.equal(second.outlookConviction, "medium");
    assert.equal(second.manipulationRisk, "high");
    assert.equal(second.detail.confirmed[0].text, awkward);
    assert.equal(second.detail.confirmed[0].url, "https://example.com/pr?a=1&b=%27x%27");
    assert.equal(second.detail.voices[0].name, "@o'brien");
    assert.deepEqual(second.detail.relations[0], {
      target: "TSLA: snapshot test outlook",
      targetId: other.id,
      targetType: "topic",
      direction: "supports",
      strength: 70,
      value: 0.7,
      reason: awkward,
      sources: ["Reuters, 2026-12-08"]
    });
    assert.equal(second.detail.relations[1].target, "NVDA");
    assert.equal(second.detail.relations[1].value, -0.2);
    assert.equal(second.detail.relations[2].target, "Snapshot test theme with no topic");
    assert.equal(second.detail.relations[2].targetId, null);
    assert.deepEqual(second.detail.predecessors, [{ title: "Social: snapshot test long gone", relation: "split" }]);
    assert.equal(psql("SELECT to_regclass('market_topics') IS NOT NULL").stdout.trim(), "t", "the awkward text ran nothing");

    // The core claim changed: the next version opens, with its name and reason on that row only.
    const third = file(topic, {
      ...base,
      attention: 81,
      netSentiment: 45,
      stage: "active",
      newVersion: true,
      versionTitle: "Launch date confirmed",
      versionReason: "The rumour became a dated launch."
    });
    assert.equal(third.version, 2);
    assert.equal(third.versionTitle, "Launch date confirmed");
    assert.equal(third.versionReason, "The rumour became a dated launch.");
    const fourth = file(topic, { ...base, attention: 76, netSentiment: 41, stage: "active" });
    assert.equal(fourth.version, 2);
    assert.equal(fourth.versionTitle, "Launch date confirmed");
    assert.equal(fourth.versionReason, null);

    // Read back newest first, with the move in attention since the snapshot before.
    const series = withAttentionChange(db.listMarketTopicSnapshots(topic.id));
    assert.deepEqual(series.map((snapshot) => snapshot.id), [fourth.id, third.id, second.id, first.id]);
    assert.deepEqual(series.map((snapshot) => snapshot.attentionChange), [-5, 23, 18, null]);
    assert.deepEqual(series.map((snapshot) => snapshot.version), [2, 2, 1, 1]);
    assert.deepEqual(db.listMarketTopicSnapshots(topic.id, 2).map((snapshot) => snapshot.id), [fourth.id, third.id]);

    // Versions are counted per topic.
    assert.equal(file(other, { ...base, sourceType: "news", newVersion: true, versionTitle: "Opening", versionReason: "First." }).version, 1);
    assert.equal(db.listMarketTopicSnapshots(other.id)[0].versionTitle, "Opening");

    // The radar page reads every topic's recent snapshots in one go, oldest first, and leaves old ones out.
    const mine = (rows) => rows.filter((row) => ids.includes(row.topicId)).map((row) => row.id);
    const fifth = db.listMarketTopicSnapshots(other.id)[0];
    assert.deepEqual(mine(db.listRecentMarketTopicSnapshots(100)), [first.id, second.id, third.id, fourth.id, fifth.id]);
    psql(`UPDATE market_topic_snapshots SET recorded_at = NOW() - INTERVAL '200 days' WHERE id = ${Number(first.id)}`);
    assert.deepEqual(mine(db.listRecentMarketTopicSnapshots(100)), [second.id, third.id, fourth.id, fifth.id]);
    assert.deepEqual(mine(db.listRecentMarketTopicSnapshots(400)), [first.id, second.id, third.id, fourth.id, fifth.id]);
    const page = radarPayload(db.listMarketTopics(), db.listRecentMarketTopicSnapshots(100)).filter((item) => ids.includes(item.id));
    assert.deepEqual(page.map((item) => [item.title, item.snapshots.length]).sort(), [[other.title, 1], [topic.title, 3]].sort());
    const shown = page.find((item) => item.id === topic.id).snapshots;
    assert.equal(shown.at(-1).id, fourth.id);
    assert.ok(shown.at(-1).analysis && shown[0].analysis === undefined);
    psql(`UPDATE market_topic_snapshots SET recorded_at = NOW() - INTERVAL '3 days' WHERE id = ${Number(first.id)}`);

    // Filing snapshots leaves the topic exactly as it was: no score, summary or updated-at change.
    const after = db.listMarketTopics().find((item) => item.id === topic.id);
    for (const key of ["weight", "bullishScore", "bearishScore", "summary", "status", "category", "updatedAt"]) {
      assert.deepEqual(after[key], topic[key], key);
    }

    // The database itself refuses values outside the scales, and a snapshot for a topic that does not exist is not stored.
    assert.throws(() => db.createMarketTopicSnapshot(topic.id, { ...sanitizeTopicSnapshotInput(base), attention: 101 }));
    assert.throws(() => db.createMarketTopicSnapshot(topic.id, { ...sanitizeTopicSnapshotInput(base), stage: "peaking" }));
    assert.equal(db.createMarketTopicSnapshot(2147483000, sanitizeTopicSnapshotInput(base)), null);
    assert.equal(db.listMarketTopicSnapshots(topic.id).length, 4);

    // Deleting a topic takes its snapshots with it.
    psql(`DELETE FROM market_topics WHERE id = ${Number(other.id)}`);
    assert.equal(psql(`SELECT COUNT(*) FROM market_topic_snapshots WHERE topic_id = ${Number(other.id)}`).stdout.trim(), "0");
  } finally {
    if (ids.length) psql(`DELETE FROM market_topics WHERE id IN (${ids.map(Number).join(",")})`);
  }
});
