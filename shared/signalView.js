// Signal view of one stock (score v2). Pure functions, shared by the server and the browser.
//
// Social and news topic snapshots, Seeking Alpha ratings, rating changes and briefs, capital flow and the
// market-wide topics are each read as a direction d (−1 bearish .. +1 bullish) with a weight w (0..1) that
// fades with age. Sources of one kind form a group with a capped weight W, and
//   Lean = Σ(W × d) ÷ (1 + ΣW)
// so little evidence leaves the lean near 0 and no evidence leaves it at exactly 0: a stock without signals is
// neutral, never marked down. The lean turns into score points per row through that row's share exposure
// (shared/scoreV2.js). It never changes the loss numbers.

export const LEAN_BULLISH = 0.15;
export const LEAN_STRONG = 0.4;
export const GROUP_CAPS = { topics: 1.5, seekingAlpha: 1, flow: 0.6, market: 1 };
export const GROUP_LABELS = { topics: "Social & News", seekingAlpha: "Seeking Alpha", flow: "Capital flow", market: "Market topics" };
export const SNAPSHOT_HALF_LIFE = 2; // days
export const SNAPSHOT_MAX_AGE = 10;
export const TOPIC_HALF_LIFE = 3;
export const TOPIC_MAX_AGE = 14;
export const RATING_FRESH_DAYS = 7; // an imported rating keeps its full weight this long
export const RATING_HALF_LIFE = 14;
export const RATING_MAX_AGE = 45;
export const CHANGE_HALF_LIFE = 7;
export const CHANGE_MAX_AGE = 30;
export const BRIEF_HALF_LIFE = 2;
export const BRIEF_MAX_AGE = 7;
export const FLOW_SESSIONS = 5;
export const FLOW_MIN_SESSIONS = 3;
export const FLOW_MAX_AGE = 5; // calendar days since the newest session (three trading days over a weekend)
export const FLOW_FULL = 0.025; // net flow of 2.5% of turnover over the sessions reads as fully one-sided
export const ATTENTION_HIGH = 70;
export const MARKET_CATEGORIES = ["general", "commodity", "forex"];

const DAY = 86400000;
const STAGE = { active: 1, developing: 0.9, new: 0.7, standing: 0.7, fading: 0.4, resolved: 0 };
const RISK = { low: 1, medium: 0.7, high: 0.3 };
const BASIS = { observed: 1, estimated: 0.85 };
const CONVICTION = { low: 0.1, medium: 0.2, high: 0.3 };
const RATING_WEIGHTS = { quant: 0.5, saAnalysts: 0.25, wallStreet: 0.25 };
const RATING_STEPS = ["Strong Sell", "Sell", "Hold", "Buy", "Strong Buy"];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const ageDays = (at, now) => (now - new Date(at).getTime()) / DAY;
const decay = (age, halfLife) => 0.5 ** (Math.max(0, age) / halfLife);
const pct = (v, digits = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(digits)}%`;

export function leanDirection(lean) {
  if (lean >= LEAN_STRONG) return "Strong bullish";
  if (lean >= LEAN_BULLISH) return "Bullish";
  if (lean <= -LEAN_STRONG) return "Strong bearish";
  if (lean <= -LEAN_BULLISH) return "Bearish";
  return "Neutral";
}

// One item per topic: its newest snapshot of each source type when fresh, else the topic's own scores.
function topicItems(topics, snapshots, now, coverage) {
  const latest = new Map();
  for (const s of snapshots ?? []) {
    const key = `${s.topicId}:${s.sourceType}`;
    const old = latest.get(key);
    if (!old || new Date(s.recordedAt) > new Date(old.recordedAt)) latest.set(key, s);
  }
  const items = [];
  for (const topic of topics) {
    const cover = coverage(topic);
    const fresh = [...latest.values()].filter((s) => s.topicId === topic.id && ageDays(s.recordedAt, now) <= SNAPSHOT_MAX_AGE && ageDays(s.recordedAt, now) >= -0.01);
    for (const s of fresh) {
      const outlook = s.sentimentOutlook === "improving" ? 1 : s.sentimentOutlook === "worsening" ? -1 : 0;
      const direction = clamp((num(s.netSentiment) ?? 0) / 100 + outlook * (CONVICTION[s.outlookConviction] ?? 0.1), -1, 1);
      const weight =
        (clamp(num(s.attention) ?? 0, 0, 100) / 100) *
        (STAGE[s.stage] ?? 0.7) *
        (RISK[s.manipulationRisk] ?? 0.7) *
        (BASIS[s.attentionBasis] ?? 0.85) *
        cover *
        decay(ageDays(s.recordedAt, now), SNAPSHOT_HALF_LIFE);
      if (weight > 0)
        items.push({
          kind: s.sourceType === "news" ? "news" : "social",
          label: topic.title,
          topicId: topic.id,
          direction,
          weight,
          at: new Date(s.recordedAt).toISOString(),
          attention: num(s.attention),
          netSentiment: num(s.netSentiment),
          stage: s.stage ?? null,
          rising: s.attentionOutlook === "rising",
        });
    }
    if (fresh.length) continue;
    const age = ageDays(topic.updatedAt ?? topic.createdAt ?? now, now);
    if (age > TOPIC_MAX_AGE) continue;
    const weight = (clamp(num(topic.weight) ?? 0, 0, 100) / 100) * 0.6 * cover * decay(age, TOPIC_HALF_LIFE);
    if (weight > 0)
      items.push({
        kind: "topic",
        label: topic.title,
        topicId: topic.id,
        direction: clamp(((num(topic.bullishScore) ?? 0) - (num(topic.bearishScore) ?? 0)) / 100, -1, 1),
        weight,
        at: topic.updatedAt ?? null,
      });
  }
  return items;
}

function group(key, items, cap = GROUP_CAPS[key]) {
  const total = items.reduce((t, i) => t + i.weight, 0);
  if (!(total > 0)) return null;
  return {
    key,
    label: GROUP_LABELS[key],
    direction: items.reduce((t, i) => t + i.weight * i.direction, 0) / total,
    weight: Math.min(cap, total),
    items: [...items].sort((a, b) => b.weight * Math.abs(b.direction) - a.weight * Math.abs(a.direction)),
  };
}

function seekingAlphaItems({ symbol, ratings, ratingChanges, briefs }, now) {
  const items = [];
  const scored = (ratings?.sources ?? []).filter((s) => num(s.score) != null && RATING_WEIGHTS[s.key]);
  if (ratings?.asOf && scored.length) {
    const age = ageDays(ratings.asOf, now);
    if (age <= RATING_MAX_AGE) {
      const share = scored.reduce((t, s) => t + RATING_WEIGHTS[s.key], 0);
      items.push({
        kind: "ratings",
        label: "Ratings",
        direction: clamp(scored.reduce((t, s) => t + (RATING_WEIGHTS[s.key] * (s.score - 3)) / 2, 0) / share, -1, 1),
        weight: 0.6 * decay(age - RATING_FRESH_DAYS, RATING_HALF_LIFE),
        at: new Date(ratings.asOf).toISOString(),
        scores: Object.fromEntries(scored.map((s) => [s.key, s.score])),
      });
    }
  }
  for (const change of ratingChanges ?? []) {
    if (change.symbol !== symbol) continue;
    const age = ageDays(change.at, now);
    const steps = RATING_STEPS.indexOf(change.to) - RATING_STEPS.indexOf(change.from);
    if (age > CHANGE_MAX_AGE || age < -0.01 || !steps || RATING_STEPS.indexOf(change.from) < 0 || RATING_STEPS.indexOf(change.to) < 0) continue;
    items.push({
      kind: "ratingChange",
      label: `${change.name ?? change.sourceName ?? "Rating"}: ${change.from} to ${change.to}`,
      direction: clamp(0.5 * steps, -1, 1),
      weight: 0.8 * (change.source === "quant" ? 1 : 0.7) * decay(age, CHANGE_HALF_LIFE),
      at: new Date(change.at).toISOString(),
    });
  }
  // The newest brief that names the stock.
  const brief = [...(briefs ?? [])]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((b) => ({ at: b.createdAt, view: (b.detail?.tickers ?? b.tickers ?? []).find((t) => t.symbol === symbol) }))
    .find((b) => b.view);
  if (brief && ageDays(brief.at, now) <= BRIEF_MAX_AGE && ageDays(brief.at, now) >= -0.01)
    items.push({
      kind: "brief",
      label: `Brief: ${brief.view.stance}`,
      direction: brief.view.stance === "bullish" ? 0.5 : brief.view.stance === "bearish" ? -0.5 : 0,
      weight: 0.5 * decay(ageDays(brief.at, now), BRIEF_HALF_LIFE),
      at: new Date(brief.at).toISOString(),
    });
  return items;
}

// Net flow of the last sessions as a share of their turnover; large orders agreeing add weight.
export function flowReading(sessions = [], now = Date.now()) {
  const usable = [...sessions]
    .filter((s) => s?.day)
    .sort((a, b) => String(a.day).localeCompare(String(b.day)))
    .slice(-FLOW_SESSIONS);
  if (usable.length < FLOW_MIN_SESSIONS) return null;
  if (ageDays(`${String(usable.at(-1).day).slice(0, 10)}T21:00:00Z`, now) > FLOW_MAX_AGE) return null;
  const sum = (key) => usable.reduce((t, s) => t + (num(s[key]) ?? 0), 0);
  const bought = sum("largeIn") + sum("midIn") + sum("smallIn"),
    sold = sum("largeOut") + sum("midOut") + sum("smallOut"),
    turnover = bought + sold;
  if (!(turnover > 0)) return null;
  const ratio = (bought - sold) / turnover,
    large = (sum("largeIn") - sum("largeOut")) / turnover;
  const agrees = large !== 0 && ratio !== 0 && Math.sign(large) === Math.sign(ratio);
  return { ratio, large, sessions: usable.length, lastDay: String(usable.at(-1).day).slice(0, 10), direction: clamp(ratio / FLOW_FULL, -1, 1), weight: large === 0 || ratio === 0 ? 0.5 : agrees ? 0.6 : 0.4 };
}

const groupText = {
  topics: (g) => {
    const top = g.items[0];
    const lean = g.direction <= -0.05 ? "lean bearish" : g.direction >= 0.05 ? "lean bullish" : "are mixed";
    const detail = top.attention != null ? ` (attention ${Math.round(top.attention)}, net sentiment ${top.netSentiment > 0 ? "+" : ""}${Math.round(top.netSentiment)})` : "";
    return `Social & News: ${g.items.length} topic reading${g.items.length === 1 ? "" : "s"} ${lean}; strongest is "${top.label}"${detail}.`;
  },
  seekingAlpha: (g) => {
    const change = g.items.find((i) => i.kind === "ratingChange");
    if (change) return `Seeking Alpha: ${change.label}.`;
    const ratings = g.items.find((i) => i.kind === "ratings");
    if (ratings) {
      const names = { quant: "Quant", saAnalysts: "SA Analysts", wallStreet: "Wall Street" };
      return `Seeking Alpha ratings ${g.direction >= 0.05 ? "lean bullish" : g.direction <= -0.05 ? "lean bearish" : "are neutral"}: ${Object.entries(ratings.scores).map(([key, score]) => `${names[key]} ${score.toFixed(2)}`).join(", ")}.`;
    }
    return `Seeking Alpha: ${g.items[0].label}.`;
  },
  flow: (g) => {
    const f = g.items[0];
    return `Capital flow: net ${f.ratio < 0 ? "selling" : "buying"} over the last ${f.sessions} sessions (${pct(f.ratio)} of turnover).`;
  },
  market: (g) => `Market topics ${g.direction <= -0.05 ? "lean bearish" : g.direction >= 0.05 ? "lean bullish" : "are mixed"}; the market explains ${Math.round((g.marketShare ?? 0) * 100)}% of this stock's moves.`,
};

export const NO_SIGNAL_TEXT = "No fresh social, news or Seeking Alpha signal: scored on risk and price alone.";

// inputs: { symbol, topics, snapshots, ratings (ratingCard), ratingChanges (ratingChangeList), briefs, flow
// (order-size sessions), market ({ beta, marketShare }) }. Every one may be missing.
export function signalView(inputs = {}, now = Date.now()) {
  const symbol = String(inputs.symbol ?? "").toUpperCase();
  const active = (inputs.topics ?? []).filter((t) => (t.status ?? "active") === "active");
  const own = active.filter((t) => (t.symbols ?? []).includes(symbol));
  const wide = active.filter((t) => !(t.symbols ?? []).length && MARKET_CATEGORIES.includes(t.category));
  const groups = [];
  const topicGroup = group(
    "topics",
    topicItems(own, inputs.snapshots, now, (t) => ((t.symbols ?? []).length <= 1 ? 1 : t.symbols.length <= 3 ? 0.8 : 0.5)),
  );
  if (topicGroup) groups.push(topicGroup);
  const seekingAlpha = group("seekingAlpha", seekingAlphaItems({ ...inputs, symbol }, now));
  if (seekingAlpha) groups.push(seekingAlpha);
  const flow = flowReading(inputs.flow, now);
  if (flow) groups.push({ key: "flow", label: GROUP_LABELS.flow, direction: flow.direction, weight: flow.weight, items: [{ kind: "flow", label: "Net flow", ...flow }] });
  const share = num(inputs.market?.marketShare),
    beta = num(inputs.market?.beta);
  if (share > 0 && beta != null) {
    const market = group("market", topicItems(wide, inputs.snapshots, now, () => 1));
    if (market) groups.push({ ...market, direction: market.direction * (beta < 0 ? -1 : 1), weight: market.weight * clamp(share, 0, 1), marketShare: share, beta });
  }
  const total = groups.reduce((t, g) => t + g.weight, 0);
  const signed = groups.reduce((t, g) => t + g.weight * g.direction, 0);
  const gross = groups.reduce((t, g) => t + g.weight * Math.abs(g.direction), 0);
  const lean = total > 0 ? signed / (1 + total) : 0;
  const strongest = [...groups].sort((a, b) => b.weight * Math.abs(b.direction) - a.weight * Math.abs(a.direction))[0] ?? null;
  const hot = (topicGroup?.items ?? []).find((i) => i.attention >= ATTENTION_HIGH && i.rising);
  return {
    symbol,
    asOf: new Date(now).toISOString(),
    lean,
    direction: leanDirection(lean),
    confidence: total > 0 && gross > 0 ? (total / (1 + total)) * (Math.abs(signed) / gross) : 0,
    groups: groups.map((g) => ({ ...g, text: groupText[g.key](g) })),
    strongest: strongest ? { key: strongest.key, text: groupText[strongest.key](strongest) } : null,
    attentionNote: hot ? "Attention is high and rising: expect bigger moves." : null,
    hasSignal: groups.length > 0,
  };
}
