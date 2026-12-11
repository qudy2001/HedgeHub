import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync } from "node:fs";
import {
  BRIEF_LANGUAGES,
  BRIEF_LIMITS,
  BRIEF_PLATFORMS,
  BRIEF_SESSIONS,
  EMAIL_STANCES,
  VIEW_STANCES,
  sanitizeBriefInput
} from "../shared/seekingAlphaBrief.js";

// The MCP server is its own package, so its dependencies (SDK, zod) live in mcp-server/node_modules.
const sdkDir = new URL("../mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm/", import.meta.url);
const skip = existsSync(sdkDir) ? false : "run npm install in mcp-server/ first";

const FULL = {
  sinceEmailId: 40,
  throughEmailId: 52,
  platform: "claude",
  session: "premarket",
  language: "en",
  mood: -35,
  moodLabel: "Cautious",
  paragraphs: [{ text: "Rates went up and chip makers fell.", emailIds: [41, 44] }],
  themes: [{ name: "Fed path", stance: "bearish", text: "Another hike is priced.", emailIds: [44] }],
  tickers: [{ symbol: "NVDA", stance: "mixed", text: "Supply case against an unclear rule.", emailIds: [41] }],
  missed: [{ title: "A headline nobody covered", note: "Market-wide", emailIds: [41] }],
  tags: [
    { emailId: 41, stance: "bullish", themes: [], importance: 2 },
    { emailId: 44, stance: "bearish", themes: ["Fed path"], importance: 3 }
  ]
};

test("list_seeking_alpha_emails and submit_seeking_alpha_brief match what HedgeHub accepts and pass the call through", { skip }, async () => {
  const requests = [];
  let reply = { status: 200, body: { results: { sinceEmailId: 40, throughEmailId: 52, remaining: 0, emails: [{ id: 41 }], brief: { id: 3, emailsTagged: 2 } } } };
  const hedgehub = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      requests.push({ method: request.method, url: request.url, apiKey: request.headers["x-api-key"], body: raw ? JSON.parse(raw) : null });
      response.statusCode = reply.status;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(reply.body));
    });
  });
  await new Promise((resolve) => hedgehub.listen(0, "127.0.0.1", resolve));
  // hedgehubClient.js reads these when it is first imported.
  process.env.HEDGEHUB_API_URL = `http://127.0.0.1:${hedgehub.address().port}`;
  process.env.HEDGEHUB_API_KEY = "test-key";

  const { createServer } = await import("../mcp-server/src/server.js");
  const { Client } = await import(new URL("client/index.js", sdkDir).href);
  const { InMemoryTransport } = await import(new URL("inMemory.js", sdkDir).href);
  const server = createServer();
  const client = new Client({ name: "test", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const call = async (name, args) => {
    requests.length = 0;
    const result = await client.callTool({ name, arguments: args }).catch((error) => ({
      isError: true,
      content: [{ type: "text", text: String(error.message) }]
    }));
    return { result, count: requests.length, request: requests[0] };
  };
  const sorted = (values) => [...values].sort();

  try {
    const { tools } = await client.listTools();
    const read = tools.find((tool) => tool.name === "list_seeking_alpha_emails");
    const submit = tools.find((tool) => tool.name === "submit_seeking_alpha_brief");
    assert.equal(read.annotations?.readOnlyHint, true, "reading the emails changes nothing");
    assert.notEqual(submit.annotations?.readOnlyHint, true);
    assert.deepEqual(read.inputSchema.required ?? [], [], "the first read takes no arguments");

    const p = submit.inputSchema.properties;
    assert.deepEqual(sorted(submit.inputSchema.required), ["mood", "moodLabel", "paragraphs", "sinceEmailId", "tags", "themes", "throughEmailId"]);
    const item = (list) => list.items.properties;
    // The tool offers exactly the values, lengths and counts the server-side check accepts.
    for (const [schema, allowed, name] of [
      [p.platform, BRIEF_PLATFORMS, "platform"],
      [p.session, BRIEF_SESSIONS, "session"],
      [p.language, BRIEF_LANGUAGES, "language"],
      [item(p.themes).stance, VIEW_STANCES, "themes.stance"],
      [item(p.tickers).stance, VIEW_STANCES, "tickers.stance"],
      [item(p.tags).stance, EMAIL_STANCES, "tags.stance"]
    ]) {
      assert.deepEqual(sorted(schema.enum), sorted(allowed), name);
    }
    for (const [schema, limit, name] of [
      [p.moodLabel.maxLength, BRIEF_LIMITS.moodLabel, "moodLabel"],
      [item(p.paragraphs).text.maxLength, BRIEF_LIMITS.paragraph, "paragraph"],
      [p.paragraphs.maxItems, BRIEF_LIMITS.paragraphs, "paragraphs"],
      [item(p.themes).name.maxLength, BRIEF_LIMITS.themeName, "theme name"],
      [item(p.themes).text.maxLength, BRIEF_LIMITS.themeText, "theme text"],
      [p.themes.maxItems, BRIEF_LIMITS.themes, "themes"],
      [item(p.tickers).text.maxLength, BRIEF_LIMITS.tickerText, "ticker text"],
      [p.tickers.maxItems, BRIEF_LIMITS.tickers, "tickers"],
      [item(p.missed).title.maxLength, BRIEF_LIMITS.title, "missed title"],
      [item(p.missed).note.maxLength, BRIEF_LIMITS.missedNote, "missed note"],
      [p.missed.maxItems, BRIEF_LIMITS.missed, "missed"],
      [item(p.tags).themes.maxItems, BRIEF_LIMITS.tagThemes, "themes per tag"],
      [p.tags.maxItems, BRIEF_LIMITS.emailsPerBrief, "tags"],
      [item(p.tags).importance.maximum, 3, "importance"],
      [p.mood.minimum, -100, "mood from"],
      [p.mood.maximum, 100, "mood to"]
    ]) {
      assert.equal(schema, limit, name);
    }
    // What the tool lets through, the server-side check takes as it is.
    assert.doesNotThrow(() => sanitizeBriefInput(FULL));

    // Reading: no arguments on the first call, the page marker on the next; the whole answer comes back.
    const first = await call("list_seeking_alpha_emails", {});
    assert.deepEqual([first.request.method, first.request.url, first.request.apiKey], ["GET", "/api/gpt/seeking-alpha/emails", "test-key"]);
    assert.deepEqual(JSON.parse(first.result.content[0].text), reply.body.results);
    const next = await call("list_seeking_alpha_emails", { sinceEmailId: 52 });
    assert.equal(next.request.url, "/api/gpt/seeking-alpha/emails?sinceEmailId=52");
    assert.equal((await call("list_seeking_alpha_emails", { sinceEmailId: -1 })).count, 0, "a negative marker never reaches HedgeHub");

    // Filing: the brief goes through as sent, and the receipt comes back.
    reply = { status: 201, body: { results: { brief: { id: 3, emailsCovered: 12, emailsTagged: 2, emailsNotTagged: 10 } } } };
    const filed = await call("submit_seeking_alpha_brief", FULL);
    assert.deepEqual([filed.request.method, filed.request.url], ["POST", "/api/gpt/seeking-alpha/brief"]);
    assert.deepEqual(filed.request.body, FULL);
    assert.deepEqual(JSON.parse(filed.result.content[0].text), reply.body.results.brief);

    // A brief the tool can already see is wrong is not sent at all.
    for (const [name, broken] of [
      ["a mood out of range", { ...FULL, mood: 150 }],
      ["a stance an email cannot have", { ...FULL, tags: [{ emailId: 41, stance: "mixed", importance: 1 }] }],
      ["an unknown session", { ...FULL, session: "pre_market" }],
      ["no themes", { ...FULL, themes: [] }],
      ["no range", { ...FULL, throughEmailId: undefined }]
    ]) {
      const refused = await call("submit_seeking_alpha_brief", broken);
      assert.equal(refused.count, 0, name);
      assert.equal(refused.result.isError, true, name);
    }

    // What HedgeHub refuses comes back in its own words, so the AI can fix the field.
    reply = { status: 400, body: { error: "These email ids are not among the emails this brief covers (40 < id <= 52): 99." } };
    const refused = await call("submit_seeking_alpha_brief", FULL);
    assert.equal(refused.result.isError, true);
    assert.match(refused.result.content[0].text, /not among the emails this brief covers \(40 < id <= 52\): 99\./);
  } finally {
    await client.close();
    await new Promise((resolve) => hedgehub.close(resolve));
  }
});
