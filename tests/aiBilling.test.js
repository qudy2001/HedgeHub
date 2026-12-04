import test from "node:test";
import assert from "node:assert/strict";
import { billingRows, createAgentService } from "../server/builder/agents.js";
import { describeAiBilling } from "../src/builder/aiBilling.js";

// The shape TradingAgents' GET /api/billing/summary returns.
const summary = {
  providers: [
    { provider: "openai", provider_label: "OpenAI", label: "Current month spend", status: "unavailable", amount: null, currency: null, source: "openai_admin_key", detail: "OpenAI admin key not configured." },
    { provider: "deepseek", provider_label: "DeepSeek", label: "Remaining credit", status: "ok", amount: 55.15, currency: "CNY", updated_at: "2026-12-04T09:40:19Z", source: "deepseek.user.balance" },
    { provider: "google", provider_label: "Gemini", label: "Current month billing", status: "ok", amount: 3.2, currency: "usd", source: "gcp.bigquery.billing_export" },
  ],
};

test("billing rows keep only providers with a key and tell credit from spend", () => {
  assert.deepEqual(billingRows(summary), [
    { provider: "deepseek", label: "DeepSeek", kind: "credit", status: "ok", amount: 55.15, currency: "CNY", updatedAt: "2026-12-04T09:40:19Z" },
    { provider: "google", label: "Gemini", kind: "spend", status: "ok", amount: 3.2, currency: "USD", updatedAt: null },
  ]);
  assert.deepEqual(billingRows(null), []);
  assert.deepEqual(billingRows({ providers: [null, {}] }), []);
});

test("a failed provider lookup keeps its row but not the upstream error text", () => {
  const rows = billingRows({
    providers: [{ provider: "deepseek", provider_label: "DeepSeek", label: "Remaining credit", status: "error", amount: null, currency: null, source: "deepseek.user.balance", detail: "DeepSeek balance request failed: 401 sk-secret" }],
  });
  assert.deepEqual(rows, [{ provider: "deepseek", label: "DeepSeek", kind: "credit", status: "error", amount: null, currency: null, updatedAt: null }]);
  assert.doesNotMatch(JSON.stringify(rows), /secret|failed/);
});

test("sidebar text: credit left, month spend, used-up credit and failed lookups", () => {
  const rows = describeAiBilling(
    [
      ...billingRows(summary),
      { provider: "xai", label: "xAI", kind: "credit", status: "ok", amount: 0, currency: "USD" },
      { provider: "openai", label: "OpenAI", kind: "spend", status: "error", amount: null, currency: null },
    ],
    "en-GB",
  );
  assert.deepEqual(rows.map((r) => [r.label, r.status, r.text]), [
    ["DeepSeek", "active", "¥55.15 credit left"],
    ["Gemini", "active", "$3.20 spent this month"],
    ["xAI", "expired", "$0.00 credit left"],
    ["OpenAI", "error", "Could not read spend"],
  ]);
  assert.equal(rows[0].currency, "CNY");
  assert.deepEqual(describeAiBilling(undefined), []);
});

test("the agent service reads billing from TradingAgents only when it is configured", async () => {
  const realFetch = globalThis.fetch,
    realUrl = process.env.TRADINGAGENTS_URL,
    calls = [];
  const agents = createAgentService({});
  try {
    delete process.env.TRADINGAGENTS_URL;
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return { ok: true, json: async () => summary };
    };
    assert.deepEqual(await agents.billing(), { configured: false, providers: [] });
    assert.equal(calls.length, 0);
    process.env.TRADINGAGENTS_URL = "http://agents.test/";
    const result = await agents.billing();
    assert.deepEqual(calls, ["http://agents.test/api/billing/summary"]);
    assert.equal(result.configured, true);
    assert.deepEqual(result.providers.map((p) => p.provider), ["deepseek", "google"]);
    // A dropped connection is retried once; an HTTP error is not.
    let failures = 1;
    calls.length = 0;
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (failures-- > 0) throw new TypeError("fetch failed");
      return { ok: true, json: async () => summary };
    };
    assert.equal((await agents.billing()).providers.length, 2);
    assert.equal(calls.length, 2);
    calls.length = 0;
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return { ok: false, status: 502 };
    };
    await assert.rejects(agents.billing(), /HTTP 502/);
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = realFetch;
    if (realUrl == null) delete process.env.TRADINGAGENTS_URL;
    else process.env.TRADINGAGENTS_URL = realUrl;
  }
});
