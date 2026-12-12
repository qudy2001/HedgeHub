import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_OUTLOOK_WEIGHT,
  dampedTrend,
  layoutNetwork,
  networkAt,
  networkSteps,
  prepareRadar,
  quadrantModel,
  radarPayload,
  streamModel,
  timelineModel,
  topicMentionsTicker
} from "../shared/topicRadar.js";
import { sampleTopicRadar } from "../shared/topicRadarSample.js";
import * as snapshotRules from "../shared/topicSnapshots.js";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-10T15:00:00Z");
let nextId = 1;
// A run `daysAgo` days back at 12:00 UTC.
const run = (daysAgo, attention, netSentiment, extra = {}) => ({
  id: nextId++,
  recordedAt: new Date(Date.parse("2026-12-10T12:00:00Z") - daysAgo * DAY).toISOString(),
  platform: "grok",
  sourceType: "social",
  attention,
  attentionBasis: "estimated",
  netSentiment,
  manipulationRisk: "low",
  stage: "active",
  version: 1,
  versionTitle: "Initial version",
  versionReason: null,
  detail: {},
  ...extra
});
const topic = (id, title, snapshots) => ({ id, title, category: "social", symbols: [], status: "active", snapshots });
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test("a topic is read through one source at a time, oldest run first, and only if it has a run in the window", () => {
  const both = topic(1, "Both", [
    run(1, 50, 10, { sourceType: "news", platform: "gemini" }),
    run(3, 40, 5),
    run(0, 60, 20)
  ]);
  const old = topic(2, "Old", [run(45, 30, 0)]);
  const all = prepareRadar([both, old], { now: NOW, days: 30 });
  assert.deepEqual(all.map((item) => item.id), [1]);
  assert.equal(all[0].sourceType, "social"); // the source of its newest snapshot
  assert.deepEqual(all[0].runs.map((item) => item.attention), [40, 60]);
  assert.equal(all[0].latest.attention, 60);
  assert.deepEqual(prepareRadar([both, old], { now: NOW, days: 30, source: "news" })[0].runs.map((item) => item.attention), [50]);
  assert.deepEqual(prepareRadar([both, old], { now: NOW, days: 90 }).map((item) => item.id), [1, 2]);
  assert.deepEqual(prepareRadar([], { now: NOW }), []);
  assert.deepEqual(prepareRadar(undefined, { now: NOW }), []);
});

test("the stream carries a run forward for up to four days, then lets the topic drop to zero", () => {
  const prepared = prepareRadar([topic(1, "Fresh", [run(9, 20, 30), run(2, 40, 30), run(0, 50, 30)]), topic(2, "Quiet", [run(8, 30, -40)])], { now: NOW, days: 30 });
  const stream = streamModel(prepared, { now: NOW, days: 30 });
  // The window shrinks to the days that hold data: the day before the first run through today.
  assert.equal(stream.days.length, 11);
  assert.equal(new Date(stream.days.at(-1)).toISOString(), "2026-12-10T00:00:00.000Z");
  const fresh = stream.bands.find((band) => band.id === 1);
  const quiet = stream.bands.find((band) => band.id === 2);
  // A run at noon counts for its own day and the three after it (the fourth day's close is 4.5 days on).
  //                         -10 -9  -8  -7  -6  -5 -4 -3  -2  -1  today
  assert.deepEqual(fresh.values, [0, 20, 20, 20, 20, 0, 0, 0, 40, 40, 50]);
  assert.deepEqual(quiet.values, [0, 0, 30, 30, 30, 30, 0, 0, 0, 0, 0]);
  assert.equal(fresh.tone, "bullish");
  assert.equal(quiet.tone, "bearish");

  // A single fresh run still gets a week to be drawn in.
  const single = streamModel(prepareRadar([topic(3, "New", [run(0, 55, 0)])], { now: NOW }), { now: NOW });
  assert.equal(single.days.length, 7);
  assert.deepEqual(single.bands[0].values, [0, 0, 0, 0, 0, 0, 55]);
  assert.equal(single.bands[0].tone, "neutral");
  assert.deepEqual(streamModel([], { now: NOW }), { days: [], bands: [], events: [] });
});

test("each stream band carries its hover card: sentiment per day, the newest readings, and evidence and sources with links first", () => {
  const detail = {
    confirmed: [{ text: "No link." }, { text: "Filed with a link.", source: "Newswire", date: "2026-12-08", url: "https://example.com/a" }],
    unconfirmed: [{ text: "A rumour.", url: "https://example.com/b" }, { text: "Another rumour." }],
    voices: [{ name: "@plain", kind: "account" }, { name: "Outlet", kind: "outlet", url: "https://example.com/outlet" }]
  };
  const latest = run(0, 50, 30, { analysis: `${"Long read. ".repeat(40)}`, attentionOutlook: "rising", sentimentOutlook: "steady", outlookConviction: "medium", detail });
  const prepared = prepareRadar([topic(1, "Fresh", [run(9, 20, -10), run(2, 40, 12), latest])], { now: NOW, days: 30 });
  const [band] = streamModel(prepared, { now: NOW, days: 30 }).bands;
  // The same run that gives a day its attention gives it its sentiment; a stale day has neither.
  assert.deepEqual(band.sentiment, [null, -10, -10, -10, -10, null, null, null, 12, 12, 30]);
  assert.equal(band.info.attention, 50);
  assert.equal(band.info.netSentiment, 30);
  assert.equal(band.info.runs, 3);
  assert.equal(band.info.change, 30); // against the run current seven days earlier (attention 20)
  assert.deepEqual(band.info.outlook, { attention: "rising", sentiment: "steady", conviction: "medium" });
  assert.ok(band.info.excerpt.length <= 280 && band.info.excerpt.endsWith("…"));
  // Three pieces at most, those with a link first, confirmed before unconfirmed within each group.
  assert.deepEqual(band.info.evidence.map((item) => [item.text, item.confirmed, item.url]), [
    ["Filed with a link.", true, "https://example.com/a"],
    ["A rumour.", false, "https://example.com/b"],
    ["No link.", true, null]
  ]);
  assert.deepEqual(band.info.evidenceCount, { confirmed: 2, unconfirmed: 2 });
  assert.deepEqual(band.info.sources.map((source) => source.name), ["Outlet", "@plain"]);
  assert.equal(band.info.sourceCount, 2);

  // A first run has nothing to be compared with, and a snapshot without detail still gives a card.
  const bare = streamModel(prepareRadar([topic(2, "New", [run(0, 55, 0)])], { now: NOW }), { now: NOW }).bands[0].info;
  assert.equal(bare.change, null);
  assert.equal(bare.outlook, null);
  assert.deepEqual([bare.evidence, bare.sources, bare.excerpt], [[], [], null]);
});

test("the stream keeps the eight largest topics, folds the rest into one band and marks dated events once per day", () => {
  const many = Array.from({ length: 11 }, (_, index) =>
    topic(index + 1, `Topic ${index + 1}`, [run(1, 10 + index * 5, 0, { detail: { events: [{ date: "2026-12-08", label: `Event ${index + 1}` }, { date: "2027-03-01", label: "Far away" }] } })])
  );
  const stream = streamModel(prepareRadar(many, { now: NOW }), { now: NOW });
  assert.equal(stream.bands.length, 9);
  const other = stream.bands.find((band) => band.id === "other");
  assert.equal(other.title, "3 other topics");
  assert.equal(other.values.at(-1), 10 + 15 + 20);
  // The folded topics are listed for the band's card, the one with most attention today first.
  assert.deepEqual(other.members.map((member) => [member.id, member.attention]), [[3, 20], [2, 15], [1, 10]]);
  assert.deepEqual(stream.bands.filter((band) => band.id !== "other").map((band) => band.id).sort((a, b) => a - b), [4, 5, 6, 7, 8, 9, 10, 11]);
  // One marker for the day, taken from the topic with the most attention; the far-off date is outside the chart.
  assert.deepEqual(stream.events.map((event) => event.label), ["Event 11"]);
});

test("damped trend: needs three points, follows a steady rise with fading steps, and respects the scale", () => {
  assert.equal(dampedTrend([10, 20]), null);
  const rising = dampedTrend([10, 20, 30, 40, 50], 5, { min: 0, max: 100 });
  assert.equal(rising.path.length, 5);
  assert.ok(rising.path[0] > 50 && rising.path[4] > rising.path[0], JSON.stringify(rising.path));
  const steps = rising.path.map((value, index) => value - (index ? rising.path[index - 1] : 50));
  assert.ok(steps[4] < steps[1], "each step ahead is smaller than the one before");
  const flat = dampedTrend([40, 40, 40, 40], 5, { floor: 3 });
  flat.path.forEach((value) => near(value, 40));
  assert.equal(flat.sigma, 3); // never claims more certainty than the floor
  assert.ok(dampedTrend([80, 90, 97, 100, 100], 5, { min: 0, max: 100 }).path.every((value) => value <= 100));
  assert.ok(dampedTrend([-60, -80, -95, -100], 5, { min: -100, max: 100 }).path.every((value) => value >= -100));
});

test("quadrant: momentum is the 7-day change, the trail is one point per run, stale topics are left out", () => {
  const climbing = topic(1, "Climbing", [run(10, 20, -10), run(8, 24, -5), run(6, 30, 0), run(3, 44, 12), run(1, 52, 20), run(0, 60, 26)]);
  const stale = topic(2, "Stale", [run(12, 70, 40), run(9, 60, 30)]);
  const single = topic(3, "Single", [run(0, 35, -30, { manipulationRisk: "high" })]);
  const model = quadrantModel(prepareRadar([climbing, stale, single], { now: NOW, days: 30 }), { now: NOW });
  assert.deepEqual(model.topics.map((item) => item.id).sort(), [1, 3]);

  const c = model.topics.find((item) => item.id === 1);
  assert.equal(c.trail.length, 6);
  // Today's 60 against the run current seven days ago (the one from eight days back: 24).
  assert.equal(c.x, 60 - 24);
  assert.equal(c.y, 26);
  assert.equal(c.trail[0].x, 0); // nothing earlier to compare the first run with
  assert.equal(c.trail[3].x, 44 - 20); // three days ago vs ten days ago
  assert.equal(c.tone, "bullish");
  assert.ok(c.model, "six runs are enough for a model projection");
  assert.ok(c.model.sigmaX >= 3 * Math.sqrt(5) - 1e-9 && c.model.sigmaY >= 4 * Math.sqrt(5) - 1e-9);
  assert.ok(c.model.attention > 60, "the trend carries attention on");
  assert.equal(c.ai, null);
  assert.equal(c.blend.basis, "model");
  assert.deepEqual({ x: c.blend.x, y: c.blend.y }, c.model.end);
  assert.equal(c.agreement, null);

  const s = model.topics.find((item) => item.id === 3);
  assert.equal(s.x, 0);
  assert.equal(s.model, null); // fewer than three runs: no model, and no outlook either
  assert.equal(s.blend, null);
  assert.equal(s.manipulationRisk, "high");
  assert.ok(model.xMax >= 40 && model.xMax <= 100 && model.yMax >= 60 && model.yMax <= 100);
});

test("quadrant: the AI's direction is blended with the model by its stated conviction", () => {
  const series = (outlook) =>
    topic(1, "Blend", [run(6, 40, 0), run(5, 42, 2), run(4, 41, 1), run(3, 43, 3), run(2, 42, 2), run(1, 44, 4), run(0, 43, 3, outlook)]);
  const at = (outlook) => quadrantModel(prepareRadar([series(outlook)], { now: NOW }), { now: NOW }).topics[0];

  const none = at({});
  const high = at({ attentionOutlook: "rising", sentimentOutlook: "worsening", outlookConviction: "high", outlookReason: "Event next week." });
  const low = at({ attentionOutlook: "rising", sentimentOutlook: "worsening", outlookConviction: "low", outlookReason: "Event next week." });
  // Direction only: the size of the AI's move is the topic's own typical move (here the 10-point default).
  near(high.ai.y, 3 - 10);
  assert.ok(high.ai.x > high.model.end.x, "rising attention sits to the right of a flat model");
  assert.equal(high.ai.reason, "Event next week.");
  for (const [result, weight] of [[high, AI_OUTLOOK_WEIGHT.high], [low, AI_OUTLOOK_WEIGHT.low]]) {
    assert.equal(result.blend.basis, "blend");
    assert.equal(result.blend.aiWeight, weight);
    near(result.blend.x, result.model.end.x + (result.ai.x - result.model.end.x) * weight);
    near(result.blend.y, result.model.end.y + (result.ai.y - result.model.end.y) * weight);
  }
  assert.ok(Math.abs(high.blend.y - high.ai.y) < Math.abs(low.blend.y - low.ai.y), "high conviction pulls the blend closer to the AI");
  assert.equal(high.agreement, "diverges"); // the model sees a flat series; the AI calls a move outside its 80% range
  assert.deepEqual(none.model, high.model); // the outlook never changes the model itself

  // Steady on both axes is a call to stay put.
  const steady = at({ attentionOutlook: "steady", sentimentOutlook: "steady", outlookConviction: "medium" });
  near(steady.ai.y, 3);
  assert.equal(steady.agreement, "consistent");

  // With too few runs for a model the AI's call stands alone, and a far-off call on a quiet series diverges.
  const young = quadrantModel(prepareRadar([topic(2, "Young", [run(0, 30, 0, { attentionOutlook: "fading", sentimentOutlook: "improving", outlookConviction: "medium" })])], { now: NOW }), { now: NOW }).topics[0];
  assert.equal(young.model, null);
  assert.equal(young.blend.basis, "ai");
  near(young.blend.x, -10);
  near(young.blend.y, 10);
});

test("network: nodes and links as of a day, unknown themes kept apart, replay steps from the run days", () => {
  const relation = (target, targetType, value, extra = {}) => ({
    target, targetType, direction: value > 0 ? "supports" : "opposes", strength: Math.abs(value) * 100, value, reason: `why ${target}`, sources: [], ...extra
  });
  const a = topic(1, "Social: A", [
    run(5, 30, 10, { detail: { relations: [relation("TSLA", "ticker", 0.4)] } }),
    run(0, 50, 20, { detail: { relations: [relation("TSLA", "ticker", 0.7), relation("News: B", "topic", -0.5, { targetId: 2 }), relation("Ghost theme", "topic", 0.3, { targetId: null }), relation("No Analysis Yet", "topic", 0.2, { targetId: null })] } })
  ]);
  const b = topic(2, "News: B", [run(0, 40, -20, { sourceType: "news", detail: { relations: [relation("Social: A", "topic", -0.8, { targetId: 1 }), relation("TSLA", "ticker", -0.2)] } })]);
  const index = [{ id: 1, title: "Social: A" }, { id: 2, title: "News: B" }, { id: 3, title: "No analysis yet" }];
  const prepared = prepareRadar([a, b], { now: NOW });

  assert.deepEqual(networkSteps(prepared).map((day) => new Date(day).toISOString().slice(0, 10)), ["2026-12-05", "2026-12-10"]);

  const today = networkAt(prepared, index, NOW);
  const node = (id) => today.nodes.find((item) => item.id === id);
  assert.deepEqual(today.nodes.map((item) => item.id).sort(), ["s:TSLA", "t:1", "t:2", "t:3", "u:ghosttheme"]);
  assert.equal(node("t:1").kind, "social");
  assert.equal(node("t:2").kind, "news");
  assert.equal(node("s:TSLA").kind, "ticker");
  assert.equal(node("u:ghosttheme").kind, "unresearched");
  assert.equal(node("u:ghosttheme").label, "Ghost theme");
  // A theme filed without a topic joins the real topic once one with that title exists.
  assert.equal(node("t:3").kind, "unanalysed");
  assert.equal(node("t:3").label, "No analysis yet");
  assert.equal(node("t:1").degree, 4);

  const edge = (id) => today.edges.find((item) => item.id === id);
  assert.equal(today.edges.length, 5);
  // Both topics reported the A-B link: the stronger report is drawn, the other is kept beside it.
  assert.equal(edge("t:1|t:2").value, -0.8);
  assert.equal(edge("t:1|t:2").reportedBy, "News: B");
  assert.equal(edge("t:1|t:2").alsoReported.value, -0.5);
  // First observed five days ago, when the link was first filed; the value is today's.
  assert.equal(edge("s:TSLA|t:1").value, 0.7);
  assert.equal(edge("s:TSLA|t:1").firstSeen.slice(0, 10), "2026-12-05");
  assert.equal(edge("s:TSLA|t:1").asOf.slice(0, 10), "2026-12-10");

  // Five days ago only A existed, with its one link at its first strength.
  const earlier = networkAt(prepared, index, NOW - 5 * DAY);
  assert.deepEqual(earlier.nodes.map((item) => item.id).sort(), ["s:TSLA", "t:1"]);
  assert.equal(earlier.edges[0].value, 0.4);
  assert.deepEqual(networkAt(prepared, index, NOW - 20 * DAY), { nodes: [], edges: [] });

  // A long history is thinned to an even spread that still starts on the first run day and ends on the last.
  const long = prepareRadar([topic(9, "Long", Array.from({ length: 60 }, (_, i) => run(i, 30, 0)))], { now: NOW, days: 90 });
  const thinned = networkSteps(long);
  assert.equal(thinned.length, 24);
  assert.equal(new Date(thinned[0]).toISOString().slice(0, 10), "2026-10-12");
  assert.equal(new Date(thinned.at(-1)).toISOString().slice(0, 10), "2026-12-10");
  assert.deepEqual([...thinned].sort((a, b) => a - b), thinned);
});

test("network layout is repeatable, keeps every node inside the frame and apart from the others", () => {
  const sample = sampleTopicRadar(NOW);
  const prepared = prepareRadar(sample.topics, { now: NOW, days: 90 });
  const { nodes, edges } = networkAt(prepared, sample.topicIndex, NOW);
  assert.ok(nodes.length >= 10 && edges.length >= 10);
  const first = layoutNetwork(nodes, edges, { width: 760, height: 440, padding: 56 });
  const second = layoutNetwork([...nodes].reverse(), [...edges].reverse(), { width: 760, height: 440, padding: 56 });
  for (const item of nodes) {
    const position = first.get(item.id);
    assert.ok(position.x >= 55 && position.x <= 705 && position.y >= 55 && position.y <= 385, `${item.id} at ${position.x},${position.y}`);
    near(position.x, second.get(item.id).x, 1e-6);
    near(position.y, second.get(item.id).y, 1e-6);
  }
  const points = [...first.values()];
  let closest = Infinity;
  points.forEach((p, i) => points.slice(i + 1).forEach((q) => (closest = Math.min(closest, Math.hypot(p.x - q.x, p.y - q.y)))));
  assert.ok(closest > 30, `two nodes are only ${closest.toFixed(1)} apart`);
  assert.equal(layoutNetwork([], []).size, 0);
  assert.deepEqual([...layoutNetwork([{ id: "t:1", degree: 0 }], []).values()], [{ x: 380, y: 220 }]);
});

test("timeline: versions follow the AI's version numbers, an analysed topic runs to today, lineage is kept", () => {
  const launch = topic(1, "Launch", [
    run(20, 20, 0, { stage: "new", versionTitle: "Speculation", versionReason: "First report." }),
    run(15, 30, 5, { stage: "developing", versionTitle: "Speculation" }),
    run(10, 50, 20, { version: 2, versionTitle: "Date confirmed", versionReason: "Company statement.", stage: "active", detail: { predecessors: [{ title: "Rollout", relation: "merged", topicId: 2 }, { title: "Long gone", relation: "split" }], events: [{ date: "2026-12-01", label: "Statement" }] } }),
    run(1, 60, 25, { version: 2, versionTitle: "Date confirmed", stage: "active", platform: "chatgpt", detail: { predecessors: [{ title: "rollout", relation: "merged", topicId: 2 }], events: [{ date: "2026-12-01", label: "Statement" }] } })
  ]);
  const rollout = topic(2, "Rollout", [run(25, 40, 10), run(12, 15, 0, { stage: "fading" })]);
  const model = timelineModel(prepareRadar([launch, rollout], { now: NOW, days: 90 }), { now: NOW, days: 90 });
  assert.deepEqual(model.lanes.map((lane) => lane.id), [2, 1]); // oldest first

  const lane = model.lanes[1];
  assert.equal(lane.live, true);
  assert.deepEqual(lane.versions.map((v) => [v.version, v.title, v.reason, v.runs, v.stage, v.current, v.open]), [
    [1, "Speculation", "First report.", 2, "developing", false, false],
    [2, "Date confirmed", "Company statement.", 2, "active", true, true]
  ]);
  assert.equal(lane.versions[0].to, lane.versions[1].from); // a version ends where the next begins
  assert.equal(lane.versions[1].to, NOW); // still being analysed: drawn up to today
  assert.deepEqual(lane.versions[1].platforms, ["grok", "chatgpt"]);
  assert.deepEqual(lane.events.map((event) => event.label), ["Statement"]);
  assert.deepEqual(lane.lineage.map((item) => [item.title, item.relation, item.topicId, item.shown]), [
    ["Rollout", "merged", 2, true],
    ["Long gone", "split", null, false]
  ]);
  assert.equal(new Date(lane.lineage[0].at).toISOString().slice(0, 10), "2026-11-30");

  // A topic nobody analyses any more ends at its last run.
  const closed = model.lanes[0];
  assert.equal(closed.live, false);
  assert.equal(closed.versions[0].to, closed.versions[0].lastT);
  assert.equal(closed.versions[0].open, false);
});

test("the page payload keeps long text only on each topic's newest snapshot", () => {
  const detail = { confirmed: [{ text: "x" }], voices: [{ name: "@a", kind: "account" }], relations: [{ target: "TSLA" }], events: [], predecessors: [] };
  const rows = [
    { id: 2, topicId: 7, recordedAt: "2026-12-09T12:00:00Z", analysis: "new", detail },
    { id: 1, topicId: 7, recordedAt: "2026-12-08T12:00:00Z", analysis: "old", detail }
  ];
  const payload = radarPayload([{ id: 7, title: "With runs", category: "social", symbols: ["TSLA"], status: "active" }, { id: 8, title: "No runs", status: "active" }], rows);
  assert.deepEqual(payload.map((item) => item.id), [7]);
  const [older, newest] = payload[0].snapshots;
  assert.equal(older.id, 1);
  assert.equal(older.analysis, undefined);
  assert.deepEqual(Object.keys(older.detail).sort(), ["events", "predecessors", "relations"]);
  assert.equal(newest.analysis, "new");
  assert.deepEqual(newest.detail, detail);
});

test("the sample data has the same shape and values a real submission is held to", () => {
  const sample = sampleTopicRadar(NOW);
  assert.equal(sample.sample, true);
  assert.equal(sample.topics.length, 11);
  for (const item of sample.topics) {
    assert.ok(item.snapshots.length >= 5, item.title);
    let version = 0;
    item.snapshots.forEach((snapshot, index) => {
      const at = `${item.title} #${index}`;
      assert.ok(Date.parse(snapshot.recordedAt) <= NOW, at);
      assert.ok(snapshotRules.SNAPSHOT_PLATFORMS.includes(snapshot.platform), at);
      assert.ok(snapshotRules.SNAPSHOT_SOURCE_TYPES.includes(snapshot.sourceType), at);
      assert.ok(snapshotRules.SNAPSHOT_STAGES.includes(snapshot.stage), at);
      assert.ok(snapshotRules.SNAPSHOT_RISK_LEVELS.includes(snapshot.manipulationRisk), at);
      assert.ok(Number.isInteger(snapshot.attention) && snapshot.attention >= 0 && snapshot.attention <= 100, at);
      assert.ok(Number.isInteger(snapshot.netSentiment) && snapshot.netSentiment >= -100 && snapshot.netSentiment <= 100, at);
      assert.ok(snapshot.version === version || snapshot.version === version + 1, `${at}: versions go up one at a time`);
      if (snapshot.version !== version) assert.ok(snapshot.versionReason, `${at}: a new version says why`);
      version = snapshot.version;
      for (const relation of snapshot.detail.relations) {
        assert.ok(snapshotRules.RELATION_DIRECTIONS.includes(relation.direction) && relation.strength >= 1 && relation.strength <= 100, at);
        assert.equal(Math.sign(relation.value), relation.direction === "supports" ? 1 : -1, at);
      }
    });
    assert.ok(item.snapshots.at(-1).analysis, item.title);
  }
  // It exercises every part of the page: versions, lineage, an unresearched theme, outlooks, high manipulation risk.
  const prepared = prepareRadar(sample.topics, { now: NOW, days: 90 });
  const timeline = timelineModel(prepared, { now: NOW });
  assert.ok(timeline.lanes.some((lane) => lane.versions.length === 3));
  assert.ok(timeline.lanes.some((lane) => lane.lineage.some((item) => item.shown && item.relation === "merged")));
  assert.ok(timeline.lanes.some((lane) => lane.lineage.some((item) => item.shown && item.relation === "split")));
  assert.ok(networkAt(prepared, sample.topicIndex, NOW).nodes.some((item) => item.kind === "unresearched"));
  const quadrant = quadrantModel(prepared, { now: NOW });
  assert.ok(quadrant.topics.length >= 8);
  assert.ok(quadrant.topics.some((item) => item.blend?.basis === "blend") && quadrant.topics.some((item) => item.manipulationRisk === "high"));
  assert.ok(quadrant.topics.some((item) => item.agreement === "consistent"));
  assert.equal(streamModel(prepareRadar(sample.topics, { now: NOW, days: 30 }), { now: NOW, days: 30 }).days.length, 30);
  // ... and the possible duplicates: one pair waiting, one merge and one "kept separate" already decided.
  assert.deepEqual(sample.similar.map((pair) => [pair.a.title, pair.b.title]), [["Social: Humanoid robot demo", "News: Optimus robot showcase"]]);
  assert.ok(sample.similar[0].score >= 0.35 && sample.similar[0].shared.tickers.includes("TSLA") && sample.similar[0].shared.eventDates.length === 1);
  assert.deepEqual(sample.mergeDecisions.map((decision) => decision.decision).sort(), ["merged", "separate"]);
  const decided = timelineModel(prepared, { now: NOW, decisions: sample.mergeDecisions, topicIndex: sample.topicIndex });
  assert.equal(decided.lanes.find((lane) => lane.title === "Social: FSD v12 rollout").mergedInto.title, "Social: TSLA robotaxi launch");
});

test("timeline: a merge decided on the page shows as lineage and ends the folded topic's lane", () => {
  const keep = topic(1, "Launch", [run(6, 40, 10), run(1, 55, 15)]);
  const fold = topic(2, "Launch chatter", [run(5, 20, 5), run(1, 22, 5)]);
  const decisions = [
    { id: 1, topicAId: 1, topicBId: 2, decision: "merged", intoTopicId: 1, decidedBy: "person", decider: "ray", decidedAt: new Date(NOW - 3_600_000).toISOString() },
    { id: 2, topicAId: 1, topicBId: 3, decision: "separate", intoTopicId: null, decidedBy: "ai", decider: "grok", decidedAt: new Date(NOW).toISOString() }
  ];
  const prepared = prepareRadar([keep, fold], { now: NOW, days: 30 });
  const plain = timelineModel(prepared, { now: NOW });
  assert.deepEqual(plain.lanes.map((lane) => [lane.id, lane.live, lane.mergedInto, lane.lineage.length]), [[1, true, null, 0], [2, true, null, 0]]);
  const model = timelineModel(prepared, { now: NOW, decisions, topicIndex: [{ id: 1, title: "Launch" }, { id: 2, title: "Launch chatter" }] });
  const [kept, folded] = model.lanes;
  assert.deepEqual(kept.lineage.map((item) => [item.title, item.relation, item.topicId, item.shown]), [["Launch chatter", "merged", 2, true]]);
  assert.equal(kept.mergedInto, null);
  assert.equal(folded.live, false);
  assert.deepEqual([folded.mergedInto.topicId, folded.mergedInto.title, folded.mergedInto.decidedBy], [1, "Launch", "person"]);
  assert.equal(folded.versions.at(-1).open, false);
});

test("topicMentionsTicker matches a topic's symbols or a ticker link in any snapshot", () => {
  const listed = { symbols: ["AAPL"], snapshots: [] };
  const linked = {
    symbols: [],
    snapshots: [{ detail: { relations: [{ targetType: "topic", target: "AAPL" }] } }, { detail: { relations: [{ targetType: "ticker", target: "nvda" }] } }]
  };
  assert.equal(topicMentionsTicker(listed, "aapl"), true);
  assert.equal(topicMentionsTicker(listed, "NVDA"), false);
  assert.equal(topicMentionsTicker(linked, "NVDA"), true);
  assert.equal(topicMentionsTicker(linked, "AAPL"), false, "a link to a topic titled AAPL is not a ticker link");
  assert.equal(topicMentionsTicker(linked, ""), true, "no ticker means no filter");
});
