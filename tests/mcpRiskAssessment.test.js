import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync } from "node:fs";
import {
  RISK_PLATFORMS,
  RISK_LANGUAGES,
  RISK_CONVICTIONS,
  EVENT_KINDS,
  EVENT_DIRECTIONS,
  EVENT_SIZES,
  RISK_LIMITS,
  sanitizeRiskInput,
} from "../shared/riskAssessment.js";

const sdkDir = new URL("../mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm/", import.meta.url);
const skip = existsSync(sdkDir) ? false : "run npm install in mcp-server/ first";
const today = new Date().toISOString().slice(0, 10);
const soon = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);

const FULL = {
  platform: "claude",
  language: "en",
  assessments: [
    {
      symbol: "TSLA",
      tailRisk: 4,
      conviction: "medium",
      reason: "Delivery numbers due before expiry after two misses.",
      events: [
        {
          date: soon,
          kind: "company",
          title: "Q4 deliveries",
          direction: "bearish",
          size: "medium",
          conviction: "medium",
          reason: "Consensus looks high.",
          sources: [{ url: "https://example.com/deliveries", title: "Deliveries preview" }],
        },
      ],
      sources: [{ url: "https://example.com/risk" }],
    },
  ],
};

test("list_risk_assessments and submit_risk_assessment match what HedgeHub accepts and pass the call through", { skip }, async () => {
  const requests = [];
  let reply = { status: 200, body: { results: { watchlist: ["TSLA"], recent: [] } } };
  const hedgehub = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      requests.push({ method: request.method, url: request.url, body: raw ? JSON.parse(raw) : null });
      response.statusCode = reply.status;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(reply.body));
    });
  });
  await new Promise((resolve) => hedgehub.listen(0, "127.0.0.1", resolve));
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
    const result = await client.callTool({ name, arguments: args }).catch((error) => ({ isError: true, content: [{ type: "text", text: String(error.message) }] }));
    return { result, count: requests.length, request: requests[0] };
  };
  const sorted = (values) => [...values].sort();

  try {
    const { tools } = await client.listTools();
    const read = tools.find((tool) => tool.name === "list_risk_assessments");
    const submit = tools.find((tool) => tool.name === "submit_risk_assessment");
    assert.equal(read.annotations?.readOnlyHint, true);
    assert.notEqual(submit.annotations?.readOnlyHint, true);
    const p = submit.inputSchema.properties;
    const a = p.assessments.items.properties;
    const e = a.events.items.properties;
    for (const [schema, allowed, name] of [
      [p.platform, RISK_PLATFORMS, "platform"],
      [p.language, RISK_LANGUAGES, "language"],
      [a.conviction, RISK_CONVICTIONS, "conviction"],
      [e.kind, EVENT_KINDS, "kind"],
      [e.direction, EVENT_DIRECTIONS, "direction"],
      [e.size, EVENT_SIZES, "size"],
      [e.conviction, RISK_CONVICTIONS, "event conviction"],
    ])
      assert.deepEqual(sorted(schema.enum), sorted(allowed), name);
    for (const [value, limit, name] of [
      [p.assessments.maxItems, RISK_LIMITS.assessments, "assessments"],
      [a.reason.maxLength, RISK_LIMITS.reason, "reason"],
      [a.events.maxItems, RISK_LIMITS.events, "events"],
      [e.title.maxLength, RISK_LIMITS.title, "title"],
      [e.reason.maxLength, RISK_LIMITS.eventReason, "event reason"],
      [e.sources.maxItems, RISK_LIMITS.sources, "sources"],
      [a.tailRisk.minimum, 1, "grade from"],
      [a.tailRisk.maximum, 5, "grade to"],
    ])
      assert.equal(value, limit, name);
    assert.doesNotThrow(() => sanitizeRiskInput(FULL, { today }));

    const listed = await call("list_risk_assessments", { symbols: "TSLA,NVDA" });
    assert.deepEqual([listed.request.method, listed.request.url], ["GET", "/api/gpt/risk-assessments?symbols=TSLA%2CNVDA"]);
    const turn = await call("list_risk_assessments", { platform: "grok", batch: 3 });
    assert.equal(turn.request.url, "/api/gpt/risk-assessments?platform=grok&batch=3");
    assert.equal((await call("list_risk_assessments", { batch: 50 })).count, 0, "a batch over 20 never reaches HedgeHub");
    assert.deepEqual(JSON.parse(listed.result.content[0].text), reply.body.results);

    reply = { status: 201, body: { results: { platform: "claude", stored: [{ id: 4, symbol: "TSLA", tolerancePointsNow: -5 }] } } };
    const filed = await call("submit_risk_assessment", FULL);
    assert.deepEqual([filed.request.method, filed.request.url], ["POST", "/api/gpt/risk-assessments"]);
    assert.deepEqual(filed.request.body, FULL);
    assert.deepEqual(JSON.parse(filed.result.content[0].text), reply.body.results);

    for (const [name, broken] of [
      ["a grade out of range", { ...FULL, assessments: [{ ...FULL.assessments[0], tailRisk: 7 }] }],
      ["an event without a source", { ...FULL, assessments: [{ ...FULL.assessments[0], events: [{ ...FULL.assessments[0].events[0], sources: [] }] }] }],
      ["an unknown direction", { ...FULL, assessments: [{ ...FULL.assessments[0], events: [{ ...FULL.assessments[0].events[0], direction: "up" }] }] }],
      ["no assessments", { ...FULL, assessments: [] }],
    ]) {
      const refused = await call("submit_risk_assessment", broken);
      assert.equal(refused.count, 0, name);
      assert.equal(refused.result.isError, true, name);
    }

    reply = { status: 400, body: { error: "assessments[0].events[0].date 2025-01-01 is outside 2026-12-11 .. 2027-04-13" } };
    const refused = await call("submit_risk_assessment", FULL);
    assert.equal(refused.result.isError, true);
    assert.match(refused.result.content[0].text, /is outside/);
  } finally {
    await client.close();
    await new Promise((resolve) => hedgehub.close(resolve));
  }
});
