import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  outcomeEntry,
  expiryClose,
  resolveOutcome,
  outcomeLabels,
  sigmoid,
  crossEntropy,
  brierScore,
  fitLogistic,
  calibrationBins,
} from "../shared/scoreOutcomes.js";
import { createOutcomeLedger } from "../server/builder/outcomeLedger.js";
import { createSnapshotStore } from "../server/builder/snapshotStore.js";

const DAY = 86400000;
const T0 = Date.parse("2026-11-10T15:00:00Z"); // 2026-11-10 in New York
// Long 100 shares at 100 with one 95 put bought for 2.00.
const protectivePut = (extra = {}) => ({
  id: "ABC:protective_put:2026-12-18:95",
  symbol: "ABC",
  template: "protective_put",
  expiry: "2026-12-18",
  spot: 100,
  shares: 100,
  lots: 1,
  fees: 0,
  netDebit: 200,
  capital: 10200,
  legs: [{ type: "put", strike: 95, quantity: 1, price: 2, iv: 0.3, bid: 1.9, ask: 2.1 }],
  overall: 62,
  baseScore: 60,
  parts: { protection: 30, cost: 15, upside: 15, liquidity: 0 },
  ...extra,
});
const bars = (pairs) => pairs.map(([date, close]) => ({ date, close }));

test("an outcome entry keeps the score, its parts and the position, and skips unscored rows", () => {
  const e = outcomeEntry(protectivePut(), { owner: "a", day: "2026-11-10", capturedAt: T0 });
  assert.equal(e.score, 62);
  assert.equal(e.features.baseScore, 60);
  assert.deepEqual(e.features.parts, { protection: 30, cost: 15, upside: 15, liquidity: 0 });
  assert.deepEqual(e.position.legs, [{ type: "put", strike: 95, quantity: 1, price: 2, iv: 0.3 }]);
  assert.equal(e.features.scored, true);
  // Unverified quotes: only a range, kept at its bottom end.
  const ranged = outcomeEntry(protectivePut({ overall: null, adjustedRange: [31, 51] }), { owner: "a", day: "d", capturedAt: 0 });
  assert.equal(ranged.score, 31);
  assert.equal(ranged.features.scored, false);
  assert.deepEqual(ranged.features.scoreRange, [31, 51]);
  assert.equal(outcomeEntry(protectivePut({ overall: null }), { owner: "a", day: "d", capturedAt: 0 }), null);
  assert.equal(outcomeEntry(protectivePut({ spot: 0 }), { owner: "a", day: "d", capturedAt: 0 }), null);
});

test("the expiry close waits for a bar on or after expiry and covers a holiday", () => {
  const b = bars([["2026-12-16", 90], ["2026-12-17", 91]]);
  assert.equal(expiryClose(b, "2026-12-18"), null);
  assert.deepEqual(expiryClose([...b, { date: "2026-12-18", close: 92 }], "2026-12-18"), { date: "2026-12-18", close: 92 });
  // Expiry on a holiday: the close before stands in once a later bar exists.
  assert.deepEqual(expiryClose([...b, { date: "2026-12-21", close: 93 }], "2026-12-18"), { date: "2026-12-17", close: 91 });
  // A gap longer than the slack is not trusted.
  assert.equal(expiryClose(bars([["2026-12-01", 90], ["2026-12-21", 93]]), "2026-12-18"), null);
});

test("a protective put that pays off beats the stock alone; one that expires worthless does not", () => {
  const e = outcomeEntry(protectivePut(), { owner: "a", day: "2026-11-10", capturedAt: T0 });
  const down = resolveOutcome(e, bars([["2026-11-20", 88], ["2026-12-18", 80]]));
  // Stock -2000, put worth 15 - 2 = +1300: P&L -700.
  assert.equal(Math.round(down.pnl), -700);
  assert.equal(Math.round(down.stockPnl), -2000);
  assert.ok(Math.abs(down.lowReturn + 0.2) < 1e-12);
  assert.deepEqual(outcomeLabels(e, down), { profit: 0, beatStock: 1 });
  const up = resolveOutcome(e, bars([["2026-12-18", 110]]));
  assert.equal(Math.round(up.pnl), 800);
  assert.deepEqual(outcomeLabels(e, up), { profit: 1, beatStock: 0 });
  assert.equal(resolveOutcome(e, bars([["2026-12-17", 80]])), null);
  // A stock-only row has nothing to compare with itself.
  const stock = outcomeEntry(protectivePut({ legs: [], template: "stock" }), { owner: "a", day: "2026-11-10", capturedAt: T0 });
  assert.equal(outcomeLabels(stock, resolveOutcome(stock, bars([["2026-12-18", 110]]))).beatStock, null);
});

test("sigmoid, cross-entropy and Brier score give their textbook values", () => {
  assert.equal(sigmoid(0), 0.5);
  assert.ok(Math.abs(sigmoid(2) + sigmoid(-2) - 1) < 1e-15);
  assert.ok(sigmoid(-800) >= 0 && sigmoid(800) <= 1);
  assert.ok(Math.abs(crossEntropy([0.5, 0.5], [1, 0]) - Math.log(2)) < 1e-12);
  assert.ok(Math.abs(crossEntropy([0.9], [1]) + Math.log(0.9)) < 1e-12);
  // A sure miss is large but finite.
  assert.ok(Number.isFinite(crossEntropy([0], [1])));
  assert.equal(crossEntropy([], []), null);
  assert.ok(Math.abs(brierScore([0.8, 0.3], [1, 0]) - (0.04 + 0.09) / 2) < 1e-12);
});

test("the logistic fit recovers a known score-to-probability curve and beats the base rate", () => {
  // Deterministic sample: at each score the share of yes answers follows σ(0.08·(score − 50)).
  const xs = [],
    ys = [];
  for (let s = 10; s <= 90; s += 5) {
    const p = sigmoid(0.08 * (s - 50)),
      yes = Math.round(p * 200);
    for (let i = 0; i < 200; i += 1) {
      xs.push(s);
      ys.push(i < yes ? 1 : 0);
    }
  }
  const fit = fitLogistic(xs, ys);
  assert.ok(Math.abs(fit.slope - 0.08) < 0.003, `slope ${fit.slope}`);
  assert.ok(Math.abs(fit.intercept + 4) < 0.15, `intercept ${fit.intercept}`);
  assert.ok(Math.abs(fit.predict(50) - 0.5) < 0.02);
  assert.ok(fit.crossEntropy < fit.baseCrossEntropy);
  // Perfectly separated classes still give a finite fit.
  const sep = fitLogistic([1, 2, 3, 7, 8, 9], [0, 0, 0, 1, 1, 1]);
  assert.ok(Number.isFinite(sep.slope) && sep.slope > 0);
  assert.equal(fitLogistic([1], [1]), null);
});

test("calibration bins count each score band and its yes rate", () => {
  const bins = calibrationBins([
    { score: 12, label: 1 },
    { score: 18, label: 0 },
    { score: 100, label: 1 },
    { score: 55, label: null },
  ]);
  assert.deepEqual(
    bins.map((b) => [b.from, b.count, b.yes, b.rate]),
    [
      [10, 2, 1, 0.5],
      [90, 1, 1, 1],
    ],
  );
});

test("the ledger keeps the first scan of a day per row, resolves after expiry and summarises", () => {
  let at = T0;
  const ledger = createOutcomeLedger(":memory:", { now: () => at });
  assert.equal(ledger.record("a", [protectivePut(), protectivePut({ id: "ABC:stock", template: "stock", legs: [], overall: 50 })]), 2);
  at += 3600000;
  assert.equal(ledger.record("a", [protectivePut({ overall: 99 })]), 0);
  assert.equal(ledger.entries("a")[0].score, 62);
  at += DAY;
  assert.equal(ledger.record("a", [protectivePut({ overall: 70 })]), 1);
  assert.deepEqual(ledger.dueSymbols(), []);
  let s = ledger.summary("a");
  assert.equal(s.recorded, 3);
  assert.equal(s.resolved, 0);
  assert.equal(s.nextExpiry, "2026-12-18");
  at = Date.parse("2026-12-21T15:00:00Z");
  assert.deepEqual(ledger.dueSymbols(), ["ABC"]);
  // No bar for the expiry yet: nothing resolves.
  assert.equal(ledger.resolve("ABC", bars([["2026-12-17", 80]])), 0);
  assert.equal(ledger.resolve("ABC", bars([["2026-12-17", 80], ["2026-12-18", 80]])), 3);
  s = ledger.summary("a");
  assert.equal(s.resolved, 3);
  assert.equal(s.due, 0);
  assert.equal(s.hedgeRows, 2);
  assert.equal(s.rangeOnly, 0);
  // The stock-only row is recorded and resolved but not fitted.
  assert.equal(s.labels.beatStock.count, 2);
  assert.equal(s.labels.profit.count, 2);
  assert.equal(s.labels.profit.fit, null); // too few for a fit
  assert.equal(ledger.summary("b").recorded, 0);
});

test("the ledger backfills the scored rows of kept snapshots once", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-outcomes-"));
  try {
    const file = path.join(dir, "snap.db");
    let at = T0;
    const snaps = createSnapshotStore(file, { now: () => at });
    snaps.saveScan("a", "ABC", { rows: [protectivePut(), protectivePut({ id: "x", overall: null })] });
    at += DAY;
    snaps.saveScan("a", "ABC", { rows: [protectivePut()] });
    const ledger = createOutcomeLedger(":memory:", { now: () => at });
    assert.deepEqual(ledger.backfill(file), { snapshots: 2, added: 2 });
    assert.equal(ledger.backfill(file), null);
    assert.deepEqual(ledger.backfill(file, { force: true }), { snapshots: 2, added: 0 });
    assert.deepEqual(
      ledger.entries("a").map((e) => e.day),
      ["2026-11-10", "2026-11-11"],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
