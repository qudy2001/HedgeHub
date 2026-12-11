import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  BRIEF_LIMITS,
  briefCard,
  briefLine,
  buildBrief,
  emailForAi,
  recentThemeNames,
  sampleBrief,
  sanitizeBriefInput
} from "../shared/seekingAlphaBrief.js";

const ARTICLE = "https://seekingalpha.com/article/4800001-terawulf-buy-the-drop";
const NEWS = "https://seekingalpha.com/news/4500001-fed-raises-rates";
// Stored emails as the database returns them (no bodies).
const row = (id, over = {}) => ({
  id,
  receivedAt: `2026-12-10T${String(10 + id).padStart(2, "0")}:00:00+00:00`,
  kind: "analysis",
  title: `Headline ${id}`,
  subject: `Subject ${id}`,
  author: "An Author",
  symbols: ["WULF"],
  articleUrl: ARTICLE,
  detail: {
    alertType: "symbol",
    teaser: null,
    bullets: ["First point.", "Second point."],
    related: [
      { title: "Fed raises rates again", url: NEWS },
      { title: "Account page", url: "https://seekingalpha.com/account/email_preferences?sailthru_auth_param=secret" }
    ]
  },
  ...over
});
const EMAILS = [
  row(1),
  row(2, { kind: "news", symbols: ["NVDA"], detail: { teaser: "A teaser line.", bullets: [], related: [] } }),
  row(3, { kind: "transcript", symbols: ["WULF", "MSFT"], detail: {} })
];
const brief = (over = {}) => ({
  platform: "claude",
  session: "premarket",
  language: "en",
  mood: -40,
  moodLabel: "Cautious",
  sinceEmailId: 0,
  throughEmailId: 3,
  paragraphs: [{ text: "Rates went up and  chip makers fell.", emailIds: [1, 2] }],
  themes: [
    { name: "Fed path", stance: "bearish", text: "Another hike is priced.", emailIds: [2] },
    { name: "Bitcoin miners", stance: "mixed", text: "Buy the drop, says one author.", emailIds: [1] }
  ],
  tickers: [{ symbol: "wulf", stance: "bullish", text: "Author calls it a contrarian buy.", emailIds: [1, 3] }],
  missed: [{ title: "fed raises rates again", note: "Market-wide", emailIds: [1] }],
  tags: [
    { emailId: 1, stance: "bullish", themes: ["bitcoin miners"], importance: 2 },
    { emailId: 2, stance: "bearish", themes: ["Fed path"], importance: 3 },
    { emailId: 3, stance: "neutral", importance: 1 }
  ],
  ...over
});

test("a brief is checked field by field, and the message names the field to fix", () => {
  const input = sanitizeBriefInput(brief());
  assert.equal(input.paragraphs[0].text, "Rates went up and chip makers fell.");
  assert.equal(input.tickers[0].symbol, "WULF");
  assert.deepEqual(input.tags[0].themes, ["Bitcoin miners"], "a tag's theme takes the spelling of the brief's theme");
  assert.deepEqual(input.tags[2], { emailId: 3, stance: "neutral", themes: [], importance: 1 });
  assert.deepEqual(input.themes[0].emailIds, [2]);

  // Defaults for what the AI may leave out.
  const bare = sanitizeBriefInput(brief({ platform: undefined, session: undefined, language: undefined, tickers: undefined, missed: undefined, sinceEmailId: undefined }));
  assert.deepEqual([bare.platform, bare.session, bare.language, bare.sinceEmailId], ["other", "other", "en", 0]);
  assert.deepEqual([bare.tickers, bare.missed], [[], []]);

  const rejects = (over, pattern) => assert.throws(() => sanitizeBriefInput(brief(over)), pattern);
  rejects({ mood: 140 }, /mood must be a whole number from -100 to 100/);
  rejects({ mood: 12.5 }, /mood/);
  rejects({ moodLabel: "" }, /moodLabel is required/);
  rejects({ moodLabel: "x".repeat(BRIEF_LIMITS.moodLabel + 1) }, /moodLabel is 25 characters, the limit is 24/);
  rejects({ platform: "copilot" }, /platform must be one of: grok, chatgpt, claude, gemini, other/);
  rejects({ session: "pre_market" }, /session must be one of: premarket, close, other/);
  rejects({ throughEmailId: undefined }, /throughEmailId/);
  rejects({ sinceEmailId: 3, throughEmailId: 3 }, /throughEmailId must be above sinceEmailId/);
  rejects({ paragraphs: [] }, /paragraphs needs at least 1/);
  rejects({ paragraphs: "one long text" }, /paragraphs must be a list/);
  rejects({ themes: [] }, /themes needs at least 1/);
  rejects({ themes: Array.from({ length: 9 }, (_, index) => ({ name: `Theme ${index}`, stance: "mixed", text: "x" })) }, /themes holds 9 entries, the limit is 8/);
  rejects({ themes: [{ name: "Fed path", stance: "neutral", text: "x" }] }, /themes\[0\]\.stance must be one of: bullish, bearish, mixed/);
  rejects({ themes: [{ name: "Fed path", stance: "mixed", text: "x" }, { name: "fed PATH", stance: "mixed", text: "y" }], tags: [] }, /two themes share a name/);
  rejects({ tickers: [{ symbol: "not a ticker!", stance: "mixed", text: "x" }] }, /tickers\[0\]\.symbol "not a ticker!" is not a ticker/);
  rejects({ tickers: [{ symbol: "WULF", stance: "mixed", text: "x" }, { symbol: "wulf", stance: "mixed", text: "y" }] }, /a symbol appears twice/);
  rejects({ tags: [{ emailId: 1, stance: "mixed", importance: 1 }] }, /tags\[0\]\.stance must be one of: bullish, bearish, neutral/);
  rejects({ tags: [{ emailId: 1, stance: "bullish", importance: 4 }] }, /tags\[0\]\.importance must be a whole number from 1 to 3/);
  rejects({ tags: [{ emailId: 1, stance: "bullish", themes: ["Crypto winter"], importance: 1 }] }, /"Crypto winter" is not the name of a theme in this brief's themes list/);
  rejects({ tags: [{ emailId: 1, stance: "bullish", themes: ["Fed path", "Bitcoin miners", "Fed path"], importance: 1 }] }, /tags\[0\]\.themes holds 3 entries, the limit is 2/);
  rejects({ tags: [{ emailId: 1, stance: "bullish", importance: 1 }, { emailId: 1, stance: "bearish", importance: 1 }] }, /email 1 is tagged twice/);
  rejects({ paragraphs: [{ text: "x", emailIds: ["one"] }] }, /paragraphs\[0\]\.emailIds entry must be a whole number/);
});

test("a brief is set against the emails it covers: unknown ids are refused, counts and links are worked out", () => {
  const built = buildBrief(sanitizeBriefInput(brief()), EMAILS);
  assert.deepEqual([built.fromEmailId, built.toEmailId], [0, 3]);
  assert.equal(built.tags.length, 3);
  const { stats, missed } = built.detail;
  assert.deepEqual(stats.byKind, { analysis: 1, news: 1, transcript: 1 });
  assert.deepEqual(stats.stance, { bullish: 1, bearish: 1, neutral: 1 });
  assert.deepEqual(stats.analysis, { bullish: 1, bearish: 0, neutral: 0 });
  assert.deepEqual(stats.symbols, { WULF: 2, NVDA: 1, MSFT: 1 });
  assert.deepEqual([stats.emails, stats.tagged], [3, 3]);
  assert.equal(stats.firstReceivedAt, EMAILS[0].receivedAt);
  assert.equal(stats.lastReceivedAt, EMAILS[2].receivedAt);
  // The missed headline takes its link from the email that listed it, matched without regard to case.
  assert.equal(missed[0].url, NEWS);

  // A headline whose only link signs in to the account keeps no link at all.
  const account = buildBrief(sanitizeBriefInput(brief({ missed: [{ title: "Account page", emailIds: [1] }] })), EMAILS);
  assert.equal(account.detail.missed[0].url, null);
  // A headline the emails never listed is kept as text.
  const invented = buildBrief(sanitizeBriefInput(brief({ missed: [{ title: "Not in any email" }] })), EMAILS);
  assert.equal(invented.detail.missed[0].url, null);

  assert.throws(() => buildBrief(sanitizeBriefInput(brief({ paragraphs: [{ text: "x", emailIds: [1, 99] }] })), EMAILS), /not among the emails this brief covers \(0 < id <= 3\): 99\./);
  assert.throws(() => buildBrief(sanitizeBriefInput(brief({ tags: [{ emailId: 7, stance: "bullish", importance: 1 }] })), EMAILS), /: 7\. Use only ids list_seeking_alpha_emails returned/);
  assert.throws(() => buildBrief(sanitizeBriefInput(brief()), []), /No stored email has an id above 0 and up to 3/);
});

test("the AI is handed headlines and summary lines, never a link", () => {
  const [analysis, news, transcript] = EMAILS.map(emailForAi);
  assert.deepEqual(analysis, {
    id: 1,
    receivedAt: EMAILS[0].receivedAt,
    kind: "analysis",
    title: "Headline 1",
    author: "An Author",
    symbols: ["WULF"],
    summary: ["First point.", "Second point."],
    alsoLiked: ["Fed raises rates again", "Account page"]
  });
  assert.deepEqual(news.summary, ["A teaser line."]);
  assert.deepEqual([transcript.summary, transcript.alsoLiked], [[], []]);
  assert.equal(JSON.stringify(EMAILS.map(emailForAi)).includes("http"), false);
  assert.equal(emailForAi({ id: 9, kind: "odd", title: "", subject: "Only a subject", detail: null }).kind, "other");
  assert.equal(emailForAi({ id: 9, kind: "odd", title: "", subject: "Only a subject", detail: null }).title, "Only a subject");
});

test("what the page is shown: counts, the viewer's own tickers, plain links only", () => {
  const built = buildBrief(sanitizeBriefInput(brief()), EMAILS);
  const stored = { id: 5, createdAt: "2026-12-11T12:35:00+00:00", platform: "claude", session: "premarket", language: "en", mood: -40, moodLabel: "Cautious", fromEmailId: 0, toEmailId: 3, detail: built.detail };
  const card = briefCard(stored, ["wulf", "AAPL", "NVDA"]);
  assert.deepEqual([card.id, card.mood, card.moodLabel, card.session], [5, -40, "Cautious", "premarket"]);
  assert.deepEqual(card.watch, { hit: 2, total: 3 });
  assert.equal(card.stats.hours, 2);
  assert.deepEqual(card.stats.analysis, { bullish: 1, bearish: 0, neutral: 0 });
  assert.equal(card.stats.symbols, undefined, "the per-symbol counts stay on the server");
  assert.deepEqual(card.paragraphs, [{ text: "Rates went up and chip makers fell.", emails: 2 }]);
  assert.deepEqual(card.themes.map((theme) => [theme.name, theme.stance, theme.emails]), [["Fed path", "bearish", 1], ["Bitcoin miners", "mixed", 1]]);
  assert.deepEqual(card.tickers, [{ symbol: "WULF", stance: "bullish", text: "Author calls it a contrarian buy.", emails: 2, watched: true }]);
  assert.deepEqual(card.missed, [{ title: "fed raises rates again", note: "Market-wide", url: NEWS, emails: 1 }]);
  assert.equal(briefCard(stored).watch.total, 0);
  assert.equal(briefCard(null), null);

  // A stored link that is not a plain article page never reaches the page, however it got there.
  const tampered = { ...stored, detail: { ...built.detail, missed: [{ title: "x", url: "https://seekingalpha.com/account/x?sailthru_auth_param=secret" }] } };
  assert.equal(briefCard(tampered).missed[0].url, null);
  // An old or damaged row still draws.
  const empty = briefCard({ id: 1, mood: 500, moodLabel: "x", detail: null });
  assert.deepEqual([empty.mood, empty.stats.emails, empty.stats.hours, empty.paragraphs, empty.themes], [100, 0, null, [], []]);

  assert.deepEqual(briefLine(stored), { id: 5, createdAt: stored.createdAt, session: "premarket", platform: "claude", mood: -40, moodLabel: "Cautious" });
  assert.deepEqual(recentThemeNames([stored, { detail: { themes: [{ name: "fed path" }, { name: "AI financing" }] } }]), ["Fed path", "Bitcoin miners", "AI financing"]);

  const sample = sampleBrief();
  assert.equal(sample.sample, true);
  assert.ok(sample.brief.paragraphs.every((paragraph) => paragraph.text.startsWith("Sample:")));
  assert.equal(JSON.stringify(sample).includes("http"), false);
});

// ---- with a database ---------------------------------------------------------------------------------------------
const testUrl = process.env.HEDGEHUB_TEST_DATABASE_URL;
const hasPsql = spawnSync("psql", ["--version"]).status === 0;
const wired = process.env.DB_TYPE === "postgres" && process.env.DATABASE_URL === testUrl;
const skip = !testUrl || !hasPsql || !wired ? "set HEDGEHUB_TEST_DATABASE_URL, DATABASE_URL (same value) and DB_TYPE=postgres, and install psql" : false;

test("an AI reads the new emails, files a brief, and the page shows it", { skip }, async () => {
  assert.match(new URL(testUrl).pathname, /test/i, "refusing to run against a database whose name does not contain 'test'");
  const db = await import("../server/db-postgres.js");
  const { BriefInputError, emailsForBrief, fileBrief } = await import("../server/seekingAlphaBrief.js");
  const { default: express } = await import("express");
  const { createBuilderStore } = await import("../server/builder/store.js");
  const { registerBuilderRoutes } = await import("../server/builder/service.js");
  const psql = (sql) => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", testUrl, "-c", sql], { encoding: "utf8" });
  const tag = `brief-${Date.now()}`;
  const user = `${tag}-user`;
  const store = (name, over = {}) =>
    db.createInboundEmail({
      source: "seeking_alpha",
      messageId: `<${tag}-${name}@seekingalpha.com>`,
      sentAt: null,
      sender: "account@seekingalpha.com",
      subject: `Subject ${name}`,
      kind: "analysis",
      title: `Headline ${name}`,
      author: "An Author",
      symbols: ["WULF"],
      articleUrl: `https://seekingalpha.com/article/${tag}-${name}`,
      detail: { bullets: ["A point."], related: [{ title: "Fed raises rates again", url: NEWS }] },
      html: "<p>body</p>",
      text: "",
      ...over
    });

  // Only this test's emails are in play: the briefs table is emptied, and everything older counts as already read.
  psql("DELETE FROM seeking_alpha_briefs");
  const floor = Number(psql("SELECT COALESCE(MAX(id), 0) FROM inbound_emails").stdout.trim());
  const app = express();
  app.use((req, res, next) => {
    req.user = { id: user, role: "user" };
    next();
  });
  registerBuilderRoutes(app, { store: createBuilderStore(":memory:") });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const page = async (query = "") => (await fetch(`http://127.0.0.1:${server.address().port}/api/builder/seeking-alpha/brief${query}`)).json();

  try {
    assert.deepEqual(await page(), { available: true, brief: null, history: [] });

    const first = store("a");
    const duplicate = store("a2", { articleUrl: first.articleUrl });
    const second = store("b", { kind: "news", symbols: ["NVDA"], detail: { teaser: "A teaser.", bullets: [], related: [] } });
    const old = store("old");
    psql(`UPDATE inbound_emails SET received_at = NOW() - INTERVAL '5 days' WHERE id = ${old.id}`);
    psql(`INSERT INTO users (id, username, password_hash, role) VALUES ('${user}', '${user}', 'x', 'user')`);
    db.insertMonitoredStock(user, "WULF");
    db.insertMonitoredStock(user, "AAPL");

    // The first read: this test's emails after the floor, one per article, oldest first.
    const read = emailsForBrief({ sinceEmailId: floor, userId: user });
    assert.deepEqual(read.emails.map((email) => email.id), [first.id, second.id, old.id]);
    assert.equal(read.emails.some((email) => email.id === duplicate.id), false, "the second email about one article is left out");
    assert.deepEqual([read.sinceEmailId, read.throughEmailId, read.remaining, read.lastBrief], [floor, old.id, 0, null]);
    assert.deepEqual([...read.watchlist].sort(), ["AAPL", "WULF"]);
    assert.deepEqual(read.recentThemes, []);
    assert.throws(() => emailsForBrief({ sinceEmailId: "abc", userId: user }), BriefInputError);

    // With no starting point the read goes back three days at most, and says where it starts.
    const windowed = emailsForBrief({ userId: user });
    const mine = windowed.emails.filter((email) => [first.id, second.id, old.id].includes(email.id)).map((email) => email.id);
    assert.deepEqual(mine, [first.id, second.id], "an email from five days ago is not today's news");
    assert.equal(windowed.sinceEmailId, windowed.emails[0].id - 1);

    // Filing: a brief that cites an email outside its range is refused and nothing is stored.
    const body = brief({
      sinceEmailId: floor,
      throughEmailId: second.id,
      paragraphs: [{ text: "Rates went up.", emailIds: [first.id, second.id] }],
      themes: [{ name: "Fed path", stance: "bearish", text: "Another hike is priced.", emailIds: [second.id] }],
      tickers: [{ symbol: "WULF", stance: "bullish", text: "A contrarian buy.", emailIds: [first.id] }, { symbol: "NVDA", stance: "bearish", text: "Fell with the market.", emailIds: [second.id] }],
      missed: [{ title: "Fed raises rates again", note: "Market-wide", emailIds: [first.id] }],
      tags: [{ emailId: first.id, stance: "bullish", themes: [], importance: 2 }, { emailId: second.id, stance: "bearish", themes: ["Fed path"], importance: 3 }]
    });
    assert.throws(() => fileBrief({ ...body, tags: [{ emailId: old.id, stance: "bullish", importance: 1 }] }), (error) => error instanceof BriefInputError && /not among the emails this brief covers/.test(error.message));
    assert.throws(() => fileBrief({ ...body, mood: "gloomy" }), BriefInputError);
    assert.equal(db.listSeekingAlphaBriefs().length, 0);

    const receipt = fileBrief(body);
    assert.deepEqual([receipt.session, receipt.mood, receipt.moodLabel], ["premarket", -40, "Cautious"]);
    assert.deepEqual([receipt.emailsCovered, receipt.emailsTagged, receipt.emailsNotTagged], [2, 2, 0]);
    const tagged = db.listInboundEmails({ ids: [first.id, second.id, duplicate.id], ascending: true });
    assert.deepEqual(tagged.map((email) => email.tags), [
      { stance: "bullish", themes: [], importance: 2, briefId: receipt.id },
      null,
      { stance: "bearish", themes: ["Fed path"], importance: 3, briefId: receipt.id }
    ]);

    // The next read starts after the brief, knows its themes, and has nothing new but the old email's successor.
    const third = store("c");
    const next = emailsForBrief({ userId: user });
    assert.deepEqual(next.emails.map((email) => email.id), [third.id]);
    // (The five-day-old email sits between the brief and the new one: the read starts past it.)
    assert.deepEqual([next.sinceEmailId, next.throughEmailId], [third.id - 1, third.id]);
    assert.deepEqual(next.recentThemes, ["Fed path"]);
    assert.deepEqual([next.lastBrief.mood, next.lastBrief.moodLabel], [-40, "Cautious"]);

    // The page: the newest brief, with the viewer's own stocks marked, and a line per brief.
    const shown = await page();
    assert.equal(shown.available, true);
    assert.equal(shown.brief.id, receipt.id);
    assert.deepEqual(shown.brief.watch, { hit: 1, total: 2 });
    assert.deepEqual(shown.brief.tickers.map((entry) => [entry.symbol, entry.watched]), [["WULF", true], ["NVDA", false]]);
    assert.deepEqual(shown.brief.stats.byKind, { analysis: 1, news: 1 });
    assert.equal(shown.brief.missed[0].url, NEWS);
    assert.equal(shown.history.length, 1);

    const later = fileBrief({
      ...body,
      sinceEmailId: next.sinceEmailId,
      throughEmailId: next.throughEmailId,
      mood: 20,
      moodLabel: "Constructive",
      session: "close",
      paragraphs: [{ text: "A calmer afternoon." }],
      themes: [{ name: "Fed path", stance: "mixed", text: "Quieter.", emailIds: [third.id] }],
      tickers: [],
      missed: [],
      tags: []
    });
    assert.deepEqual([later.emailsCovered, later.emailsTagged, later.emailsNotTagged], [1, 0, 1]);
    const newest = await page();
    assert.deepEqual([newest.brief.id, newest.brief.moodLabel, newest.history.length], [later.id, "Constructive", 2]);
    assert.equal((await page(`?id=${receipt.id}`)).brief.moodLabel, "Cautious");
    assert.equal((await page("?id=999999999")).brief, null);
  } finally {
    server.close();
    psql("DELETE FROM seeking_alpha_briefs");
    psql(`DELETE FROM inbound_emails WHERE message_id LIKE '<${tag}-%'`);
    psql(`DELETE FROM users WHERE id = '${user}'`); // its monitored stocks go with it
  }
});
