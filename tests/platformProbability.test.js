import test from "node:test";
import assert from "node:assert/strict";
import { normalCdf } from "../shared/optionMath.js";
import {
  parseStockQuestion,
  hitPeriodStart,
  upQuestion,
  resolveQuestion,
  lastTradingDay,
  addTradingDays,
  sessionsUntil,
  buildSmile,
  impliedSd,
  probabilityAbove,
  probabilityTouch,
  baselineProbability,
  probit,
  shifted,
  positioningReading,
  positioningDirection,
  stockView,
  storiesFor,
  platformProbabilities,
  eventPosterior,
  netGaps,
  accuracy,
  VIEW_K,
  POSITIONING_MIN_DAYS,
} from "../shared/platformProbability.js";

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
// Wednesday 2026-12-16, 10:00 in New York (15:00 UTC): 6 of the session's 6.5 hours are left.
const NOW = Date.parse("2026-12-16T15:00:00Z");
const flatChain = (spot, iv, expiries = ["2026-12-18", "2027-01-15"]) =>
  expiries.flatMap((expiration) =>
    [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3].flatMap((k) => [
      { expiration, optionType: "put", strike: spot * k, impliedVolatility: iv, bid: 1, volume: 100, openInterest: 1000 },
      { expiration, optionType: "call", strike: spot * k, impliedVolatility: iv, bid: 1, volume: 300, openInterest: 1000 },
    ]),
  );

test("the calendar skips weekends, holidays and knows the early close", () => {
  assert.equal(lastTradingDay("2026-12-25"), "2026-12-24");
  assert.equal(lastTradingDay("2026-12-27"), "2026-12-24");
  assert.equal(addTradingDays("2026-12-23", 5), "2026-12-31");
  near(sessionsUntil(NOW, "2026-12-16"), 6 / 6.5);
  near(sessionsUntil(NOW, "2026-12-18"), 6 / 6.5 + 2);
  assert.equal(sessionsUntil(NOW, "2026-12-15"), -1);
  assert.equal(sessionsUntil(Date.parse("2026-12-16T21:30:00Z"), "2026-12-16"), -1, "after the close the day is over");
  near(sessionsUntil(Date.parse("2026-12-19T15:00:00Z"), "2026-12-21"), 1, 1e-9); // a Saturday: Monday is one session away
  near(sessionsUntil(Date.parse("2026-12-24T17:00:00Z"), "2026-12-24"), 1 / 3.5); // 12:00 on a 13:00 close
});

test("Polymarket's stock questions are read by kind", () => {
  const end = "2026-12-25T21:00:00Z";
  assert.deepEqual(
    (({ symbol, kind, target, resolveDay }) => ({ symbol, kind, target, resolveDay }))(parseStockQuestion({ question: "Will NVIDIA (NVDA) finish week of December 21 above $135?", endDate: end })),
    { symbol: "NVDA", kind: "closeAbove", target: 135, resolveDay: "2026-12-24" },
  );
  assert.equal(parseStockQuestion({ question: "Will NVIDIA (NVDA) close above $1,250.50 end of December?", endDate: "2026-12-31T21:00:00Z" }).target, 1250.5);
  assert.equal(parseStockQuestion({ question: "Will NVIDIA (NVDA) close above $135 on December 23?", endDate: "2026-12-23T21:00:00Z" }).resolveDay, "2026-12-23");
  const bucket = (text) => parseStockQuestion({ question: `Will NVIDIA (NVDA) close at ${text} on the final day of trading of the week of Dec 21 – Dec 25?`, endDate: end });
  assert.deepEqual([bucket("<$120").lower, bucket("<$120").upper], [null, 120]);
  assert.deepEqual([bucket("$120-$125").lower, bucket("$120-$125").upper], [120, 125]);
  assert.deepEqual([bucket(">$165").lower, bucket(">$165").upper], [165, null]);
  assert.equal(bucket("$120-$125").kind, "closeBucket");
  const hit = parseStockQuestion({ question: "Will NVIDIA (NVDA) hit (LOW) $128 in December?", endDate: "2027-01-01T04:59:59.999Z", startDate: "2026-12-03T17:00:00Z" });
  assert.deepEqual([hit.kind, hit.direction, hit.target, hit.windowStart, hit.resolveDay], ["hit", "down", 128, "2026-12-04", "2026-12-31"], "created at noon: counted from the next day");
  assert.equal(parseStockQuestion({ question: "Will NVIDIA (NVDA) hit (LOW) $128 in December?", endDate: "2027-01-01T04:59:59.999Z", startDate: "2026-12-03T13:00:00Z" }).windowStart, "2026-12-03", "created before the open");
  assert.equal(parseStockQuestion({ question: "Will NVIDIA (NVDA) hit (HIGH) $168 Week of December 21 2026?", endDate: end }).direction, "up");
  // Polymarket's rule is "after market creation and during <the period>": a monthly market is listed days early.
  const early = (question, startDate, endDate = "2027-01-01T04:59:59.999Z") => parseStockQuestion({ question, endDate, startDate }).windowStart;
  assert.equal(early("Will Palantir Technologies Inc. (PLTR) hit (LOW) $156 in December?", "2026-11-25T05:01:03Z"), "2026-12-01", "created in November for December");
  assert.equal(early("Will Coinbase Global, Inc. (COIN) hit (LOW) $92.50 Week of December 21 2026?", "2026-12-18T23:01:44Z", "2026-12-25T21:00:00Z"), "2026-12-21", "created on the Friday before its week");
  assert.equal(early("Will NVIDIA (NVDA) hit (HIGH) $300 before 2028?", "2026-12-22T15:00:00Z", "2028-01-01T04:59:59.999Z"), "2026-12-23", "no period named: from creation");
  assert.equal(hitPeriodStart("Will NVIDIA (NVDA) hit (LOW) $128 in January 2027?", "2027-01-29"), "2027-01-01");
  assert.equal(hitPeriodStart("Will NVIDIA (NVDA) hit (LOW) $128 in December?", "2027-01-04"), "2026-12-01", "a resolve day pushed into January still means last December");
  assert.equal(hitPeriodStart("Will Made in America Inc. (MIA) hit (HIGH) $20 before 2028?", "2027-12-31"), null);
  assert.equal(parseStockQuestion({ question: "NVIDIA (NVDA) Up or Down on December 23?", endDate: "2026-12-23T21:00:00Z" }).kind, "upDown");
  assert.equal(parseStockQuestion({ question: "Anthropic (ANT) Up or Down - December 23, 9:45AM-10:00AM ET", endDate: end }), null);
  assert.equal(parseStockQuestion({ question: "USA500 ETF closes above $755 on December 23?", endDate: end }), null, "no ticker, no question");
  assert.equal(parseStockQuestion({ question: "Will Jensen Huang leave NVIDIA (NVDA) in 2027?", endDate: end }), null);
  assert.equal(parseStockQuestion({ question: "Will NVIDIA (NVDA) close above $4T market cap in December?", endDate: end }), null, "a market value is not a share price");
  assert.equal(parseStockQuestion({ question: "Will NVIDIA (NVDA) Q4 Data Center revenue be above $119B?", endDate: end }), null);
});

test("with a flat smile the close probability is the textbook one and a touch is about twice as likely", () => {
  const smile = buildSmile(flatChain(100, 0.4), 100, NOW);
  assert.ok(smile.usable);
  const sessions = sessionsUntil(NOW, "2026-12-18");
  const sd = smile.sd(105, sessions);
  // Variance grows evenly per session up to the first expiry, whose own variance is 0.4² × its calendar time.
  near(sd, 0.4 * Math.sqrt((Date.parse("2026-12-18T21:00:00Z") - NOW) / (365 * 86400000)), 1e-9);
  const expected = normalCdf((Math.log(100 / 105) + (0.0425 * sessions) / 252 - (sd * sd) / 2) / sd);
  near(probabilityAbove(smile, 105, sessions), expected, 2e-4);
  const touch = probabilityTouch(smile, 105, "up", sessions);
  assert.ok(touch > 1.8 * expected && touch < 2.2 * expected, `touch ${touch} against close ${expected}`);
  assert.equal(probabilityTouch(smile, 95, "up", sessions), 1, "a level already passed is touched");
  near(probabilityTouch(smile, 95, "down", sessions), touch, 0.03);
});

// A chain priced from a known smile: forward 100.2, standard deviation to expiry 0.06 − 0.08·k + 0.5·k² (k the
// log-moneyness), with the provider's own volatilities deliberately wrong, as they are when its quotes are stale.
function pricedChain({ expiration = "2027-01-15", fwd = 100.2, wrong = null } = {}) {
  const years = (Date.parse(`${expiration}T21:00:00Z`) - NOW) / (365 * 86400000),
    growth = Math.exp(0.0425 * years);
  const truth = (strike) => 0.06 - 0.08 * Math.log(strike / fwd) + 0.5 * Math.log(strike / fwd) ** 2;
  const call = (strike, sd) => {
    const d1 = (Math.log(fwd / strike) + (sd * sd) / 2) / sd;
    return fwd * normalCdf(d1) - strike * normalCdf(d1 - sd);
  };
  const rows = [];
  for (let strike = 80; strike <= 120; strike += 2.5) {
    const c = call(strike, truth(strike)) / growth,
      p = (call(strike, truth(strike)) - fwd + strike) / growth;
    const quote = (price, optionType) => ({ expiration, optionType, strike, bid: price * (strike === wrong ? 3 : 1) * 0.99, ask: price * (strike === wrong ? 3 : 1) * 1.01, impliedVolatility: optionType === "put" ? 0.9 : 0.2 });
    rows.push(quote(c, "call"), quote(p, "put"));
  }
  return { rows, truth, fwd, growth };
}

test("the smile is worked out from option prices, whatever volatilities the provider reports", () => {
  const { rows, truth, fwd, growth } = pricedChain();
  const spot = fwd / growth;
  const smile = buildSmile(rows, spot, NOW);
  assert.deepEqual([smile.usable, smile.expiries[0].provider, smile.expiries[0].strikes], [true, false, 17]);
  const sessions = sessionsUntil(NOW, "2027-01-15");
  for (const strike of [85, 95, 100, 103, 110, 118]) near(smile.sd(strike, sessions), truth(strike), 0.0015);
  assert.ok(Math.abs(smile.forwardGap) < 0.02, `the forward agrees with the stock price: ${smile.forwardGap}`);
  // At the money the answer is close to a half, not the 70% the provider's put volatility would have given.
  const atMoney = probabilityAbove(smile, spot, sessions);
  assert.ok(atMoney > 0.45 && atMoney < 0.56, `at the money ${atMoney}`);
  assert.equal(impliedSd(100, 100, 0, "call"), null);
  near(impliedSd(100, 110, 100 * normalCdf((Math.log(100 / 110) + 0.005) / 0.1) - 110 * normalCdf((Math.log(100 / 110) - 0.005) / 0.1), "call"), 0.1, 1e-6);
});

test("stale option quotes show as a gap between the forward and the stock price, and one bad quote is dropped", () => {
  const { rows, truth, fwd, growth } = pricedChain();
  const moved = buildSmile(rows, (fwd / growth) * 1.02, NOW);
  assert.ok(moved.forwardGap < -1, `the stock is 2% above what the options say: ${moved.forwardGap} days of usual move`);
  const bad = pricedChain({ wrong: 105 });
  const smile = buildSmile(bad.rows, bad.fwd / bad.growth, NOW);
  assert.equal(smile.expiries[0].strikes, 16, "the strike with a tripled price is left out");
  near(smile.sd(105, sessionsUntil(NOW, "2027-01-15")), truth(105), 0.002);
  // A quote of a few cents with a one-cent spread says too little to use.
  const cheap = pricedChain().rows.map((c) => (c.strike === 120 && c.optionType === "call" ? { ...c, bid: 0.02, ask: 0.03 } : c));
  assert.equal(buildSmile(cheap, fwd / growth, NOW).expiries[0].strikes, 16);
  // With no two-sided quotes the provider's volatilities stand in.
  const fallback = buildSmile(flatChain(100, 0.4), 100, NOW);
  assert.equal(fallback.expiries[0].provider, true);
  assert.equal(fallback.forwardGap, null);
});

test("a put skew fattens the left tail and thins the right one", () => {
  const skewed = flatChain(100, 0.4).map((c) => ({ ...c, impliedVolatility: 0.4 + (100 - c.strike) * 0.004 }));
  const sessions = sessionsUntil(NOW, "2027-01-15");
  const flat = buildSmile(flatChain(100, 0.4), 100, NOW),
    skew = buildSmile(skewed, 100, NOW);
  assert.ok(probabilityAbove(skew, 75, sessions) < probabilityAbove(flat, 75, sessions) - 0.01, "a close below 75 is likelier with the skew");
  assert.ok(probabilityAbove(skew, 120, sessions) < probabilityAbove(flat, 120, sessions) - 0.01, "a close above 120 is less likely with the skew");
  assert.ok(probabilityAbove(skew, 100, sessions) > probabilityAbove(flat, 100, sessions), "and the middle moves up");
});

test("the baseline covers every kind and stops when the day is over", () => {
  const smile = buildSmile(flatChain(100, 0.4), 100, NOW);
  const day = "2026-12-18";
  const q = (extra) => ({ symbol: "X", kind: "closeAbove", direction: "up", target: 100, lower: null, upper: null, resolveDay: day, ...extra });
  const buckets = [
    { lower: null, upper: 95 },
    { lower: 95, upper: 100 },
    { lower: 100, upper: 105 },
    { lower: 105, upper: null },
  ].map((b) => baselineProbability(q({ kind: "closeBucket", ...b }), { smile, at: NOW }).probability);
  near(buckets.reduce((t, v) => t + v, 0), 1, 1e-9);
  const up = baselineProbability(q({ kind: "upDown", resolveDay: "2026-12-16" }), { smile, prevClose: 99, at: NOW });
  assert.ok(up.probability > 0.5 && up.probability < 0.75);
  assert.equal(baselineProbability(q({ kind: "upDown", resolveDay: "2026-12-16" }), { smile, at: NOW }), null, "no previous close");
  const later = baselineProbability(q({ kind: "upDown" }), { smile, prevClose: 80, at: NOW }).probability;
  assert.ok(later > 0.48 && later < 0.5, "a later day's up or down does not depend on today's level");
  assert.equal(baselineProbability(q({ resolveDay: "2026-12-15" }), { smile, at: NOW }), null);
  assert.equal(baselineProbability(q({}), { smile: buildSmile([], 100, NOW), at: NOW }), null);
  assert.equal(baselineProbability(q({ resolveDay: "2027-03-19" }), { smile, at: NOW }).extrapolated, true);
  assert.ok(up.sd > 0);
});

test("the view moves a question in the stock's direction", () => {
  const base = { probability: 0.4, tails: null, sd: 0.05 };
  const above = { kind: "closeAbove", direction: "up" };
  near(shifted(above, base, 0.25), normalCdf(probit(0.4) + 0.25), 1e-9);
  assert.ok(shifted({ kind: "hit", direction: "down" }, base, 0.25) < 0.4, "a bullish view makes a fall to a level less likely");
  assert.ok(shifted({ kind: "hit", direction: "up" }, base, 0.25) > 0.4);
  const bucket = shifted({ kind: "closeBucket" }, { probability: 0.3, tails: { lower: 0.3, upper: 0 } }, 0.25);
  assert.ok(bucket > 0.3, "the top bucket gains from a bullish view");
  near(probit(0.975), 1.959964, 1e-5);
  near(normalCdf(probit(0.0123)), 0.0123, 1e-7);
});

test("the stock view adds positioning to the signal groups", () => {
  const signal = { groups: [{ key: "topics", weight: 1, direction: 0.5 }] };
  near(stockView(signal).lean, 0.25);
  near(stockView(signal).z, VIEW_K * 0.25);
  near(stockView(signal, { weight: 0.6, direction: -1 }).lean, (0.5 - 0.6) / 2.6);
  assert.equal(stockView(null).lean, 0);
});

test("positioning is read raw and only gets a direction against the stock's own history", () => {
  const chain = flatChain(100, 0.4);
  const reading = positioningReading(chain, buildSmile(chain, 100, NOW));
  near(reading.callVolumeShare, 0.75);
  near(reading.callOpenInterestShare, 0.5);
  near(reading.skew, 0, 1e-9);
  const past = Array.from({ length: POSITIONING_MIN_DAYS }, (_, i) => ({ callVolumeShare: 0.5 + (i % 2 ? 0.05 : -0.05), skew: 0.1 + (i % 2 ? 0.02 : -0.02) }));
  assert.equal(positioningDirection(reading, past.slice(1)), null, "too few days");
  const d = positioningDirection({ callVolumeShare: 0.6, skew: 0.1 }, past);
  assert.ok(d.direction > 0 && d.direction <= 1 && d.weight === 0.6);
  assert.ok(positioningDirection({ callVolumeShare: 0.5, skew: 0.16 }, past).direction < 0, "a steeper put skew is bearish");
});

test("an event only moves the probability when the platform and Polymarket disagree", () => {
  const q = { kind: "closeAbove", direction: "up", resolveDay: "2026-12-31" };
  const baseline = { probability: 0.4, tails: null, sd: 0.08 };
  const event = (extra) => ({ story: "s1", role: "company", date: "2026-12-20", title: "Export licence granted", q: 0.6, p: 0.3, movePct: 8, ...extra });
  const agree = platformProbabilities(q, baseline, { z: 0.1, events: [event({ q: 0.3 })], today: "2026-12-16" });
  near(agree.company, agree.view, 1e-6);
  const bullish = platformProbabilities(q, baseline, { z: 0.1, events: [event()], today: "2026-12-16" });
  assert.equal(bullish.baseline, 0.4);
  assert.ok(bullish.view > 0.4 && bullish.company > bullish.view && bullish.full === bullish.company);
  // One event: mean shift is (q − p) × m, so the result sits near Φ(Φ⁻¹(view) + (q − p) × m).
  const m = Math.log(1.08) / 0.08;
  near(bullish.company, normalCdf(probit(bullish.view) + 0.3 * m), 0.02);
  const bearish = platformProbabilities(q, baseline, { events: [event({ movePct: -8 })], today: "2026-12-16" });
  assert.ok(bearish.company < bearish.view);
  const fall = platformProbabilities({ kind: "hit", direction: "down", resolveDay: "2026-12-31" }, baseline, { events: [event()], today: "2026-12-16" });
  assert.ok(fall.company < fall.view, "a likelier bullish event makes a fall to a level less likely");
});

test("supporting events never enter the company version, and events outside the window or without a market are left out", () => {
  const q = { kind: "closeAbove", direction: "up", resolveDay: "2026-12-31" };
  const baseline = { probability: 0.4, tails: null, sd: 0.08 };
  const supporting = { story: "ndaa", role: "supporting", date: "2026-12-20", title: "NDAA signed", q: 0.9, p: 0.6, movePct: 3 };
  const r = platformProbabilities(q, baseline, { events: [supporting], today: "2026-12-16" });
  assert.equal(r.company, r.view);
  assert.ok(r.full > r.view);
  assert.equal(r.stories[0].role, "supporting");
  const none = (extra) => storiesFor(q, [{ ...supporting, ...extra }], { sd: 0.08, today: "2026-12-16" }).length;
  assert.equal(none({ date: "2027-01-05" }), 0, "after the question resolves");
  assert.equal(none({ date: "2026-12-10" }), 0, "already past");
  assert.equal(none({ p: null }), 0, "no Polymarket price");
  assert.equal(none({ movePct: 0 }), 0);
  const many = ["a", "b", "c", "d"].map((story, i) => ({ ...supporting, story, q: 0.6 + (i + 1) * 0.05 }));
  const kept = storiesFor(q, many, { sd: 0.08, today: "2026-12-16" });
  assert.deepEqual(kept.map((s) => s.story), ["d", "c", "b"]);
  const same = storiesFor(q, [supporting, { ...supporting, q: 0.7, role: "company" }], { sd: 0.08, today: "2026-12-16" });
  assert.equal(same.length, 1);
  near(same[0].q, 0.8);
  assert.equal(same[0].role, "company");
});

test("Bayes: a rise of the stock makes a bullish event more likely, and no news leaves it where it was", () => {
  assert.ok(eventPosterior({ p: 0.3, m: 1.5, r: 1.2 }) > 0.5);
  assert.ok(eventPosterior({ p: 0.3, m: 1.5, r: -0.8 }) < 0.3);
  assert.ok(eventPosterior({ p: 0.3, m: -1.5, r: 1.2 }) < 0.3);
  near(eventPosterior({ p: 0.3, m: 0, r: 2 }), 0.3);
  assert.equal(eventPosterior({ p: null, m: 1, r: 1 }), null);
});

test("questions resolve from daily bars", () => {
  const bars = [
    { date: "2026-12-21", high: 131, low: 127, close: 130 },
    { date: "2026-12-22", high: 136, low: 129, close: 134 },
    { date: "2026-12-23", high: 135, low: 132, close: 134 },
    { date: "2026-12-24", high: 138, low: 133, close: 137 },
  ];
  const q = (extra) => ({ kind: "closeAbove", direction: "up", target: 135, lower: null, upper: null, resolveDay: "2026-12-24", ...extra });
  assert.deepEqual(resolveQuestion(q(), bars), { outcome: 1, close: 137, day: "2026-12-24" });
  assert.equal(resolveQuestion(q({ target: 137 }), bars).outcome, 0, "equal to the level is not above it");
  assert.equal(resolveQuestion(q(), bars.slice(0, 3)), null, "the day has no bar yet");
  assert.equal(resolveQuestion(q({ kind: "closeBucket", lower: 135, upper: 140 }), bars).outcome, 1);
  assert.equal(resolveQuestion(q({ kind: "closeBucket", lower: null, upper: 135 }), bars).outcome, 0);
  assert.equal(resolveQuestion(q({ kind: "upDown", resolveDay: "2026-12-23" }), bars).outcome, 0.5);
  assert.equal(resolveQuestion(q({ kind: "upDown" }), bars).outcome, 1);
  const hit = q({ kind: "hit", target: 136, windowStart: "2026-12-21", resolveDay: "2026-12-31" });
  assert.deepEqual(resolveQuestion(hit, bars), { outcome: 1, close: 134, day: "2026-12-22" });
  assert.equal(resolveQuestion({ ...hit, target: 150 }, bars), null, "not touched yet and the window is open");
  assert.equal(resolveQuestion({ ...hit, target: 150, resolveDay: "2026-12-24" }, bars).outcome, 0);
  assert.equal(resolveQuestion({ ...hit, direction: "down", target: 128 }, bars).day, "2026-12-21");
  assert.equal(resolveQuestion({ ...hit, windowStart: null }, bars), null);
  // A question stored with a window that starts before its month: November's low of 119 does not count.
  const november = [{ date: "2026-11-25", high: 126, low: 119, close: 125 }, ...bars];
  const dip = { ...hit, direction: "down", target: 120, windowStart: "2026-11-25", question: "Will NVIDIA (NVDA) hit (LOW) $120 in December?" };
  assert.equal(resolveQuestion(dip, november), null, "not touched in December, and December is not over");
  assert.equal(resolveQuestion({ ...dip, question: "Will NVIDIA (NVDA) hit (LOW) $120 before 2028?" }, november).day, "2026-11-25", "no period named: the stored window stands");
  assert.equal(resolveQuestion(dip, [...november, { date: "2026-12-31", high: 140, low: 136, close: 139 }]).outcome, 0);
  const own = upQuestion("NVDA", "2026-12-17", 130);
  assert.deepEqual([own.id, own.resolveDay, own.kind], ["own:NVDA:2026-12-17:up5", "2026-12-24", "upIn5"]);
  assert.equal(resolveQuestion(own, bars).outcome, 1);
});

test("the gap after costs and the accuracy numbers", () => {
  const gaps = netGaps(0.6, { bid: 0.5, ask: 0.54, feeRate: 0.05 });
  near(gaps.yes, 0.6 - 0.54 - 0.05 * 0.54 * 0.46);
  near(gaps.no, 0.5 - 0.6 - 0.05 * 0.5 * 0.5);
  assert.equal(netGaps(0.6, { bid: 0, ask: 1 }).yes, null);
  const a = accuracy([{ probability: 0.8, outcome: 1 }, { probability: 0.3, outcome: 0 }, { probability: 0.5, outcome: 0.5 }]);
  assert.equal(a.n, 2);
  near(a.brier, (0.04 + 0.09) / 2);
  near(a.logLoss, -(Math.log(0.8) + Math.log(0.7)) / 2);
});
