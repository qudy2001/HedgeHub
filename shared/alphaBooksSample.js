// Sample data for the Alpha books page in demo mode: made-up numbers in the shape of shared/alphaScan.js
// buildDataset(), from a small seeded factor model, so the demo is the same on every load. Real tickers, invented
// prices: the page marks it "Sample data".

const SECTORS = ["Technology", "Financials", "Health Care", "Discretionary", "Staples", "Energy", "Industrials", "Materials", "Utilities", "Real Estate", "Communication"];
const ETFS = ["XLK", "XLF", "XLV", "XLY", "XLP", "XLE", "XLI", "XLB", "XLU", "XLRE", "XLC"];
// [ticker, name, sector, books, beta, own weekly swing, weekly drift, growth %, P/E]
const STOCKS = [
  ["NVDA", "NVIDIA Corporation", 0, "g", 1.7, 0.045, 0.004, 62, 34], ["MSFT", "Microsoft Corporation", 0, "gb", 0.95, 0.02, 0.003, 15, 31], ["AVGO", "Broadcom Inc.", 0, "g", 1.35, 0.035, 0.004, 28, 38],
  ["ANET", "Arista Networks", 0, "g", 1.3, 0.04, 0.004, 24, 41], ["CRWD", "CrowdStrike Holdings", 0, "gs", 1.4, 0.05, 0.005, 31, null], ["PLTR", "Palantir Technologies", 0, "gs", 1.8, 0.065, 0.008, 36, 180],
  ["JPM", "JPMorgan Chase & Co.", 1, "g", 1.05, 0.025, 0.003, 9, 13], ["V", "Visa Inc.", 1, "gb", 0.85, 0.018, 0.003, 11, 29], ["CME", "CME Group", 1, "b", 0.3, 0.02, 0.002, 6, 24], ["CB", "Chubb Limited", 1, "b", 0.45, 0.02, 0.002, 7, 12],
  ["LLY", "Eli Lilly and Company", 2, "gb", 0.45, 0.035, 0.005, 38, 44], ["ISRG", "Intuitive Surgical", 2, "g", 1.1, 0.03, 0.004, 19, 62], ["ABBV", "AbbVie Inc.", 2, "b", 0.4, 0.022, 0.002, 6, 19], ["JNJ", "Johnson & Johnson", 2, "b", 0.3, 0.016, 0.001, 4, 16],
  ["MRNA", "Moderna, Inc.", 2, "s", 1.2, 0.08, 0.004, -20, null], ["AMZN", "Amazon.com, Inc.", 3, "g", 1.2, 0.03, 0.003, 13, 36], ["BKNG", "Booking Holdings", 3, "g", 1.1, 0.028, 0.003, 12, 27], ["MCD", "McDonald's Corporation", 3, "b", 0.5, 0.016, 0.002, 4, 25],
  ["CVNA", "Carvana Co.", 3, "s", 2.2, 0.09, 0.012, 22, 95], ["COST", "Costco Wholesale", 4, "gb", 0.7, 0.018, 0.003, 8, 52], ["KO", "Coca-Cola Company", 4, "b", 0.25, 0.013, 0.001, 3, 24], ["PG", "Procter & Gamble", 4, "b", 0.3, 0.013, 0.001, 3, 23],
  ["CELH", "Celsius Holdings", 4, "gs", 1.3, 0.07, 0.006, 40, 70], ["XOM", "Exxon Mobil", 5, "gb", 0.6, 0.03, 0.002, 2, 14], ["EOG", "EOG Resources", 5, "b", 0.7, 0.033, 0.002, 4, 11], ["LNG", "Cheniere Energy", 5, "g", 0.65, 0.03, 0.003, 9, 13],
  ["GE", "GE Aerospace", 6, "g", 1.15, 0.028, 0.004, 17, 39], ["FIX", "Comfort Systems USA", 6, "g", 1.3, 0.04, 0.006, 25, 30], ["WM", "Waste Management", 6, "b", 0.5, 0.015, 0.002, 6, 31], ["AVAV", "AeroVironment", 6, "s", 1.1, 0.07, 0.008, 30, 110],
  ["NEM", "Newmont Corporation", 7, "gb", 0.35, 0.04, 0.003, 14, 15], ["LIN", "Linde plc", 7, "b", 0.75, 0.018, 0.002, 5, 29], ["NEE", "NextEra Energy", 8, "b", 0.5, 0.022, 0.001, 7, 22], ["CEG", "Constellation Energy", 8, "gs", 1.0, 0.05, 0.007, 12, 33],
  ["O", "Realty Income", 9, "b", 0.55, 0.02, 0.001, 5, 48], ["WELL", "Welltower Inc.", 9, "g", 0.75, 0.022, 0.003, 18, 90], ["META", "Meta Platforms", 10, "g", 1.25, 0.035, 0.004, 21, 26], ["NFLX", "Netflix, Inc.", 10, "g", 1.1, 0.038, 0.004, 15, 42],
  ["RDDT", "Reddit, Inc.", 10, "s", 1.9, 0.09, 0.012, 68, 120], ["TMUS", "T-Mobile US", 10, "b", 0.45, 0.018, 0.002, 7, 23], ["HOOD", "Robinhood Markets", 1, "s", 2.0, 0.08, 0.011, 58, 60], ["ASTS", "AST SpaceMobile", 10, "s", 2.1, 0.11, 0.012, 0, null],
];
// Blow-off candidates that have already rolled over (the rest are still near their highs: "on watch").
const TURNED = new Set(["MRNA", "CELH", "AVAV", "ASTS", "CVNA"]);

function seeded(seed) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Sum of uniforms: close enough to a bell curve for sample data.
  return () => (uniform() + uniform() + uniform() + uniform() - 2) * 1.732;
}

export function sampleAlphaData(asOf = "2026-12-18", weeksCount = 261) {
  const normal = seeded(5);
  const end = Date.parse(`${asOf}T12:00:00Z`);
  const weeks = Array.from({ length: weeksCount }, (_, i) => new Date(end - (weeksCount - 1 - i) * 7 * 86400e3).toISOString().slice(0, 10));
  // The market: a mild upward drift with two sell-offs, so crash numbers have something to measure.
  const market = weeks.map((_, t) => 0.006 + 0.022 * normal() + (t >= 28 && t < 42 ? -0.012 : 0) + (t >= 168 && t < 173 ? -0.018 : 0));
  const sectorMoves = SECTORS.map(() => weeks.map(() => 0.011 * normal()));
  const total = (series, from, to = series.length) => series.slice(from, to).reduce((v, r) => v * (1 + r), 1) - 1;
  const fall = (series) => {
    let value = 1,
      peak = 1,
      worst = 0;
    for (const r of series) {
      value *= 1 + r;
      peak = Math.max(peak, value);
      worst = Math.min(worst, value / peak - 1);
    }
    return worst;
  };
  const round = (v, d = 3) => Number(v.toFixed(d));
  const stocks = STOCKS.map(([symbol, name, sector, books, beta, swing, drift, growth, pe], k) => {
    const short = books.includes("s");
    const returns = weeks.map((_, t) => {
      let r = beta * market[t] + 0.6 * sectorMoves[sector][t] + 0.7 * swing * normal() + (drift - beta * 0.006);
      if (short && t >= weeksCount - 30) r += 0.018; // the run-up
      if (TURNED.has(symbol) && t >= weeksCount - 5) r -= 0.055; // … and the turn
      return r;
    });
    const prices = returns.reduce((list, r) => [...list, list.at(-1) * (1 + r)], [40 + 11 * k]);
    const price = prices.at(-1),
      high = Math.max(...prices.slice(-52)),
      average = (n) => prices.slice(-n).reduce((a, b) => a + b, 0) / n;
    return {
      s: symbol, n: name, g: SECTORS[sector], ind: SECTORS[sector], cap: round(12 + ((k * 137) % 400) * (books.includes("s") ? 0.1 : 1), 1), px: round(price, 2), books,
      beta: round(beta, 2), r2: round(Math.min(0.8, 0.12 + beta * 0.2), 2), tailKind: swing > 0.06 ? "fat" : "normal",
      r1: round(total(returns, -4)), r3: round(total(returns, -13)), r6: round(total(returns, -26)), r12: round(total(returns, -52)), m121: round(total(returns, -52, -4)), dd5: round(fall(returns)),
      hi52: round(high, 2), sma50: round(average(10), 2), sma200: round(average(40), 2), runPeak: round(high / prices.at(-53) - 1, 2), since: null, listed: symbol === "RDDT" ? "2026-03-21" : null,
      revG: growth, epsG: round(growth * 1.4, 1), up: round(0.22 - (short ? 0.3 : 0) + 0.1 * normal()), rec: round(1.4 + (short ? 1 : 0) + 0.3 * Math.abs(normal()), 2), pe, ps: round(2 + growth / 6, 1),
      roic: round(8 + growth / 2, 1), margin: round(pe == null ? -6 : 12 + growth / 4, 1), div: books.includes("b") ? round(1 + (k % 4) * 0.6, 1) : null, earn: null,
      scanG: 50 + ((k * 17) % 40), scanB: 45 + ((k * 23) % 45), scanS: 50 + ((k * 29) % 45), q: pe == null ? 15 : 45 + ((k * 13) % 50), real: weeksCount,
      w: returns.map((r) => Math.round(r * 1e4)),
    };
  });
  const flag = (f) => stocks.filter((s) => s.books.includes(f)).length;
  return {
    asOf,
    from: weeks[0],
    weeks,
    sample: true,
    funnel: { universe: 1682, liquid: 1236, growth: flag("g"), bearPool: 875, bear: flag("b"), blowOffPool: 66, short: flag("s"), candidates: stocks.length },
    regime: { spyVs200: 0.021, spyOffHigh: -0.034, above200: 0.56, up3m: 0.58 },
    spy: { w: market.map((r) => Math.round(r * 1e4)), r6: round(total(market, -26)), r12: round(total(market, -52)), dd5: round(fall(market)) },
    sectors: Object.fromEntries(SECTORS.map((name, i) => [name, { etf: ETFS[i], r6: round(total(market.map((m, t) => m + 0.6 * sectorMoves[i][t]), -26)), r12: null }])),
    skipped: [],
    stocks,
  };
}

// What the desk "knows" in the demo: a few stocks with signals, one with a high risk grade, the rest silent.
export function sampleAlphaDesk(now = Date.now()) {
  const at = (days) => new Date(now - days * 86400e3).toISOString();
  const cover = (research, social, risk) => ({ research: { on: research != null, at: research != null ? at(research) : null, topics: research != null ? 2 : 0 }, social: { on: social != null, at: social != null ? at(social) : null, snapshots: social != null ? 3 : 0 }, risk: { on: risk != null, at: risk != null ? at(risk) : null, platforms: risk != null ? ["claude"] : [] }, seekingAlpha: research != null });
  const signal = (lean, direction, text, tailRisk, tolerancePoints, coverage) => ({ lean, hasSignal: text != null, direction, text, groups: [], tolerancePoints, tailRisk, riskText: tailRisk != null ? `AI tail risk ${tailRisk} of 5 (claude)` : null, coverage });
  return {
    available: true,
    canTrack: true,
    regime: { bull: 62, bear: 48, updated: at(0).slice(0, 10) },
    signals: {
      NVDA: signal(-0.22, "Bearish", "Social & News: 4 topic readings lean bearish; strongest is \"NVDA: export rules\".", 3, -2, cover(0, 1, 1)),
      MSFT: signal(0.31, "Bullish", "Seeking Alpha: Quant Strong Buy, Wall Street Buy.", 2, 0, cover(1, 2, 2)),
      LLY: signal(0.18, "Bullish", "Social & News: 2 topic readings lean bullish; strongest is \"LLY: obesity pill data\".", null, null, cover(2, 3, null)),
      PLTR: signal(0.05, "Neutral", "Social & News: 3 topic readings are mixed.", 4, -5, cover(0, 0, 0)),
      MRNA: signal(-0.35, "Bearish", "Social & News: 2 topic readings lean bearish; strongest is \"MRNA: trial readout\".", 4, -5, cover(1, 1, 1)),
    },
    tracking: { NVDA: { since: at(9), riskList: true }, MSFT: { since: at(9), riskList: true }, LLY: { since: at(4), riskList: true }, PLTR: { since: at(2), riskList: true } },
  };
}
