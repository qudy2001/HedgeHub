import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync } from "node:fs";
import {
  ATTENTION_OUTLOOKS,
  LINEAGE_RELATIONS,
  OUTLOOK_CONVICTIONS,
  RELATION_DIRECTIONS,
  RELATION_TARGET_TYPES,
  SENTIMENT_OUTLOOKS,
  SNAPSHOT_ATTENTION_BASES,
  SNAPSHOT_LIMITS,
  SNAPSHOT_PLATFORMS,
  SNAPSHOT_RISK_LEVELS,
  SNAPSHOT_SOURCE_TYPES,
  SNAPSHOT_STAGES,
  VOICE_KINDS,
  sanitizeTopicSnapshotInput
} from "../shared/topicSnapshots.js";

// The MCP server is its own package, so its dependencies (SDK, zod) live in mcp-server/node_modules.
const sdkDir = new URL("../mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm/", import.meta.url);
const skip = existsSync(sdkDir) ? false : "run npm install in mcp-server/ first";

const FULL = {
  title: "Social: Robotaxi launch",
  platform: "grok",
  sourceType: "social",
  attention: 72,
  attentionBasis: "estimated",
  netSentiment: 38,
  manipulationRisk: "medium",
  stage: "active",
  analysis: "Talk has moved from rumour to a dated launch.",
  outlook: { attention: "rising", sentiment: "steady", conviction: "medium", reason: "Launch event next week." },
  confirmed: [{ text: "Company gave a launch date.", source: "Company statement", date: "2026-12-08", url: "https://example.com/pr" }],
  unconfirmed: [{ text: "Fleet size of 500 at launch." }],
  voices: [{ name: "@example", kind: "account", note: "First thread." }],
  events: [{ date: "2026-12-18", label: "Launch event" }],
  relations: [{ target: "TSLA", targetType: "ticker", direction: "supports", strength: 70, reason: "Main beneficiary.", sources: ["Reuters, 2026-12-08"] }],
  newVersion: true,
  versionTitle: "Launch date confirmed",
  versionReason: "The rumour became a dated launch.",
  predecessors: [{ title: "Social: FSD rumours", relation: "merged" }],
  referenceName: "Tesla robotaxi launch",
  keepSeparate: [{ title: "News: FSD regulatory probe", reason: "The probe is a separate process." }]
};

test("submit_topic_analysis and list_topic_analysis match what HedgeHub accepts and pass the call through", { skip }, async () => {
  const requests = [];
  let reply = { status: 201, body: { results: { snapshot: { id: 9, version: 2 }, snapshots: [{ id: 9 }, { id: 8 }] } } };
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
    const submit = tools.find((tool) => tool.name === "submit_topic_analysis").inputSchema;
    const read = tools.find((tool) => tool.name === "list_topic_analysis").inputSchema;

    // Only the tools that change nothing are marked read-only, so a client can run them without asking.
    assert.deepEqual(
      tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name).sort(),
      ["list_market_topics", "list_portfolio_stocks", "list_risk_assessments", "list_seeking_alpha_emails", "list_topic_analysis"]
    );
    const p = submit.properties;

    // Only what HedgeHub cannot do without is required; "version" is not something the AI can set.
    assert.deepEqual(sorted(submit.required), ["analysis", "attention", "netSentiment", "sourceType", "stage", "title"]);
    assert.equal(p.version, undefined);

    // The tool offers exactly the values the server-side validation accepts.
    const item = (list) => list.items.properties;
    for (const [schema, allowed, name] of [
      [p.platform, SNAPSHOT_PLATFORMS, "platform"],
      [p.sourceType, SNAPSHOT_SOURCE_TYPES, "sourceType"],
      [p.attentionBasis, SNAPSHOT_ATTENTION_BASES, "attentionBasis"],
      [p.manipulationRisk, SNAPSHOT_RISK_LEVELS, "manipulationRisk"],
      [p.stage, SNAPSHOT_STAGES, "stage"],
      [p.outlook.properties.attention, ATTENTION_OUTLOOKS, "outlook.attention"],
      [p.outlook.properties.sentiment, SENTIMENT_OUTLOOKS, "outlook.sentiment"],
      [p.outlook.properties.conviction, OUTLOOK_CONVICTIONS, "outlook.conviction"],
      [item(p.voices).kind, VOICE_KINDS, "voices.kind"],
      [item(p.relations).targetType, RELATION_TARGET_TYPES, "relations.targetType"],
      [item(p.relations).direction, RELATION_DIRECTIONS, "relations.direction"],
      [item(p.predecessors).relation, LINEAGE_RELATIONS, "predecessors.relation"]
    ]) {
      assert.deepEqual(sorted(schema.enum), sorted(allowed), name);
    }

    // ... and the same sizes, so nothing passes the tool only to be refused by HedgeHub.
    for (const [actual, expected, name] of [
      [p.analysis.maxLength, SNAPSHOT_LIMITS.analysis, "analysis"],
      [p.versionTitle.maxLength, SNAPSHOT_LIMITS.versionTitle, "versionTitle"],
      [p.versionReason.maxLength, SNAPSHOT_LIMITS.text, "versionReason"],
      [p.outlook.properties.reason.maxLength, SNAPSHOT_LIMITS.text, "outlook.reason"],
      [p.confirmed.maxItems, SNAPSHOT_LIMITS.evidence, "confirmed"],
      [p.unconfirmed.maxItems, SNAPSHOT_LIMITS.evidence, "unconfirmed"],
      [item(p.confirmed).text.maxLength, SNAPSHOT_LIMITS.text, "confirmed.text"],
      [item(p.confirmed).source.maxLength, SNAPSHOT_LIMITS.short, "confirmed.source"],
      [item(p.confirmed).url.maxLength, SNAPSHOT_LIMITS.url, "confirmed.url"],
      [p.voices.maxItems, SNAPSHOT_LIMITS.voices, "voices"],
      [item(p.voices).name.maxLength, SNAPSHOT_LIMITS.short, "voices.name"],
      [p.events.maxItems, SNAPSHOT_LIMITS.events, "events"],
      [item(p.events).label.maxLength, SNAPSHOT_LIMITS.short, "events.label"],
      [p.relations.maxItems, SNAPSHOT_LIMITS.relations, "relations"],
      [item(p.relations).target.maxLength, SNAPSHOT_LIMITS.title, "relations.target"],
      [item(p.relations).reason.maxLength, SNAPSHOT_LIMITS.text, "relations.reason"],
      [item(p.relations).sources.maxItems, SNAPSHOT_LIMITS.relationSources, "relations.sources"],
      [p.predecessors.maxItems, SNAPSHOT_LIMITS.predecessors, "predecessors"],
      [p.referenceName.maxLength, SNAPSHOT_LIMITS.short, "referenceName"],
      [p.keepSeparate.maxItems, SNAPSHOT_LIMITS.keepSeparate, "keepSeparate"],
      [item(p.keepSeparate).title.maxLength, SNAPSHOT_LIMITS.title, "keepSeparate.title"],
      [item(p.keepSeparate).reason.maxLength, SNAPSHOT_LIMITS.text, "keepSeparate.reason"],
      [p.attention.minimum, 0, "attention min"],
      [p.attention.maximum, 100, "attention max"],
      [p.netSentiment.minimum, -100, "netSentiment min"],
      [p.netSentiment.maximum, 100, "netSentiment max"],
      [item(p.relations).strength.minimum, 1, "strength min"],
      [item(p.relations).strength.maximum, 100, "strength max"]
    ]) {
      assert.equal(actual, expected, name);
    }

    // A full submission goes through unchanged, and HedgeHub's own validation accepts it as sent.
    const filed = await call("submit_topic_analysis", FULL);
    assert.equal(filed.result.isError, undefined, filed.result.content?.[0]?.text);
    assert.equal(filed.request.method, "POST");
    assert.equal(filed.request.url, "/api/gpt/market-topics/analysis");
    assert.equal(filed.request.apiKey, "test-key");
    assert.deepEqual(filed.request.body, FULL);
    assert.doesNotThrow(() => sanitizeTopicSnapshotInput(filed.request.body));
    assert.deepEqual(JSON.parse(filed.result.content[0].text), { id: 9, version: 2 });

    // Fields that were left out are not sent as nulls.
    const small = { title: "Social: Robotaxi launch", sourceType: "news", attention: 40, netSentiment: -10, stage: "fading", analysis: "Quiet." };
    assert.deepEqual((await call("submit_topic_analysis", small)).request.body, small);

    // What HedgeHub would refuse is turned away before any request is made.
    for (const bad of [
      { ...small, attention: 140 },
      { ...small, netSentiment: 12.5 },
      { ...small, stage: "peaking" },
      { ...small, sourceType: "forum" },
      { ...small, analysis: "" },
      { ...small, outlook: { attention: "rising" } },
      { ...small, relations: [{ target: "TSLA", targetType: "ticker", direction: "supports", strength: 0, reason: "x" }] },
      { sourceType: "social", attention: 40, netSentiment: 0, stage: "new", analysis: "No title." }
    ]) {
      const rejected = await call("submit_topic_analysis", bad);
      assert.equal(rejected.result.isError, true, JSON.stringify(bad));
      assert.equal(rejected.count, 0, `${JSON.stringify(bad)} must not reach HedgeHub`);
    }

    // HedgeHub's refusal (an unknown topic, say) comes back as an error the AI can read and act on.
    reply = { status: 404, body: { error: 'No topic is titled "Social: nothing". Use an exact title from list_market_topics.' } };
    const missing = await call("submit_topic_analysis", { ...small, title: "Social: nothing" });
    assert.equal(missing.result.isError, true);
    assert.match(missing.result.content[0].text, /No topic is titled "Social: nothing"/);

    // Reading back: the title is required, the limit optional and bounded.
    reply = { status: 200, body: { results: { snapshots: [{ id: 9 }, { id: 8 }] } } };
    assert.deepEqual(sorted(Object.keys(read.properties)), ["limit", "title"]);
    assert.deepEqual(read.required, ["title"]);
    const latest = await call("list_topic_analysis", { title: "Social: Robotaxi & FSD" });
    assert.equal(latest.request.method, "GET");
    const url = new URL(latest.request.url, "http://hedgehub.test");
    assert.equal(url.pathname, "/api/gpt/market-topics/analysis");
    assert.deepEqual(Object.fromEntries(url.searchParams), { title: "Social: Robotaxi & FSD" });
    assert.deepEqual(JSON.parse(latest.result.content[0].text), [{ id: 9 }, { id: 8 }]);
    assert.equal(latest.result.content.length, 1); // nothing to say about duplicates

    // Possible duplicates follow the snapshots as a second note, with what the AI is expected to do about them.
    const duplicate = { title: "News: Robotaxi goes live", referenceName: "Tesla robotaxi launch", score: 0.62, textSimilarity: 0.47, shared: { tickers: ["TSLA"], eventDates: [], links: [] } };
    reply = { status: 200, body: { results: { snapshots: [{ id: 9 }], mergedInto: null, possibleDuplicates: [duplicate] } } };
    const flagged = await call("list_topic_analysis", { title: "Social: Robotaxi launch" });
    assert.deepEqual(JSON.parse(flagged.result.content[0].text), [{ id: 9 }]);
    assert.match(flagged.result.content[1].text, /^POSSIBLE DUPLICATES of "Social: Robotaxi launch"/);
    assert.match(flagged.result.content[1].text, /predecessors with relation "merged"/);
    assert.match(flagged.result.content[1].text, /keepSeparate/);
    assert.deepEqual(JSON.parse(flagged.result.content[1].text.slice(flagged.result.content[1].text.indexOf("{"))), { possibleDuplicates: [duplicate] });

    // A topic that was merged away says where its story went.
    reply = { status: 200, body: { results: { snapshots: [{ id: 4 }], mergedInto: { topicId: 7, title: "Social: Robotaxi launch", decidedAt: "2026-12-10T09:00:00Z", decidedBy: "ai" }, possibleDuplicates: [] } } };
    const merged = await call("list_topic_analysis", { title: "Social: FSD rumours" });
    assert.match(merged.result.content[1].text, /^MERGED: "Social: FSD rumours" was merged into "Social: Robotaxi launch" on 2026-12-10\. Do not file a snapshot for it/);
    const more = await call("list_topic_analysis", { title: "TSLA: 整体展望", limit: 10 });
    assert.deepEqual(Object.fromEntries(new URL(more.request.url, "http://hedgehub.test").searchParams), { title: "TSLA: 整体展望", limit: "10" });
    for (const bad of [{ title: "x", limit: 31 }, { title: "x", limit: 0 }, { limit: 3 }, { title: "" }]) {
      const rejected = await call("list_topic_analysis", bad);
      assert.equal(rejected.result.isError, true, JSON.stringify(bad));
      assert.equal(rejected.count, 0);
    }
  } finally {
    await client.close();
    await server.close();
    hedgehub.closeAllConnections();
    await new Promise((resolve) => hedgehub.close(resolve));
  }
});
