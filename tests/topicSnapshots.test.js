import test from "node:test";
import assert from "node:assert/strict";
import {
  SNAPSHOT_LIMITS,
  linkSnapshotTopics,
  sanitizeTopicSnapshotInput,
  withAttentionChange
} from "../shared/topicSnapshots.js";

const minimal = { sourceType: "social", attention: 62, netSentiment: 35, stage: "active", analysis: "Robotaxi talk is up." };
const clean = (extra = {}) => sanitizeTopicSnapshotInput({ ...minimal, ...extra });
const rejects = (extra, pattern) => assert.throws(() => clean(extra), pattern, JSON.stringify(extra));

test("a minimal snapshot is accepted, and what was left out gets the cautious default", () => {
  assert.deepEqual(clean(), {
    platform: "other",
    sourceType: "social",
    attention: 62,
    attentionBasis: "estimated",
    netSentiment: 35,
    manipulationRisk: "low",
    stage: "active",
    newVersion: false,
    versionTitle: null,
    versionReason: null,
    outlook: null,
    analysis: "Robotaxi talk is up.",
    detail: { confirmed: [], unconfirmed: [], voices: [], events: [], relations: [], predecessors: [] }
  });
  assert.equal(clean({ platform: " Grok ", stage: "FADING", attentionBasis: "observed" }).platform, "grok");
  assert.equal(clean({ stage: "FADING" }).stage, "fading");
  assert.equal(clean({ attention: 0, netSentiment: -100 }).netSentiment, -100);
});

test("the required fields and their ranges are enforced, naming the field", () => {
  for (const field of ["sourceType", "attention", "netSentiment", "stage", "analysis"]) {
    const body = { ...minimal };
    delete body[field];
    assert.throws(() => sanitizeTopicSnapshotInput(body), new RegExp(`^Error: ${field} `), field);
  }
  rejects({ attention: 101 }, /attention must be a whole number between 0 and 100/);
  rejects({ attention: 61.5 }, /attention must be a whole number/);
  rejects({ attention: "high" }, /attention must be a whole number/);
  rejects({ netSentiment: -101 }, /netSentiment must be a whole number between -100 and 100/);
  rejects({ sourceType: "forum" }, /sourceType must be one of social, news/);
  rejects({ platform: "copilot" }, /platform must be one of/);
  rejects({ stage: "peaking" }, /stage must be one of/);
  rejects({ manipulationRisk: "extreme" }, /manipulationRisk must be one of low, medium, high/);
  rejects({ analysis: "x".repeat(SNAPSHOT_LIMITS.analysis + 1) }, /analysis is longer than 4000 characters/);
  rejects({ analysis: "   " }, /analysis is required/);
});

test("a new version needs a name and a reason; without newVersion they are optional", () => {
  rejects({ newVersion: true }, /versionTitle is required/);
  rejects({ newVersion: true, versionTitle: "Launch date confirmed" }, /versionReason is required/);
  const opened = clean({ newVersion: true, versionTitle: "Launch date confirmed", versionReason: "Company gave a date." });
  assert.equal(opened.newVersion, true);
  assert.equal(opened.versionTitle, "Launch date confirmed");
  assert.equal(clean({ newVersion: "true", versionTitle: "A", versionReason: "B" }).newVersion, true);
  assert.equal(clean({ newVersion: "yes" }).newVersion, false);
  rejects({ versionTitle: "x".repeat(61) }, /versionTitle is longer than 60/);
});

test("the outlook is direction only and all-or-nothing", () => {
  const outlook = { attention: "rising", sentiment: "improving", conviction: "medium", reason: "Event next week." };
  assert.deepEqual(clean({ outlook }).outlook, outlook);
  rejects({ outlook: { ...outlook, attention: "exploding" } }, /outlook.attention must be one of rising, steady, fading/);
  rejects({ outlook: { ...outlook, sentiment: "more_bullish" } }, /outlook.sentiment must be one of improving, steady, worsening/);
  rejects({ outlook: { attention: "rising" } }, /outlook.sentiment is required/);
  rejects({ outlook: { ...outlook, reason: "" } }, /outlook.reason is required/);
  rejects({ outlook: "rising" }, /outlook must be an object/);
});

test("evidence, voices and events keep only what was supplied and refuse bad dates and links", () => {
  const result = clean({
    confirmed: [{ text: "Filing confirms the launch.", source: "SEC 8-K", date: "2026-12-08", url: "https://www.sec.gov/x" }],
    unconfirmed: [{ text: "Launch pulled forward." }],
    voices: [{ name: "@example", kind: "account", note: "Posted the first thread." }],
    events: [{ date: "2026-12-18", label: "Investor day" }]
  });
  assert.deepEqual(result.detail.confirmed, [
    { text: "Filing confirms the launch.", source: "SEC 8-K", date: "2026-12-08", url: "https://www.sec.gov/x" }
  ]);
  assert.deepEqual(result.detail.unconfirmed, [{ text: "Launch pulled forward." }]);
  assert.deepEqual(result.detail.voices, [{ name: "@example", kind: "account", note: "Posted the first thread." }]);
  assert.deepEqual(result.detail.events, [{ date: "2026-12-18", label: "Investor day" }]);

  rejects({ confirmed: [{ text: "x", url: "javascript:alert(1)" }] }, /confirmed\[0\].url must be a full http or https address/);
  rejects({ confirmed: [{ text: "x", url: "sec.gov/x" }] }, /confirmed\[0\].url must be a full http or https address/);
  rejects({ confirmed: [{ text: "x", date: "8 Dec" }] }, /confirmed\[0\].date must be a real date written YYYY-MM-DD/);
  rejects({ events: [{ date: "2026-02-30", label: "x" }] }, /events\[0\].date must be a real date/);
  rejects({ events: [{ label: "x" }] }, /events\[0\].date is required/);
  rejects({ confirmed: [{ source: "x" }] }, /confirmed\[0\].text is required/);
  rejects({ confirmed: "one fact" }, /confirmed must be a list/);
  rejects({ confirmed: ["one fact"] }, /confirmed\[0\] must be an object/);
  rejects({ voices: [{ name: "@a", kind: "bot" }] }, /voices\[0\].kind must be one of account, outlet/);
  rejects(
    { unconfirmed: Array.from({ length: SNAPSHOT_LIMITS.evidence + 1 }, () => ({ text: "x" })) },
    /unconfirmed can hold at most 6 entries/
  );
});

test("links carry a signed value, tickers are normalised and a target is listed once", () => {
  const relation = { target: "Social: Robotaxi launch", targetType: "topic", direction: "supports", strength: 70, reason: "Same catalyst." };
  const result = clean({
    relations: [
      relation,
      { target: " tsla ", targetType: "ticker", direction: "opposes", strength: 25, reason: "Priced in.", sources: ["Reuters, 2026-12-08"] }
    ]
  });
  assert.deepEqual(result.detail.relations[0], { ...relation, value: 0.7, sources: [] });
  assert.equal(result.detail.relations[1].target, "TSLA");
  assert.equal(result.detail.relations[1].value, -0.25);
  assert.deepEqual(result.detail.relations[1].sources, ["Reuters, 2026-12-08"]);

  rejects({ relations: [{ ...relation, strength: 0 }] }, /relations\[0\].strength must be a whole number between 1 and 100/);
  rejects({ relations: [{ ...relation, direction: "correlates" }] }, /relations\[0\].direction must be one of supports, opposes/);
  rejects({ relations: [{ ...relation, reason: "" }] }, /relations\[0\].reason is required/);
  rejects({ relations: [{ ...relation, targetType: "ticker", target: "TSLA, NVDA" }] }, /relations\[0\].target must be a single ticker/);
  rejects({ relations: [{ ...relation, targetType: "ticker", target: "$BAD" }] }, /relations\[0\].target is not a ticker/);
  rejects({ relations: [relation, { ...relation, target: "social:  robotaxi LAUNCH" }] }, /relations\[1\].target is listed twice/);
  rejects({ relations: [{ ...relation, sources: ["a", "b", "c", "d"] }] }, /relations\[0\].sources can hold at most 3 entries/);
  rejects({ predecessors: [{ title: "Old topic", relation: "renamed" }] }, /predecessors\[0\].relation must be one of merged, split/);
});

test("links are tied to real topics where they exist; an unknown theme or a gone predecessor keeps its name", () => {
  const topics = [
    { id: 1, title: "Social: Robotaxi launch" },
    { id: 2, title: "TSLA: overall outlook" },
    { id: 3, title: "Social: FSD rumours" }
  ];
  const self = topics[0];
  const input = clean({
    relations: [
      { target: "tsla:  OVERALL outlook", targetType: "topic", direction: "supports", strength: 60, reason: "Same stock." },
      { target: "NVDA", targetType: "ticker", direction: "opposes", strength: 20, reason: "Rotation." },
      { target: "Optimus robot hype", targetType: "topic", direction: "supports", strength: 35, reason: "Same crowd." }
    ],
    predecessors: [
      { title: "social: fsd rumours", relation: "merged" },
      { title: "Social: long gone", relation: "split" }
    ]
  });
  const linked = linkSnapshotTopics(input, topics, self);
  // Stored with the id and with the title as HedgeHub spells it.
  assert.equal(linked.detail.relations[0].target, "TSLA: overall outlook");
  assert.equal(linked.detail.relations[0].targetId, 2);
  assert.equal(linked.detail.relations[1].targetId, undefined);
  // A theme HedgeHub does not hold yet is kept under the name given, marked as having no topic.
  assert.equal(linked.detail.relations[2].target, "Optimus robot hype");
  assert.equal(linked.detail.relations[2].targetId, null);
  assert.equal(linked.detail.relations[2].value, 0.35);
  assert.deepEqual(linked.detail.predecessors, [
    { title: "Social: FSD rumours", relation: "merged", topicId: 3 },
    { title: "Social: long gone", relation: "split" }
  ]);
  assert.equal(input.detail.relations[0].targetId, undefined, "the input is not changed in place");

  const withRelation = (target) =>
    clean({ relations: [{ target, targetType: "topic", direction: "supports", strength: 50, reason: "x" }] });
  assert.throws(() => linkSnapshotTopics(withRelation("Social: Robotaxi launch"), topics, self), /relations\[0\].target is the topic itself/);
  assert.throws(
    () => linkSnapshotTopics(clean({ predecessors: [{ title: "Social: Robotaxi launch", relation: "split" }] }), topics, self),
    /predecessors\[0\].title is the topic itself/
  );
});

test("the reference name is English only; topics kept separate need a reason, exist once and must be real topics", () => {
  const base = { sourceType: "social", attention: 40, netSentiment: 5, stage: "new", analysis: "Read." };
  assert.equal(sanitizeTopicSnapshotInput({ ...base, referenceName: "  Fed December rate cut odds " }).detail.referenceName, "Fed December rate cut odds");
  assert.equal("referenceName" in sanitizeTopicSnapshotInput(base).detail, false);
  assert.equal("keepSeparate" in sanitizeTopicSnapshotInput(base).detail, false);
  assert.throws(() => sanitizeTopicSnapshotInput({ ...base, referenceName: "美联储降息预期" }), /referenceName must be written in English/);
  assert.throws(() => sanitizeTopicSnapshotInput({ ...base, referenceName: "x".repeat(SNAPSHOT_LIMITS.short + 1) }), /referenceName is longer/);

  const other = { title: "News: FSD probe", reason: "A separate process." };
  assert.deepEqual(sanitizeTopicSnapshotInput({ ...base, keepSeparate: [other] }).detail.keepSeparate, [other]);
  assert.throws(() => sanitizeTopicSnapshotInput({ ...base, keepSeparate: [{ title: "News: FSD probe" }] }), /keepSeparate\[0\]\.reason is required/);
  assert.throws(() => sanitizeTopicSnapshotInput({ ...base, keepSeparate: [other, { ...other, title: "news: fsd probe" }] }), /keepSeparate\[1\]\.title is listed twice/);
  assert.throws(
    () => sanitizeTopicSnapshotInput({ ...base, keepSeparate: [other], predecessors: [{ title: "News: FSD probe", relation: "merged" }] }),
    /keepSeparate\[0\]\.title is also listed in predecessors as merged/
  );
  assert.throws(
    () => sanitizeTopicSnapshotInput({ ...base, keepSeparate: Array.from({ length: SNAPSHOT_LIMITS.keepSeparate + 1 }, (_, index) => ({ title: `T${index}`, reason: "r" })) }),
    /keepSeparate can hold at most 5 entries/
  );

  const topics = [{ id: 1, title: "Social: Robotaxi launch" }, { id: 2, title: "News: FSD Probe" }];
  const linked = linkSnapshotTopics(sanitizeTopicSnapshotInput({ ...base, keepSeparate: [other] }), topics, topics[0]);
  assert.deepEqual(linked.detail.keepSeparate, [{ title: "News: FSD Probe", reason: "A separate process.", topicId: 2 }]);
  assert.throws(() => linkSnapshotTopics(sanitizeTopicSnapshotInput({ ...base, keepSeparate: [{ title: "Nobody holds this", reason: "r" }] }), topics, topics[0]), /keepSeparate\[0\]\.title is not the title of a topic in HedgeHub/);
  assert.throws(() => linkSnapshotTopics(sanitizeTopicSnapshotInput({ ...base, keepSeparate: [{ title: "social: robotaxi launch", reason: "r" }] }), topics, topics[0]), /keepSeparate\[0\]\.title is the topic itself/);
});

test("attention change is measured against the snapshot before, in index points", () => {
  const series = [{ id: 3, attention: 70 }, { id: 2, attention: 55 }, { id: 1, attention: 60 }];
  assert.deepEqual(withAttentionChange(series).map((snapshot) => snapshot.attentionChange), [15, -5, null]);
  assert.deepEqual(withAttentionChange([]), []);
});
