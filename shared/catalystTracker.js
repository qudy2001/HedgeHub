// Pure helpers behind the Builder's AI catalyst tracker page: how a ticker folder sorts and groups the AI
// suggestions (one row per checklist item the agents wrote) into bullish / neutral / bearish columns.

import { MARKET_TOPIC_CATEGORIES, topicSentiment } from "./marketTopics.js";
import { parseDeskSummary } from "./deskProtocol.js";

export const TRACKER_STANCES = ["Bullish", "Neutral", "Bearish"];
// How many rows a column shows before "Show all".
export const TRACKER_COLUMN_LIMIT = 5;

// "Strong bullish" and "Bullish" share a column, as the tracked-item columns already do.
export const stanceOf = (sentiment) =>
  /bullish/i.test(sentiment ?? "") ? "Bullish" : /bearish/i.test(sentiment ?? "") ? "Bearish" : "Neutral";

const SECTION_LABELS = {
  market_report: "Market",
  sentiment_report: "Sentiment",
  news_report: "News",
  fundamentals_report: "Fundamentals",
  investment_plan: "Research team",
  trader_investment_plan: "Trading plan",
  final_trade_decision: "Final decision",
};
export const sectionLabel = (key) => SECTION_LABELS[key] ?? "";

const finite = (v) => (Number.isFinite(v) ? v : null);
// Heaviest first. Items written before weights existed have none and follow the weighted ones, ordered by how
// confident the agents were in that section's stance; ties keep the order the agents wrote them in.
export function rankSuggestions(list) {
  return [...(list ?? [])]
    .map((s, index) => ({ s, index }))
    .sort((a, b) => {
      const wa = finite(a.s.weight),
        wb = finite(b.s.weight);
      if (wa !== wb) return wa == null ? 1 : wb == null ? -1 : wb - wa;
      const ca = finite(a.s.confidence) ?? -1,
        cb = finite(b.s.confidence) ?? -1;
      return cb - ca || a.index - b.index;
    })
    .map((x) => x.s);
}

export function stanceCounts(list) {
  const counts = { Bullish: 0, Neutral: 0, Bearish: 0 };
  for (const s of list ?? []) counts[stanceOf(s.sentiment)] += 1;
  return counts;
}

// The columns a folder shows for the sentiment filter in force ("All", or one of the Builder's sentiments).
// A filter narrows the page to its one column; a sentiment the agents never write (they give no "Strong ..."
// stance) leaves that column empty rather than showing rows that do not match.
export function stanceColumns(list, filter = "All") {
  const ranked = rankSuggestions(list);
  return (filter === "All" ? TRACKER_STANCES : [stanceOf(filter)]).map((stance) => ({
    stance,
    rows: ranked.filter(
      (s) => stanceOf(s.sentiment) === stance && (filter === "All" || s.sentiment === filter),
    ),
  }));
}

// Short name of a link for the row: the site, without "www.".
export function linkLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// Latest "checked at" among a folder's suggestions, or null.
export function latestChecked(list) {
  let best = null;
  for (const s of list ?? []) {
    const t = Date.parse(s.checkedAt ?? "");
    if (Number.isFinite(t) && (best == null || t > best)) best = t;
  }
  return best == null ? null : new Date(best).toISOString();
}

// ---- AI market topics (written through the MCP connector), pinned above the ticker folders -------------------
// How many topics the section shows before "Show all".
export const TOPIC_LIMIT = 6;

const matchesFilter = (topic, filter) => filter === "All" || topicSentiment(topic) === filter;

// Heaviest first; topics of equal weight show the most recently updated first.
export function rankTopics(topics, { category = "all", filter = "All" } = {}) {
  return (topics ?? [])
    .filter((t) => (category === "all" || t.category === category) && matchesFilter(t, filter))
    .sort(
      (a, b) =>
        Number(b.weight) - Number(a.weight) ||
        (Date.parse(b.updatedAt ?? "") || 0) - (Date.parse(a.updatedAt ?? "") || 0),
    );
}

// The category chips: "all" first, then every category that has a topic under the sentiment filter in force.
export function topicCategoryCounts(topics, filter = "All") {
  const shown = (topics ?? []).filter((t) => matchesFilter(t, filter));
  return [
    ["all", shown.length],
    ...MARKET_TOPIC_CATEGORIES.map((c) => [c, shown.filter((t) => t.category === c).length]).filter(([, n]) => n),
  ];
}

export function topicStanceCounts(topics) {
  return stanceCounts((topics ?? []).map((t) => ({ sentiment: topicSentiment(t) })));
}

// Links the AI put in a topic's summary. Most summaries name their sources without an address; those give none.
export function topicLinks(summary) {
  const found = String(summary ?? "").match(/https?:\/\/[^\s<>"'，。；、）】]+/g) ?? [];
  const links = [];
  for (const raw of found) {
    const url = raw.replace(/[.,;:!?)\]}]+$/, "");
    if (linkLabel(url) && !links.includes(url)) links.push(url);
  }
  return links.slice(0, 5);
}

// What a closed topic row shows under its title, and its lifecycle stage. A desk summary opens with a header line
// ("As of ... by ... Stage: active. Next check: ...") that says nothing about the topic, so the line after it is
// shown; any other summary is shown from its start.
export function topicPreview(summary) {
  const text = String(summary ?? "").trim();
  const [first, ...rest] = text.split("\n");
  const header = parseDeskSummary(first);
  const body = rest.join("\n").trim();
  return {
    stage: parseDeskSummary(text).stage,
    text: body && (header.stage || header.by || header.nextCheck) ? body.split("\n")[0] : text,
  };
}
