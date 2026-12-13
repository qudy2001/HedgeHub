import test from "node:test";
import assert from "node:assert/strict";
import { focusModel, linkTable } from "../shared/topicRadar.js";

const node = (id, kind, label, extra = {}) => ({ id, kind, label, ...extra });
const edge = (source, target, value) => ({ id: [source, target].sort().join("|"), source, target, value });
const frame = {
  nodes: [
    node("t:1", "news", "NVDA probe", { topicId: 1, attention: 60 }),
    node("t:2", "social", "AI mood", { topicId: 2, attention: 30 }),
    node("t:3", "news", "Fed path", { topicId: 3, attention: 70 }),
    node("u:chips", "unresearched", "Chip tariffs"),
    node("s:NVDA", "ticker", "NVDA"),
    node("s:AMD", "ticker", "AMD"),
    node("s:SPY", "ticker", "SPY")
  ],
  edges: [
    edge("t:1", "s:NVDA", -0.7),
    edge("t:1", "s:AMD", -0.3),
    edge("t:2", "s:NVDA", 0.4),
    edge("t:3", "s:SPY", -0.5),
    edge("t:1", "t:3", 0.2),
    edge("u:chips", "s:AMD", -0.2),
    edge("s:NVDA", "s:AMD", 0.5)
  ]
};

test("linkTable keeps topic-to-ticker links as cells and orders rows and columns", () => {
  const table = linkTable(frame);
  assert.equal(table.cells.length, 5, "topic-topic and ticker-ticker links are not cells");
  assert.deepEqual(table.tickers.map((t) => t.label), ["AMD", "NVDA", "SPY"], "two links each: AMD before NVDA on larger |net|");
  assert.equal(table.tickers.find((t) => t.label === "NVDA").net, -0.3);
  assert.deepEqual(table.topics.map((t) => t.label), ["AI mood", "Fed path", "NVDA probe", "Chip tariffs"], "social, then news by attention, then themes");
  const cell = table.cells.find((c) => c.tickerId === "s:NVDA" && c.topicId === "t:1");
  assert.equal(cell.value, -0.7);
});

test("linkTable copes with an empty frame", () => {
  assert.deepEqual(linkTable({ nodes: [], edges: [] }), { tickers: [], topics: [], cells: [] });
  assert.deepEqual(linkTable(null), { tickers: [], topics: [], cells: [] });
});

test("focusModel around a topic: its tickers right, linked and ticker-sharing topics left", () => {
  const model = focusModel(frame, "t:1");
  assert.deepEqual(model.right.map((i) => i.node.label), ["NVDA", "AMD"]);
  assert.deepEqual(model.left.map((i) => i.node.label), ["Fed path", "AI mood", "Chip tariffs"]);
  assert.equal(model.left[0].edge.value, 0.2, "a direct topic link keeps its edge");
  assert.equal(model.left[1].edge, null);
  assert.deepEqual(model.left[1].shared, ["NVDA"]);
});

test("focusModel around a ticker: topics about it left, co-named tickers right", () => {
  const model = focusModel(frame, "s:NVDA");
  assert.deepEqual(model.left.map((i) => i.node.label), ["NVDA probe", "AI mood"]);
  assert.deepEqual(model.right.map((i) => i.node.label), ["AMD"], "AMD is linked directly; no duplicate from the indirect pass");
  assert.equal(model.right[0].edge.value, 0.5);
});

test("focusModel limits each side and reports what it left out, and returns null for an unknown node", () => {
  const model = focusModel(frame, "t:1", { max: 1 });
  assert.equal(model.left.length, 1);
  assert.equal(model.hiddenLeft, 2);
  assert.equal(model.hiddenRight, 1);
  assert.equal(focusModel(frame, "t:99"), null);
});
