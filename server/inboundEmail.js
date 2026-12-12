import crypto from "node:crypto";
import PostalMime from "postal-mime";
import { plainLink } from "../shared/seekingAlpha.js";
import { readRatingChanges } from "../shared/seekingAlphaRatings.js";

// Reads an alert email pushed in by the Cloudflare Email Worker: the raw MIME message in, one row for
// inbound_emails out. The HTML is kept as it arrived; the fields read out of it (headline, author, tickers, link)
// are a convenience for listing, so a layout this file does not know still stores cleanly with those fields empty.

// Cloudflare Email Routing accepts messages up to 25 MiB.
export const INBOUND_EMAIL_MAX_BYTES = 26 * 1024 * 1024;
export const INBOUND_EMAIL_RETENTION_MONTHS = 6;

// Senders whose email is kept, by the domain of the From address. Anything else is acknowledged and dropped.
// This filters noise (a forwarding-confirmation email, spam to the address); it is not what keeps strangers out,
// since a From address can be forged. The webhook's signature does that.
const SOURCES = [{ id: "seeking_alpha", domain: "seekingalpha.com" }];

const LIMITS = { title: 300, author: 120, bullet: 600, bullets: 10, symbols: 12, related: 8, url: 2000, teaser: 300 };

export function emailSource(address) {
  const domain = String(address ?? "").trim().toLowerCase().split("@").pop();
  if (!domain) return null;
  return SOURCES.find((source) => domain === source.domain || domain.endsWith(`.${source.domain}`))?.id ?? null;
}

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", raquo: "»", laquo: "«", mdash: "—", ndash: "–",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™",
  zwnj: "\u200c", zwj: "\u200d"
};

function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

// Also drops the invisible padding (zero-width characters, U+034F) that an email's preview line is stuffed with.
const squash = (value) => decodeEntities(value).replace(/[\s\u00a0\u034f\u200a-\u200d\ufeff]+/g, " ").trim();
const withoutTags = (value) => value.replace(/<[^>]*>/g, "");

// The email's visible text, one line per block element; list items start with "• ".
export function htmlToLines(html) {
  return String(html ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|tr|td|th|li|ul|ol|table|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .split("\n")
    .map(squash)
    .filter((line) => line && line !== "•");
}

function webUrl(value) {
  const cleaned = decodeEntities(String(value ?? "")).trim();
  if (!cleaned || cleaned.length > LIMITS.url) return null;
  try {
    const parsed = new URL(cleaned);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

// Seeking Alpha's emails link through a click counter: https://email-st.seekingalpha.com/click/<id>/<base64 of the
// real address>/<check>. This returns the real address, and for an article, news item or symbol page drops the
// tracking parameters, leaving a plain seekingalpha.com link. Anything it does not recognise comes back unchanged.
export function resolveLink(url) {
  let target = url;
  try {
    const parsed = new URL(url);
    const wrapped = /(^|\.)seekingalpha\.com$/i.test(parsed.hostname) && parsed.pathname.match(/^\/click\/[^/]+\/([A-Za-z0-9_-]{16,})/);
    if (wrapped) {
      const inner = new URL(Buffer.from(wrapped[1], "base64url").toString("utf8"));
      if (inner.protocol === "https:" || inner.protocol === "http:") target = inner.href;
    }
    const direct = new URL(target);
    if (/^(www\.)?seekingalpha\.com$/i.test(direct.hostname) && /^\/(article|news|symbol)\/[^/]+/.test(direct.pathname)) {
      return `https://seekingalpha.com${direct.pathname}`;
    }
  } catch {
    return url;
  }
  return target;
}

// The stored HTML made safe to show inside the app: scripts, forms and tracking pixels are taken out, and a link
// survives only when it goes to a plain article, news or symbol page. Every other link in these emails (manage
// alerts, unsubscribe, the click counter) signs in to the Seeking Alpha account, so it loses its address.
export function safeEmailHtml(html) {
  const attribute = (name) => new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, "gi");
  return String(html ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|iframe|object|embed|form|noscript)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(script|iframe|object|embed|form|link|meta|base|input|button)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/<img\b[^>]*>/gi, (tag) =>
      /\s(width|height)\s*=\s*["']?[01](px)?["'\s/>]/i.test(tag) || /display\s*:\s*none/i.test(tag) ? "" : tag
    )
    .replace(/<a\b([^>]*)>/gi, (tag, attrs) => {
      const href = attrs.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const url = href ? webUrl(href[1] ?? href[2] ?? href[3]) : null;
      const target = url ? plainLink(resolveLink(url)) : null;
      const rest = ["href", "target", "rel", "ping"].reduce((text, name) => text.replace(attribute(name), ""), attrs);
      return target ? `<a${rest} href="${target}" target="_blank" rel="noopener noreferrer">` : `<a${rest}>`;
    });
}

// Every web link in the HTML, in order: { text, url, at, end }. `url` is where the link really goes (see
// resolveLink); `at` and `end` are where its tag starts and stops in the HTML.
export function htmlLinks(html) {
  const links = [];
  const pattern = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi;
  for (const match of String(html ?? "").matchAll(pattern)) {
    const url = webUrl(match[1] ?? match[2] ?? match[3]);
    if (url) links.push({ text: squash(withoutTags(match[4])), url: resolveLink(url), at: match.index, end: match.index + match[0].length });
  }
  return links;
}

// Tickers written the way the alert's own header line writes them: "TeraWulf Inc.(WULF)", "(NASDAQ:TSLA)".
function tickersIn(text) {
  const found = [];
  for (const match of String(text ?? "").matchAll(/\((?:[A-Z]{2,10}:\s?)?([A-Z][A-Z0-9]{0,5}(?:[.-][A-Z]{1,2})?)\)/g)) {
    if (!found.includes(match[1])) found.push(match[1]);
  }
  return found.slice(0, LIMITS.symbols);
}

// Why the email was sent, from the sentence in its footer: "...because you signed up to Real-time Alerts for the
// CIEN" (a ticker you follow), "...to receive The Asian Investor Author Alerts" (an author you follow) or "...to
// receive this Breaking News Alert" (news on a ticker you follow). The footer's own wording is kept in
// detail.alertName, so a wording not listed here can still be told apart later.
const ALERT_TYPES = [
  ["author", /\bauthor alerts?\b/i],
  ["symbol", /\breal-time alerts? for\b/i],
  ["news", /\bbreaking news alerts?\b/i]
];

const pagePath = (url) => {
  try {
    const parsed = new URL(url);
    return /^(www\.)?seekingalpha\.com$/i.test(parsed.hostname) ? parsed.pathname : "";
  } catch {
    return "";
  }
};

// What the email is about, from where its main link goes: an analysis article, a news item, or one of the two
// things Seeking Alpha files as an article by "SA Transcripts" - a call or conference transcript, or the slide
// deck shown on an earnings call ("... Earnings Call Presentation").
function contentKind({ articleUrl, title, author }) {
  const path = pagePath(articleUrl ?? "");
  if (path.startsWith("/news/")) return "news";
  if (!path.startsWith("/article/")) return "other";
  if (/\btranscript\b/i.test(title)) return "transcript";
  if (!/^SA Transcripts$/i.test(author ?? "")) return "analysis";
  return /\b(presentation|slides)\b/i.test(title) ? "slides" : "transcript";
}

// A news item is signed "Reporter, SA News Editor" (or "SA News, SA News Editor"): the role is not part of the name.
const authorName = (value) => squash(String(value ?? "").replace(/,\s*SA News Editor\s*$/i, "")) || null;

// Seeking Alpha cuts the preview line at a fixed length, often inside a word.
const cutShort = (value) => (/[.!?…"”’)]$/.test(value) ? value : `${value}…`);

const clip = (value, max) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);

// The fields read out of a Seeking Alpha alert. Never throws: what cannot be found is left empty.
export function describeSeekingAlphaEmail({ subject = "", html = "", text = "" } = {}) {
  const lines = html ? htmlToLines(html) : String(text).split("\n").map(squash).filter(Boolean);
  const links = htmlLinks(html);

  // The article itself ends where the "You may also like" list or the footer begins.
  const tail = lines.findIndex((line) => /^you may also like/i.test(line) || /^this email was sent to you because/i.test(line));
  const main = tail >= 0 ? lines.slice(0, tail) : lines;
  const alsoAt = String(html).search(/you may also like/i);
  const footAt = String(html).search(/manage alerts|this email was sent to you because/i);
  const mainLinks = links.filter((link) => (alsoAt < 0 || link.end <= alsoAt) && (footAt < 0 || link.end <= footAt));

  const alertName = squash(lines.join(" ").match(/because you signed up (?:to receive|to|for) (.+?)\.\s+If you do not/i)?.[1] ?? "") || null;
  const alertType = ALERT_TYPES.find(([, pattern]) => pattern.test(alertName ?? ""))?.[0] ?? null;

  // Header line: "Dec 10, 2026 12:06 PM | TeraWulf Inc.(WULF) | By: The Asian Investor". Its parts may sit on one
  // line or be split over neighbouring ones.
  const byIndex = main.findIndex((line) => /\bBy:/i.test(line));
  let author = null;
  let symbols = [];
  if (byIndex >= 0) {
    const [before, after = ""] = main[byIndex].split(/\bBy:/i);
    author = authorName(squash(after) || main[byIndex + 1]);
    const earlier = byIndex > 0 && main[byIndex - 1].includes("|") ? main[byIndex - 1] : "";
    symbols = tickersIn(`${earlier} ${before}`);
  }
  // The header's company name links to its symbol page, which names the ticker outright.
  const linked = mainLinks
    .map((link) => pagePath(link.url).match(/^\/symbol\/([A-Za-z0-9.\-]{1,12})$/)?.[1].toUpperCase())
    .filter((symbol, index, all) => symbol && all.indexOf(symbol) === index);
  if (linked.length) symbols = linked.slice(0, LIMITS.symbols);

  // "Read now »" goes to the article. The headline is the first substantial link above it.
  const readNow = mainLinks.find((link) => /^read (now|more|the full|full)/i.test(link.text));
  const isPage = (link) => /^\/(article|news)\//.test(pagePath(link.url));
  const headline = mainLinks.find((link) => link.text.length >= 20 && link !== readNow && (isPage(link) || !readNow));
  const articleUrl = (readNow ?? headline ?? mainLinks.find(isPage))?.url ?? null;
  const title = clip(headline?.text || squash(subject), LIMITS.title);

  const bullets = main
    .filter((line) => line.startsWith("• "))
    .map((line) => clip(line.slice(2).trim(), LIMITS.bullet))
    .filter(Boolean)
    .slice(0, LIMITS.bullets);

  const related =
    alsoAt < 0
      ? []
      : links
          .filter((link) => link.at > alsoAt && (footAt < alsoAt || link.end <= footAt) && link.text.length >= 10)
          .slice(0, LIMITS.related)
          .map((link) => ({ title: clip(link.text, LIMITS.title), url: link.url }));

  // The hidden preview line at the very top: the opening words of the article. For a news item it is the only
  // text there is besides the headline; where the email has its own summary bullets it only repeats the first.
  const first = main[0] ?? "";
  const opening = (value) => value.slice(0, 40).toLowerCase();
  const teaser =
    first.length >= 40 && !first.startsWith("• ") && !/\bBy:/i.test(first) && opening(first) !== opening(title) &&
    !bullets.some((bullet) => opening(bullet) === opening(first))
      ? clip(cutShort(first), LIMITS.teaser)
      : null;

  author = author ? clip(author, LIMITS.author) : null;
  const ratingChanges = readRatingChanges(lines);
  return {
    kind: contentKind({ articleUrl, title, author }),
    title,
    author,
    symbols,
    articleUrl,
    // Rating changes listed in a portfolio digest (shared/seekingAlphaRatings.js); absent from every other email.
    detail: { alertType, alertName, teaser, bullets, related, ...(ratingChanges.length ? { ratingChanges } : {}) }
  };
}

// Postgres text cannot hold a NUL character.
const clean = (value) => String(value ?? "").replaceAll("\u0000", "");

// Raw MIME (a Buffer or string) -> the row to store, or { ignored: reason } for mail that is not kept.
export async function readInboundEmail(raw) {
  const mail = await PostalMime.parse(raw);
  const sender = String(mail.from?.address ?? "").trim().toLowerCase();
  const source = emailSource(sender);
  if (!source) return { ignored: "sender is not one whose email is kept" };

  const html = clean(mail.html);
  const text = clean(mail.text);
  const subject = clean(mail.subject).trim();
  const sent = mail.date ? new Date(mail.date) : null;
  // A message without a Message-ID still has to be recognisable when it is delivered twice.
  const messageId =
    clean(mail.messageId).trim() || `sha256:${crypto.createHash("sha256").update(raw).digest("hex")}`;

  return {
    source,
    messageId,
    sentAt: sent && !Number.isNaN(sent.getTime()) ? sent.toISOString() : null,
    sender,
    subject,
    html,
    text,
    ...describeSeekingAlphaEmail({ subject, html, text })
  };
}
