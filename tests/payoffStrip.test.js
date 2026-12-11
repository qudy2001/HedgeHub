import test from "node:test";
import assert from "node:assert/strict";
import { payoffStrip, pnlColor } from "../shared/payoffStrip.js";

const collar = {
  legs: [
    { kind: "stock", action: "LONG", quantity: 100, entryPrice: 78 },
    { kind: "option", action: "LONG", optionType: "put", strike: 67.5, expiry: "2027-01-15", quantity: 1, entryPrice: 1.2 },
    { kind: "option", action: "SHORT", optionType: "call", strike: 75, expiry: "2027-01-15", quantity: 1, entryPrice: 4.3 },
  ],
};

test("a collar is flat below the put and above the call at expiry", () => {
  const s = payoffStrip(collar, 70, { asOf: "2026-12-11" });
  assert.equal(s.horizon, "2027-01-15");
  assert.ok(s.lo < 67.5 * 0.96 && s.hi > 75);
  // Net entry 78 + 1.2 - 4.3 = 74.9: floor (67.5 - 74.9) * 100, cap (75 - 74.9) * 100.
  assert.ok(Math.abs(s.curve[0].pnl - -740) < 1e-6);
  assert.ok(Math.abs(s.curve.at(-1).pnl - 10) < 1e-6);
  assert.equal(s.breakevens.length, 1);
  assert.ok(Math.abs(s.breakevens[0] - 74.9) < 0.05);
  assert.ok(Math.abs(s.pnlAtSpot - (70 - 74.9) * 100) < 1e-6);
});

test("a short put keeps its premium above the strike and skips closed, expired and Polymarket legs", () => {
  const order = {
    legs: [
      { kind: "option", action: "SHORT", optionType: "put", strike: 50, expiry: "2027-01-15", quantity: 1, entryPrice: 2.89 },
      { kind: "option", action: "LONG", optionType: "call", strike: 60, expiry: "2026-04-17", quantity: 1, entryPrice: 1 },
      { kind: "stock", action: "LONG", quantity: 10, entryPrice: 50, status: "closed" },
      { kind: "binary", action: "LONG", quantity: 10, entryPrice: 0.4 },
    ],
  };
  const s = payoffStrip(order, 52, { asOf: "2026-12-11" });
  assert.equal(s.binaryLegs, 1);
  assert.ok(Math.abs(s.curve.at(-1).pnl - 289) < 1e-6);
  assert.ok(s.curve[0].pnl < 0);
  assert.ok(Math.abs(s.breakevens[0] - 47.11) < 0.05);
});

test("later expiries are valued by Black-Scholes at the first expiry; nothing to draw gives null", () => {
  const calendar = {
    legs: [
      { kind: "option", action: "SHORT", optionType: "call", strike: 100, expiry: "2027-01-15", quantity: 1, entryPrice: 2 },
      { kind: "option", action: "LONG", optionType: "call", strike: 100, expiry: "2027-03-19", quantity: 1, entryPrice: 4, impliedVolatility: 0.3 },
    ],
  };
  const s = payoffStrip(calendar, 100, { asOf: "2026-12-11" });
  assert.equal(s.horizon, "2027-01-15");
  const atStrike = s.curve.reduce((a, b) => (Math.abs(b.price - 100) < Math.abs(a.price - 100) ? b : a));
  assert.ok(atStrike.pnl > s.curve[0].pnl && atStrike.pnl > s.curve.at(-1).pnl, "a calendar peaks near the strike");
  assert.equal(payoffStrip({ legs: [] }, 100), null);
  assert.equal(payoffStrip(calendar, 0), null);
  // The payoff heatmap's palette, blended: yellow at a tiny loss, red at the largest; pale to full green for gains.
  assert.equal(pnlColor(-0.01, 10), "rgb(250, 204, 21)");
  assert.equal(pnlColor(-5.5, 10), "rgb(239, 68, 68)");
  assert.equal(pnlColor(-3, 10), "rgb(251, 146, 60)");
  assert.equal(pnlColor(0, 10, "light"), "rgb(134, 239, 172)");
  assert.equal(pnlColor(0, 10, "dark"), "rgb(134, 239, 172)");
  assert.equal(pnlColor(10, 10), "rgb(22, 163, 74)");
  assert.ok(Math.abs(s.maxAbs - Math.max(...s.curve.map((p) => Math.abs(p.pnl)))) < 1e-9);
});
