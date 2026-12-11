import test from "node:test";
import assert from "node:assert/strict";
import { paperOrderFromRow } from "../shared/paperFromRow.js";
import { sanitizePaperOrderPayload } from "../server/paperTrading.js";
import { paperHoldings } from "../server/builder/portfolioRisk.js";
import { rowExposure } from "../shared/quantStats.js";

const collar = {
  symbol: "AAPL",
  name: "Collar",
  template: "collar",
  spot: 200,
  shares: 100,
  expiry: "2027-01-15",
  iv: 0.3,
  maxLoss: -900,
  maxProfit: 600,
  legs: [
    { type: "put", strike: 190, quantity: 1, price: 4.2, iv: 0.31, contract: "AAPL270115P00190000" },
    { type: "call", strike: 210, quantity: -1, price: 3.1, iv: 0.28, contract: "MODEL:AAPL:210:call" },
  ],
};

test("a Builder collar becomes a valid paper order with a stock leg and two option legs", () => {
  const order = sanitizePaperOrderPayload(paperOrderFromRow(collar, { today: "2026-12-11" }));
  assert.equal(order.status, "open");
  assert.equal(order.marketContext.proxySymbol, "AAPL");
  assert.deepEqual(
    order.legs.map((l) => [l.kind, l.action, l.quantity, l.optionType, l.strike]),
    [
      ["stock", "LONG", 100, null, null],
      ["option", "LONG", 1, "put", 190],
      ["option", "SHORT", 1, "call", 210],
    ],
  );
  // A modelled contract keeps no contract symbol.
  assert.equal(order.legs[2].contractSymbol, "");
  assert.equal(order.legs[1].contractSymbol, "AAPL270115P00190000");
});

test("the paper order counts the same shares as the Builder row it came from", () => {
  const order = sanitizePaperOrderPayload(paperOrderFromRow(collar, { today: "2026-12-11" }));
  const [h] = paperHoldings([{ id: 1, position: order }], () => 200, "2026-12-11");
  const row = rowExposure({ ...collar, asOf: "2026-12-11" });
  assert.equal(h.symbol, "AAPL");
  // Both use Black-Scholes delta; the paper side uses the order's IV per leg, so allow a small gap.
  assert.ok(Math.abs(h.deltaShares - row.deltaShares) < 2, `${h.deltaShares} vs ${row.deltaShares}`);
});

test("open paper orders: closed orders and legs are skipped, expired options are flagged, Polymarket legs counted", () => {
  const position = {
    status: "open",
    marketContext: { proxySymbol: "SPY", impliedVolatility: 0.2 },
    legs: [
      { kind: "stock", action: "LONG", quantity: 10, status: "open" },
      { kind: "option", action: "LONG", quantity: 1, optionType: "put", strike: 700, expiry: "2026-04-30", status: "open" },
      { kind: "option", action: "LONG", quantity: 1, optionType: "call", strike: 700, expiry: "2027-06-18", status: "closed" },
      { kind: "binary", action: "LONG", quantity: 100, outcome: "YES", status: "open" },
    ],
  };
  const holdings = paperHoldings(
    [{ id: 7, position }, { id: 8, position: { ...position, status: "closed" } }],
    () => 600,
    "2026-12-11",
  );
  assert.equal(holdings.length, 1);
  assert.equal(holdings[0].deltaShares, 10);
  assert.equal(holdings[0].dollars, 6000);
  assert.equal(holdings[0].expiredLegs, 1);
  assert.equal(holdings[0].binaryLegs, 1);
});

test("a row with nothing to trade is refused", () => {
  assert.throws(() => paperOrderFromRow({ symbol: "AAPL", spot: 200, shares: 0, legs: [] }), /no legs/);
  assert.throws(() => paperOrderFromRow({ symbol: "AAPL", shares: 100, legs: [] }), /no symbol or price/);
});
