import test from "node:test";
import assert from "node:assert/strict";
import { signalView, flowReading, leanDirection, NO_SIGNAL_TEXT } from "../shared/signalView.js";

const NOW = Date.parse("2026-12-11T21:00:00Z");
const ago = (days) => new Date(NOW - days * 86400000).toISOString();
const topic = (id, extra = {}) => ({ id, title: `Topic ${id}`, weight: 50, bullishScore: 50, bearishScore: 50, category: "ticker", symbols: ["ABC"], status: "active", updatedAt: ago(0), ...extra });
const snapshot = (topicId, extra = {}) => ({ topicId, recordedAt: ago(0), sourceType: "social", attention: 80, attentionBasis: "observed", netSentiment: -50, manipulationRisk: "low", stage: "active", ...extra });
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);

test("no signal means a lean of exactly 0 and a neutral direction", () => {
  const view = signalView({ symbol: "ABC" }, NOW);
  assert.equal(view.lean, 0);
  assert.equal(view.confidence, 0);
  assert.equal(view.direction, "Neutral");
  assert.equal(view.hasSignal, false);
  assert.equal(view.strongest, null);
  assert.ok(NO_SIGNAL_TEXT.startsWith("No fresh"));
  // Topics about other stocks, archived topics and stale topics add nothing.
  const other = signalView({ symbol: "ABC", topics: [topic(1, { symbols: ["XYZ"] }), topic(2, { status: "archived" }), topic(3, { updatedAt: ago(20), bullishScore: 90, bearishScore: 0 })] }, NOW);
  assert.equal(other.lean, 0);
});

test("a topic snapshot reads as net sentiment weighted by attention, and shrinks toward neutral", () => {
  const view = signalView({ symbol: "ABC", topics: [topic(1)], snapshots: [snapshot(1)] }, NOW);
  const g = view.groups[0];
  assert.equal(g.key, "topics");
  close(g.direction, -0.5);
  close(g.weight, 0.8);
  close(view.lean, (0.8 * -0.5) / 1.8);
  assert.equal(view.direction, "Bearish");
  close(view.confidence, 0.8 / 1.8); // one group, so full agreement
  assert.match(view.strongest.text, /^Social & News: 1 topic reading lean bearish/);
});

test("stage, manipulation risk, estimated attention, shared topics and age all reduce the weight", () => {
  const weight = (snap, t = {}) => signalView({ symbol: "ABC", topics: [topic(1, t)], snapshots: [snapshot(1, snap)] }, NOW).groups[0]?.items[0].weight;
  close(weight({ stage: "fading" }), 0.8 * 0.4);
  close(weight({ manipulationRisk: "high" }), 0.8 * 0.3);
  close(weight({ attentionBasis: "estimated" }), 0.8 * 0.85);
  close(weight({}, { symbols: ["ABC", "DEF", "GHI", "JKL"] }), 0.8 * 0.5);
  close(weight({ recordedAt: ago(2) }), 0.8 * 0.5); // one half-life
  assert.equal(weight({ recordedAt: ago(11) }), 0.5 * 0.6); // too old: the topic's own scores stand in (net 0)
  assert.equal(signalView({ symbol: "ABC", topics: [topic(1)], snapshots: [snapshot(1, { stage: "resolved" })] }, NOW).groups.length, 0);
});

test("the outlook nudges the direction, and the newest snapshot of each source type is the one used", () => {
  const view = signalView(
    {
      symbol: "ABC",
      topics: [topic(1)],
      snapshots: [
        snapshot(1, { recordedAt: ago(1), netSentiment: 90 }), // older social reading: replaced
        snapshot(1, { netSentiment: -20, sentimentOutlook: "worsening", outlookConviction: "high" }),
        snapshot(1, { sourceType: "news", netSentiment: 10, attention: 40 }),
      ],
    },
    NOW,
  );
  const items = view.groups[0].items;
  assert.equal(items.length, 2);
  close(items.find((i) => i.kind === "social").direction, -0.5);
  close(items.find((i) => i.kind === "news").direction, 0.1);
});

test("many small topics cannot outweigh the cap of their group", () => {
  const topics = Array.from({ length: 12 }, (_, i) => topic(i + 1));
  const snapshots = topics.map((t) => snapshot(t.id, { netSentiment: -100, attention: 100 }));
  const view = signalView({ symbol: "ABC", topics, snapshots }, NOW);
  assert.equal(view.groups[0].weight, 1.5);
  close(view.lean, -1.5 / 2.5);
  assert.equal(view.direction, "Strong bearish");
});

test("Seeking Alpha: rating level, a rating change and the newest brief", () => {
  const ratings = { asOf: ago(1), sources: [{ key: "quant", score: 5 }, { key: "saAnalysts", score: 3 }, { key: "wallStreet", score: null }] };
  const level = signalView({ symbol: "ABC", ratings }, NOW).groups[0];
  close(level.direction, (0.5 * 1 + 0.25 * 0) / 0.75); // the missing rating is left out of the average
  close(level.weight, 0.6);
  // Ratings keep full weight for a week, then fade; after 45 days they are not used.
  close(signalView({ symbol: "ABC", ratings: { ...ratings, asOf: ago(21) } }, NOW).groups[0].weight, 0.3);
  assert.equal(signalView({ symbol: "ABC", ratings: { ...ratings, asOf: ago(46) } }, NOW).groups.length, 0);
  const changed = signalView(
    {
      symbol: "ABC",
      ratingChanges: [
        { symbol: "ABC", source: "quant", name: "Quant", from: "Hold", to: "Strong Buy", at: ago(0) },
        { symbol: "XYZ", source: "quant", name: "Quant", from: "Buy", to: "Sell", at: ago(0) },
      ],
      briefs: [
        { createdAt: ago(3), detail: { tickers: [{ symbol: "ABC", stance: "bullish" }] } },
        { createdAt: ago(0), detail: { tickers: [{ symbol: "ABC", stance: "bearish" }] } },
      ],
    },
    NOW,
  ).groups[0];
  assert.equal(changed.items.length, 2);
  const change = changed.items.find((i) => i.kind === "ratingChange");
  close(change.direction, 1); // two steps up
  close(change.weight, 0.8);
  close(changed.items.find((i) => i.kind === "brief").direction, -0.5); // the newest brief, not the older one
  assert.equal(changed.weight, 1); // 0.8 + 0.5, capped
  assert.match(signalView({ symbol: "ABC", ratingChanges: [{ symbol: "ABC", source: "quant", name: "Quant", from: "Hold", to: "Sell", at: ago(0) }] }, NOW).strongest.text, /Quant: Hold to Sell/);
});

test("capital flow: net flow over turnover, heavier when large orders agree, unused when stale", () => {
  const session = (day, extra = {}) => ({ day, largeIn: 10, largeOut: 12, midIn: 20, midOut: 20, smallIn: 19, smallOut: 19, ...extra });
  const days = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"];
  const reading = flowReading(days.map((d) => session(d)), NOW);
  close(reading.ratio, -2 / 100);
  close(reading.direction, -0.8);
  assert.equal(reading.weight, 0.6);
  assert.equal(flowReading(days.map((d) => session(d, { largeIn: 12, largeOut: 10, smallIn: 15 })), NOW).weight, 0.4); // large orders bought while the total sold
  assert.equal(flowReading(days.slice(0, 2).map((d) => session(d)), NOW), null);
  assert.equal(flowReading(days.map((d) => session(d)), NOW + 8 * 86400000), null);
  assert.match(signalView({ symbol: "ABC", flow: days.map((d) => session(d)) }, NOW).strongest.text, /net selling over the last 5 sessions \(−2\.0% of turnover\)/);
});

test("market topics count by how much of the stock the market explains", () => {
  const topics = [topic(9, { category: "general", symbols: [], bullishScore: 20, bearishScore: 70, weight: 100 })];
  assert.equal(signalView({ symbol: "ABC", topics }, NOW).groups.length, 0); // no market split, so not used
  const g = signalView({ symbol: "ABC", topics, market: { beta: 2, marketShare: 0.4 } }, NOW).groups[0];
  assert.equal(g.key, "market");
  close(g.direction, -0.5);
  close(g.weight, 0.6 * 0.4);
  close(signalView({ symbol: "ABC", topics, market: { beta: -1, marketShare: 0.4 } }, NOW).groups[0].direction, 0.5);
});

test("groups that disagree lower the confidence, and the lean labels follow the thresholds", () => {
  const view = signalView(
    {
      symbol: "ABC",
      topics: [topic(1)],
      snapshots: [snapshot(1, { netSentiment: -50, attention: 100 })], // W 1.0, d −0.5
      ratings: { asOf: ago(0), sources: [{ key: "quant", score: 5 }] }, // W 0.6, d +1
    },
    NOW,
  );
  close(view.lean, (-0.5 + 0.6) / 2.6);
  close(view.confidence, (1.6 / 2.6) * (0.1 / 1.1));
  assert.equal(view.direction, "Neutral");
  assert.deepEqual([0.4, 0.15, 0.149, -0.15, -0.4].map(leanDirection), ["Strong bullish", "Bullish", "Neutral", "Bearish", "Strong bearish"]);
});

test("high and rising attention adds a note, not a direction", () => {
  const view = signalView({ symbol: "ABC", topics: [topic(1)], snapshots: [snapshot(1, { netSentiment: 0, attention: 85, attentionOutlook: "rising" })] }, NOW);
  assert.equal(view.lean, 0);
  assert.match(view.attentionNote, /high and rising/);
});
