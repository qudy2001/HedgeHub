// The Seeking Alpha brief: an AI reads the alert emails through the MCP connector and files a short read of them -
// the mood, the themes, what happened to the tickers, headlines that are easy to miss - plus a few tags per email.
// This module is the brief's shape: what the AI is handed, what it may send back, and what the page is shown.
// HedgeHub never calls a model itself, and nothing here reads or keeps an email's HTML.
import { SA_KIND_LABEL, plainLink } from "./seekingAlpha.js";

export const BRIEF_PLATFORMS = ["grok", "chatgpt", "claude", "gemini", "other"];
export const BRIEF_SESSIONS = ["premarket", "close", "other"];
export const BRIEF_LANGUAGES = ["en", "zh"];
// One email leans one way or not at all; a theme or a ticker, read across several emails, can be mixed.
export const EMAIL_STANCES = ["bullish", "bearish", "neutral"];
export const VIEW_STANCES = ["bullish", "bearish", "mixed"];
export const BRIEF_LIMITS = {
  emailsPerCall: 60,
  emailsPerBrief: 200,
  lookbackHours: 72,
  moodLabel: 24,
  paragraphs: 5,
  paragraph: 600,
  themes: 8,
  themeName: 30,
  themeText: 400,
  tickers: 20,
  tickerText: 300,
  missed: 8,
  missedNote: 160,
  title: 300,
  tagThemes: 2
};

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fail = (message) => {
  throw new Error(message);
};

function words(value, max, name, { required = true } = {}) {
  const text = clean(value);
  if (!text && required) fail(`${name} is required`);
  if (text.length > max) fail(`${name} is ${text.length} characters, the limit is ${max}`);
  return text;
}
function whole(value, min, max, name) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) fail(`${name} must be a whole number from ${min} to ${max}`);
  return number;
}
function oneOf(value, allowed, name, fallback) {
  if ((value === undefined || value === null || value === "") && fallback !== undefined) return fallback;
  if (!allowed.includes(value)) fail(`${name} must be one of: ${allowed.join(", ")}`);
  return value;
}
function list(value, max, name, { min = 0 } = {}) {
  if (value === undefined || value === null) value = [];
  if (!Array.isArray(value)) fail(`${name} must be a list`);
  if (value.length < min) fail(`${name} needs at least ${min}`);
  if (value.length > max) fail(`${name} holds ${value.length} entries, the limit is ${max}`);
  return value;
}
function idList(value, name) {
  const ids = list(value, BRIEF_LIMITS.emailsPerBrief, name).map((id) => whole(id, 1, Number.MAX_SAFE_INTEGER, `${name} entry`));
  return [...new Set(ids)];
}
const ticker = (value, name) => {
  const symbol = clean(value).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.\-=^]{0,11}$/.test(symbol)) fail(`${name} "${clean(value).slice(0, 20)}" is not a ticker`);
  return symbol;
};

// Checks what the AI sent (submit_seeking_alpha_brief). Throws an Error whose message tells the AI which field to fix.
export function sanitizeBriefInput(body = {}) {
  const sinceEmailId = whole(body.sinceEmailId ?? 0, 0, Number.MAX_SAFE_INTEGER, "sinceEmailId");
  const throughEmailId = whole(body.throughEmailId, 1, Number.MAX_SAFE_INTEGER, "throughEmailId");
  if (throughEmailId <= sinceEmailId) fail("throughEmailId must be above sinceEmailId: send both as list_seeking_alpha_emails returned them");

  const themes = list(body.themes, BRIEF_LIMITS.themes, "themes", { min: 1 }).map((theme, index) => ({
    name: words(theme?.name, BRIEF_LIMITS.themeName, `themes[${index}].name`),
    stance: oneOf(theme?.stance, VIEW_STANCES, `themes[${index}].stance`),
    text: words(theme?.text, BRIEF_LIMITS.themeText, `themes[${index}].text`),
    emailIds: idList(theme?.emailIds, `themes[${index}].emailIds`)
  }));
  const names = themes.map((theme) => theme.name.toLowerCase());
  if (new Set(names).size !== names.length) fail("themes: two themes share a name");

  const tickers = list(body.tickers, BRIEF_LIMITS.tickers, "tickers").map((entry, index) => ({
    symbol: ticker(entry?.symbol, `tickers[${index}].symbol`),
    stance: oneOf(entry?.stance, VIEW_STANCES, `tickers[${index}].stance`),
    text: words(entry?.text, BRIEF_LIMITS.tickerText, `tickers[${index}].text`),
    emailIds: idList(entry?.emailIds, `tickers[${index}].emailIds`)
  }));
  if (new Set(tickers.map((entry) => entry.symbol)).size !== tickers.length) fail("tickers: a symbol appears twice");

  const seen = new Set();
  const tags = list(body.tags, BRIEF_LIMITS.emailsPerBrief, "tags").map((tag, index) => {
    const emailId = whole(tag?.emailId, 1, Number.MAX_SAFE_INTEGER, `tags[${index}].emailId`);
    if (seen.has(emailId)) fail(`tags: email ${emailId} is tagged twice`);
    seen.add(emailId);
    return {
      emailId,
      stance: oneOf(tag?.stance, EMAIL_STANCES, `tags[${index}].stance`),
      themes: list(tag?.themes, BRIEF_LIMITS.tagThemes, `tags[${index}].themes`).map((name) => {
        const at = names.indexOf(clean(name).toLowerCase());
        if (at < 0) fail(`tags[${index}].themes: "${clean(name).slice(0, 40)}" is not the name of a theme in this brief's themes list`);
        return themes[at].name;
      }),
      importance: whole(tag?.importance ?? 1, 1, 3, `tags[${index}].importance`)
    };
  });

  return {
    platform: oneOf(body.platform, BRIEF_PLATFORMS, "platform", "other"),
    session: oneOf(body.session, BRIEF_SESSIONS, "session", "other"),
    language: oneOf(body.language, BRIEF_LANGUAGES, "language", "en"),
    mood: whole(body.mood, -100, 100, "mood"),
    moodLabel: words(body.moodLabel, BRIEF_LIMITS.moodLabel, "moodLabel"),
    sinceEmailId,
    throughEmailId,
    paragraphs: list(body.paragraphs, BRIEF_LIMITS.paragraphs, "paragraphs", { min: 1 }).map((paragraph, index) => ({
      text: words(paragraph?.text, BRIEF_LIMITS.paragraph, `paragraphs[${index}].text`),
      emailIds: idList(paragraph?.emailIds, `paragraphs[${index}].emailIds`)
    })),
    themes,
    tickers,
    missed: list(body.missed, BRIEF_LIMITS.missed, "missed").map((item, index) => ({
      title: words(item?.title, BRIEF_LIMITS.title, `missed[${index}].title`),
      note: words(item?.note, BRIEF_LIMITS.missedNote, `missed[${index}].note`, { required: false }),
      emailIds: idList(item?.emailIds, `missed[${index}].emailIds`)
    })),
    tags
  };
}

const detailOf = (row) => (row?.detail && typeof row.detail === "object" ? row.detail : {});
const relatedOf = (row) => (Array.isArray(detailOf(row).related) ? detailOf(row).related : []);
const sameTitle = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

// One stored email as the AI is handed it: the headline and the few summary lines the email carried. No links: the
// brief is a read of the emails, and the article pages are behind the subscription.
export function emailForAi(row) {
  const detail = detailOf(row);
  const bullets = Array.isArray(detail.bullets) ? detail.bullets.map((bullet) => clean(bullet).slice(0, 400)).filter(Boolean) : [];
  return {
    id: row.id,
    receivedAt: row.receivedAt ?? null,
    kind: SA_KIND_LABEL[row.kind] ? row.kind : "other",
    title: clean(row.title || row.subject).slice(0, 300),
    author: row.author ? clean(row.author).slice(0, 120) : null,
    symbols: Array.isArray(row.symbols) ? row.symbols.slice(0, 12) : [],
    summary: bullets.length ? bullets.slice(0, 6) : detail.teaser ? [clean(detail.teaser).slice(0, 300)] : [],
    alsoLiked: relatedOf(row).map((item) => clean(item?.title).slice(0, 200)).filter(Boolean).slice(0, 5)
  };
}

// Theme names the recent briefs used, most recent first, so a continuing theme keeps one name across days.
export function recentThemeNames(briefs = [], max = 20) {
  const names = [];
  for (const brief of briefs) {
    for (const theme of detailOf(brief).themes ?? []) {
      if (theme?.name && !names.some((name) => sameTitle(name, theme.name))) names.push(theme.name);
    }
  }
  return names.slice(0, max);
}

// Sets a checked brief against the emails it says it covers (the stored rows with id above sinceEmailId, up to
// throughEmailId). Every email id it cites must be one of them. Returns what is stored: the brief's detail with the
// counts worked out here, and the tags to put on the emails.
export function buildBrief(input, emails = []) {
  if (!emails.length) fail(`No stored email has an id above ${input.sinceEmailId} and up to ${input.throughEmailId}: send both as list_seeking_alpha_emails returned them`);
  const byId = new Map(emails.map((email) => [email.id, email]));
  const cited = [
    ...input.paragraphs.flatMap((entry) => entry.emailIds),
    ...input.themes.flatMap((entry) => entry.emailIds),
    ...input.tickers.flatMap((entry) => entry.emailIds),
    ...input.missed.flatMap((entry) => entry.emailIds),
    ...input.tags.map((tag) => tag.emailId)
  ];
  const unknown = [...new Set(cited.filter((id) => !byId.has(id)))];
  if (unknown.length) {
    fail(`These email ids are not among the emails this brief covers (${input.sinceEmailId} < id <= ${input.throughEmailId}): ${unknown.slice(0, 12).join(", ")}. Use only ids list_seeking_alpha_emails returned.`);
  }

  const tagOf = new Map(input.tags.map((tag) => [tag.emailId, tag]));
  const count = () => ({ bullish: 0, bearish: 0, neutral: 0 });
  const stats = { emails: emails.length, tagged: input.tags.length, firstReceivedAt: null, lastReceivedAt: null, byKind: {}, stance: count(), analysis: count(), symbols: {} };
  for (const email of emails) {
    const kind = SA_KIND_LABEL[email.kind] ? email.kind : "other";
    stats.byKind[kind] = (stats.byKind[kind] ?? 0) + 1;
    for (const symbol of Array.isArray(email.symbols) ? email.symbols : []) stats.symbols[symbol] = (stats.symbols[symbol] ?? 0) + 1;
    const tag = tagOf.get(email.id);
    if (tag) {
      stats.stance[tag.stance] += 1;
      if (kind === "analysis") stats.analysis[tag.stance] += 1;
    }
    if (email.receivedAt) {
      if (!stats.firstReceivedAt || new Date(email.receivedAt) < new Date(stats.firstReceivedAt)) stats.firstReceivedAt = email.receivedAt;
      if (!stats.lastReceivedAt || new Date(email.receivedAt) > new Date(stats.lastReceivedAt)) stats.lastReceivedAt = email.receivedAt;
    }
  }

  // A missed headline gets its link from the email that listed it, when that link is a plain article page.
  const missed = input.missed.map((item) => {
    const pool = item.emailIds.length ? item.emailIds.map((id) => byId.get(id)) : emails;
    const match = pool.flatMap(relatedOf).find((related) => sameTitle(related?.title, item.title));
    return { ...item, url: plainLink(match?.url) };
  });

  return {
    fromEmailId: input.sinceEmailId,
    toEmailId: input.throughEmailId,
    tags: input.tags,
    detail: { paragraphs: input.paragraphs, themes: input.themes, tickers: input.tickers, missed, stats }
  };
}

const cut = (value, max) => String(value ?? "").slice(0, max);
const entries = (value) => (Array.isArray(value) ? value : []);
const cites = (entry) => entries(entry?.emailIds).length;

// A stored brief -> what the page shows. `watchlist` is the viewer's own stocks: it decides which ticker rows open a
// stock page and the "your tickers" count.
export function briefCard(row, watchlist = []) {
  if (!row) return null;
  const detail = detailOf(row);
  const stats = detail.stats && typeof detail.stats === "object" ? detail.stats : {};
  const watched = new Set(watchlist.map((symbol) => String(symbol).toUpperCase()));
  const covered = stats.symbols && typeof stats.symbols === "object" ? Object.keys(stats.symbols) : [];
  const span = stats.firstReceivedAt && stats.lastReceivedAt ? (new Date(stats.lastReceivedAt) - new Date(stats.firstReceivedAt)) / 3_600_000 : null;
  return {
    id: row.id,
    createdAt: row.createdAt ?? null,
    platform: row.platform,
    session: row.session,
    language: row.language,
    mood: Math.max(-100, Math.min(100, Number(row.mood) || 0)),
    moodLabel: cut(row.moodLabel, 40),
    stats: {
      emails: Number(stats.emails) || 0,
      tagged: Number(stats.tagged) || 0,
      hours: span == null || !Number.isFinite(span) ? null : Math.round(span * 10) / 10,
      byKind: stats.byKind && typeof stats.byKind === "object" ? stats.byKind : {},
      stance: { bullish: 0, bearish: 0, neutral: 0, ...stats.stance },
      analysis: { bullish: 0, bearish: 0, neutral: 0, ...stats.analysis }
    },
    watch: { hit: covered.filter((symbol) => watched.has(symbol)).length, total: watched.size },
    paragraphs: entries(detail.paragraphs).map((entry) => ({ text: cut(entry?.text, 800), emails: cites(entry) })),
    themes: entries(detail.themes).map((entry) => ({ name: cut(entry?.name, 60), stance: entry?.stance, text: cut(entry?.text, 600), emails: cites(entry) })),
    tickers: entries(detail.tickers).map((entry) => ({
      symbol: cut(entry?.symbol, 12),
      stance: entry?.stance,
      text: cut(entry?.text, 500),
      emails: cites(entry),
      watched: watched.has(String(entry?.symbol).toUpperCase())
    })),
    missed: entries(detail.missed).map((entry) => ({ title: cut(entry?.title, 300), note: cut(entry?.note, 200), url: plainLink(entry?.url), emails: cites(entry) }))
  };
}

// The line a list of briefs shows for each one.
export const briefLine = (row) => ({ id: row.id, createdAt: row.createdAt ?? null, session: row.session, platform: row.platform, mood: Number(row.mood) || 0, moodLabel: cut(row.moodLabel, 40) });

// An invented brief for the demo mode: made-up content, no Seeking Alpha text.
export function sampleBrief(now = Date.now()) {
  const brief = {
    id: 1,
    createdAt: new Date(now - 40 * 60_000).toISOString(),
    platform: "other",
    session: "premarket",
    language: "en",
    mood: -35,
    moodLabel: "Cautious",
    stats: { emails: 9, tagged: 9, hours: 25.4, byKind: { analysis: 4, news: 3, transcript: 1, slides: 1 }, stance: { bullish: 3, bearish: 3, neutral: 3 }, analysis: { bullish: 2, bearish: 2, neutral: 0 } },
    watch: { hit: 3, total: 5 },
    paragraphs: [
      { text: "Sample: the emails lean cautious. Rule changes and delayed projects weigh on chip makers, while the analysis pieces argue about how much of that is already in prices.", emails: 4 },
      { text: "Sample: authors disagree on margins. One side expects pricing to hold through next year, the other points to customers that depend on outside financing.", emails: 3 },
      { text: "Sample: the next thing to watch is the margin guide in the coming earnings reports, more than the headline numbers.", emails: 2 }
    ],
    themes: [
      { name: "Chip supply", stance: "mixed", text: "Sample: capacity commitments support pricing, but a rule change leaves makers waiting for detail.", emails: 3 },
      { name: "Data centre build-out", stance: "bearish", text: "Sample: a grid operator delayed a group of projects.", emails: 2 },
      { name: "Services growth", stance: "bullish", text: "Sample: services carry most of the growth while hardware is flat.", emails: 3 }
    ],
    tickers: [
      { symbol: "AAPL", stance: "bullish", text: "Sample: supplier guided above expectations; services keep growing.", emails: 4, watched: true },
      { symbol: "NVDA", stance: "mixed", text: "Sample: supply case for a higher multiple, against an unclear export rule.", emails: 2, watched: true },
      { symbol: "TSLA", stance: "bearish", text: "Sample: price cuts lifted volume and cost margin.", emails: 1, watched: true },
      { symbol: "MSFT", stance: "bearish", text: "Sample: data centre projects delayed by the grid operator.", emails: 1, watched: false }
    ],
    missed: [
      { title: "Sample: three things to watch before the open", note: "Market-wide", url: null, emails: 9 },
      { title: "Sample: chip makers lead a late rebound", note: "NVDA, AMD", url: null, emails: 9 }
    ]
  };
  return { available: true, sample: true, brief, history: [briefLine(brief)] };
}
