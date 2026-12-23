// Alpha books, step 3: what the rest of HedgeHub knows about a stock, and what it asks the AI lanes to find out.
// Pure functions; server/alphaDesk.js reads the database and calls them.
//
// Two directions:
//  - in: stockSignals() turns the AI topics, Social & News snapshots, Seeking Alpha ratings and AI risk assessments
//    of each stock into the few numbers shared/alphaBooks.js scores with (setSignals), plus what the page shows
//    as "tracking": which kinds of data a stock has and how fresh they are.
//  - out: portfolioRotation() is the list the AI lanes work through (the list_portfolio_stocks MCP tool). A stock
//    joins it when an admin picks it into a book; each lane takes the stocks it has never covered first, then the
//    ones it covered longest ago.

import { riskView } from "./riskAssessment.js";
import { ratingCard, ratingChangeList } from "./seekingAlphaRatings.js";
import { signalView, SNAPSHOT_MAX_AGE, TOPIC_MAX_AGE } from "./signalView.js";

const DAY = 86400000;

// A lane is one kind of AI coverage. `cooldownDays`: a stock covered more recently than this is not due yet.
export const LANES = {
  research: { label: "AI tracking", cooldownDays: 3, batch: 4 },
  social: { label: "Social media", cooldownDays: 2, batch: 6 },
  news: { label: "News", cooldownDays: 2, batch: 6 },
};
export const LANE_IDS = Object.keys(LANES);
export const LANE_LIMITS = { maxBatch: 20, topicsShown: 5 };
export const TRACKED_BY = "alpha-books"; // the added_by mark on risk-list stocks this feature put there

const upper = (s) => String(s ?? "").trim().toUpperCase();
const time = (at) => (at ? new Date(at).getTime() : null);
const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const active = (topics) => (topics ?? []).filter((t) => (t.status ?? "active") === "active");

// Topic id -> the newest snapshot time of each source type.
function snapshotTimes(snapshots = []) {
  const byTopic = new Map();
  for (const s of snapshots) {
    const at = time(s.recordedAt);
    if (at == null) continue;
    const entry = byTopic.get(s.topicId) ?? { social: null, news: null, count: 0 };
    entry.count += 1;
    if (s.sourceType in entry) entry[s.sourceType] = Math.max(entry[s.sourceType] ?? 0, at);
    byTopic.set(s.topicId, entry);
  }
  return byTopic;
}

// What HedgeHub holds on each symbol now. inputs: { topics, snapshots, ratingRows (listSeekingAlphaRatings rows),
// ratingChanges, briefs, risks (stock risk assessments) }. Every one may be missing.
export function stockSignals(symbols = [], inputs = {}, now = Date.now()) {
  const topics = active(inputs.topics),
    snapshots = inputs.snapshots ?? [],
    times = snapshotTimes(snapshots),
    changes = ratingChangeList(inputs.ratingChanges ?? []);
  const ratingRows = new Map();
  for (const row of inputs.ratingRows ?? []) ratingRows.set(row.symbol, [...(ratingRows.get(row.symbol) ?? []), row]);
  const out = {};
  for (const raw of symbols) {
    const symbol = upper(raw);
    const own = topics.filter((t) => (t.symbols ?? []).includes(symbol));
    const rows = ratingRows.get(symbol) ?? [],
      newest = rows.find((r) => r.position === 1) ?? null;
    const ratings = newest ? ratingCard(newest, rows.find((r) => r.position === 2) ?? null, now, changes) : null;
    const view = signalView({ symbol, topics, snapshots, ratings, ratingChanges: changes, briefs: inputs.briefs ?? [] }, now);
    const risk = riskView(inputs.risks ?? [], { symbol, now });
    const fresh = (limit) => (at) => at != null && now - at <= limit * DAY;
    const topicAt = Math.max(0, ...own.map((t) => time(t.updatedAt) ?? 0)) || null;
    const snapAt = { social: null, news: null };
    let snapshotCount = 0;
    for (const t of own) {
      const entry = times.get(t.id);
      if (!entry) continue;
      snapshotCount += entry.count;
      for (const k of ["social", "news"]) if (entry[k]) snapAt[k] = Math.max(snapAt[k] ?? 0, entry[k]);
    }
    const lastSnapshot = Math.max(snapAt.social ?? 0, snapAt.news ?? 0) || null;
    const riskAt = Math.max(0, ...risk.used.map((u) => time(u.recordedAt) ?? 0)) || null;
    if (!own.length && !ratings && !risk.used.length) continue; // nothing held on it: the page says so
    out[symbol] = {
      lean: Math.round(view.lean * 1000) / 1000,
      hasSignal: view.hasSignal,
      direction: view.direction,
      text: view.strongest?.text ?? null,
      groups: view.groups.map((g) => ({ key: g.key, label: g.label, direction: Math.round(g.direction * 100) / 100, weight: Math.round(g.weight * 100) / 100, text: g.text })),
      tolerancePoints: risk.tolerancePoints,
      tailRisk: risk.tailRisk,
      riskText: risk.used.length ? risk.text : null,
      // The three tracking lights: "on" when the data is fresh enough to count, plus when it last arrived.
      coverage: {
        research: { on: fresh(TOPIC_MAX_AGE)(topicAt), at: iso(topicAt), topics: own.length },
        social: { on: fresh(SNAPSHOT_MAX_AGE)(lastSnapshot), at: iso(lastSnapshot), snapshots: snapshotCount },
        risk: { on: risk.used.length > 0, at: iso(riskAt), platforms: risk.used.map((u) => u.platform) },
        seekingAlpha: Boolean(ratings),
      },
    };
  }
  return out;
}

// The topic the desk's regime call lives in (ChatGPT's anchor), as the regime strip's fourth reading.
export function regimeFromTopics(topics = [], title = "US market risk regime") {
  const topic = active(topics).find((t) => String(t.title ?? "").toLowerCase() === title.toLowerCase());
  return topic ? { bull: topic.bullishScore, bear: topic.bearishScore, updated: String(topic.updatedAt ?? "").slice(0, 10) } : null;
}

// When a lane last covered a stock, and the topics it can reuse.
function laneCoverage(symbol, lane, { topics, times }) {
  const own = topics.filter((t) => (t.symbols ?? []).includes(symbol));
  let last = null;
  if (lane === "research") {
    for (const t of own) if (t.category === "ticker") last = Math.max(last ?? 0, time(t.updatedAt) ?? 0) || last;
  } else {
    for (const t of own) {
      const at = times.get(t.id)?.[lane];
      if (at) last = Math.max(last ?? 0, at);
    }
  }
  const relevant = own
    .filter((t) => (lane === "research" ? t.category === "ticker" : true))
    .sort((a, b) => (time(b.updatedAt) ?? 0) - (time(a.updatedAt) ?? 0))
    .slice(0, LANE_LIMITS.topicsShown)
    .map((t) => ({ title: t.title, category: t.category, updatedAt: t.updatedAt }));
  return { last, topics: relevant };
}

// tracked: [{ symbol, book, pickedAt (ms) }] (one row per stock and book). details: { SYMBOL: { name, sector } }.
// Returns the next `batch` stocks due for `lane`: never covered first (longest in the books first), then the ones
// covered longest ago. A stock covered within the lane's cooldown waits.
export function portfolioRotation(tracked = [], inputs = {}, { lane = "research", batch = null, details = {}, now = Date.now() } = {}) {
  if (!LANES[lane]) throw new Error(`lane must be one of: ${LANE_IDS.join(", ")}`);
  const size = Math.min(Math.max(Math.trunc(Number(batch)) || LANES[lane].batch, 1), LANE_LIMITS.maxBatch);
  const topics = active(inputs.topics),
    times = snapshotTimes(inputs.snapshots ?? []);
  const stocks = new Map();
  for (const row of tracked) {
    const symbol = upper(row.symbol);
    const stock = stocks.get(symbol) ?? { symbol, books: [], pickedAt: row.pickedAt };
    if (!stock.books.includes(row.book)) stock.books.push(row.book);
    stock.pickedAt = Math.min(stock.pickedAt, row.pickedAt);
    stocks.set(symbol, stock);
  }
  const cooldown = LANES[lane].cooldownDays * DAY;
  const all = [...stocks.values()].map((stock) => {
    const cover = laneCoverage(stock.symbol, lane, { topics, times });
    return { ...stock, last: cover.last, topics: cover.topics, due: cover.last == null || now - cover.last >= cooldown };
  });
  const due = all.filter((s) => s.due).sort((a, b) => (a.last == null) !== (b.last == null) ? (a.last == null ? -1 : 1) : a.last == null ? a.pickedAt - b.pickedAt || a.symbol.localeCompare(b.symbol) : a.last - b.last);
  return {
    lane,
    stocks: due.slice(0, size).map((s) => ({
      symbol: s.symbol,
      name: details[s.symbol]?.name ?? null,
      sector: details[s.symbol]?.sector ?? null,
      books: s.books,
      side: s.books.every((b) => b === "short") ? "short" : s.books.includes("short") ? "long and short" : "long",
      pickedAt: iso(s.pickedAt),
      lastCoveredAt: iso(s.last),
      topics: s.topics,
    })),
    rotation: { due: due.length, waiting: all.length - due.length, listSize: all.length },
    rules: `A stock is due for this lane when it has no ${lane === "research" ? "ticker topic" : `${lane} snapshot`} yet or the newest one is over ${LANES[lane].cooldownDays} days old. Never-covered stocks come first.`,
  };
}
