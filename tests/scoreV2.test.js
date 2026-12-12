import test from "node:test";
import assert from "node:assert/strict";
import { buildCandidates, applyCatalysts, reversePosition, DEFAULT_STRATEGY } from "../shared/builderEngine.js";
import {
  SCORE_VERSION,
  TOLERANCE,
  CLOSING_LIQUIDITY_CAP,
  scoreRows,
  withTolerance,
  suggestTolerance,
  signalPoints,
  rowReasons,
  regularSession,
  isV2,
} from "../shared/scoreV2.js";
import { NO_SIGNAL_TEXT } from "../shared/signalView.js";

const SESSION = "2026-12-11T19:00:00.000Z"; // Friday 14:00 in New York
const CLOSED = "2026-12-12T15:00:00.000Z"; // Saturday
const EXPIRY = "2027-01-15";
// A repeatable price history ending at `spot`, with daily moves of about `vol`.
function history(spot, vol, count = 900) {
  let seed = 11,
    price = 1;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const closes = Array.from({ length: count }, () => {
    const normal = Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next());
    price *= Math.exp(vol * normal);
    return price;
  });
  const day0 = Date.parse("2023-06-01");
  return closes.map((c, i) => ({ date: new Date(day0 + i * 86400000).toISOString().slice(0, 10), open: (c / price) * spot, high: (c / price) * spot, low: (c / price) * spot, close: (c / price) * spot, volume: 1e6 }));
}
function snapshot({ spot = 100, dailyVol = 0.02, iv = 0.35, asOf = SESSION, live = true, spread = 0.04 } = {}) {
  const chain = [];
  for (const optionType of ["put", "call"])
    for (let strike = 80; strike <= 120; strike += 5) {
      const mid = Math.max(0.4, optionType === "put" ? 3 - (spot - strike) * 0.25 : 3 - (strike - spot) * 0.25);
      chain.push({
        contractSymbol: `ABC${optionType}${strike}`,
        expiration: EXPIRY,
        optionType,
        strike,
        impliedVolatility: iv,
        bid: mid * (1 - spread / 2),
        ask: mid * (1 + spread / 2),
        hasRealBidAsk: true,
        isLive: live,
        quoteTimestamp: live ? asOf : null,
        openInterest: 1000,
        volume: 200,
      });
    }
  return { symbol: "ABC", spot, asOf, bars: history(spot, dailyVol), chain, source: "test" };
}
const strategy = { ...DEFAULT_STRATEGY, symbols: ["ABC"], dte: 35 };
const scan = (snap, options = {}) => scoreRows(buildCandidates(snap, strategy), { snapshot: snap, ...options });
const byTemplate = (rows, template) => rows.find((r) => r.template === template);
const rated = (row, items = []) => applyCatalysts({ ...row, riskAdjustment: { total: 0 } }, items, true, row.asOf);

test("a scan row gets loss numbers and a v2 score, and keeps its v1 score", () => {
  const rows = scan(snapshot());
  assert.equal(rows.length, 7);
  for (const row of rows) {
    assert.equal(row.version, SCORE_VERSION);
    assert.ok(isV2(row));
    assert.equal(row.v1.version, "studio-v1");
    assert.ok(row.loss.extremeCase <= row.loss.badCase);
    assert.ok(row.loss.tailAverage <= row.loss.badCase + 1e-9);
    assert.ok(row.loss.badCase >= row.maxLoss - 1e-6); // never worse than the theoretical max loss
    assert.equal(row.loss.basis.shape, "history");
    assert.equal(row.quoteBasis, row.legs.length ? "live" : "none");
  }
  const stock = byTemplate(rows, "stock"),
    put = byTemplate(rows, "protective_put"),
    spread = byTemplate(rows, "put_credit");
  // Holding the shares alone keeps the whole expected upside; its max loss (the stock at 0) was never reached.
  assert.equal(stock.parts.upside, 20);
  assert.equal(stock.loss.chanceOfMaxLoss, 0);
  // A capped structure reaches its max loss often, and its bad case is that max loss.
  assert.ok(put.loss.chanceOfMaxLoss > 0.1);
  assert.ok(Math.abs(put.loss.badCase - put.maxLoss) < 1e-6);
  assert.ok(put.parts.protection > stock.parts.protection);
  assert.ok(spread.parts.upside < 5);
});

test("the same structure scores better on a calm stock than on a wild one (v1 could not tell them apart)", () => {
  const calm = byTemplate(scan(snapshot({ dailyVol: 0.008, iv: 0.14 })), "cash_put"),
    wild = byTemplate(scan(snapshot({ dailyVol: 0.05, iv: 0.8 })), "cash_put");
  assert.ok(Math.abs(calm.v1.parts.protection - wild.v1.parts.protection) < 1e-9);
  assert.ok(calm.parts.protection > wild.parts.protection + 10);
  assert.ok(Math.abs(calm.loss.badCase) < Math.abs(wild.loss.badCase));
  assert.equal(calm.maxLoss, wild.maxLoss); // the theoretical figure is the same for both
});

test("tail tolerance: suggested from measured risk, adjustable, and only Protection moves", () => {
  assert.deepEqual(suggestTolerance(), { pct: TOLERANCE.default, notes: [], rulesOnly: TOLERANCE.default, ai: null });
  const tight = suggestTolerance({ lean: -0.4, earningsBeforeExpiry: true, shapeKind: "down" });
  assert.equal(tight.pct, 10);
  assert.deepEqual(tight.notes.map((n) => n.points), [-5, -5, -10]);
  assert.equal(suggestTolerance({ lean: -0.11 }).pct, 27);
  assert.equal(suggestTolerance({ lean: 0.9, shapeKind: "fat" }).pct, 27); // a bullish lean does not loosen it
  assert.equal(suggestTolerance({ lean: -1, earningsBeforeExpiry: true, shapeKind: "down" }).pct, TOLERANCE.floor);

  const snap = snapshot();
  const base = byTemplate(scan(snap), "cash_put");
  assert.deepEqual(base.tolerance, { pct: 30, suggested: 30, custom: false, notes: [], rulesOnly: 30, ai: null });
  const own = byTemplate(scan(snap, { tolerancePct: 12 }), "cash_put");
  assert.equal(own.tolerance.pct, 12);
  assert.equal(own.tolerance.custom, true);
  assert.ok(own.parts.protection < base.parts.protection);
  assert.equal(own.parts.cost, base.parts.cost);
  assert.equal(own.parts.upside, base.parts.upside);
  // The browser can rescore without a new scan, and back to the suggestion.
  const moved = withTolerance(base, 12);
  assert.ok(Math.abs(moved.parts.protection - own.parts.protection) < 1e-9);
  assert.equal(moved.baseScore, own.baseScore);
  assert.equal(withTolerance(moved, null).parts.protection, base.parts.protection);
  assert.equal(withTolerance(base, 999).tolerance.pct, TOLERANCE.max);
  // Earnings before expiry tighten the suggestion for that row.
  assert.equal(byTemplate(scan(snap, { nextEarnings: "2027-01-10" }), "collar").tolerance.suggested, 25);
  assert.equal(byTemplate(scan(snap, { nextEarnings: "2027-02-10" }), "collar").tolerance.suggested, 30);
});

test("signals move each row by its share exposure, up to 30 points, and nothing without a signal", () => {
  const snap = snapshot();
  const quiet = scan(snap);
  for (const row of quiet) {
    assert.equal(row.signals.points, 0);
    assert.equal(row.signals.reason, NO_SIGNAL_TEXT);
    assert.equal(rated(row).overall, row.baseScore);
  }
  const bearish = scan(snap, { signal: { lean: -0.5, direction: "Strong bearish", confidence: 0.7, strongest: { text: "Capital flow: net selling." } } });
  const stock = byTemplate(bearish, "stock"),
    collar = byTemplate(bearish, "collar"),
    debit = byTemplate(bearish, "put_debit");
  assert.equal(stock.signals.points, -18); // 36 × −0.5 × 1
  assert.ok(collar.signals.points < 0 && collar.signals.points > stock.signals.points); // less exposed, marked down less
  assert.ok(debit.signals.points > 0); // a structure that gains when the stock falls is marked up
  assert.equal(stock.signals.reason, "Capital flow: net selling.");
  assert.equal(rated(stock).overall, Math.max(0, stock.baseScore - 18));
  // The loss numbers do not depend on the signal.
  assert.deepEqual(stock.loss, byTemplate(quiet, "stock").loss);
  assert.equal(signalPoints(1, { delta: 100, lots: 1 }), 30);
  assert.equal(signalPoints(-1, { delta: 500, lots: 1 }), -30);
  assert.equal(signalPoints(0.5, { delta: 0, lots: 1 }), 0);
});

test("AI-topic tracking items count through Signals in v2 and as Catalysts in v1; manual items count in both", () => {
  const row = byTemplate(scan(snapshot()), "collar");
  const checkedAt = SESSION;
  const items = [
    { id: "t1", eventKey: "market topic 12", title: "Fed path", points: -5, verified: true, checkedAt },
    { id: "t2", eventKey: "market topic 13", title: "Valuation", points: -4, verified: true, checkedAt },
    { id: "m1", eventKey: "earnings call", title: "My note", points: 3, verified: true, checkedAt },
  ];
  const scored = rated(row, items);
  assert.equal(scored.catalystImpact, 3);
  assert.deepEqual(scored.contributions.map((c) => [c.id, c.points, c.reason ?? null]), [["t1", 0, "Counted in Signals"], ["t2", 0, "Counted in Signals"], ["m1", 3, null]]);
  assert.equal(scored.overall, row.baseScore + 3);
  assert.equal(scored.v1.catalystImpact, -6);
  assert.equal(scored.v1.overall, row.v1.baseScore - 6);
  // A row scanned before v2 is scored exactly as before.
  const old = applyCatalysts({ symbol: "ABC", template: "collar", baseScore: 70, scoreRange: [70, 70], version: "studio-v1" }, items, true, SESSION);
  assert.equal(old.catalystImpact, -6);
  assert.equal(old.overall, 64);
  assert.equal(old.v1, undefined);
});

test("with the market closed a row still gets one score, with liquidity capped and labelled", () => {
  const closed = byTemplate(scan(snapshot({ asOf: CLOSED, live: false, spread: 0.02 })), "collar");
  assert.equal(closed.quoteBasis, "closing");
  assert.equal(closed.parts.liquidity, CLOSING_LIQUIDITY_CAP);
  assert.notEqual(closed.baseScore, null);
  assert.equal(closed.v1.baseScore, null); // v1 only had a range here
  assert.deepEqual(closed.v1.scoreRange.map((n, i, a) => a[1] - a[0])[0], 20);
  // Wide closing quotes score below the cap, like live ones would.
  assert.ok(byTemplate(scan(snapshot({ asOf: CLOSED, live: false, spread: 0.12 })), "collar").parts.liquidity < CLOSING_LIQUIDITY_CAP);
  // Not live during market hours is "unverified", not "closing".
  assert.equal(byTemplate(scan(snapshot({ live: false })), "collar").quoteBasis, "unverified");
  assert.equal(regularSession(SESSION), true);
  assert.equal(regularSession(CLOSED), false);
  assert.equal(regularSession("2026-12-11T22:00:00Z"), false); // 17:00 in New York
});

test("every v2 row has three plain reasons", () => {
  const rows = scan(snapshot()).map((r) => rated(r));
  const stock = rowReasons(byTemplate(rows, "stock")),
    collar = rowReasons(byTemplate(rows, "collar"), { zone: { low: 90, high: 96 } });
  assert.equal(stock.length, 3);
  assert.match(stock[0], /^Bad case \(1 in 20\): about −\$[\d,]+\. The \$10,000 max loss was not reached in [\d,]+ past 24-day windows\.$/);
  assert.equal(stock[1], NO_SIGNAL_TEXT);
  assert.match(collar[0], /^Max loss \$[\d,]+ is likely to be reached: about \d+% of the time\. The bad-case price is below the support zone\.$/);
  assert.match(collar[2], /upside|Costs|quotes|support/);
  assert.match(rowReasons(byTemplate(rows, "cash_put"), { zone: { low: 60, high: 70 } })[0], /The bad-case price is above the support zone\.$/);
  assert.deepEqual(rowReasons({ version: "studio-v1" }), []);
});

test("a reversed row drops the numbers worked out for the scanned direction", () => {
  const reversed = reversePosition(byTemplate(scan(snapshot()), "collar"));
  assert.equal(reversed.loss, null);
  assert.equal(reversed.signals, null);
  assert.equal(isV2(reversed), false);
});
