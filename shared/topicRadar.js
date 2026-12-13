// Topic Radar (the page shown to users as "Social & News"): turns the analysis snapshots an AI files for market topics (shared/topicSnapshots.js) into what the
// four charts of the Topic Radar page draw. Everything here is plain arithmetic on the stored snapshots, shared by
// the page and the tests; nothing is fetched and nothing is invented. Where a number is a projection it is named so,
// and a projection never feeds position scoring.
import { topicTitleKey } from "./marketTopics.js";

const DAY = 86_400_000;

export const RADAR_WINDOWS = [30, 90];
// How far back the server reads: the longest window plus the week a momentum reading looks back.
export const RADAR_FETCH_DAYS = 100;
// A topic nobody has analysed for this many days is no longer counted as observed.
export const RADAR_STALE_DAYS = 4;
// A projection looks this many runs ahead (about a trading week on a daily schedule).
export const RADAR_HORIZON_RUNS = 5;
// Momentum is the change in attention over this many days.
export const RADAR_MOMENTUM_DAYS = 7;
// How much the AI's direction call counts against the trend model, by the conviction it states.
// Starting values chosen by judgement, not fitted to outcomes.
export const AI_OUTLOOK_WEIGHT = { low: 0.3, medium: 0.5, high: 0.7 };

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const dayStart = (ms) => Math.floor(ms / DAY) * DAY;

export function sentimentTone(netSentiment) {
  return netSentiment >= 15 ? "bullish" : netSentiment <= -15 ? "bearish" : "neutral";
}

// Keeps what a chart needs from each topic: its runs (snapshots, oldest first, with a timestamp) seen through one
// lens. A topic can be analysed both on social media and in the news, and the two attention scales are not the same
// thing, so a topic is read through one source at a time: the one asked for, or with "all" the source of its newest
// snapshot. Topics with no run inside the window are left out.
// Whether a topic concerns a ticker: listed among its symbols, or linked to it in any filed snapshot.
export function topicMentionsTicker(topic, symbol) {
  const want = String(symbol ?? "").trim().toUpperCase();
  if (!want) return true;
  if ((topic?.symbols ?? []).some((s) => String(s).toUpperCase() === want)) return true;
  return (topic?.snapshots ?? []).some((snapshot) =>
    (snapshot.detail?.relations ?? []).some(
      (relation) => relation.targetType === "ticker" && String(relation.target).toUpperCase() === want
    )
  );
}

export function prepareRadar(topics, { now = Date.now(), days = RADAR_WINDOWS[0], source = "all" } = {}) {
  const from = now - days * DAY;
  return (topics ?? [])
    .map((topic) => {
      const all = (topic.snapshots ?? [])
        .map((snapshot) => ({ ...snapshot, t: Date.parse(snapshot.recordedAt) }))
        .filter((run) => Number.isFinite(run.t) && run.t <= now + DAY)
        .sort((a, b) => a.t - b.t || a.id - b.id);
      const lens = source === "all" ? all.at(-1)?.sourceType : source;
      const runs = all.filter((run) => run.sourceType === lens);
      return { ...topic, sourceType: lens, runs, windowRuns: runs.filter((run) => run.t >= from), latest: runs.at(-1) ?? null };
    })
    .filter((topic) => topic.windowRuns.length > 0);
}

// The run that was current at a moment: the last one at or before it.
export function runAt(runs, t) {
  let found = null;
  for (const run of runs) {
    if (run.t > t) break;
    found = run;
  }
  return found;
}

// ---- A. attention stream -------------------------------------------------------------------------------------
// One value per day per topic: the attention index of the run current at the end of that day, or 0 once the topic
// has gone RADAR_STALE_DAYS without a run. The window shrinks to the days that hold data (never under a week), so a
// feature that is a few days old is not drawn as a sliver at the edge of an empty month.
//
// Each band also carries what its hover card shows: the net sentiment of the same run per day, and `info`, a short
// extract of the topic's newest snapshot (readings, outlook, the start of the analysis, up to three pieces of
// evidence and three key sources, those with a link first). The "other" band lists the topics folded into it.
const STREAM_CARD_ITEMS = 3;
const STREAM_EXCERPT = 280;
const clip = (text, max) => {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};
const linkedFirst = (items) => [...items.filter((item) => item.url), ...items.filter((item) => !item.url)];
function streamCard(topic) {
  const run = topic.latest;
  const detail = run.detail ?? {};
  const confirmed = (detail.confirmed ?? []).map((item) => ({ ...item, confirmed: true }));
  const unconfirmed = (detail.unconfirmed ?? []).map((item) => ({ ...item, confirmed: false }));
  const voices = detail.voices ?? [];
  const before = runAt(topic.runs, run.t - RADAR_MOMENTUM_DAYS * DAY);
  return {
    sourceType: topic.sourceType,
    platform: run.platform,
    recordedAt: run.recordedAt,
    runs: topic.runs.length,
    attention: run.attention,
    attentionBasis: run.attentionBasis,
    netSentiment: run.netSentiment,
    manipulationRisk: run.manipulationRisk,
    stage: run.stage,
    version: run.version,
    versionTitle: run.versionTitle ?? null,
    change: before ? run.attention - before.attention : null,
    outlook: run.attentionOutlook
      ? { attention: run.attentionOutlook, sentiment: run.sentimentOutlook, conviction: run.outlookConviction }
      : null,
    excerpt: run.analysis ? clip(run.analysis, STREAM_EXCERPT) : null,
    evidence: linkedFirst([...confirmed, ...unconfirmed])
      .slice(0, STREAM_CARD_ITEMS)
      .map((item) => ({ text: clip(item.text, 160), source: item.source ?? null, date: item.date ?? null, url: item.url ?? null, confirmed: item.confirmed })),
    evidenceCount: { confirmed: confirmed.length, unconfirmed: unconfirmed.length },
    sources: linkedFirst(voices)
      .slice(0, STREAM_CARD_ITEMS)
      .map((voice) => ({ name: voice.name, kind: voice.kind ?? null, url: voice.url ?? null })),
    sourceCount: voices.length
  };
}
export function streamModel(prepared, { now = Date.now(), days = RADAR_WINDOWS[0], maxBands = 8 } = {}) {
  if (!prepared.length) return { days: [], bands: [], events: [] };
  const today = dayStart(now);
  const earliest = Math.min(...prepared.map((topic) => topic.windowRuns[0].t));
  const first = Math.min(Math.max(today - (days - 1) * DAY, dayStart(earliest) - DAY), today - 6 * DAY);
  const dayList = [];
  for (let day = first; day <= today; day += DAY) dayList.push(day);

  const valued = prepared.map((topic) => {
    const current = dayList.map((day) => {
      const end = Math.min(day + DAY - 1, now);
      const run = runAt(topic.runs, end);
      return run && end - run.t <= RADAR_STALE_DAYS * DAY ? run : null;
    });
    const values = current.map((run) => (run ? run.attention : 0));
    return {
      id: topic.id,
      title: topic.title,
      tone: sentimentTone(topic.latest.netSentiment),
      values,
      sentiment: current.map((run) => (run ? run.netSentiment : null)),
      peak: Math.max(...values),
      info: streamCard(topic)
    };
  });
  const ranked = valued.filter((band) => band.peak > 0).sort((a, b) => b.peak - a.peak || a.id - b.id);
  const shown = ranked.slice(0, maxBands);
  const rest = ranked.slice(maxBands);
  if (rest.length) {
    shown.push({
      id: "other",
      title: `${rest.length} other topic${rest.length === 1 ? "" : "s"}`,
      tone: "other",
      values: dayList.map((_, index) => rest.reduce((sum, band) => sum + band.values[index], 0)),
      peak: 0,
      members: rest
        .map((band) => ({ id: band.id, title: band.title, tone: band.tone, attention: band.values.at(-1), peak: band.peak }))
        .sort((a, b) => b.attention - a.attention || b.peak - a.peak || a.id - b.id)
    });
  }
  // Largest band in the middle, the rest alternating outwards, which keeps the stream's outline calm.
  const bands = [];
  shown.forEach((band, index) => (index % 2 ? bands.push(band) : bands.unshift(band)));

  const seen = new Set();
  const events = prepared
    .flatMap((topic) =>
      (topic.latest.detail?.events ?? []).map((event) => ({
        t: Date.parse(`${event.date}T12:00:00Z`),
        date: event.date,
        label: event.label,
        topicId: topic.id,
        topic: topic.title,
        attention: topic.latest.attention
      }))
    )
    .filter((event) => event.t >= first && event.t <= today + DAY)
    .sort((a, b) => b.attention - a.attention)
    .filter((event) => {
      const key = `${event.date}|${event.label.toLowerCase()}`;
      if (seen.has(key) || [...seen].some((other) => other.startsWith(`${event.date}|`))) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4)
    .sort((a, b) => a.t - b.t);
  return { days: dayList, bands, events };
}

// ---- B. sentiment and momentum quadrant ------------------------------------------------------------------------
// Damped-trend exponential smoothing (Holt's linear trend with a damping factor) over a short series. Returns the
// next `horizon` values and the spread of its own one-step errors, or null with fewer than three observations.
// The parameters are fixed, not fitted: a few dozen points cannot support fitting them.
export function dampedTrend(values, horizon = RADAR_HORIZON_RUNS, { alpha = 0.5, beta = 0.3, phi = 0.85, min = -Infinity, max = Infinity, floor = 0 } = {}) {
  if (values.length < 3) return null;
  let level = values[0];
  let trend = values[1] - values[0];
  const errors = [];
  for (let index = 1; index < values.length; index += 1) {
    const predicted = level + phi * trend;
    if (index > 1) errors.push(values[index] - predicted);
    const nextLevel = alpha * values[index] + (1 - alpha) * predicted;
    trend = beta * (nextLevel - level) + (1 - beta) * phi * trend;
    level = nextLevel;
  }
  const path = [];
  let step = trend;
  let value = level;
  for (let ahead = 1; ahead <= horizon; ahead += 1) {
    step *= phi;
    value += step;
    path.push(clamp(value, min, max));
  }
  const sigma = Math.max(floor, Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length));
  return { path, sigma };
}

// The size of a typical move over `span` runs: the median absolute change, or `fallback` while the series is short.
function typicalMove(values, span, fallback) {
  const moves = [];
  for (let index = span; index < values.length; index += 1) moves.push(Math.abs(values[index] - values[index - span]));
  return moves.length >= 3 ? Math.max(fallback * 0.6, median(moves)) : fallback;
}

const OUTLOOK_SIGN = { rising: 1, improving: 1, steady: 0, fading: -1, worsening: -1 };

// One entry per topic that is still being analysed: where it is now (x = attention momentum, y = net sentiment),
// the path it took, and where it may go. The projection has up to three parts:
//   model  - the damped trend of its own attention and sentiment (needs three runs), with a range from its errors;
//   ai     - the direction the AI called for the next five trading days; its size is the topic's own typical move,
//            because the AI is asked for direction only;
//   blend  - the two mixed by the AI's stated conviction (AI_OUTLOOK_WEIGHT); whichever exists if only one does.
export function quadrantModel(prepared, { now = Date.now(), trailDays = 30 } = {}) {
  const topics = prepared
    .filter((topic) => now - topic.latest.t <= RADAR_STALE_DAYS * 2 * DAY)
    .map((topic) => {
      const { runs, latest } = topic;
      const attention = runs.map((run) => run.attention);
      const sentiment = runs.map((run) => run.netSentiment);
      const reference = (t) => (runAt(runs, t) ?? runs[0]).attention;
      const momentum = (run) => run.attention - reference(run.t - RADAR_MOMENTUM_DAYS * DAY);
      const trail = runs
        .filter((run) => run.t >= now - trailDays * DAY)
        .map((run) => ({ id: run.id, recordedAt: run.recordedAt, x: momentum(run), y: run.netSentiment, attention: run.attention }));

      const gaps = runs.slice(-11).map((run, index, list) => (index ? (run.t - list[index - 1].t) / DAY : null)).filter((gap) => gap !== null);
      const stepDays = gaps.length ? clamp(median(gaps), 0.5, 3) : 1;
      const attentionTrend = dampedTrend(attention.slice(-30), RADAR_HORIZON_RUNS, { min: 0, max: 100, floor: 3 });
      const sentimentTrend = dampedTrend(sentiment.slice(-30), RADAR_HORIZON_RUNS, { min: -100, max: 100, floor: 4 });
      // Attention at a moment: history up to now, the model's path after it.
      const attentionAhead = (path) => (t) => {
        if (t <= latest.t) return reference(t);
        const ahead = (t - latest.t) / (stepDays * DAY);
        const lower = Math.min(Math.floor(ahead), path.length);
        const upper = Math.min(lower + 1, path.length);
        const a = lower ? path[lower - 1] : latest.attention;
        const b = upper ? path[upper - 1] : latest.attention;
        return a + (b - a) * (ahead - lower);
      };
      const horizonT = latest.t + RADAR_HORIZON_RUNS * stepDays * DAY;

      let model = null;
      if (attentionTrend && sentimentTrend) {
        const at = attentionAhead(attentionTrend.path);
        const point = (ahead) => ({
          x: attentionTrend.path[ahead - 1] - at(latest.t + ahead * stepDays * DAY - RADAR_MOMENTUM_DAYS * DAY),
          y: sentimentTrend.path[ahead - 1]
        });
        const spread = Math.sqrt(RADAR_HORIZON_RUNS);
        model = {
          mid: point(Math.ceil(RADAR_HORIZON_RUNS / 2)),
          end: point(RADAR_HORIZON_RUNS),
          attention: attentionTrend.path.at(-1),
          sigmaX: attentionTrend.sigma * spread,
          sigmaY: sentimentTrend.sigma * spread
        };
      }

      let ai = null;
      if (latest.attentionOutlook && latest.sentimentOutlook) {
        const attentionTarget = clamp(latest.attention + OUTLOOK_SIGN[latest.attentionOutlook] * typicalMove(attention, RADAR_HORIZON_RUNS, 10), 0, 100);
        const at = attentionAhead(attentionTrend?.path ?? []);
        ai = {
          x: attentionTarget - at(horizonT - RADAR_MOMENTUM_DAYS * DAY),
          y: clamp(latest.netSentiment + OUTLOOK_SIGN[latest.sentimentOutlook] * typicalMove(sentiment, RADAR_HORIZON_RUNS, 10), -100, 100),
          attention: latest.attentionOutlook,
          sentiment: latest.sentimentOutlook,
          conviction: latest.outlookConviction ?? "low",
          reason: latest.outlookReason ?? ""
        };
      }

      const weight = ai ? AI_OUTLOOK_WEIGHT[ai.conviction] ?? AI_OUTLOOK_WEIGHT.low : 0;
      const blend = model && ai
        ? { x: model.end.x + (ai.x - model.end.x) * weight, y: model.end.y + (ai.y - model.end.y) * weight, basis: "blend", aiWeight: weight }
        : model
          ? { ...model.end, basis: "model", aiWeight: 0 }
          : ai
            ? { x: ai.x, y: ai.y, basis: "ai", aiWeight: 1 }
            : null;
      // The AI agrees with the model when its target sits inside the model's 80% range on both axes.
      const agreement = model && ai
        ? Math.abs(ai.x - model.end.x) <= 1.2816 * model.sigmaX && Math.abs(ai.y - model.end.y) <= 1.2816 * model.sigmaY
          ? "consistent"
          : "diverges"
        : null;

      const current = trail.at(-1) ?? { x: momentum(latest), y: latest.netSentiment };
      return {
        id: topic.id,
        title: topic.title,
        sourceType: topic.sourceType,
        platform: latest.platform,
        attention: latest.attention,
        attentionBasis: latest.attentionBasis,
        manipulationRisk: latest.manipulationRisk,
        stage: latest.stage,
        tone: sentimentTone(latest.netSentiment),
        x: current.x,
        y: current.y,
        runs: runs.length,
        trail,
        model,
        ai,
        blend,
        agreement
      };
    })
    .sort((a, b) => a.attention - b.attention); // small bubbles last in the list are drawn on top by the page

  const reach = (pick) => Math.max(0, ...topics.flatMap((topic) => [topic, ...topic.trail, topic.model?.end, topic.ai, topic.blend].filter(Boolean).map((point) => Math.abs(pick(point)))));
  return {
    topics,
    xMax: clamp(Math.ceil((reach((point) => point.x) + 5) / 10) * 10, 30, 100),
    yMax: clamp(Math.ceil((reach((point) => point.y) + 5) / 20) * 20, 60, 100)
  };
}

// ---- C. relation network ---------------------------------------------------------------------------------------
const nodeIdOf = (relation, byTitle) => {
  if (relation.targetType === "ticker") return `s:${relation.target}`;
  const known = relation.targetId != null ? relation.targetId : byTitle.get(topicTitleKey(relation.target))?.id;
  return known != null ? `t:${known}` : `u:${topicTitleKey(relation.target)}`;
};

// The days on which at least one topic was analysed, oldest first: the stops of the replay slider.
export function networkSteps(prepared, { max = 24 } = {}) {
  const days = [...new Set(prepared.flatMap((topic) => topic.windowRuns.map((run) => dayStart(run.t))))].sort((a, b) => a - b);
  if (days.length <= max) return days;
  // Too many run days for one slider: keep an even spread across the window, first and last day included.
  const picked = new Set(Array.from({ length: max }, (_, index) => days[Math.round((index * (days.length - 1)) / (max - 1))]));
  return [...picked];
}

// The network as it stood at the end of a day: every analysed topic with the links its then-current snapshot
// reported. A link to a theme HedgeHub holds no topic for is kept as its own node ("unresearched"); it joins the
// real topic as soon as one with that title exists. When two topics each report a link to the other, the stronger
// report is drawn and the other is noted.
export function networkAt(prepared, allTopics, asOf) {
  const byTitle = new Map((allTopics ?? []).map((topic) => [topicTitleKey(topic.title), topic]));
  const byId = new Map((allTopics ?? []).map((topic) => [topic.id, topic]));
  const end = dayStart(asOf) + DAY - 1;
  const nodes = new Map();
  const edges = new Map();
  const addNode = (id, node) => {
    if (!nodes.has(id)) nodes.set(id, { id, degree: 0, ...node });
    return nodes.get(id);
  };

  for (const topic of prepared) {
    const run = runAt(topic.runs, end);
    if (!run || end - run.t > RADAR_STALE_DAYS * 2 * DAY) continue;
    const self = `t:${topic.id}`;
    nodes.delete(self); // it may have been added as someone else's unanalysed target
    addNode(self, { kind: topic.sourceType, label: topic.title, topicId: topic.id, attention: run.attention, tone: sentimentTone(run.netSentiment) });
    for (const relation of run.detail?.relations ?? []) {
      const target = nodeIdOf(relation, byTitle);
      if (target === self) continue;
      if (!nodes.has(target)) {
        if (target.startsWith("s:")) addNode(target, { kind: "ticker", label: relation.target });
        else if (target.startsWith("u:")) addNode(target, { kind: "unresearched", label: relation.target });
        else addNode(target, { kind: "unanalysed", label: byId.get(Number(target.slice(2)))?.title ?? relation.target, topicId: Number(target.slice(2)) });
      }
      const targetKey = (other) => nodeIdOf(other, byTitle);
      const firstSeen = topic.runs.find((earlier) => (earlier.detail?.relations ?? []).some((other) => targetKey(other) === target)) ?? run;
      const edge = {
        id: [self, target].sort().join("|"),
        source: self,
        target,
        value: relation.value,
        strength: relation.strength,
        direction: relation.direction,
        reason: relation.reason,
        sources: relation.sources ?? [],
        reportedBy: topic.title,
        platform: run.platform,
        asOf: run.recordedAt,
        firstSeen: firstSeen.recordedAt,
        alsoReported: null
      };
      const existing = edges.get(edge.id);
      if (!existing) edges.set(edge.id, edge);
      else if (Math.abs(edge.value) > Math.abs(existing.value)) edges.set(edge.id, { ...edge, alsoReported: existing });
      else existing.alsoReported = edge;
    }
  }
  // A node added as a target before its own topic was visited may since have become a real one.
  for (const edge of edges.values()) {
    nodes.get(edge.source).degree += 1;
    nodes.get(edge.target).degree += 1;
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

// Positions for the nodes, by a force-directed layout with a fixed start and a fixed number of rounds, so the same
// network is always drawn the same way. Linked nodes pull together (more so for a stronger link), all nodes push
// apart, and everything leans toward the middle. Returns a Map of id -> { x, y } inside the padded frame.
export function layoutNetwork(nodes, edges, { width = 760, height = 440, padding = 56, rounds = 320 } = {}) {
  const ordered = [...nodes].sort((a, b) => b.degree - a.degree || String(a.id).localeCompare(String(b.id)));
  const links = [...edges].sort((a, b) => String(a.id).localeCompare(String(b.id))); // a fixed order, so sums round the same way
  const count = ordered.length;
  const positions = new Map();
  if (!count) return positions;
  const cx = width / 2;
  const cy = height / 2;
  ordered.forEach((node, index) => {
    const radius = Math.sqrt((index + 0.5) / count) * Math.min(width, height) * 0.42;
    const angle = index * 2.399963; // the golden angle spreads the start positions evenly
    positions.set(node.id, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius * 0.8 });
  });
  const ideal = 0.9 * Math.sqrt(((width - 2 * padding) * (height - 2 * padding)) / count);
  for (let round = 0; round < rounds; round += 1) {
    const heat = (1 - round / rounds) * ideal * 0.5 + 0.5;
    const moves = new Map(ordered.map((node) => [node.id, { x: 0, y: 0 }]));
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const a = positions.get(ordered[i].id);
        const b = positions.get(ordered[j].id);
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let distance = Math.hypot(dx, dy);
        if (distance < 0.01) {
          dx = 0.1 * (i + 1);
          dy = 0.1;
          distance = Math.hypot(dx, dy);
        }
        if (distance > ideal * 2) continue; // far nodes leave each other alone, so unlinked groups stay near
        const push = (ideal * ideal) / distance;
        moves.get(ordered[i].id).x += (dx / distance) * push;
        moves.get(ordered[i].id).y += (dy / distance) * push;
        moves.get(ordered[j].id).x -= (dx / distance) * push;
        moves.get(ordered[j].id).y -= (dy / distance) * push;
      }
    }
    for (const edge of links) {
      const a = positions.get(edge.source);
      const b = positions.get(edge.target);
      if (!a || !b) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const distance = Math.hypot(dx, dy) || 0.01;
      const pull = ((distance * distance) / ideal) * (0.4 + 0.25 * Math.abs(edge.value ?? 0.5));
      moves.get(edge.source).x -= (dx / distance) * pull;
      moves.get(edge.source).y -= (dy / distance) * pull;
      moves.get(edge.target).x += (dx / distance) * pull;
      moves.get(edge.target).y += (dy / distance) * pull;
    }
    for (const node of ordered) {
      const position = positions.get(node.id);
      const move = moves.get(node.id);
      // A pull to the middle strong enough to keep unlinked groups from drifting to the corners.
      move.x += (cx - position.x) * 0.3;
      move.y += (cy - position.y) * 0.5;
      const length = Math.hypot(move.x, move.y) || 0.01;
      position.x += (move.x / length) * Math.min(length, heat);
      position.y += (move.y / length) * Math.min(length, heat);
    }
  }
  // Fit the result to the frame, without stretching a small network across all of it.
  const xs = ordered.map((node) => positions.get(node.id).x);
  const ys = ordered.map((node) => positions.get(node.id).y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((width - 2 * padding) / Math.max(maxX - minX, 1), (height - 2 * padding) / Math.max(maxY - minY, 1), 2.2);
  for (const node of ordered) {
    const position = positions.get(node.id);
    position.x = cx + (position.x - (minX + maxX) / 2) * scale;
    position.y = cy + (position.y - (minY + maxY) / 2) * scale;
  }
  // Last, part any two nodes that ended closer than a ring and its label need.
  const gap = Math.min(78, ideal * 0.7);
  for (let pass = 0; pass < 80; pass += 1) {
    let moved = false;
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const a = positions.get(ordered[i].id);
        const b = positions.get(ordered[j].id);
        const dx = a.x - b.x || 0.01 * (i + 1);
        const dy = a.y - b.y || 0.01;
        const distance = Math.hypot(dx, dy);
        if (distance >= gap) continue;
        const shift = (gap - distance) / 2 + 0.5;
        a.x += (dx / distance) * shift;
        a.y += (dy / distance) * shift;
        b.x -= (dx / distance) * shift;
        b.y -= (dy / distance) * shift;
        moved = true;
      }
    }
    for (const node of ordered) {
      const position = positions.get(node.id);
      position.x = Math.min(width - padding, Math.max(padding, position.x));
      position.y = Math.min(height - padding, Math.max(padding, position.y));
    }
    if (!moved) break;
  }
  return positions;
}

// ---- D. lifecycle timeline -------------------------------------------------------------------------------------
// One lane per topic, oldest first. Each lane is cut into the versions the AI opened (a version starts when the
// topic's core claim changes) and carries where the topic came from: the topics it merged in or was split from.
// `decisions` are the merge decisions (a merge made on the page has no snapshot behind it, so it is read from there),
// `topicIndex` names the topics they point at.
export function timelineModel(prepared, { now = Date.now(), days = RADAR_WINDOWS[1], maxLanes = 10, decisions = [], topicIndex = [] } = {}) {
  const from = now - days * DAY;
  const chosen = [...prepared]
    .sort((a, b) => b.latest.attention - a.latest.attention || a.id - b.id)
    .slice(0, maxLanes)
    .sort((a, b) => a.runs[0].t - b.runs[0].t || a.id - b.id);
  const laneIds = new Set(chosen.map((topic) => topic.id));
  const titles = new Map([...topicIndex, ...prepared].map((topic) => [topic.id, topic.title]));
  const merges = decisions.filter((decision) => decision.decision === "merged");
  const fromOf = (decision) => (decision.intoTopicId === decision.topicAId ? decision.topicBId : decision.topicAId);

  const lanes = chosen.map((topic) => {
    const folded = merges.find((decision) => fromOf(decision) === topic.id);
    const mergedInto = folded ? { topicId: folded.intoTopicId, title: titles.get(folded.intoTopicId) ?? "another topic", at: Date.parse(folded.decidedAt), decidedBy: folded.decidedBy } : null;
    const live = !mergedInto && now - topic.latest.t <= RADAR_STALE_DAYS * DAY && topic.latest.stage !== "resolved";
    const versions = [];
    for (const run of topic.runs) {
      const open = versions.at(-1);
      if (open && open.version === run.version) {
        open.runs += 1;
        open.lastT = run.t;
        open.stage = run.stage;
        open.platforms.add(run.platform);
      } else {
        versions.push({
          version: run.version,
          title: run.versionTitle ?? `Version ${run.version}`,
          reason: run.versionReason ?? null,
          from: run.t,
          lastT: run.t,
          stage: run.stage,
          runs: 1,
          platforms: new Set([run.platform])
        });
      }
    }
    versions.forEach((version, index) => {
      const next = versions[index + 1];
      version.to = next ? next.from : live ? now : version.lastT;
      version.current = !next;
      version.open = !next && live;
      version.platforms = [...version.platforms];
    });

    const seenEvents = new Set();
    const events = topic.runs
      .flatMap((run) => run.detail?.events ?? [])
      .filter((event) => !seenEvents.has(`${event.date}|${event.label}`) && seenEvents.add(`${event.date}|${event.label}`))
      .map((event) => ({ ...event, t: Date.parse(`${event.date}T12:00:00Z`) }))
      .filter((event) => event.t >= from);

    const seenLineage = new Set();
    const lineage = [];
    for (const run of topic.runs) {
      for (const predecessor of run.detail?.predecessors ?? []) {
        const key = topicTitleKey(predecessor.title);
        if (seenLineage.has(key)) continue;
        seenLineage.add(key);
        lineage.push({
          title: predecessor.title,
          relation: predecessor.relation,
          topicId: predecessor.topicId ?? null,
          at: run.t,
          shown: predecessor.topicId != null && laneIds.has(predecessor.topicId)
        });
      }
    }
    for (const decision of merges) {
      if (decision.intoTopicId !== topic.id) continue;
      const fromId = fromOf(decision);
      if (lineage.some((item) => item.topicId === fromId)) continue;
      lineage.push({ title: titles.get(fromId) ?? "A merged topic", relation: "merged", topicId: fromId, at: Date.parse(decision.decidedAt), shown: laneIds.has(fromId) });
    }
    return { id: topic.id, title: topic.title, sourceType: topic.sourceType, live, mergedInto, stage: topic.latest.stage, versions, events, lineage };
  });
  return { from, to: now, lanes };
}

// ---- server side -----------------------------------------------------------------------------------------------
// What the page is sent: every topic that has snapshots, each with its series oldest first. Only a topic's newest
// snapshot keeps its long text and evidence; the older ones keep what the charts replay (links, events, lineage).
export function radarPayload(topics, snapshots) {
  const byTopic = new Map();
  for (const snapshot of snapshots) {
    if (!byTopic.has(snapshot.topicId)) byTopic.set(snapshot.topicId, []);
    byTopic.get(snapshot.topicId).push(snapshot);
  }
  return topics
    .filter((topic) => byTopic.has(topic.id))
    .map((topic) => {
      const series = byTopic.get(topic.id).sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt) || a.id - b.id);
      return {
        id: topic.id,
        title: topic.title,
        category: topic.category,
        symbols: topic.symbols ?? [],
        status: topic.status,
        weight: topic.weight,
        bullishScore: topic.bullishScore,
        bearishScore: topic.bearishScore,
        updatedAt: topic.updatedAt,
        snapshots: series.map((snapshot, index) =>
          index === series.length - 1
            ? snapshot
            : {
                ...snapshot,
                analysis: undefined,
                detail: {
                  relations: snapshot.detail?.relations ?? [],
                  events: snapshot.detail?.events ?? [],
                  predecessors: snapshot.detail?.predecessors ?? [],
                  ...(snapshot.detail?.referenceName ? { referenceName: snapshot.detail.referenceName } : {})
                }
              }
        )
      };
    });
}

// ---- C2. link table and focused network ------------------------------------------------------------------------
// The links of one network frame (networkAt) read as a table: every topic-to-ticker link as a cell, the tickers as
// rows (most links first, then the largest net reading) and the topics as columns (social, then news, then themes
// with no analysis of their own; larger attention first). `net` sums a ticker's link values: above zero the topics
// filed about it lean supporting, below zero opposing. Ticker-to-ticker and topic-to-topic links are not cells.
const COLUMN_ORDER = { social: 0, news: 1, unanalysed: 2, unresearched: 3 };
export function linkTable(frame) {
  const byId = new Map((frame?.nodes ?? []).map((node) => [node.id, node]));
  const cells = [];
  for (const edge of frame?.edges ?? []) {
    const a = byId.get(edge.source);
    const b = byId.get(edge.target);
    if (!a || !b || (a.kind === "ticker") === (b.kind === "ticker")) continue;
    const [ticker, topic] = a.kind === "ticker" ? [a, b] : [b, a];
    cells.push({ key: edge.id, tickerId: ticker.id, topicId: topic.id, value: edge.value, edge });
  }
  const tickers = new Map();
  const topics = new Map();
  for (const cell of cells) {
    const ticker = tickers.get(cell.tickerId) ?? { id: cell.tickerId, label: byId.get(cell.tickerId).label, count: 0, net: 0 };
    ticker.count += 1;
    ticker.net += cell.value;
    tickers.set(cell.tickerId, ticker);
    const node = byId.get(cell.topicId);
    const topic = topics.get(cell.topicId) ?? { id: node.id, label: node.label, kind: node.kind, topicId: node.topicId ?? null, attention: node.attention ?? 0, count: 0 };
    topic.count += 1;
    topics.set(cell.topicId, topic);
  }
  return {
    tickers: [...tickers.values()]
      .map((ticker) => ({ ...ticker, net: Math.round(ticker.net * 100) / 100 }))
      .sort((a, b) => b.count - a.count || Math.abs(b.net) - Math.abs(a.net) || a.label.localeCompare(b.label)),
    topics: [...topics.values()].sort((a, b) => (COLUMN_ORDER[a.kind] ?? 9) - (COLUMN_ORDER[b.kind] ?? 9) || b.attention - a.attention || a.label.localeCompare(b.label)),
    cells
  };
}

// One node of a network frame and its neighbourhood, for the focused view. Around a topic: the tickers it links to
// (right) and the topics it links to directly, topped up with topics that share one of those tickers (left). Around
// a ticker: the topics that link to it (left) and the tickers those topics also name (right). Direct neighbours
// carry their edge; indirect ones carry `shared`, the labels they have in common with the centre. At most `max` a side.
export function focusModel(frame, focusId, { max = 8 } = {}) {
  const byId = new Map((frame?.nodes ?? []).map((node) => [node.id, node]));
  const center = byId.get(focusId);
  if (!center) return null;
  const edges = frame.edges ?? [];
  const other = (edge, id) => (edge.source === id ? edge.target : edge.source);
  const touching = (id) => edges.filter((edge) => edge.source === id || edge.target === id);
  const isTicker = (id) => byId.get(id)?.kind === "ticker";
  const direct = touching(focusId).map((edge) => ({ node: byId.get(other(edge, focusId)), edge, shared: [] })).filter((item) => item.node);
  const strongest = (a, b) => Math.abs(b.edge.value) - Math.abs(a.edge.value);
  const indirect = (fromIds, wantTicker) => {
    const found = new Map();
    for (const fromId of fromIds) {
      for (const edge of touching(fromId)) {
        const id = other(edge, fromId);
        if (id === focusId || isTicker(id) !== wantTicker || direct.some((item) => item.node.id === id)) continue;
        const item = found.get(id) ?? { node: byId.get(id), edge: null, shared: [] };
        item.shared.push(byId.get(fromId).label);
        found.set(id, item);
      }
    }
    return [...found.values()].sort((a, b) => b.shared.length - a.shared.length || (b.node.attention ?? 0) - (a.node.attention ?? 0) || a.node.label.localeCompare(b.node.label));
  };
  let left;
  let right;
  if (center.kind === "ticker") {
    left = direct.filter((item) => item.node.kind !== "ticker").sort(strongest);
    const tickers = direct.filter((item) => item.node.kind === "ticker").sort(strongest);
    right = [...tickers, ...indirect(left.map((item) => item.node.id), true)];
  } else {
    right = direct.filter((item) => item.node.kind === "ticker").sort(strongest);
    const topics = direct.filter((item) => item.node.kind !== "ticker").sort(strongest);
    left = [...topics, ...indirect(right.map((item) => item.node.id), false)];
  }
  return { center, left: left.slice(0, max), right: right.slice(0, max), hiddenLeft: Math.max(0, left.length - max), hiddenRight: Math.max(0, right.length - max) };
}
