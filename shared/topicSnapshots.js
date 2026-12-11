// Topic analysis snapshots: the structured read an AI files for a market topic on each deep-analysis run (MCP tool
// submit_topic_analysis). The Topic Radar panel is drawn from the series. This module holds the accepted values and
// the validation, shared by the server and the tests; the MCP server repeats the value lists in its tool schema
// (it is a separate package), and tests/mcpTopicAnalysis.test.js keeps the two in step.
import { normalizeTopicSymbols, topicTitleKey } from "./marketTopics.js";

export const SNAPSHOT_PLATFORMS = ["grok", "chatgpt", "claude", "gemini", "other"];
export const SNAPSHOT_SOURCE_TYPES = ["social", "news"];
export const SNAPSHOT_ATTENTION_BASES = ["observed", "estimated"];
export const SNAPSHOT_RISK_LEVELS = ["low", "medium", "high"];
export const SNAPSHOT_STAGES = ["standing", "new", "developing", "active", "fading", "resolved"];
export const ATTENTION_OUTLOOKS = ["rising", "steady", "fading"];
export const SENTIMENT_OUTLOOKS = ["improving", "steady", "worsening"];
export const OUTLOOK_CONVICTIONS = ["low", "medium", "high"];
export const VOICE_KINDS = ["account", "outlet"];
export const RELATION_TARGET_TYPES = ["topic", "ticker"];
export const RELATION_DIRECTIONS = ["supports", "opposes"];
export const LINEAGE_RELATIONS = ["merged", "split"];

export const SNAPSHOT_LIMITS = {
  analysis: 4000,
  text: 300,
  short: 120,
  title: 240,
  versionTitle: 60,
  url: 500,
  evidence: 6,
  voices: 6,
  events: 5,
  relations: 8,
  relationSources: 3,
  predecessors: 5,
  keepSeparate: 5
};

const fail = (field, message) => {
  throw new Error(`${field} ${message}`);
};

function oneOf(value, allowed, field, fallback) {
  if (value == null || value === "") {
    if (fallback !== undefined) return fallback;
    fail(field, `is required (one of ${allowed.join(", ")})`);
  }
  const text = String(value).trim().toLowerCase();
  if (!allowed.includes(text)) fail(field, `must be one of ${allowed.join(", ")}`);
  return text;
}

function integer(value, min, max, field) {
  const number = Number(value);
  if (value == null || value === "" || !Number.isInteger(number) || number < min || number > max) {
    fail(field, `must be a whole number between ${min} and ${max}`);
  }
  return number;
}

function text(value, max, field, { required = false } = {}) {
  const cleaned = value == null ? "" : String(value).trim();
  if (!cleaned) {
    if (required) fail(field, "is required");
    return null;
  }
  if (cleaned.length > max) fail(field, `is longer than ${max} characters`);
  return cleaned;
}

function isoDate(value, field, { required = false } = {}) {
  const cleaned = value == null ? "" : String(value).trim();
  if (!cleaned) {
    if (required) fail(field, "is required (YYYY-MM-DD)");
    return null;
  }
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(cleaned) ? new Date(`${cleaned}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== cleaned) {
    fail(field, "must be a real date written YYYY-MM-DD");
  }
  return cleaned;
}

// Links are shown in the panel, so only plain web addresses are kept.
function webUrl(value, field) {
  const cleaned = value == null ? "" : String(value).trim();
  if (!cleaned) return null;
  if (cleaned.length > SNAPSHOT_LIMITS.url) fail(field, `is longer than ${SNAPSHOT_LIMITS.url} characters`);
  let parsed = null;
  try {
    parsed = new URL(cleaned);
  } catch {
    fail(field, "must be a full http or https address");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) fail(field, "must be a full http or https address");
  return parsed.href;
}

function list(value, max, field, mapItem) {
  if (value == null) return [];
  if (!Array.isArray(value)) fail(field, "must be a list");
  if (value.length > max) fail(field, `can hold at most ${max} entries`);
  return value.map((item, index) => {
    const at = `${field}[${index}]`;
    if (item == null || typeof item !== "object" || Array.isArray(item)) fail(at, "must be an object");
    return mapItem(item, at);
  });
}

// Drops the keys that were left out, so stored detail only carries what the AI actually supplied.
const compact = (record) => Object.fromEntries(Object.entries(record).filter(([, value]) => value != null));

const evidence = (item, at) =>
  compact({
    text: text(item.text, SNAPSHOT_LIMITS.text, `${at}.text`, { required: true }),
    source: text(item.source, SNAPSHOT_LIMITS.short, `${at}.source`),
    date: isoDate(item.date, `${at}.date`),
    url: webUrl(item.url, `${at}.url`)
  });

function relation(item, at) {
  const targetType = oneOf(item.targetType, RELATION_TARGET_TYPES, `${at}.targetType`);
  const rawTarget = text(item.target, SNAPSHOT_LIMITS.title, `${at}.target`, { required: true });
  let target = rawTarget;
  if (targetType === "ticker") {
    let symbols = [];
    try {
      symbols = normalizeTopicSymbols(rawTarget);
    } catch (error) {
      fail(`${at}.target`, `is not a ticker (${error.message})`);
    }
    if (symbols.length !== 1) fail(`${at}.target`, "must be a single ticker");
    target = symbols[0];
  }
  const direction = oneOf(item.direction, RELATION_DIRECTIONS, `${at}.direction`);
  const strength = integer(item.strength, 1, 100, `${at}.strength`);
  if (item.sources != null && !Array.isArray(item.sources)) fail(`${at}.sources`, "must be a list");
  const sources = (item.sources ?? []).map((source, index) =>
    text(source, SNAPSHOT_LIMITS.text, `${at}.sources[${index}]`, { required: true })
  );
  if (sources.length > SNAPSHOT_LIMITS.relationSources) {
    fail(`${at}.sources`, `can hold at most ${SNAPSHOT_LIMITS.relationSources} entries`);
  }
  return {
    target,
    targetType,
    direction,
    strength,
    // -1 (fully opposed) .. +1 (fully aligned): what the panel's link colour and width are drawn from.
    value: Number(((direction === "supports" ? 1 : -1) * (strength / 100)).toFixed(2)),
    reason: text(item.reason, SNAPSHOT_LIMITS.text, `${at}.reason`, { required: true }),
    sources
  };
}

// Validates one submission. Throws an Error naming the field; returns the row to store.
// `version` is not an input: HedgeHub numbers versions itself. The AI only says "newVersion" when the topic's core
// claim has changed, and must then say what the version is called and why it was opened.
export function sanitizeTopicSnapshotInput(body = {}) {
  const newVersion = body.newVersion === true || body.newVersion === "true";
  const versionTitle = text(body.versionTitle, SNAPSHOT_LIMITS.versionTitle, "versionTitle", { required: newVersion });
  const versionReason = text(body.versionReason, SNAPSHOT_LIMITS.text, "versionReason", { required: newVersion });

  let outlook = null;
  if (body.outlook != null) {
    if (typeof body.outlook !== "object" || Array.isArray(body.outlook)) fail("outlook", "must be an object");
    outlook = {
      attention: oneOf(body.outlook.attention, ATTENTION_OUTLOOKS, "outlook.attention"),
      sentiment: oneOf(body.outlook.sentiment, SENTIMENT_OUTLOOKS, "outlook.sentiment"),
      conviction: oneOf(body.outlook.conviction, OUTLOOK_CONVICTIONS, "outlook.conviction"),
      reason: text(body.outlook.reason, SNAPSHOT_LIMITS.text, "outlook.reason", { required: true })
    };
  }

  const relations = list(body.relations, SNAPSHOT_LIMITS.relations, "relations", relation);
  const seen = new Set();
  relations.forEach((item, index) => {
    const key = `${item.targetType}:${item.targetType === "topic" ? topicTitleKey(item.target) : item.target}`;
    if (seen.has(key)) fail(`relations[${index}].target`, "is listed twice");
    seen.add(key);
  });

  // The English name the topic is compared by when HedgeHub looks for duplicates: a Chinese and an English title of
  // the same story share no words, so each snapshot can carry the name in English.
  const referenceName = text(body.referenceName, SNAPSHOT_LIMITS.short, "referenceName");
  if (referenceName && /\p{Script=Han}/u.test(referenceName)) fail("referenceName", "must be written in English");

  const predecessors = list(body.predecessors, SNAPSHOT_LIMITS.predecessors, "predecessors", (item, at) => ({
    title: text(item.title, SNAPSHOT_LIMITS.title, `${at}.title`, { required: true }),
    relation: oneOf(item.relation, LINEAGE_RELATIONS, `${at}.relation`)
  }));
  // Topics HedgeHub offered as possible duplicates of this one and the AI judged to be a different story.
  const keepSeparate = list(body.keepSeparate, SNAPSHOT_LIMITS.keepSeparate, "keepSeparate", (item, at) => ({
    title: text(item.title, SNAPSHOT_LIMITS.title, `${at}.title`, { required: true }),
    reason: text(item.reason, SNAPSHOT_LIMITS.text, `${at}.reason`, { required: true })
  }));
  keepSeparate.forEach((item, index) => {
    const key = topicTitleKey(item.title);
    if (keepSeparate.findIndex((other) => topicTitleKey(other.title) === key) !== index) fail(`keepSeparate[${index}].title`, "is listed twice");
    if (predecessors.some((other) => other.relation === "merged" && topicTitleKey(other.title) === key)) {
      fail(`keepSeparate[${index}].title`, "is also listed in predecessors as merged");
    }
  });

  return {
    platform: oneOf(body.platform, SNAPSHOT_PLATFORMS, "platform", "other"),
    sourceType: oneOf(body.sourceType, SNAPSHOT_SOURCE_TYPES, "sourceType"),
    attention: integer(body.attention, 0, 100, "attention"),
    attentionBasis: oneOf(body.attentionBasis, SNAPSHOT_ATTENTION_BASES, "attentionBasis", "estimated"),
    netSentiment: integer(body.netSentiment, -100, 100, "netSentiment"),
    manipulationRisk: oneOf(body.manipulationRisk, SNAPSHOT_RISK_LEVELS, "manipulationRisk", "low"),
    stage: oneOf(body.stage, SNAPSHOT_STAGES, "stage"),
    newVersion,
    versionTitle,
    versionReason,
    outlook,
    analysis: text(body.analysis, SNAPSHOT_LIMITS.analysis, "analysis", { required: true }),
    detail: {
      confirmed: list(body.confirmed, SNAPSHOT_LIMITS.evidence, "confirmed", evidence),
      unconfirmed: list(body.unconfirmed, SNAPSHOT_LIMITS.evidence, "unconfirmed", evidence),
      voices: list(body.voices, SNAPSHOT_LIMITS.voices, "voices", (item, at) =>
        compact({
          name: text(item.name, SNAPSHOT_LIMITS.short, `${at}.name`, { required: true }),
          kind: oneOf(item.kind, VOICE_KINDS, `${at}.kind`),
          url: webUrl(item.url, `${at}.url`),
          note: text(item.note, SNAPSHOT_LIMITS.text, `${at}.note`)
        })
      ),
      events: list(body.events, SNAPSHOT_LIMITS.events, "events", (item, at) => ({
        date: isoDate(item.date, `${at}.date`, { required: true }),
        label: text(item.label, SNAPSHOT_LIMITS.short, `${at}.label`, { required: true })
      })),
      relations,
      predecessors,
      ...(referenceName ? { referenceName } : {}),
      ...(keepSeparate.length ? { keepSeparate } : {})
    }
  };
}

// Ties the names in a sanitized snapshot to real topics. A link to a topic HedgeHub holds (active or archived) is
// stored with that topic's id and its title as HedgeHub spells it. A link may also name a theme HedgeHub does not
// hold yet: it keeps the name as given and gets targetId null, and the panel draws it as a grey, unresearched node
// (matched by title again when it is drawn, so it lights up once the topic exists). A topic cannot link to itself.
// A predecessor may be long gone, so it keeps its title and gets an id only when the topic still exists.
// A topic judged a different story (keepSeparate) has to exist, since that decision is stored against the pair.
// `topics` is the full topic list; `self` the topic the snapshot is filed for.
export function linkSnapshotTopics(input, topics, self) {
  const byKey = new Map(topics.map((topic) => [topicTitleKey(topic.title), topic]));
  const relations = input.detail.relations.map((item, index) => {
    if (item.targetType !== "topic") return item;
    const found = byKey.get(topicTitleKey(item.target));
    if (!found) return { ...item, targetId: null };
    if (found.id === self.id) fail(`relations[${index}].target`, "is the topic itself");
    return { ...item, target: found.title, targetId: found.id };
  });
  const predecessors = input.detail.predecessors.map((item, index) => {
    const found = byKey.get(topicTitleKey(item.title));
    if (found?.id === self.id) fail(`predecessors[${index}].title`, "is the topic itself");
    return found ? { ...item, title: found.title, topicId: found.id } : item;
  });
  // A topic kept separate must be one HedgeHub holds: the decision is stored against the pair.
  const keepSeparate = (input.detail.keepSeparate ?? []).map((item, index) => {
    const found = byKey.get(topicTitleKey(item.title));
    if (!found) fail(`keepSeparate[${index}].title`, "is not the title of a topic in HedgeHub");
    if (found.id === self.id) fail(`keepSeparate[${index}].title`, "is the topic itself");
    return { ...item, title: found.title, topicId: found.id };
  });
  return { ...input, detail: { ...input.detail, relations, predecessors, ...(keepSeparate.length ? { keepSeparate } : {}) } };
}

// Adds `attentionChange` to each snapshot: attention minus the previous snapshot's, in index points (null for a
// topic's first). Points, not percent: at a low base a percentage swings wildly on a move nobody would notice.
// Takes and returns the list newest first, the order the database hands it out.
export function withAttentionChange(snapshots) {
  return snapshots.map((snapshot, index) => {
    const previous = snapshots[index + 1];
    return { ...snapshot, attentionChange: previous ? snapshot.attention - previous.attention : null };
  });
}
