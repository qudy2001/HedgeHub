import test from "node:test";
import assert from "node:assert/strict";
import {
  tradingDaysTo,
  dailyLogReturns,
  windowReturns,
  t4Quantile,
  impliedLevels,
  priceScenarios,
  lossNumbers,
  SKEW_CAP,
} from "../shared/lossEstimate.js";

// A repeatable pseudo-random walk: daily moves of about 2%, with a 15% one-day fall every 150 sessions.
function walk(count, { start = 100, vol = 0.02 } = {}) {
  let seed = 7,
    price = start;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const day0 = Date.parse("2022-01-03");
  return Array.from({ length: count }, (_, i) => {
    const normal = Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next());
    price *= Math.exp(i > 0 && i % 150 === 0 ? -0.15 : vol * normal);
    return { date: new Date(day0 + i * 86400000).toISOString().slice(0, 10), close: price };
  });
}
const contract = (optionType, strike, impliedVolatility, expiration = "2027-01-15") => ({ optionType, strike, impliedVolatility, expiration });

test("calendar days become trading days, never fewer than one", () => {
  assert.equal(tradingDaysTo("2026-12-11T20:43:00Z", "2027-01-15"), 24);
  assert.equal(tradingDaysTo("2026-12-11", "2026-12-11"), 1);
});

test("window returns are the sums of each run of daily returns", () => {
  assert.deepEqual(windowReturns([1, 2, 3, 4], 2), [3, 5, 7]);
  assert.deepEqual(windowReturns([1, 2], 3), []);
  const daily = dailyLogReturns([{ close: 100 }, { close: 110 }, { close: 0 }, { close: 121 }]);
  assert.equal(daily.length, 2);
  assert.ok(Math.abs(daily[0] - Math.log(1.1)) < 1e-12);
});

test("the generic shape is a symmetric fat-tailed curve", () => {
  assert.equal(t4Quantile(0.5), 0);
  assert.ok(Math.abs(t4Quantile(0.975) - 2.776) < 0.002); // the textbook 97.5% point of t with 4 degrees of freedom
  assert.ok(Math.abs(t4Quantile(0.025) + t4Quantile(0.975)) < 1e-9);
});

test("implied levels read the at-the-money pair and the 90% put of one expiry", () => {
  const chain = [contract("put", 100, 0.4), contract("call", 100, 0.42), contract("put", 90, 0.5), contract("put", 100, 0.9, "2027-02-19")];
  const levels = impliedLevels(chain, "2027-01-15", 100.5);
  assert.ok(Math.abs(levels.atm - 0.41) < 1e-12);
  assert.equal(levels.put90Strike, 90);
  assert.ok(Math.abs(levels.skewRatio - 0.5 / 0.41) < 1e-12);
  // No strike near 90% of spot: no skew is assumed.
  assert.equal(impliedLevels([contract("put", 100, 0.4), contract("put", 70, 0.8)], "2027-01-15", 100).skewRatio, 1);
  assert.equal(impliedLevels([], "2027-01-15", 100).atm, null);
});

test("scenarios keep the average at today's price and use the larger volatility", () => {
  const bars = walk(1200);
  const chain = [contract("put", 100, 0.6), contract("call", 100, 0.6), contract("put", 90, 0.66)];
  const set = priceScenarios({ bars, spot: 100, asOf: "2026-12-11T20:00:00Z", expiry: "2027-01-15", chain });
  assert.equal(set.basis.shape, "history");
  assert.equal(set.basis.days, 24);
  assert.equal(set.basis.windows, 1199 - 24 + 1);
  assert.equal(set.basis.volatilitySource, "implied");
  assert.ok(Math.abs(set.basis.leftScale - 1.05) < 1e-9); // half of the 10% skew
  const average = set.prices.reduce((t, v) => t + v, 0) / set.prices.length;
  assert.ok(Math.abs(average - 100) < 1e-9);
  assert.ok(set.basis.extremePrice < set.basis.badPrice && set.basis.badPrice < 100);
  // A calm option market does not shrink the tails below the last year's realised volatility.
  const calm = priceScenarios({ bars, spot: 100, asOf: "2026-12-11", expiry: "2027-01-15", chain: [contract("put", 100, 0.05), contract("call", 100, 0.05)] });
  assert.equal(calm.basis.volatilitySource, "realised");
  assert.ok(calm.basis.volatility > 0.25);
});

test("the fall side is widened by 25% at most, and past falls stay in the set", () => {
  const bars = walk(1200);
  const steep = priceScenarios({ bars, spot: 100, asOf: "2026-12-11", expiry: "2027-01-15", chain: [contract("put", 100, 0.5), contract("call", 100, 0.5), contract("put", 90, 1.5)] });
  assert.equal(steep.basis.leftScale, SKEW_CAP);
  const flat = priceScenarios({ bars, spot: 100, asOf: "2026-12-11", expiry: "2027-01-15", chain: [contract("put", 100, 0.5), contract("call", 100, 0.5)] });
  assert.ok(steep.basis.badPrice < flat.basis.badPrice);
  // The one-day falls in the history are still in the set: the worst window holds one, and the lowest price lies
  // beyond the 1-in-100 price.
  assert.ok(flat.basis.worstWindow < -0.15);
  assert.ok(flat.prices[0] < flat.basis.extremePrice);
});

test("a short history falls back to the generic shape and says so", () => {
  const set = priceScenarios({ bars: walk(120), spot: 50, asOf: "2026-12-11", expiry: "2027-01-15", fallbackVol: 0.8 });
  assert.equal(set.basis.shape, "generic");
  assert.equal(set.basis.worstWindow, null);
  assert.equal(set.prices.length, 400);
  assert.equal(priceScenarios({ bars: [], spot: 50, asOf: "2026-12-11", expiry: "2027-01-15" }), null);
});

test("loss numbers: quantiles, tail average and the chance of the max loss", () => {
  // 100 equally likely prices 1..100; the position is 100 shares bought at 50.
  const prices = Array.from({ length: 100 }, (_, i) => i + 1);
  const stock = lossNumbers(prices, (price) => 100 * (price - 50), { maxLoss: -5000 });
  assert.equal(stock.badCase, 100 * (5 - 50));
  assert.equal(stock.extremeCase, 100 * (1 - 50));
  assert.equal(stock.tailAverage, 100 * (3 - 50)); // the five worst prices are 1..5
  assert.equal(stock.chanceOfMaxLoss, 0.02); // 95% of the max loss needs a price of 2.5 or less: prices 1 and 2
  assert.equal(stock.chanceOfLoss, 0.49);
  // With a put at 40 bought for 2: the loss is capped at 100 × (40 − 50) − 200 = −1,200 and is reached often.
  const hedged = lossNumbers(prices, (price) => 100 * (Math.max(price, 40) - 50) - 200, { maxLoss: -1200 });
  assert.equal(hedged.badCase, -1200);
  assert.equal(hedged.extremeCase, -1200);
  assert.equal(hedged.tailAverage, -1200);
  assert.equal(hedged.chanceOfMaxLoss, 0.4);
  assert.ok(hedged.expectedGain < stock.expectedGain);
  // An unlimited max loss has no chance to report.
  assert.equal(lossNumbers(prices, (price) => -100 * (price - 50)).chanceOfMaxLoss, null);
  assert.equal(lossNumbers([], () => 0), null);
});
