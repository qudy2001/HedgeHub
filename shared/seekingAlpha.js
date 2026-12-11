// Seeking Alpha alert emails as the app shows them: the shape of one email on the Seeking Alpha page and in a
// stock's Seeking Alpha panel, the filters above the list, and the sample the demo mode draws. The emails
// themselves are stored by server/inboundEmail.js; nothing here reads or keeps their HTML.

// [kind as stored, label of its filter]. A kind the reader does not know is stored as "other".
export const SA_KINDS = [
  ["analysis", "Analysis"],
  ["news", "News"],
  ["transcript", "Transcripts"],
  ["slides", "Slides"],
  ["other", "Other"]
];
export const SA_KIND_LABEL = { analysis: "Analysis", news: "News", transcript: "Transcript", slides: "Slides", other: "Other" };

// Why Seeking Alpha sent the email (detail.alertType), in words.
export function alertReason(card) {
  if (card.alertType === "author") return card.author ? `You follow ${card.author}` : "Author you follow";
  if (card.alertType === "symbol") return card.symbols[0] ? `Stock alert for ${card.symbols[0]}` : "Stock alert";
  if (card.alertType === "news") return "Breaking news alert";
  return card.alertName ?? "";
}

// Only a plain article, news or symbol page is ever handed to a browser. An email's other links (manage alerts,
// unsubscribe, the click counter) sign in to the Seeking Alpha account they were sent to, so they never leave the
// server.
const PAGE = /^https:\/\/seekingalpha\.com\/(article|news|symbol)\/[^?#\s]+$/;
export const plainLink = (url) => (typeof url === "string" && PAGE.test(url) ? url : null);

const text = (value, max) => String(value ?? "").slice(0, max);
// The lean an AI gave an email when it filed a brief (shared/seekingAlphaBrief.js); null until then.
export const SA_STANCES = ["bullish", "bearish", "neutral"];

// A stored email (a row of inbound_emails, without its bodies) -> what a page may show.
export function emailCard(row) {
  const detail = row?.detail && typeof row.detail === "object" ? row.detail : {};
  const tags = row?.tags && typeof row.tags === "object" ? row.tags : {};
  return {
    id: row.id,
    stance: SA_STANCES.includes(tags.stance) ? tags.stance : null,
    themes: Array.isArray(tags.themes) ? tags.themes.map((name) => text(name, 60)).slice(0, 4) : [],
    importance: [1, 2, 3].includes(tags.importance) ? tags.importance : null,
    receivedAt: row.receivedAt ?? null,
    sentAt: row.sentAt ?? null,
    kind: SA_KIND_LABEL[row.kind] ? row.kind : "other",
    title: text(row.title || row.subject, 300),
    author: row.author ? text(row.author, 120) : null,
    symbols: Array.isArray(row.symbols) ? row.symbols.map((symbol) => text(symbol, 12)).slice(0, 12) : [],
    articleUrl: plainLink(row.articleUrl),
    alertType: detail.alertType ?? null,
    alertName: detail.alertName ? text(detail.alertName, 160) : null,
    teaser: detail.teaser ? text(detail.teaser, 300) : null,
    bullets: Array.isArray(detail.bullets) ? detail.bullets.map((bullet) => text(bullet, 600)).slice(0, 10) : [],
    related: (Array.isArray(detail.related) ? detail.related : [])
      .map((item) => ({ title: text(item?.title, 300), url: plainLink(item?.url) }))
      .filter((item) => item.title)
      .slice(0, 8)
  };
}

// Counts per kind (rows of countInboundEmails) -> { total, lastReceivedAt, byKind: { analysis: 14, ... } }.
export function emailCounts(rows = []) {
  const byKind = {};
  let total = 0;
  let lastReceivedAt = null;
  for (const row of rows) {
    const kind = SA_KIND_LABEL[row.kind] ? row.kind : "other";
    byKind[kind] = (byKind[kind] ?? 0) + (Number(row.count) || 0);
    total += Number(row.count) || 0;
    if (row.lastReceivedAt && (!lastReceivedAt || new Date(row.lastReceivedAt) > new Date(lastReceivedAt))) {
      lastReceivedAt = row.lastReceivedAt;
    }
  }
  return { total, lastReceivedAt, byKind };
}

// The same filters the server applies, for the demo mode (which has no server).
export function filterCards(cards, { kind = "", symbol = "", search = "", anySymbols = null, followed = false } = {}) {
  const words = search.trim().toLowerCase();
  const ticker = symbol.trim().toUpperCase();
  return cards.filter(
    (card) =>
      (!kind || card.kind === kind) &&
      (!anySymbols || card.symbols.some((name) => anySymbols.includes(name))) &&
      (!followed || card.alertType === "author") &&
      (!ticker || card.symbols.includes(ticker)) &&
      (!words ||
        card.title.toLowerCase().includes(words) ||
        (card.author ?? "").toLowerCase().includes(words) ||
        card.symbols.includes(words.toUpperCase()))
  );
}

// Invented emails for the demo mode: made-up headlines and authors, no Seeking Alpha content.
export function sampleSeekingAlpha(now = Date.now()) {
  const HOUR = 3_600_000;
  const make = (hoursAgo, kind, symbol, title, author, alertType, bullets = [], teaser = null) => ({
    id: 1000 - Math.round(hoursAgo * 10),
    stance: kind === "transcript" || kind === "slides" ? "neutral" : SA_STANCES[Math.round(hoursAgo) % 3],
    themes: [],
    importance: 2,
    receivedAt: new Date(now - hoursAgo * HOUR).toISOString(),
    sentAt: new Date(now - hoursAgo * HOUR).toISOString(),
    kind,
    title,
    author,
    symbols: [symbol],
    articleUrl: null,
    alertType,
    alertName: null,
    teaser,
    bullets,
    related: [
      { title: "Sample: three things to watch before the open", url: null },
      { title: "Sample: chip makers lead a late rebound", url: null }
    ]
  });
  const emails = [
    make(0.6, "analysis", "NVDA", "Sample: the supply chain case for a higher multiple", "Sample Author A", "symbol", [
      "Capacity commitments may protect share and pricing next year.",
      "Margins are under pressure while the new platform ramps.",
      "The risk is concentrated in a handful of financed customers."
    ]),
    make(1.4, "news", "MSFT", "Sample: grid operator delays a group of data center projects", "Sample Desk", "news", [], "Sample teaser: the operator said most requests were cleared, while a smaller group needs more study…"),
    make(2.9, "analysis", "AAPL", "Sample: services growth is doing more of the work", "Sample Author B", "author", [
      "Hardware is flat; services now carry most of the growth.",
      "Buybacks keep earnings per share ahead of revenue.",
      "Valuation leaves little room for a weak holiday quarter."
    ]),
    make(4.2, "news", "AAPL", "Sample: supplier guides above expectations on handset demand", "Sample Desk", "news", [], "Sample teaser: the supplier pointed to stronger orders for the second half and a richer product mix…"),
    make(6.5, "transcript", "AAPL", "Sample Company (AAPL) Q4 Earnings Call Transcript", "SA Transcripts", "symbol"),
    make(9.1, "analysis", "TSLA", "Sample: deliveries matter less than margins this quarter", "Sample Author C", "symbol", [
      "Price cuts lifted volume and cost margin.",
      "Energy storage is the part of the business growing fastest.",
      "The next catalyst is the margin guide, not the delivery count."
    ]),
    make(13, "slides", "AMD", "Sample Company (AMD) Q3 - Earnings Call Presentation", "SA Transcripts", "symbol"),
    make(19, "news", "NVDA", "Sample: export rule change leaves chip makers waiting for detail", "Sample Desk", "news", [], "Sample teaser: officials said the rule will be published within weeks, without naming the products covered…"),
    make(26, "analysis", "AAPL", "Sample: why the bear case keeps getting postponed", "Sample Author A", "symbol", [
      "Each feared slowdown has been offset by pricing.",
      "The installed base keeps growing in emerging markets.",
      "Regulation is the risk that pricing cannot offset."
    ])
  ];
  const byKind = {};
  for (const email of emails) byKind[email.kind] = (byKind[email.kind] ?? 0) + 1;
  return { available: true, sample: true, emails, watchlist: ["AAPL", "NVDA", "TSLA"], counts: { total: emails.length, lastReceivedAt: emails[0].receivedAt, byKind } };
}
