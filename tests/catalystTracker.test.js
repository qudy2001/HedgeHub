import test from "node:test";
import assert from "node:assert/strict";
import {
  latestChecked,
  linkLabel,
  rankSuggestions,
  sectionLabel,
  stanceColumns,
  stanceCounts,
  stanceOf,
} from "../shared/catalystTracker.js";
import { extractAgent } from "../server/builder/agents.js";
import { rankTopics, topicCategoryCounts, topicLinks, topicPreview, topicStanceCounts } from "../shared/catalystTracker.js";

const s = (id, sentiment, extra = {}) => ({ id, sentiment, ...extra });

test("suggestions rank by weight, then by section confidence, then in the order written", () => {
  const ranked = rankSuggestions([
    s("old-low", "Bullish", { confidence: 30 }),
    s("light", "Bullish", { weight: 20, confidence: 90 }),
    s("old-high", "Bullish", { confidence: 80 }),
    s("heavy", "Bullish", { weight: 85, confidence: 10 }),
    s("old-none-a", "Bullish"),
    s("old-none-b", "Bullish"),
  ]);
  assert.deepEqual(
    ranked.map((x) => x.id),
    ["heavy", "light", "old-high", "old-low", "old-none-a", "old-none-b"],
  );
});

test("a folder groups its suggestions into three stance columns and counts them", () => {
  const list = [s("a", "Bullish"), s("b", "Bearish"), s("c", "Neutral"), s("d", "Bearish"), s("e", "odd value")];
  assert.deepEqual(stanceCounts(list), { Bullish: 1, Neutral: 2, Bearish: 2 });
  const columns = stanceColumns(list);
  assert.deepEqual(columns.map((c) => c.stance), ["Bullish", "Neutral", "Bearish"]);
  assert.deepEqual(columns.map((c) => c.rows.map((x) => x.id)), [["a"], ["c", "e"], ["b", "d"]]);
  assert.equal(stanceOf("Strong bearish"), "Bearish");
});

test("the sentiment filter narrows suggestions to its one column", () => {
  const list = [s("a", "Bullish"), s("b", "Bearish"), s("c", "Neutral")];
  const bearish = stanceColumns(list, "Bearish");
  assert.deepEqual(bearish.map((c) => [c.stance, c.rows.map((x) => x.id)]), [["Bearish", ["b"]]]);
  // The agents never write a "Strong" stance, so that filter shows an empty column instead of plain bullish rows.
  assert.deepEqual(stanceColumns(list, "Strong bullish"), [{ stance: "Bullish", rows: [] }]);
});

test("row labels: section name, link site and latest check", () => {
  assert.equal(sectionLabel("news_report"), "News");
  assert.equal(sectionLabel("something_new"), "");
  assert.equal(linkLabel("https://www.reuters.com/markets/x?y=1"), "reuters.com");
  assert.equal(linkLabel("not a url"), "");
  assert.equal(latestChecked([{ checkedAt: "2026-11-30" }, { checkedAt: "2026-12-01" }, {}]), "2026-12-01T00:00:00.000Z");
  assert.equal(latestChecked([]), null);
});

test("agent items carry their own weight, detail, target date and news links", () => {
  const run = {
    id: "r1",
    requested_at: "2026-12-01T10:00:00Z",
    jobs: {
      NVDA: {
        decision: "Hold",
        report_sections: {
          final_trade_decision: "",
          news_report: "Orders rose ([Reuters](https://example.com/orders)). Also https://example.com/other",
        },
        section_summaries: {
          news_report: {
            categories: {
              bullish: {
                confidence: 60,
                rationale: "Section view.",
                items: [
                  {
                    label: "Orders above $13B",
                    status: "pending",
                    target_date_text: "2026-12",
                    weight: 140,
                    detail: "  Follow-on orders would confirm demand.  ",
                    source_urls: ["https://example.com/orders", "javascript:alert(1)", "https://user:pw@example.com/x"],
                  },
                  { label: "Written before the new fields" },
                ],
              },
            },
          },
        },
      },
    },
  };
  const [fresh, old] = extractAgent(run).suggestions;
  assert.equal(fresh.weight, 100);
  assert.equal(fresh.detail, "Follow-on orders would confirm demand.");
  assert.equal(fresh.targetDate, "2026-12");
  assert.deepEqual(fresh.links, ["https://example.com/orders"]);
  // The saved evidence list leads with the item's own article, then the section's other links.
  assert.deepEqual(fresh.sources, ["https://example.com/orders", "https://example.com/other"]);
  assert.equal(old.weight, null);
  assert.equal(old.detail, "");
  assert.equal(old.targetDate, null);
  assert.deepEqual(old.links, []);
  assert.equal(old.rationale, "Section view.");
});

const topic = (id, weight, bullishScore, bearishScore, extra = {}) => ({
  id,
  weight,
  bullishScore,
  bearishScore,
  category: "general",
  summary: "",
  ...extra,
});

test("AI topics rank by weight, then by latest update, within the category and sentiment chosen", () => {
  const topics = [
    topic(1, 40, 50, 50, { category: "social" }),
    topic(2, 90, 30, 80, { updatedAt: "2026-12-01T00:00:00Z" }),
    topic(3, 90, 80, 30, { updatedAt: "2026-12-04T00:00:00Z", category: "ticker" }),
    topic(4, 70, 60, 40),
  ];
  assert.deepEqual(rankTopics(topics).map((t) => t.id), [3, 2, 4, 1]);
  assert.deepEqual(rankTopics(topics, { category: "general" }).map((t) => t.id), [2, 4]);
  // 80 against 30 is a net of 50: "Strong bullish" / "Strong bearish"; 60 against 40 is "Bullish".
  assert.deepEqual(rankTopics(topics, { filter: "Strong bearish" }).map((t) => t.id), [2]);
  assert.deepEqual(rankTopics(topics, { filter: "Bullish" }).map((t) => t.id), [4]);
  assert.deepEqual(topicCategoryCounts(topics), [["all", 4], ["general", 2], ["ticker", 1], ["social", 1]]);
  assert.deepEqual(topicCategoryCounts(topics, "Bullish"), [["all", 1], ["general", 1]]);
  assert.deepEqual(topicStanceCounts(topics), { Bullish: 2, Neutral: 1, Bearish: 1 });
});

test("topic links come from the summary, and only when it gives an address", () => {
  assert.deepEqual(topicLinks("来源：Reuters、Benzinga 2026-12-03。"), []);
  assert.deepEqual(
    topicLinks("See https://www.reuters.com/a). Also (https://example.com/b)，以及 https://www.reuters.com/a"),
    ["https://www.reuters.com/a", "https://example.com/b"],
  );
});

test("a closed topic row shows the line after the desk header, and the stage", () => {
  const desk = topicPreview("截至 2026-12-04 05:01 ET，由深度研究员撰写。阶段：活跃。下次检查：2026-12-05。\n现状：偏空加重。\n已核实：收盘。");
  assert.deepEqual(desk, { stage: "active", text: "现状：偏空加重。" });
  const plain = topicPreview("As of 2026-12-03 close. Regime: BEARISH, 1-4 weeks.");
  assert.deepEqual(plain, { stage: null, text: "As of 2026-12-03 close. Regime: BEARISH, 1-4 weeks." });
});
