// Loss estimates for a Builder row (score v2). Pure functions, shared by the server and the browser.
//
// The theoretical max loss of a stock-holding structure needs the stock to reach 0. These functions put three
// numbers beside it: the loss that is beaten 19 times in 20 (bad case), 99 times in 100 (extreme case), and the
// chance of ending at the max loss. They come from a set of expiry prices built as a mix:
//   shape  - every past window of the stock's own daily closes as long as the time to expiry, so fat tails,
//            the lopsided downside and past earnings gaps are kept as they happened;
//   size   - today's level: the at-the-money implied volatility of that expiry or the last year's realised
//            volatility, whichever is larger;
//   skew   - the fall side is widened by half of what the option market charges for a 90% put over an
//            at-the-money one, by 25% at most.
// The centre carries no expected gain. Signals never move these numbers.
// Limits: about 4.8 years of bars hold only ~50 separate one-month windows, so the 1-in-100 figure rests on one
// or two episodes; a company that goes to 0 is not in any price history.

export const TRADING_DAYS = 252;
export const BAD_LEVEL = 0.05;
export const EXTREME_LEVEL = 0.01;
export const SKEW_WEIGHT = 0.5; // share of the option market's put skew that widens the fall side
export const SKEW_CAP = 1.25; // the fall side is never widened by more than this
export const MIN_WINDOWS = 250; // fewer past windows than this: use the generic fat-tailed shape
export const GENERIC_POINTS = 400;
export const MAX_LOSS_NEAR = 0.95; // a result within 5% of the max loss counts as reaching it
const DAY = 86400000;

const mean = (a) => a.reduce((t, v) => t + v, 0) / a.length;
const spread = (a) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((t, v) => t + (v - m) ** 2, 0) / (a.length - 1));
};

// Calendar days to expiry as trading days (at least 1).
export function tradingDaysTo(asOf, expiry) {
  const days = (Date.parse(String(expiry).slice(0, 10)) - Date.parse(String(asOf).slice(0, 10))) / DAY;
  return Math.max(1, Math.round((days * TRADING_DAYS) / 365));
}

export function dailyLogReturns(bars = []) {
  const closes = bars.map((b) => Number(b?.close)).filter((c) => c > 0);
  return closes.slice(1).map((c, i) => Math.log(c / closes[i]));
}

// Every overlapping window of `days` daily log returns, summed.
export function windowReturns(daily, days) {
  const out = [];
  if (daily.length < days) return out;
  let sum = 0;
  for (let i = 0; i < daily.length; i += 1) {
    sum += daily[i];
    if (i >= days) sum -= daily[i - days];
    if (i >= days - 1) out.push(sum);
  }
  return out;
}

// Quantile of Student's t with 4 degrees of freedom (closed form), the generic fat-tailed shape.
export function t4Quantile(p) {
  if (!(p > 0 && p < 1)) return NaN;
  if (p === 0.5) return 0;
  const a = 4 * p * (1 - p);
  const q = Math.cos(Math.acos(Math.sqrt(a)) / 3) / Math.sqrt(a);
  return Math.sign(p - 0.5) * 2 * Math.sqrt(q - 1);
}

// At-the-money implied volatility of one expiry (the put and call nearest spot, averaged) and the ratio of the
// 90% put's implied volatility to it. The ratio is 1 when no put near 90% of spot is quoted.
export function impliedLevels(chain = [], expiry, spot) {
  const quoted = chain.filter(
    (c) => c?.expiration === expiry && c.strike > 0 && c.impliedVolatility > 0.01 && c.impliedVolatility < 5,
  );
  const nearest = (type, strike) =>
    quoted
      .filter((c) => c.optionType === type)
      .sort((a, b) => Math.abs(a.strike - strike) - Math.abs(b.strike - strike))[0];
  const atm = [nearest("put", spot), nearest("call", spot)].filter(
    (c) => c && Math.abs(c.strike / spot - 1) <= 0.05,
  );
  if (!atm.length) return { atm: null, put90: null, skewRatio: 1 };
  const level = mean(atm.map((c) => c.impliedVolatility));
  const wing = nearest("put", spot * 0.9);
  const usable = wing && Math.abs(wing.strike / spot - 0.9) <= 0.04;
  return {
    atm: level,
    put90: usable ? wing.impliedVolatility : null,
    put90Strike: usable ? wing.strike : null,
    skewRatio: usable ? wing.impliedVolatility / level : 1,
  };
}

// The set of expiry prices, each equally likely, lowest first, with what they were built from. Returns null when
// neither the option chain nor the bars give a volatility.
export function priceScenarios({ bars = [], spot, asOf, expiry, chain = [], fallbackVol = null } = {}) {
  if (!(spot > 0) || !expiry || !asOf) return null;
  const days = tradingDaysTo(asOf, expiry);
  const daily = dailyLogReturns(bars);
  const windows = windowReturns(daily, days);
  const history = windows.length >= MIN_WINDOWS;
  const raw = history
    ? windows
    : Array.from({ length: GENERIC_POINTS }, (_, i) => t4Quantile((i + 0.5) / GENERIC_POINTS));
  const centre = mean(raw),
    width = spread(raw);
  if (!(width > 0)) return null;
  const z = raw.map((v) => (v - centre) / width);
  const implied = impliedLevels(chain, expiry, spot);
  const lastYear = daily.slice(-TRADING_DAYS);
  const realised = lastYear.length >= 60 ? spread(lastYear) * Math.sqrt(TRADING_DAYS) : null;
  const fallback = fallbackVol > 0 ? fallbackVol : null;
  const vol = Math.max(implied.atm ?? 0, realised ?? 0) || fallback;
  if (!(vol > 0)) return null;
  const leftScale = Math.min(SKEW_CAP, Math.max(1, 1 + SKEW_WEIGHT * (implied.skewRatio - 1)));
  const scale = vol * Math.sqrt(days / TRADING_DAYS);
  const moved = z.map((v) => Math.exp(scale * v * (v < 0 ? leftScale : 1)));
  const drift = mean(moved); // no expected gain: the average expiry price is today's price
  const prices = moved.map((m) => (spot * m) / drift).sort((a, b) => a - b);
  const at = (level) => prices[Math.min(prices.length - 1, Math.max(0, Math.ceil(level * prices.length) - 1))];
  return {
    prices,
    basis: {
      days,
      windows: prices.length,
      shape: history ? "history" : "generic",
      barsFrom: history ? String(bars.find((b) => b?.close > 0)?.date ?? "").slice(0, 10) || null : null,
      volatility: vol,
      volatilitySource: implied.atm != null && implied.atm >= (realised ?? 0) ? "implied" : realised != null && vol === realised ? "realised" : "fallback",
      impliedAtm: implied.atm,
      realisedYear: realised,
      skewRatio: implied.skewRatio,
      put90Strike: implied.put90Strike ?? null,
      leftScale,
      badPrice: at(BAD_LEVEL),
      extremePrice: at(EXTREME_LEVEL),
      worstWindow: history ? Math.exp(Math.min(...windows)) - 1 : null,
    },
  };
}

// The loss numbers of one position over a set of equally likely expiry prices. `pnlAt(price)` is the position's
// profit or loss at expiry. `maxLoss` is the theoretical max loss (negative), or null when it is unlimited.
export function lossNumbers(prices = [], pnlAt, { maxLoss = null } = {}) {
  if (!prices.length) return null;
  const results = prices.map((price) => pnlAt(price)).sort((a, b) => a - b);
  if (results.some((v) => !Number.isFinite(v))) return null;
  const n = results.length;
  const at = (level) => results[Math.min(n - 1, Math.max(0, Math.ceil(level * n - 1e-9) - 1))];
  // Average of the worst `level` share of results (the last one counted in part when level × n is not whole).
  const tail = (level) => {
    const want = level * n;
    let taken = 0,
      total = 0;
    for (const v of results) {
      const w = Math.min(1, want - taken);
      if (w <= 0) break;
      total += w * v;
      taken += w;
    }
    return total / want;
  };
  const capped = Number.isFinite(maxLoss) && maxLoss < 0;
  return {
    badCase: at(BAD_LEVEL),
    extremeCase: at(EXTREME_LEVEL),
    tailAverage: tail(BAD_LEVEL),
    chanceOfMaxLoss: capped ? results.filter((v) => v <= MAX_LOSS_NEAR * maxLoss).length / n : null,
    chanceOfLoss: results.filter((v) => v < 0).length / n,
    expectedGain: results.reduce((t, v) => t + Math.max(v, 0), 0) / n,
    expectedPnl: mean(results),
    scenarios: n,
  };
}
