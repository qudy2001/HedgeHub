import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { describeSeekingAlphaEmail, emailSource, htmlLinks, htmlToLines, readInboundEmail, resolveLink, safeEmailHtml } from "../server/inboundEmail.js";
import { alertReason, emailCard, emailCounts, filterCards, plainLink, sampleSeekingAlpha } from "../shared/seekingAlpha.js";
import { handleInboundEmail, inboundEmailProblem, inboundEmailSecret, signInboundEmail } from "../mcp-server/src/inboundEmail.js";
import worker from "../deploy/cloudflare/seeking-alpha-email-worker.js";

// A Seeking Alpha ticker alert with the structure of the real ones received on 2026-12-10 (preview padding, links
// through the click counter, header line with a symbol link, bullet summary, "Read now", "You may also like",
// footer). The content is made up.
const track = (url) =>
  `https://email-st.seekingalpha.com/click/48857549.57978/${Buffer.from(`${url}?position=rta_main&utm_source=seeking_alpha&mailingid=1&serial=2`).toString("base64url")}/0a1b2c3d`;
const ARTICLE = "https://seekingalpha.com/article/4800001-terawulf-buy-the-drop";
const PAD = "&#847;&zwnj; ".repeat(40);
const page = ({ footer = "Real-time Alerts for the WULF", bullets = true, preview = "TeraWulf remains an attractive contrarian buy.", author = "The Asian Investor" } = {}) => `<!DOCTYPE html><html><head><title>Seeking Alpha</title><style>a { color: #4a7fe0 }</style></head><body>
<div style="display:none">${preview} ${PAD}</div>
<div><a href=""><img src="https://static.seekingalpha.com/logo.png" /></a></div>
<table><tr><td><p><span><a href="${track(ARTICLE)}" rel="noopener"><strong>TeraWulf: A Unique Buy-The-Drop Opportunity As Capacity Scales (Rating Upgrade)</strong></a></span></p></td></tr></table>
<table><tr><td><p><span><span>Dec 10, 2026 12:06 PM <strong>|</strong><strong><a href="${track("https://seekingalpha.com/symbol/WULF")}" rel="noopener">TeraWulf Inc.(WULF)</a> | </strong></span><span>By: ${author}</span></span></p></td></tr></table>
${bullets ? `<table><tr><td><ul>
  <li> TeraWulf remains an attractive contrarian &#39;Strong Buy&#39; after a 63% decline from its 1-year high. </li>
  <li> WULF brought 102&nbsp;MW online at Lake Mariner in Q3&#39;26; high-performance computing (HPC) generated 83% of revenue. </li>
  <li> Unfunded AI compute obligations threaten the investment thesis. </li>
</ul></td></tr></table>` : ""}
<table><tr><td><p><span><a href="${track(ARTICLE)}" rel="noopener"><strong>Read now &raquo;</strong></a></span></p></td></tr></table>
<table><tr><td><p><span><strong>You may also like:</strong></span></p></td></tr></table>
<table><tr><td><ul>
  <li><span><a href="${track("https://seekingalpha.com/news/4500001-nvidia-cuts-huang-salary")}">Nvidia cuts Huang salary to $1 per year, files 10-Q</a></span></li>
  <li><span><a href="${track("https://seekingalpha.com/news/4500002-sa-analyst-upgrades")}">SA analyst upgrades/downgrades: NVDA, MRVL, MCD, GOOG</a></span><span><a href="${track("https://seekingalpha.com/account/email-auth?sailthru_auth_param=1:2:3")}"></a></span></li>
</ul></td></tr></table>
<table><tr><td><p><a href="${track("https://seekingalpha.com/email-news-alerts")}">Manage Alerts</a> | <a href="${track("https://seekingalpha.com/market-news/trending")}">Trending News</a></p>
<p>This email was sent to you because you signed up ${footer}. If you do not want to receive these real-time alerts, click <a href="${track("https://seekingalpha.com/account/email-auth?sailthru_auth_param=1:2:3&unsubscribe=rta")}">here</a> to unsubscribe.</p>
</td></tr></table></body></html>`;
const HTML = page({ footer: "to Real-time Alerts for the WULF" });

const eml = ({ from = "Seeking Alpha <account@seekingalpha.com>", messageId = "<alert-1@seekingalpha.com>", html = HTML } = {}) =>
  [
    `From: ${from}`,
    "To: reader@example.com",
    "Subject: TeraWulf: A Unique Buy-The-Drop Opportunity As Capacity Scales (Rating Upgrade)",
    "Date: Thu, 10 Dec 2026 12:06:31 -0500",
    ...(messageId ? [`Message-ID: ${messageId}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: multipart/alternative; boundary="b1"',
    "",
    "--b1",
    'Content-Type: text/plain; charset="utf-8"',
    "",
    "TeraWulf: A Unique Buy-The-Drop Opportunity As Capacity Scales (Rating Upgrade)",
    "--b1",
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(html, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n"),
    "--b1--",
    ""
  ].join("\r\n");

test("a ticker alert is read into headline, author, ticker, summary and a direct article link", async () => {
  const email = await readInboundEmail(Buffer.from(eml()));
  assert.equal(email.source, "seeking_alpha");
  assert.equal(email.messageId, "<alert-1@seekingalpha.com>");
  assert.equal(email.sender, "account@seekingalpha.com");
  assert.equal(email.sentAt, "2026-12-10T17:06:31.000Z");
  assert.equal(email.kind, "analysis");
  assert.equal(email.title, "TeraWulf: A Unique Buy-The-Drop Opportunity As Capacity Scales (Rating Upgrade)");
  assert.equal(email.author, "The Asian Investor");
  // The ticker comes from the header's symbol link: "(HPC)" in a bullet and the tickers under "You may also like"
  // are not this article's.
  assert.deepEqual(email.symbols, ["WULF"]);
  // The click counter and the tracking parameters are gone.
  assert.equal(email.articleUrl, ARTICLE);
  assert.equal(email.detail.alertType, "symbol");
  assert.equal(email.detail.alertName, "Real-time Alerts for the WULF");
  assert.equal(email.detail.bullets.length, 3);
  // The hidden preview line only repeats the first bullet, so it is not kept as a teaser.
  assert.equal(email.detail.teaser, null);
  assert.equal(email.detail.bullets[0], "TeraWulf remains an attractive contrarian 'Strong Buy' after a 63% decline from its 1-year high.");
  assert.match(email.detail.bullets[1], /^WULF brought 102 MW online/);
  assert.deepEqual(email.detail.related, [
    { title: "Nvidia cuts Huang salary to $1 per year, files 10-Q", url: "https://seekingalpha.com/news/4500001-nvidia-cuts-huang-salary" },
    { title: "SA analyst upgrades/downgrades: NVDA, MRVL, MCD, GOOG", url: "https://seekingalpha.com/news/4500002-sa-analyst-upgrades" }
  ]);
  // The HTML is kept exactly as it arrived.
  assert.equal(email.html, HTML);
});

test("author alerts, transcripts and news are told apart", () => {
  const subject = "TeraWulf";
  const authorAlert = describeSeekingAlphaEmail({ subject, html: page({ footer: "to receive The Asian Investor Author Alerts" }) });
  assert.equal(authorAlert.kind, "analysis");
  assert.equal(authorAlert.detail.alertType, "author");
  assert.equal(authorAlert.detail.alertName, "The Asian Investor Author Alerts");

  const transcript = describeSeekingAlphaEmail({ subject, html: page({ bullets: false, author: "SA Transcripts" }) });
  assert.equal(transcript.kind, "transcript");
  assert.deepEqual(transcript.detail.bullets, []);
  // The slide deck of an earnings call is filed by the same author, and is not a transcript.
  const slides = describeSeekingAlphaEmail({
    subject,
    html: page({ bullets: false, author: "SA Transcripts" }).replace("A Unique Buy-The-Drop Opportunity As Capacity Scales (Rating Upgrade)", "TeraWulf Inc. 2026 Q3 - Results - Earnings Call Presentation")
  });
  assert.equal(slides.kind, "slides");

  // A real news alert: no bullets, a preview line cut mid-word, the reporter signed with a role.
  const alert = describeSeekingAlphaEmail({
    subject,
    html: page({
      bullets: false,
      footer: "to receive this Breaking News Alert",
      author: "Manshi Mamtora, CFA, SA News Editor",
      preview: "TeraWulf (WULF) said Thursday it has energized a further 50 MW at its Lake Mariner campus, ahead of the sched"
    }).replaceAll(track(ARTICLE), track("https://seekingalpha.com/news/4500010-terawulf-energizes"))
  });
  assert.equal(alert.kind, "news");
  assert.equal(alert.author, "Manshi Mamtora, CFA");
  assert.equal(alert.detail.alertType, "news");
  assert.equal(alert.detail.teaser, "TeraWulf (WULF) said Thursday it has energized a further 50 MW at its Lake Mariner campus, ahead of the sched…");
  assert.equal(describeSeekingAlphaEmail({ subject, html: page({ author: "SA News, SA News Editor" }) }).author, "SA News");

  const news = describeSeekingAlphaEmail({ subject, html: HTML.replaceAll(track(ARTICLE), track("https://seekingalpha.com/news/4500009-terawulf-adds-capacity")) });
  assert.equal(news.kind, "news");
  assert.equal(news.articleUrl, "https://seekingalpha.com/news/4500009-terawulf-adds-capacity");

  const unknownFooter = describeSeekingAlphaEmail({ subject, html: page({ footer: "for the Wall Street Breakfast newsletter" }) });
  assert.equal(unknownFooter.detail.alertType, null);
  assert.equal(unknownFooter.detail.alertName, "the Wall Street Breakfast newsletter");
});

test("links through the click counter are resolved; anything else is left alone", () => {
  assert.equal(resolveLink(track(ARTICLE)), ARTICLE);
  assert.equal(resolveLink("https://www.seekingalpha.com/news/1-x?utm_source=a#top"), "https://seekingalpha.com/news/1-x");
  // An account link keeps its parameters (it is not an article), and is still unwrapped.
  assert.equal(
    resolveLink(track("https://seekingalpha.com/account/edit_stocks")),
    "https://seekingalpha.com/account/edit_stocks?position=rta_main&utm_source=seeking_alpha&mailingid=1&serial=2"
  );
  // Not base64 of an address, another site's /click/ path, a wrapped non-web address: unchanged.
  const junk = "https://email-st.seekingalpha.com/click/1.2/bm90LWEtdXJsLWF0LWFsbA/x";
  assert.equal(resolveLink(junk), junk);
  const elsewhere = `https://example.org/click/1.2/${Buffer.from(ARTICLE).toString("base64url")}/x`;
  assert.equal(resolveLink(elsewhere), elsewhere);
  const script = `https://email-st.seekingalpha.com/click/1.2/${Buffer.from("javascript:alert(document.cookie)").toString("base64url")}/x`;
  assert.equal(resolveLink(script), script);
});

test("mail from anyone else is not kept, and a look-alike domain does not pass", async () => {
  assert.equal(emailSource("account@seekingalpha.com"), "seeking_alpha");
  assert.equal(emailSource("alerts@email.seekingalpha.com"), "seeking_alpha");
  assert.equal(emailSource("account@notseekingalpha.com"), null);
  assert.equal(emailSource("account@seekingalpha.com.example.org"), null);
  const email = await readInboundEmail(Buffer.from(eml({ from: "Gmail Team <forwarding-noreply@google.com>" })));
  assert.match(email.ignored, /not one whose email is kept/);
});

test("an email without a Message-ID gets a stable id from its content", async () => {
  const raw = Buffer.from(eml({ messageId: null }));
  const first = await readInboundEmail(raw);
  const again = await readInboundEmail(raw);
  assert.match(first.messageId, /^sha256:[0-9a-f]{64}$/);
  assert.equal(first.messageId, again.messageId);
});

test("an unknown layout still stores: empty fields, subject as the title", () => {
  const described = describeSeekingAlphaEmail({ subject: "Your weekly digest", html: "<p>Hello</p><a href='javascript:alert(1)'>x</a>" });
  assert.deepEqual(described, {
    kind: "other",
    title: "Your weekly digest",
    author: null,
    symbols: [],
    articleUrl: null,
    detail: { alertType: null, alertName: null, teaser: null, bullets: [], related: [] }
  });
  assert.deepEqual(htmlLinks("<a href='javascript:alert(1)'>x</a><a href=\"mailto:a@b.c\">y</a>"), []);
  assert.deepEqual(htmlToLines("<style>p{}</style><p>One&nbsp;&amp;  two</p><ul><li>Three</li></ul>"), ["One & two", "• Three"]);
});

test("what a page is given: plain article links only, and counts per kind", async () => {
  assert.equal(plainLink(ARTICLE), ARTICLE);
  for (const url of [`${ARTICLE}?sailthru_auth_param=1`, "https://seekingalpha.com/account/email-auth", track(ARTICLE), "http://seekingalpha.com/article/1-x", "https://seekingalpha.com.example.org/article/1-x", null]) {
    assert.equal(plainLink(url), null);
  }
  const email = await readInboundEmail(Buffer.from(eml()));
  const card = emailCard({ id: 7, receivedAt: "2026-12-10T17:07:00.000Z", ...email, detail: { ...email.detail, related: [...email.detail.related, { title: "Manage Alerts", url: "https://seekingalpha.com/account/email-auth?sailthru_auth_param=1:2:3" }] } });
  assert.equal(card.html, undefined);
  assert.equal(card.articleUrl, ARTICLE);
  assert.equal(card.bullets.length, 3);
  assert.equal(card.related.at(-1).url, null, "a link that is not a plain page keeps its headline and loses its address");
  assert.equal(alertReason(card), "Stock alert for WULF");
  assert.equal(emailCard({ id: 1, kind: "digest", subject: "Weekly", articleUrl: track(ARTICLE) }).kind, "other");
  assert.equal(emailCard({ id: 1, kind: "digest", subject: "Weekly", articleUrl: track(ARTICLE) }).articleUrl, null);

  assert.deepEqual(
    emailCounts([
      { kind: "analysis", count: 14, lastReceivedAt: "2026-12-11T09:01:00Z" },
      { kind: "news", count: 21, lastReceivedAt: "2026-12-11T09:13:00Z" },
      { kind: "digest", count: 2, lastReceivedAt: "2026-12-10T09:13:00Z" }
    ]),
    { total: 37, lastReceivedAt: "2026-12-11T09:13:00Z", byKind: { analysis: 14, news: 21, other: 2 } }
  );

  // The demo sample is invented and links nowhere.
  const sample = sampleSeekingAlpha(Date.parse("2026-12-11T12:00:00Z"));
  assert.ok(sample.emails.every((item) => item.articleUrl === null && item.related.every((link) => link.url === null)));
  assert.deepEqual(filterCards(sample.emails, { symbol: "aapl", kind: "news" }).map((item) => item.symbols[0]), ["AAPL"]);
  assert.ok(filterCards(sample.emails, { search: "author b" }).length === 1);
});

test("the original email is shown without its account links, scripts or tracking pixels", () => {
  const shown = safeEmailHtml(
    `${HTML}<img src="https://email-st.seekingalpha.com/open/1.gif" width="1" height="1"><script>alert(1)</script><form action="https://example.org"><input name="a"></form><p onclick="steal()">x</p>`
  );
  assert.ok(shown.includes(`href="${ARTICLE}" target="_blank" rel="noopener noreferrer"`));
  assert.ok(shown.includes("https://seekingalpha.com/news/4500001-nvidia-cuts-huang-salary"));
  for (const gone of ["sailthru_auth_param", "email-st.seekingalpha.com", "/account/", "<script", "<form", "onclick", "email-news-alerts"]) {
    assert.ok(!shown.includes(gone), `${gone} should be removed`);
  }
  // The words are all still there.
  assert.ok(shown.includes("Manage Alerts") && shown.includes("TeraWulf Inc.(WULF)") && shown.includes("logo.png"));
});

const SECRET = "test-secret-that-is-long-enough-0123456789";

test("the webhook signature is checked against body, secret and time", () => {
  const body = Buffer.from("raw email");
  const now = 1_800_000_000_000;
  const timestamp = String(now / 1000);
  const signature = `sha256=${signInboundEmail(SECRET, timestamp, body)}`;
  assert.equal(inboundEmailProblem({ secret: SECRET, timestamp, signature, body, now }), null);
  assert.match(inboundEmailProblem({ secret: SECRET, timestamp, signature, body: Buffer.from("raw email!"), now }), /signature/);
  assert.match(inboundEmailProblem({ secret: `${SECRET}x`, timestamp, signature, body, now }), /signature/);
  assert.match(inboundEmailProblem({ secret: SECRET, timestamp, signature: "sha256=zz", body, now }), /signature/);
  assert.match(inboundEmailProblem({ secret: SECRET, timestamp, signature, body, now: now + 301_000 }), /timestamp/);
  assert.match(inboundEmailProblem({ secret: SECRET, timestamp: undefined, signature, body, now }), /timestamp/);
  // A short secret counts as no secret, which keeps the endpoint shut.
  assert.equal(inboundEmailSecret({ INBOUND_EMAIL_SECRET: "short" }), null);
  assert.equal(inboundEmailSecret({ INBOUND_EMAIL_SECRET: SECRET }), SECRET);
});

// The Worker pushing to the real handler over HTTP: the two sides must agree on the signature.
async function withInboundServer(options, run) {
  const server = http.createServer((req, res) => handleInboundEmail(req, res, options));
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    return await run(`http://127.0.0.1:${server.address().port}/inbound/email`);
  } finally {
    server.close();
  }
}

const incoming = (raw, forwarded = []) => ({
  from: "bounce@seekingalpha.com",
  to: "sa@in.example.com",
  headers: new Headers({ subject: "TeraWulf" }),
  raw: new Response(raw).body,
  rawSize: raw.length,
  forward: async (address) => forwarded.push(address),
  setReject: () => assert.fail("the Worker must never reject an email")
});

test("the Worker's push is accepted by the receiving handler and relayed byte for byte", async () => {
  const raw = Buffer.from(eml());
  const relayed = [];
  const forwarded = [];
  const relay = async (body) => {
    relayed.push(body);
    return { status: 201, payload: { stored: true } };
  };
  await withInboundServer({ secret: SECRET, relay }, (url) =>
    worker.email(incoming(raw, forwarded), { HEDGEHUB_INBOUND_URL: url, INBOUND_EMAIL_SECRET: SECRET, ARCHIVE_ADDRESS: "archive@example.com" })
  );
  assert.equal(relayed.length, 1);
  assert.ok(relayed[0].equals(raw));
  assert.deepEqual(forwarded, ["archive@example.com"]);
});

test("a push signed with the wrong secret, or to an endpoint with no secret, relays nothing", async () => {
  const raw = Buffer.from(eml());
  const relay = async () => assert.fail("must not relay");
  const errors = [];
  const original = console.error;
  console.error = (line) => errors.push(String(line));
  try {
    await withInboundServer({ secret: SECRET, relay }, (url) =>
      worker.email(incoming(raw), { HEDGEHUB_INBOUND_URL: url, INBOUND_EMAIL_SECRET: `${SECRET}-other` })
    );
    await withInboundServer({ secret: null, relay }, (url) =>
      worker.email(incoming(raw), { HEDGEHUB_INBOUND_URL: url, INBOUND_EMAIL_SECRET: SECRET })
    );
  } finally {
    console.error = original;
  }
  assert.match(errors[0], /HedgeHub 401/);
  assert.match(errors[1], /HedgeHub 404/);
});

// Storage, against a throwaway Postgres database (see tests/analysisTaskClaim.test.js for the setup).
const testUrl = process.env.HEDGEHUB_TEST_DATABASE_URL;
const hasPsql = spawnSync("psql", ["--version"]).status === 0;
const wired = process.env.DB_TYPE === "postgres" && process.env.DATABASE_URL === testUrl;
const skip = !testUrl || !hasPsql || !wired ? "set HEDGEHUB_TEST_DATABASE_URL, DATABASE_URL (same value) and DB_TYPE=postgres, and install psql" : false;

test("emails are stored once, listed by ticker, and deleted after six months", { skip }, async () => {
  assert.match(new URL(testUrl).pathname, /test/i, "refusing to run against a database whose name does not contain 'test'");
  const db = await import("../server/db-postgres.js");
  const psql = (sql) => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", testUrl, "-c", sql], { encoding: "utf8" });
  const tag = `inbound-test-${Date.now()}`;
  const fresh = await readInboundEmail(Buffer.from(eml({ messageId: `<${tag}-a@seekingalpha.com>` })));
  const old = await readInboundEmail(Buffer.from(eml({ messageId: `<${tag}-b@seekingalpha.com>` })));
  try {
    const stored = db.createInboundEmail(fresh);
    assert.equal(stored.messageId, fresh.messageId);
    assert.deepEqual(stored.symbols, ["WULF"]);
    assert.equal(stored.html, undefined, "the stored row comes back without its bodies");
    assert.equal(db.createInboundEmail(fresh), null, "the same Message-ID is not stored twice");

    const aged = db.createInboundEmail({ ...old, symbols: ["TSLA"] });
    assert.deepEqual(db.listInboundEmails({ symbol: "wulf" }).map((row) => row.id), [stored.id]);
    assert.ok(db.listInboundEmails({ kind: "analysis", limit: 200 }).some((row) => row.id === aged.id));

    // Both emails point at one article: with `distinct` only the first is listed, and it counts once.
    const ours = (rows) => rows.map((row) => row.id).filter((id) => id === stored.id || id === aged.id);
    assert.deepEqual(ours(db.listInboundEmails({ distinct: true, limit: 200 })), [stored.id]);
    assert.deepEqual(ours(db.listInboundEmails({ limit: 200 })), [aged.id, stored.id]);
    const counted = db.countInboundEmails({ symbol: "wulf" });
    assert.deepEqual(counted.map((row) => [row.kind, row.count]), [["analysis", 1]]);
    assert.ok(counted[0].lastReceivedAt);
    assert.ok(db.countInboundEmails().find((row) => row.kind === "analysis").count >= 1);
    // Search looks in the headline, the author and the tickers; quotes in it are harmless.
    assert.deepEqual(ours(db.listInboundEmails({ search: "asian invest", distinct: true, limit: 200 })), [stored.id]);
    assert.deepEqual(ours(db.listInboundEmails({ search: "tsla", limit: 200 })), [aged.id]);
    assert.deepEqual(db.listInboundEmails({ search: "no such thing '; DROP TABLE inbound_emails; --" }), []);

    // Reading a stored email again replaces the fields, not the bodies.
    const reread = db.updateInboundEmailParsed(stored.id, { ...fresh, kind: "news", symbols: ["WULF", "IREN"], detail: { alertType: "symbol" } });
    assert.equal(reread.kind, "news");
    assert.deepEqual(reread.symbols, ["WULF", "IREN"]);
    assert.deepEqual(reread.detail, { alertType: "symbol" });
    assert.equal(db.updateInboundEmailParsed(0, fresh), null);
    assert.deepEqual(db.listInboundEmails({ before: stored.id, symbol: "WULF" }), []);

    // Quotes and backslashes in the HTML come back unchanged.
    const tricky = `${fresh.html}<p>It's a "test" \\ with $$ and \\n</p>`;
    const third = db.createInboundEmail({ ...fresh, messageId: `<${tag}-c@seekingalpha.com>`, html: tricky });
    assert.equal(db.getInboundEmail(third.id).html, tricky);
    assert.equal(db.getInboundEmail(stored.id).html, HTML);
    assert.equal(db.getInboundEmail(0), null);

    psql(`UPDATE inbound_emails SET received_at = NOW() - INTERVAL '6 months 1 day' WHERE id = ${Number(aged.id)}`);
    psql(`UPDATE inbound_emails SET received_at = NOW() - INTERVAL '5 months 29 days' WHERE id = ${Number(third.id)}`);
    assert.equal(db.purgeExpiredInboundEmails(6), 1);
    assert.equal(db.getInboundEmail(aged.id), null);
    assert.ok(db.getInboundEmail(third.id));
    assert.ok(db.getInboundEmail(stored.id));
  } finally {
    psql(`DELETE FROM inbound_emails WHERE message_id LIKE '<${tag}-%'`);
  }
});

test("the Seeking Alpha API lists articles for any signed-in user and the original email for an admin only", { skip }, async () => {
  assert.match(new URL(testUrl).pathname, /test/i, "refusing to run against a database whose name does not contain 'test'");
  const db = await import("../server/db-postgres.js");
  const { default: express } = await import("express");
  const { createBuilderStore } = await import("../server/builder/store.js");
  const { registerBuilderRoutes } = await import("../server/builder/service.js");
  const psql = (sql) => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", testUrl, "-c", sql], { encoding: "utf8" });
  const tag = `inbound-api-${Date.now()}`;
  const email = await readInboundEmail(Buffer.from(eml({ messageId: `<${tag}-a@seekingalpha.com>` })));
  const app = express();
  app.use((req, res, next) => {
    req.user = { id: "u1", role: req.headers["test-role"] || "user" };
    next();
  });
  registerBuilderRoutes(app, { store: createBuilderStore(":memory:") });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const root = `http://127.0.0.1:${server.address().port}/api/builder/seeking-alpha/emails`;
  const get = async (path, role = "user") => {
    const response = await fetch(root + path, { headers: { "test-role": role } });
    return { status: response.status, body: await response.json() };
  };
  try {
    const stored = db.createInboundEmail(email);
    db.createInboundEmail({ ...email, messageId: `<${tag}-b@seekingalpha.com>` });

    const listed = await get("?symbol=wulf&limit=5");
    assert.equal(listed.status, 200);
    assert.equal(listed.body.available, true);
    const mine = listed.body.emails.filter((card) => card.articleUrl === ARTICLE);
    assert.equal(mine.length, 1, "two emails about one article are one row");
    assert.equal(mine[0].id, stored.id);
    assert.equal(mine[0].bullets.length, 3);
    assert.equal(JSON.stringify(listed.body).includes("sailthru"), false);
    assert.equal(JSON.stringify(listed.body).includes("email-st."), false);
    assert.equal(listed.body.counts.byKind.analysis, 1);
    assert.equal(listed.body.counts.total, 1);

    assert.deepEqual((await get("?symbol=WULF&kind=news")).body.emails, []);
    assert.equal((await get("?symbol=WULF&kind=nonsense")).body.emails.length, 1, "an unknown kind is ignored");
    assert.equal((await get("?search=asian%20investor&symbol=WULF")).body.emails.length, 1);
    assert.deepEqual((await get(`?symbol=WULF&before=${stored.id}`)).body.emails, []);

    assert.equal((await get(`/${stored.id}/original`)).status, 403);
    assert.equal((await get("/0/original", "admin")).status, 404);
    const original = await get(`/${stored.id}/original`, "admin");
    assert.equal(original.status, 200);
    assert.ok(original.body.html.includes(`href="${ARTICLE}"`));
    assert.equal(original.body.html.includes("sailthru"), false);
  } finally {
    server.close();
    psql(`DELETE FROM inbound_emails WHERE message_id LIKE '<${tag}-%'`);
  }
});
