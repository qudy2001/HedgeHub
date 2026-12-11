// Possible duplicates among the Topic Radar topics: two topics that tell the same story under different titles.
// A pair gets a score from 0 to 1. The score only chooses which pairs are put in front of the AI (and drawn as a
// dotted link on the page); whether two topics are merged is decided by the AI, or by a person on the page.
//
//   score = text similarity + what the two snapshots share besides words, capped at 1
//
// Text similarity is the cosine of two TF-IDF word vectors built from each topic's name (its title and the English
// reference name the AI files, counted three times) and the analysis text of its newest snapshot. The shared
// signals need no common language: an evidence link both cite, a dated event on the same day, a ticker in common.
// Two topics that both name tickers and have none in common are never paired, however alike the text is.
//
// The shared signals only count once the text itself is at least 0.30 alike. On the first real data (2026-12-11,
// 19 topics) nearly every pair shared an event day such as the FOMC date and one article was cited by 21 pairs, so
// the signals alone put 33 of 117 pairs over the floor; with this condition 5 were left. They confirm a likeness
// the text already shows and cannot create one. The floor of 0.35 and the bonus sizes are still rules of thumb.

const DAY = 86_400_000;

export const SIMILARITY_FLOOR = 0.35;
export const SIMILARITY_MAX_PAIRS = 5;
// Only topics analysed this recently are compared: an old, silent topic is not worth a merge.
export const SIMILARITY_FRESH_DAYS = 30;
export const SIMILARITY_BONUS = { link: 0.2, event: 0.1, ticker: 0.05 };
// The text similarity a pair needs before its shared signals are added.
export const SIMILARITY_BONUS_MIN_TEXT = 0.3;
const NAME_WEIGHT = 3;

const STOP_WORDS = new Set(
  (
    "a an and are as at be been but by can could for from had has have if in into is it its may might more most no not of on or " +
    "out over said say says should so still than that the their then there they this to up was were what when which while " +
    "who will with would about after also before down new " +
    // lane prefixes of topic titles ("Social: ...", "News: ...")
    "social news event thesis research topic " +
    "的 了 是 在 和 与 对 及 也 都 而 或 被 把 将 就 还 很 这 那 有 为 以 于 等 并 其 但"
  ).split(" ")
);

const HAN = /\p{Script=Han}/u;
const segmenter = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter("zh", { granularity: "word" }) : null;

// The words of a text, lower-cased, without filler words and bare numbers. Chinese is split by the word splitter
// built into the runtime, which knows everyday words but breaks finance terms and names into single characters
// (美 | 联 | 储). A run of such single characters is turned into overlapping pairs (美联, 联储), so a term still
// matches itself in another text without every stray character counting as a word.
export function topicWords(text) {
  const lower = String(text ?? "").toLowerCase();
  const pieces = segmenter
    ? [...segmenter.segment(lower)].map((part) => (part.isWordLike ? part.segment : null))
    : (lower.match(/[a-z0-9]+|\p{Script=Han}|[^a-z0-9\p{Script=Han}]+/gu) ?? []).map((part) => (/^[a-z0-9]+$|^\p{Script=Han}$/u.test(part) ? part : null));
  const words = [];
  let run = [];
  const flush = () => {
    if (run.length === 1) words.push(run[0]);
    for (let index = 0; index < run.length - 1; index += 1) words.push(run[index] + run[index + 1]);
    run = [];
  };
  for (const piece of pieces) {
    if (piece && HAN.test(piece) && [...piece].length === 1) {
      run.push(piece);
      continue;
    }
    flush();
    if (piece) words.push(piece);
  }
  flush();
  return words
    .filter((word) => !STOP_WORDS.has(word) && !/^[\d.,%]+$/.test(word) && (HAN.test(word) || word.length > 1))
    .map(stem);
}

// A crude English stem, so "yields" meets "yield" and "priced" meets "pricing". Not a linguistic stemmer: it only
// has to treat both texts the same way.
function stem(word) {
  if (!/^[a-z]/.test(word)) return word;
  let base = word.replace(/['’]s$/, "");
  if (base.length > 4 && base.endsWith("ies")) base = `${base.slice(0, -3)}y`;
  else if (base.length > 3 && base.endsWith("s") && !base.endsWith("ss")) base = base.slice(0, -1);
  if (base.length > 5 && base.endsWith("ing")) base = base.slice(0, -3);
  else if (base.length > 4 && base.endsWith("ed")) base = base.slice(0, -2);
  if (base.length > 3 && base.endsWith("e")) base = base.slice(0, -1);
  return base.replace(/(.)\1$/, "$1");
}

const linkKey = (url) => {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return null;
  }
};

export const pairKey = (a, b) => (Number(a) < Number(b) ? `${Number(a)}|${Number(b)}` : `${Number(b)}|${Number(a)}`);

// What one topic brings to the comparison, taken from its newest snapshot. `topic` is shaped as the Topic Radar
// payload sends it: { id, title, symbols, snapshots: oldest first }.
function topicDocument(topic) {
  const snapshots = topic.snapshots ?? [];
  const latest = snapshots.at(-1);
  if (!latest) return null;
  const referenceName = [...snapshots].reverse().find((snapshot) => snapshot.detail?.referenceName)?.detail.referenceName ?? null;
  const counts = new Map();
  const add = (text, weight) => topicWords(text).forEach((word) => counts.set(word, (counts.get(word) ?? 0) + weight));
  add(topic.title, NAME_WEIGHT);
  if (referenceName) add(referenceName, NAME_WEIGHT);
  add(latest.analysis, 1);
  const detail = latest.detail ?? {};
  return {
    id: topic.id,
    title: topic.title,
    referenceName,
    t: Date.parse(latest.recordedAt),
    counts,
    links: new Set([...(detail.confirmed ?? []), ...(detail.unconfirmed ?? [])].map((item) => (item.url ? linkKey(item.url) : null)).filter(Boolean)),
    eventDates: new Set((detail.events ?? []).map((event) => event.date)),
    tickers: new Set([...(topic.symbols ?? []), ...(detail.relations ?? []).filter((item) => item.targetType === "ticker").map((item) => item.target)]),
    predecessorIds: new Set(snapshots.flatMap((snapshot) => (snapshot.detail?.predecessors ?? []).map((item) => item.topicId).filter((id) => id != null)))
  };
}

const shared = (a, b) => [...a].filter((item) => b.has(item)).sort();
const round2 = (value) => Math.round(value * 100) / 100;

// Every comparable pair with its score, highest first. `topics` as in the Topic Radar payload.
export function scoreTopicPairs(topics, { now = Date.now(), freshDays = SIMILARITY_FRESH_DAYS } = {}) {
  const documents = (topics ?? [])
    .map(topicDocument)
    .filter((document) => document && Number.isFinite(document.t) && now - document.t <= freshDays * DAY);
  // Inverse document frequency over the topics being compared: a word every topic uses says little.
  const frequency = new Map();
  for (const document of documents) for (const word of document.counts.keys()) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  for (const document of documents) {
    document.vector = new Map();
    let squares = 0;
    for (const [word, count] of document.counts) {
      const weight = (1 + Math.log(count)) * (Math.log((documents.length + 1) / (frequency.get(word) + 1)) + 1);
      document.vector.set(word, weight);
      squares += weight * weight;
    }
    document.length = Math.sqrt(squares);
  }

  const pairs = [];
  for (let i = 0; i < documents.length; i += 1) {
    for (let j = i + 1; j < documents.length; j += 1) {
      const [a, b] = documents[i].id < documents[j].id ? [documents[i], documents[j]] : [documents[j], documents[i]];
      const tickers = shared(a.tickers, b.tickers);
      if (a.tickers.size && b.tickers.size && !tickers.length) continue;
      if (a.predecessorIds.has(b.id) || b.predecessorIds.has(a.id)) continue;
      let dot = 0;
      for (const [word, weight] of a.vector) if (b.vector.has(word)) dot += weight * b.vector.get(word);
      const text = a.length && b.length ? dot / (a.length * b.length) : 0;
      const links = shared(a.links, b.links);
      const eventDates = shared(a.eventDates, b.eventDates);
      const signals = (links.length ? SIMILARITY_BONUS.link : 0) + (eventDates.length ? SIMILARITY_BONUS.event : 0) + (tickers.length ? SIMILARITY_BONUS.ticker : 0);
      const bonus = round2(text) >= SIMILARITY_BONUS_MIN_TEXT ? signals : 0;
      pairs.push({
        key: pairKey(a.id, b.id),
        a: { id: a.id, title: a.title, referenceName: a.referenceName },
        b: { id: b.id, title: b.title, referenceName: b.referenceName },
        score: round2(Math.min(1, text + bonus)),
        text: round2(text),
        bonus: round2(bonus),
        shared: { tickers, eventDates, links }
      });
    }
  }
  return pairs.sort((x, y) => y.score - x.score || x.key.localeCompare(y.key));
}

// The topics that were folded into another one: id -> the decision that did it.
export function mergedAway(decisions) {
  const away = new Map();
  for (const decision of decisions ?? []) {
    if (decision.decision !== "merged") continue;
    away.set(decision.intoTopicId === decision.topicAId ? decision.topicBId : decision.topicAId, decision);
  }
  return away;
}

// The pairs worth a look: at or above the floor, not decided before, neither topic already merged away, at most
// `max` of them, highest score first. `decisions` are rows of market_topic_merge_decisions.
export function suggestTopicMerges(topics, { decisions = [], floor = SIMILARITY_FLOOR, max = SIMILARITY_MAX_PAIRS, now = Date.now(), freshDays } = {}) {
  const decided = new Set(decisions.map((decision) => pairKey(decision.topicAId, decision.topicBId)));
  const away = mergedAway(decisions);
  return scoreTopicPairs(topics, { now, freshDays })
    .filter((pair) => pair.score >= floor && !decided.has(pair.key) && !away.has(pair.a.id) && !away.has(pair.b.id))
    .slice(0, max);
}
