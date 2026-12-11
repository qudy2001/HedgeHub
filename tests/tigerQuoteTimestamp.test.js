import test from "node:test";
import assert from "node:assert/strict";

process.env.TIGER_BRIDGE_TOKEN = "test";
const fresh = (tag) => import(`../server/providers/tiger.js?${tag}`);

const row = (strike) => ({
  identifier: `AAPL  261016C00${strike}000`,
  put_call: "CALL",
  strike,
  multiplier: 100,
  bid_price: 4.25,
  ask_price: 4.35,
  open_interest: 10,
  volume: 5,
});

function mockBridge(tradingStatus, calls = []) {
  const fetchedAt = new Date().toISOString();
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    calls.push(path);
    const respond = (status, body) => ({
      ok: status < 400,
      status,
      json: async () => ({ ...body, fetchedAt }),
    });
    if (path === "/session")
      return respond(200, { data: [{ market: "US", trading_status: tradingStatus }] });
    if (path === "/options/chain") return respond(200, { data: [row(340), row(345)] });
    if (path === "/options/depth")
      return respond(403, { error: "Tiger permission denied (4000) for option depth" });
    throw new Error(`unexpected ${path}`);
  };
}

test("Tiger L1 quotes are stamped with fetch time while the US market is trading", async () => {
  mockBridge("TRADING");
  const { tigerOptionChain } = await fresh("open");
  const r = await tigerOptionChain({
    symbol: "AAPL", expiration: "2026-10-16", currentSpot: 340, limit: 0,
  });
  assert.equal(r.contracts.length, 2);
  for (const c of r.contracts) {
    assert.ok(c.quoteTimestamp);
    assert.equal(c.quoteTimestampSource, "fetch-time");
  }
  assert.equal(r.warnings.filter((w) => w.startsWith("Tiger L1 quotes")).length, 1);
});

test("no quote timestamp is invented when the US market is closed", async () => {
  mockBridge("POST_HOUR_TRADING");
  const { tigerOptionChain } = await fresh("closed");
  const r = await tigerOptionChain({
    symbol: "MSFT", expiration: "2026-10-16", currentSpot: 340, limit: 0,
  });
  for (const c of r.contracts) assert.equal(c.quoteTimestamp, null);
});

test("option depth is not requested unless TIGER_OPTION_DEPTH=true", async () => {
  const calls = [];
  mockBridge("TRADING", calls);
  const { tigerOptionChain } = await fresh("depth-off");
  const r = await tigerOptionChain({
    symbol: "NVDA", expiration: "2026-10-16", currentSpot: 340, limit: 0,
  });
  assert.ok(!calls.includes("/options/depth"));
  assert.ok(!r.warnings.some((w) => /depth/i.test(w)));

  process.env.TIGER_OPTION_DEPTH = "true";
  try {
    const on = await fresh("depth-on");
    const calls2 = [];
    mockBridge("TRADING", calls2);
    const r2 = await on.tigerOptionChain({
      symbol: "AMD", expiration: "2026-10-16", currentSpot: 340, limit: 0,
    });
    assert.ok(calls2.includes("/options/depth"));
    assert.ok(r2.warnings.some((w) => /depth/i.test(w)));
  } finally {
    delete process.env.TIGER_OPTION_DEPTH;
  }
});

test("a chain with daily expiries and $1 strikes still reaches the resolution date and the far thresholds", async () => {
  const { tigerOptionChain, pickChainRows } = await fresh("targets");
  const ladder = Array.from({ length: 141 }, (_, i) => ({ strike: 650 + i }));
  // Without thresholds: the 30 strikes nearest the stock price, as before.
  const plain = pickChainRows(ladder, 725).map((c) => c.strike);
  assert.equal(plain.length, 30);
  assert.ok(Math.min(...plain) >= 710 && Math.max(...plain) <= 740);
  // With thresholds: each one keeps its nearest strike and both neighbours.
  const picked = pickChainRows(ladder, 725, [650, 690, 780]).map((c) => c.strike).sort((a, b) => a - b);
  for (const strike of [650, 651, 689, 690, 691, 779, 780, 781, 725]) assert.ok(picked.includes(strike), `${strike}`);
  assert.ok(picked.length <= 20);

  const days = ["10", "11", "14", "15", "16", "17", "18", "21", "22", "23", "24", "31"].map((d) => `2026-12-${d}`);
  const loaded = [];
  const fetchedAt = new Date().toISOString();
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const respond = (body) => ({ ok: true, status: 200, json: async () => ({ ...body, fetchedAt }) });
    if (u.pathname === "/session") return respond({ data: [{ market: "US", trading_status: "CLOSED" }] });
    if (u.pathname === "/options/expirations") return respond({ data: days.map((date) => ({ date })) });
    if (u.pathname === "/options/chain") {
      loaded.push(u.searchParams.get("expiry"));
      return respond({ data: [row(340)] });
    }
    return { ok: false, status: 403, json: async () => ({ error: "permission denied" }) };
  };
  await tigerOptionChain({
    symbol: "SPY", expirationFrom: "2026-12-10", expirationTo: "2027-01-05", currentSpot: 340, limit: 0, expiryNear: "2027-01-01",
  });
  assert.deepEqual(loaded, days.slice(-8));
});
