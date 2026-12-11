// Quant engine measures. Pure functions only (no I/O), shared by the server and the browser.
// Roadmap: docs/topology/06-quant-engine/ROADMAP.md
import { optionDelta } from "./optionMath.js";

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

// Item 3: covariance matrix and portfolio variance.
export const COVARIANCE_WINDOW = 252;
export const COVARIANCE_MIN_OBSERVATIONS = 60;

// Annualised sample covariance of daily log returns over the dates every included symbol has. A symbol with
// fewer than the minimum shared days (a recent listing, a failed download) is left out and listed in
// `excluded`, so one short history does not cut the window for all the others.
export function covarianceMatrix(barsBySymbol = {}, { window = COVARIANCE_WINDOW, until = null } = {}) {
  const closes = new Map(),
    excluded = [];
  for (const [symbol, bars] of Object.entries(barsBySymbol)) {
    const byDate = new Map();
    for (const b of bars ?? []) {
      const date = b?.date ? String(b.date).slice(0, 10) : null;
      if (date && b.close > 0 && (!until || date <= until)) byDate.set(date, b.close);
    }
    if (byDate.size > COVARIANCE_MIN_OBSERVATIONS) closes.set(symbol, byDate);
    else excluded.push({ symbol, reason: "not enough daily history" });
  }
  // Drop the shortest histories until the shared window is long enough.
  const shared = () => {
    const lists = [...closes.values()].map((m) => new Set([...m.keys()].sort().slice(-(window + 1) * 2)));
    if (!lists.length) return [];
    return [...lists[0]].filter((d) => lists.every((s) => s.has(d))).sort();
  };
  let dates = shared();
  while (closes.size > 1 && dates.length <= COVARIANCE_MIN_OBSERVATIONS) {
    const [shortest] = [...closes].sort((a, b) => a[1].size - b[1].size)[0];
    closes.delete(shortest);
    excluded.push({ symbol: shortest, reason: "too few trading days shared with the others" });
    dates = shared();
  }
  dates = dates.slice(-(window + 1));
  const symbols = [...closes.keys()],
    n = dates.length - 1;
  if (!symbols.length || n < COVARIANCE_MIN_OBSERVATIONS)
    return { available: false, symbols: [], excluded, observations: Math.max(n, 0) };
  const returns = symbols.map((s) => {
    const m = closes.get(s);
    return dates.slice(1).map((d, i) => Math.log(m.get(d) / m.get(dates[i])));
  });
  const means = returns.map((r) => r.reduce((t, v) => t + v, 0) / n);
  const cov = symbols.map((_, i) =>
    symbols.map((__, j) => {
      let sum = 0;
      for (let k = 0; k < n; k += 1) sum += (returns[i][k] - means[i]) * (returns[j][k] - means[j]);
      return (sum / (n - 1)) * TRADING_DAYS;
    }),
  );
  const vol = cov.map((row, i) => Math.sqrt(row[i]));
  const corr = cov.map((row, i) => row.map((v, j) => (vol[i] > 0 && vol[j] > 0 ? v / (vol[i] * vol[j]) : 0)));
  return { available: true, symbols, cov, corr, vol, observations: n, from: dates[1], to: dates.at(-1), excluded };
}

// Portfolio risk from dollar exposures (delta-equivalent stock value, signed) and a covariance matrix.
//   Var(P) = xᵀ Σ x, in dollars² a year; risk contribution of i = x_i (Σ x)_i / Var(P), which adds up to 1.
// With the benchmark in the matrix, the market part uses the single-factor split of item 1:
//   market variance = (Σ β_i x_i)² Var(m), β_i = Cov(i, m) / Var(m).
export function portfolioRisk(exposures = {}, matrix, { benchmark = BENCHMARK_SYMBOL } = {}) {
  if (!matrix?.available) return null;
  const index = new Map(matrix.symbols.map((s, i) => [s, i]));
  const x = matrix.symbols.map(() => 0),
    missing = [];
  for (const [symbol, dollars] of Object.entries(exposures)) {
    if (!Number.isFinite(dollars) || dollars === 0) continue;
    if (index.has(symbol)) x[index.get(symbol)] += dollars;
    else missing.push(symbol);
  }
  const sigmaX = matrix.cov.map((row) => row.reduce((t, v, j) => t + v * x[j], 0));
  const variance = Math.max(x.reduce((t, v, i) => t + v * sigmaX[i], 0), 0);
  const m = index.get(benchmark);
  let marketShare = null;
  if (m != null && matrix.cov[m][m] > 0 && variance > 0) {
    const betaDollars = x.reduce((t, v, i) => t + v * (matrix.cov[i][m] / matrix.cov[m][m]), 0);
    marketShare = Math.min((betaDollars ** 2 * matrix.cov[m][m]) / variance, 1);
  }
  const gross = x.reduce((t, v) => t + Math.abs(v), 0),
    net = x.reduce((t, v) => t + v, 0);
  return {
    variance,
    annualVol: Math.sqrt(variance),
    dailyVol: Math.sqrt(variance / TRADING_DAYS),
    gross,
    net,
    volOfGross: gross > 0 ? Math.sqrt(variance) / gross : null,
    marketShare,
    contributions: matrix.symbols
      .map((symbol, i) => ({ symbol, dollars: x[i], share: variance > 0 ? (x[i] * sigmaX[i]) / variance : 0 }))
      .filter((c) => c.dollars !== 0),
    missing,
  };
}

// The same portfolio before and after adding a trade's exposures.
export function tradeImpact(holdings = {}, trade = {}, matrix) {
  const before = portfolioRisk(holdings, matrix);
  if (!before) return null;
  const combined = { ...holdings };
  for (const [s, d] of Object.entries(trade)) combined[s] = (combined[s] ?? 0) + d;
  const after = portfolioRisk(combined, matrix);
  return {
    before,
    after,
    change: after.annualVol - before.annualVol,
    dailyChange: after.dailyVol - before.dailyVol,
    missing: [...new Set(Object.keys(trade).filter((s) => !matrix.symbols.includes(s)))],
  };
}

// Delta-equivalent dollar exposure of a Builder scan row: shares plus each option leg's Black-Scholes delta × 100,
// at spot. A Polymarket leg has no share equivalent here and is reported, not counted.
export function rowExposure(row, asOf = row?.asOf ?? new Date().toISOString()) {
  const binaryLegs = row?.binary ? 1 : 0;
  if (!row?.symbol || !(row.spot > 0)) return { exposures: {}, binaryLegs, deltaShares: null };
  const today = String(asOf).slice(0, 10);
  let deltaShares = Number(row.shares) || 0;
  for (const l of row.legs ?? []) {
    const expiry = String(l.expiry ?? row.expiry ?? "").slice(0, 10);
    if (!expiry || expiry < today || !(l.strike > 0)) continue;
    const d = optionDelta({
      type: l.type === "put" ? "put" : "call",
      spot: row.spot,
      strike: l.strike,
      timeYears: Math.max((Date.parse(expiry) - Date.parse(today)) / 86400000 / 365, 1 / 365),
      volatility: l.iv > 0 ? l.iv : row.iv > 0 ? row.iv : row.hv > 0 ? row.hv : 0.3,
    });
    if (Number.isFinite(d)) deltaShares += d * (Number(l.quantity) || 0) * 100;
  }
  return { exposures: { [row.symbol]: deltaShares * row.spot }, binaryLegs, deltaShares };
}
