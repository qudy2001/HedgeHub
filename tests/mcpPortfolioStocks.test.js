import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync } from "node:fs";
import { LANE_IDS, LANE_LIMITS } from "../shared/alphaDesk.js";

const sdkDir = new URL("../mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm/", import.meta.url);
const skip = existsSync(sdkDir) ? false : "run npm install in mcp-server/ first";

test("list_portfolio_stocks offers the lanes HedgeHub knows and passes the call through", { skip }, async () => {
  const requests = [];
  const answer = { lane: "social", stocks: [{ symbol: "NVDA", books: ["growth"], side: "long", topics: [] }], rotation: { due: 1, waiting: 0, listSize: 1 } };
  const hedgehub = http.createServer((request, response) => {
    requests.push({ method: request.method, url: request.url, key: request.headers["x-api-key"] });
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ results: answer }));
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
  try {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "list_portfolio_stocks");
    assert.equal(tool.annotations?.readOnlyHint, true); // a read: no approval prompt on every scheduled run
    assert.deepEqual([...tool.inputSchema.properties.lane.enum].sort(), [...LANE_IDS].sort());
    assert.equal(tool.inputSchema.properties.batch.maximum, LANE_LIMITS.maxBatch);
    assert.deepEqual(tool.inputSchema.required ?? [], []);

    const plain = await client.callTool({ name: "list_portfolio_stocks", arguments: {} });
    assert.deepEqual(requests.at(-1), { method: "GET", url: "/api/gpt/portfolio-stocks", key: "test-key" });
    assert.deepEqual(JSON.parse(plain.content[0].text), answer);
    await client.callTool({ name: "list_portfolio_stocks", arguments: { lane: "social", batch: 3 } });
    assert.equal(requests.at(-1).url, "/api/gpt/portfolio-stocks?lane=social&batch=3");
    const bad = await client.callTool({ name: "list_portfolio_stocks", arguments: { lane: "options" } }).catch((error) => ({ isError: true, error }));
    assert.ok(bad.isError);
    assert.equal(requests.length, 2); // the bad lane never reached HedgeHub
  } finally {
    await client.close();
    hedgehub.close();
  }
});
