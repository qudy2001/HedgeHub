// Quant engine measures. Pure functions only (no I/O), shared by the server and the browser.
// Roadmap: docs/topology/06-quant-engine/ROADMAP.md

export const TRADING_DAYS = 252;
// Item 1: market beta and specific return.
export const BETA_WINDOW = 252; // daily returns in the regression
export const BETA_MIN_OBSERVATIONS = 60; // fewer than this and the split is not reported
export const MARKET_SHARE_HIGH = 0.6; // R² at or above: an index hedge covers most of the risk
export const MARKET_SHARE_LOW = 0.3; // R² at or below: hedge the stock itself
export const BENCHMARK_SYMBOL = "SPY";

const mean = (values) => values.reduce((t, v) => t + v, 0) / values.length;

// Log returns over the dates both series share, so a holiday or a missing bar on one side never pairs
// returns from different days. Only bars up to `until` (default: the stock's last bar) are used.
export function alignedLogReturns(stockBars = [], marketBars = [], { window = BETA_WINDOW, until = null } = {}) {
  const market = new Map();
  for (const b of marketBars) if (b?.date && b.close > 0) market.set(String(b.date).slice(0, 10), b.close);
  const last = until ?? stockBars.at(-1)?.date?.slice(0, 10);
  const common = [];
  for (const b of stockBars) {
    const date = b?.date ? String(b.date).slice(0, 10) : null;
    if (!date || !(b.close > 0) || (last && date > last) || !market.has(date)) continue;
    if (common.at(-1)?.date === date) continue;
    common.push({ date, stock: b.close, market: market.get(date) });
  }
  const span = common.slice(-(window + 1)),
    out = [];
  for (let i = 1; i < span.length; i += 1)
    out.push({
      date: span[i].date,
      stock: Math.log(span[i].stock / span[i - 1].stock),
      market: Math.log(span[i].market / span[i - 1].market),
    });
  return out;
}

// Splits a stock's daily return into a market part and a specific part, r = α + β·r_m + s, by ordinary
// least squares on aligned daily log returns. Variances use n − 1 throughout, so with an OLS fit
// Var(r) = β²·Var(r_m) + Var(s) holds exactly and the two shares add up to 100%.
export function marketBetaSplit(stockBars, marketBars, { window = BETA_WINDOW, until = null } = {}) {
  const returns = alignedLogReturns(stockBars, marketBars, { window, until }),
    n = returns.length;
  if (n < BETA_MIN_OBSERVATIONS)
    return { available: false, observations: n, reason: `Needs at least ${BETA_MIN_OBSERVATIONS} shared trading days; found ${n}.` };
  const xs = returns.map((r) => r.market),
    ys = returns.map((r) => r.stock),
    mx = mean(xs),
    my = mean(ys);
  let sxx = 0,
    syy = 0,
    sxy = 0;
  for (let i = 0; i < n; i += 1) {
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  if (!(sxx > 0) || !(syy > 0)) return { available: false, observations: n, reason: "Prices did not move over the window." };
  const beta = sxy / sxx,
    alpha = my - beta * mx,
    sse = Math.max(syy - beta * sxy, 0),
    r2 = Math.min(Math.max((beta * sxy) / syy, 0), 1),
    annual = (sumSquares) => Math.sqrt((sumSquares / (n - 1)) * TRADING_DAYS),
    specificDaily = Math.sqrt(sse / (n - 1)),
    lastReturn = returns.at(-1),
    specificToday = lastReturn.stock - alpha - beta * lastReturn.market;
  return {
    available: true,
    benchmark: BENCHMARK_SYMBOL,
    observations: n,
    from: returns[0].date,
    to: lastReturn.date,
    beta,
    // Standard error of β, from the residual variance with n − 2 degrees of freedom.
    betaStdErr: n > 2 ? Math.sqrt(sse / (n - 2) / sxx) : null,
    correlation: sxy / Math.sqrt(sxx * syy),
    marketShare: r2,
    specificShare: 1 - r2,
    totalVol: annual(syy),
    marketVol: Math.abs(beta) * annual(sxx),
    specificVol: annual(sse),
    // Dollars of the benchmark to short per dollar of stock for the index hedge.
    hedgeRatio: beta,
    latest: {
      date: lastReturn.date,
      stockReturn: lastReturn.stock,
      marketReturn: lastReturn.market,
      specificReturn: specificToday,
      specificZ: specificDaily > 0 ? specificToday / specificDaily : null,
    },
    verdict: riskSplitVerdict(r2),
  };
}

export function riskSplitVerdict(marketShare) {
  if (!Number.isFinite(marketShare)) return null;
  if (marketShare >= MARKET_SHARE_HIGH)
    return { kind: "index", label: "Market-driven", text: "An index hedge covers most of this stock's risk." };
  if (marketShare <= MARKET_SHARE_LOW)
    return { kind: "stock", label: "Stock-driven", text: "Most of the risk is the stock's own: hedge the stock itself." };
  return {
    kind: "mixed",
    label: "Mixed",
    text: "An index hedge covers part of the risk; the stock's own part needs a hedge on the stock.",
  };
}

// Item 2: entropy and Gini concentration. `weights` is a list of { key, value } (for example open interest
// per strike); zero and missing values are ignored.
//   p_i = value_i / total
//   entropy H = −Σ p_i log2 p_i (bits); effective count = 2^H, the number of equal slices that would give
//   the same entropy; score = 100 × (1 − H / log2 n), 0 when spread evenly over the n slices with a value
//   and 100 when everything sits in one; Gini impurity G = Σ p_i (1 − p_i) = 1 − Σ p_i².
export function concentration(weights = [], { top = 3 } = {}) {
  const items = weights
    .map((w) => ({ key: w.key, value: Number(w.value) }))
    .filter((w) => Number.isFinite(w.value) && w.value > 0);
  const total = items.reduce((t, w) => t + w.value, 0),
    n = items.length;
  if (!n) return null;
  let entropy = 0,
    sumSquares = 0;
  for (const w of items) {
    const p = w.value / total;
    entropy -= p * Math.log2(p);
    sumSquares += p * p;
  }
  entropy = Math.max(entropy, 0);
  const ranked = items.sort((a, b) => b.value - a.value).slice(0, top);
  return {
    count: n,
    total,
    entropy,
    effectiveCount: 2 ** entropy,
    score: n > 1 ? Math.round(100 * Math.min(Math.max(1 - entropy / Math.log2(n), 0), 1)) : 100,
    gini: 1 - sumSquares,
    top: ranked.map((w) => ({ key: w.key, value: w.value, share: w.value / total })),
    topShare: ranked.reduce((t, w) => t + w.value, 0) / total,
  };
}
