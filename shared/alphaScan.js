// Alpha books, step 1: the three market scans and the data set the page scores from. Pure functions.
//
// The hourly market scan (shared/marketScan.js) says where trading is unusual today. These scans answer a
// different question once a day: of every liquid US stock, which are worth holding in a rising market (growth),
// which in a falling one (bear), and which ran so far that they may be worth shorting once they turn (short).
//
//   universe (one screener row per stock, server/builder/alphaData.js)
//     -> liquid (price, size and daily turnover floors)
//       -> three candidate lists, each ranked by its own composite of cross-sectional percentiles
//         -> data set: every candidate with five years of weekly returns, for shared/alphaBooks.js

import { marketBetaSplit, returnShape } from "./quantStats.js";

export const SCAN_LIMITS = {
  minCap: 2e9, // the hourly market scan's floor
  minPrice: 5,
  minDollarVolume: 50e6, // 30-day average shares × price
  growth: 150,
  growthPerSector: [9, 24], // at least, at most
  bear: 80,
  bearPerSector: [3, 16],
  bearMaxBeta: 1.1,
  short: 60,
  freshListingDays: 730,
  minWeeks: 21, // a candidate with less history is left out
};

export const SECTOR_ETFS = {
  Technology: "XLK",
  Financials: "XLF",
  "Health Care": "XLV",
  Discretionary: "XLY",
  Staples: "XLP",
  Energy: "XLE",
  Industrials: "XLI",
  Materials: "XLB",
  Utilities: "XLU",
  "Real Estate": "XLRE",
  Communication: "XLC",
};
export const BENCHMARK = "SPY";
export const HISTORY_SYMBOLS = [BENCHMARK, ...Object.values(SECTOR_ETFS)];

// The screener's columns, in the order they are asked for, and the name each takes in a universe row.
export const UNIVERSE_COLUMNS = [
  ["name", "symbol"],
  ["description", "name"],
  ["close", "price"],
  ["market_cap_basic", "cap"],
  ["sector", "sector"],
  ["industry", "industry"],
  ["typespecs", "specs"],
  ["beta_1_year", "beta1y"],
  ["average_volume_30d_calc", "avgVolume"],
  ["Perf.1M", "perf1m"],
  ["Perf.3M", "perf3m"],
  ["Perf.6M", "perf6m"],
  ["Perf.Y", "perf1y"],
  ["Perf.All", "perfAll"],
  ["Volatility.M", "volatility"],
  ["price_earnings_ttm", "pe"],
  ["price_sales_current", "ps"],
  ["earnings_per_share_diluted_yoy_growth_ttm", "epsGrowth"],
  ["total_revenue_yoy_growth_ttm", "revGrowth"],
  ["return_on_invested_capital", "roic"],
  ["net_margin", "netMargin"],
  ["free_cash_flow_margin_ttm", "fcfMargin"],
  ["price_52_week_high", "high52"],
  ["High.6M", "high6m"],
  ["SMA50", "sma50"],
  ["SMA200", "sma200"],
  ["recommendation_mark", "recommendation"],
  ["price_target_average", "target"],
  ["dividends_yield", "dividendYield"],
  ["earnings_release_next_date", "nextEarnings"],
  ["ipo_offer_date", "listedAt"],
];

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const round = (v, digits = 3) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(digits)));
const isoDay = (seconds) => (num(seconds) ? new Date(seconds * 1000).toISOString().slice(0, 10) : null);

// One screener answer row ({ d: [...] } in UNIVERSE_COLUMNS order) as a universe row. Percentages stay percentages
// here, as the screener gives them; the data set turns them into fractions.
export function universeRow(values = []) {
  const row = {};
  UNIVERSE_COLUMNS.forEach(([, key], i) => {
    const v = values[i];
    row[key] = typeof v === "string" || Array.isArray(v) ? v : num(v);
  });
  row.symbol = String(row.symbol ?? "").trim().toUpperCase();
  if (!row.symbol || !(row.price > 0) || !(row.cap > 0)) return null;
  return row;
}

// The screener's 20 sectors as the 11 that have a sector ETF. A few large names sit in a different sector there
// than the one their ETF holds them in; those are listed by ticker.
const BY_TICKER = {
  Communication: ["GOOGL", "GOOG", "META", "NFLX", "DIS", "TMUS", "T", "VZ", "CMCSA", "CHTR", "EA", "TTWO", "WBD", "RBLX", "SPOT", "PINS", "SNAP", "RDDT", "LYV", "FOXA", "FOX", "OMC", "MTCH"],
  Staples: ["WMT", "COST", "TGT", "KR", "DG", "DLTR", "SYY", "BJ", "SFM", "ACI", "CASY", "USFD", "PFGC"],
  Financials: ["SPGI", "MCO", "MSCI", "V", "MA", "PYPL", "FI", "FIS", "GPN", "COIN", "HOOD", "FDS", "NDAQ", "ICE", "CME", "CBOE", "AXP", "COF", "SYF", "BLK", "KKR", "BX", "APO"],
};
const TICKER_SECTOR = new Map(Object.entries(BY_TICKER).flatMap(([sector, list]) => list.map((s) => [s, sector])));
export function sectorOf({ symbol, sector, industry } = {}) {
  const fixed = TICKER_SECTOR.get(symbol);
  if (fixed) return fixed;
  const i = industry ?? "";
  switch (sector) {
    case "Finance":
      return /Real Estate/.test(i) ? "Real Estate" : "Financials";
    case "Electronic Technology":
      return /Aerospace/.test(i) ? "Industrials" : "Technology";
    case "Technology Services":
      return "Technology";
    case "Health Technology":
    case "Health Services":
      return "Health Care";
    case "Retail Trade":
      return /Food Retail|Drugstore|Discount/.test(i) ? "Staples" : "Discretionary";
    case "Consumer Non-Durables":
      return /Apparel|Footwear/.test(i) ? "Discretionary" : "Staples";
    case "Consumer Durables":
      return "Discretionary";
    case "Consumer Services":
      return /Media|Broadcasting|Cable|Movies|Publishing/.test(i) ? "Communication" : "Discretionary";
    case "Communications":
      return "Communication";
    case "Energy Minerals":
      return "Energy";
    case "Industrial Services":
      return /Oil|Drilling|Pipelines/.test(i) ? "Energy" : "Industrials";
    case "Utilities":
      return "Utilities";
    case "Process Industries":
    case "Non-Energy Minerals":
      return "Materials";
    case "Distribution Services":
      return /Medical/.test(i) ? "Health Care" : /Food/.test(i) ? "Staples" : "Industrials";
    case "Miscellaneous":
      return "Financials";
    default:
      return "Industrials"; // Producer Manufacturing, Transportation, Commercial Services
  }
}

// Rank of a value among the liquid stocks, 0 (lowest) to 1 (highest). A missing value sits in the middle.
export function percentileRank(list, get, { higher = true } = {}) {
  const sorted = list.map(get).filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  return (item) => {
    const v = get(item);
    if (v == null || !Number.isFinite(v) || sorted.length < 2) return 0.5;
    let lo = 0,
      hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    const p = lo / (sorted.length - 1);
    return higher ? p : 1 - p;
  };
}

const extension = (r) => (r.sma200 > 0 ? r.price / r.sma200 : null);
// How far the price ran to its six-month high, against where it stood a year ago.
const runToPeak = (r) => {
  const yearAgo = r.perf1y != null ? r.price / (1 + r.perf1y / 100) : null;
  return yearAgo > 0 && r.high6m > 0 ? r.high6m / yearAgo - 1 : null;
};

// The best of every sector first, so each sector can be held, then the best of the rest up to `total`.
function pickBySector(list, key, total, [atLeast, atMost]) {
  const chosen = new Map(),
    bySector = new Map(),
    count = new Map();
  for (const r of list) bySector.set(r.sectorName, [...(bySector.get(r.sectorName) ?? []), r]);
  const add = (r) => {
    chosen.set(r.symbol, r);
    count.set(r.sectorName, (count.get(r.sectorName) ?? 0) + 1);
  };
  for (const rows of bySector.values()) rows.sort((a, b) => b[key] - a[key]).slice(0, atLeast).forEach(add);
  for (const r of [...list].sort((a, b) => b[key] - a[key])) {
    if (chosen.size >= total) break;
    if (!chosen.has(r.symbol) && (count.get(r.sectorName) ?? 0) < atMost) add(r);
  }
  return chosen;
}

// rows: universe rows. `keep` names stocks that stay candidates of a book whatever the scan says (what the user
// already holds there); `follow` names stocks to add to the growth list when they are liquid (what the desk
// already researches). Returns the candidates, each marked with the books it is a candidate for.
export function buildScans(rows = [], { now = Date.now(), keep = {}, follow = [], limits = SCAN_LIMITS } = {}) {
  const universe = rows.filter((r) => r && (!Array.isArray(r.specs) || r.specs.includes("common")) && r.cap >= limits.minCap);
  const liquid = universe.filter((r) => r.price >= limits.minPrice && (r.avgVolume ?? 0) * r.price >= limits.minDollarVolume);
  const P = {
    rev: percentileRank(liquid, (r) => r.revGrowth),
    eps: percentileRank(liquid, (r) => r.epsGrowth),
    roic: percentileRank(liquid, (r) => r.roic),
    margin: percentileRank(liquid, (r) => r.netMargin),
    fcf: percentileRank(liquid, (r) => r.fcfMargin),
    m6: percentileRank(liquid, (r) => r.perf6m),
    m12: percentileRank(liquid, (r) => r.perf1y),
    sma: percentileRank(liquid, extension),
    upside: percentileRank(liquid, (r) => (r.target > 0 ? r.target / r.price - 1 : null)),
    rec: percentileRank(liquid, (r) => r.recommendation, { higher: false }),
    calm: percentileRank(liquid, (r) => r.volatility, { higher: false }),
    wild: percentileRank(liquid, (r) => r.volatility),
    lowBeta: percentileRank(liquid, (r) => r.beta1y, { higher: false }),
    dividend: percentileRank(liquid, (r) => r.dividendYield ?? 0),
    run: percentileRank(liquid, runToPeak),
    sales: percentileRank(liquid, (r) => r.ps),
  };
  for (const r of liquid) {
    r.sectorName = sectorOf(r);
    r.listedDays = r.listedAt ? Math.round((now - r.listedAt * 1000) / 86400e3) : null;
    r.fresh = r.listedDays != null && r.listedDays >= 0 && r.listedDays <= limits.freshListingDays;
    r.runPeak = runToPeak(r);
    const growth = 0.6 * P.rev(r) + 0.4 * P.eps(r),
      quality = 0.4 * P.roic(r) + 0.3 * P.margin(r) + 0.3 * P.fcf(r),
      trend = 0.4 * P.m6(r) + 0.35 * P.m12(r) + 0.25 * P.sma(r),
      analyst = 0.6 * P.upside(r) + 0.4 * P.rec(r),
      calm = P.calm(r);
    r.quality = quality;
    r.scanGrowth = 100 * (0.3 * growth + 0.25 * quality + 0.25 * trend + 0.1 * analyst + 0.1 * calm);
    r.scanBear = 100 * (0.3 * P.lowBeta(r) + 0.25 * calm + 0.25 * quality + 0.1 * P.dividend(r) + 0.1 * P.m12(r));
    r.scanShort = 100 * (0.35 * P.run(r) + 0.2 * P.wild(r) + 0.2 * (1 - quality) + 0.15 * (r.fresh ? 1 : 0) + 0.1 * P.sales(r));
    const e = extension(r);
    // Ran far and still well above its 200-day average, or a listing under two years old trading above its debut.
    r.blowOff =
      (r.perf3m ?? 0) >= 50 || (r.perf6m ?? 0) >= 90 || (e ?? 0) >= 1.6 || ((r.runPeak ?? 0) >= 1.2 && (e ?? 0) >= 1.2) || (r.fresh && (r.perfAll ?? 0) >= 40 && (e ?? 1.2) >= 1.1);
  }
  const bySymbol = new Map(liquid.map((r) => [r.symbol, r]));
  const known = new Map(universe.map((r) => [r.symbol, r]));
  const growth = pickBySector(liquid, "scanGrowth", limits.growth, limits.growthPerSector);
  for (const s of follow) if (bySymbol.has(s)) growth.set(s, bySymbol.get(s));
  const bearPool = liquid.filter((r) => (r.beta1y ?? 9) < limits.bearMaxBeta);
  const bear = pickBySector(bearPool, "scanBear", limits.bear, limits.bearPerSector);
  const blowOff = liquid.filter((r) => r.blowOff);
  const short = new Map([...blowOff].sort((a, b) => b.scanShort - a.scanShort).slice(0, limits.short).map((r) => [r.symbol, r]));
  const lists = { growth, bear, short };
  // A holding that left the scan stays a candidate of its book, so it can still be scored and sold.
  const dropped = [];
  for (const [book, symbols] of Object.entries(keep)) {
    if (!lists[book]) continue;
    for (const s of symbols ?? []) {
      const r = bySymbol.get(s) ?? known.get(s);
      if (!r) dropped.push(s);
      else if (!lists[book].has(s)) {
        if (!r.sectorName) Object.assign(r, { sectorName: sectorOf(r), quality: 0.5, scanGrowth: 0, scanBear: 0, scanShort: 0, runPeak: runToPeak(r), listedDays: null, fresh: false });
        r.kept = true;
        lists[book].set(s, r);
      }
    }
  }
  const all = new Map();
  for (const [flag, list] of [["g", growth], ["b", bear], ["s", short]])
    for (const [symbol, r] of list) {
      r.books = (r.books ?? "") + flag;
      all.set(symbol, r);
    }
  const withAverage = liquid.filter((r) => extension(r) != null),
    with3m = liquid.filter((r) => r.perf3m != null);
  return {
    counts: { universe: universe.length, liquid: liquid.length, growth: growth.size, bearPool: bearPool.length, bear: bear.size, blowOffPool: blowOff.length, short: short.size },
    breadth: {
      above200: withAverage.length ? withAverage.filter((r) => extension(r) > 1).length / withAverage.length : null,
      up3m: with3m.length ? with3m.filter((r) => r.perf3m > 0).length / with3m.length : null,
    },
    dropped: [...new Set(dropped)],
    rows: [...all.values()],
  };
}

// ---- weekly returns --------------------------------------------------------------------------------------
// A week runs Monday to Sunday (UTC); its close is the last trading day's close.
export function weekKey(date) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
const weeklyCloses = (bars) => {
  const closes = new Map();
  for (const b of bars) if (b?.date && b.close > 0) closes.set(weekKey(b.date), b.close);
  return closes;
};
const change = (bars, back, skip = 0) => (bars.length > back ? bars.at(-1 - skip).close / bars.at(-1 - back).close - 1 : null);
export function worstFall(bars) {
  let peak = 0,
    worst = 0;
  for (const b of bars) {
    peak = Math.max(peak, b.close);
    worst = Math.min(worst, b.close / peak - 1);
  }
  return worst;
}

// scans: buildScans() output. bars: { SYMBOL: [{ date, close }] } oldest first, dividend-adjusted, with SPY and the
// sector ETFs. Weekly returns are stored in basis points (integers) to keep the file small. A stock listed inside
// the window takes its sector ETF's return for the weeks before its listing, and says how many weeks are its own.
export function buildDataset({ scans, bars = {}, weeks: keepWeeks = 261, limits = SCAN_LIMITS } = {}) {
  const spy = bars[BENCHMARK] ?? [];
  if (spy.length < 60) throw new Error("No benchmark history: the data set needs SPY's daily bars");
  const spyCloses = weeklyCloses(spy);
  const weeks = [...spyCloses.keys()].sort().slice(-(keepWeeks + 1));
  const weekEnd = new Map();
  for (const b of spy) weekEnd.set(weekKey(b.date), b.date);
  const returnsOf = (list) => {
    const closes = weeklyCloses(list);
    return weeks.slice(1).map((w, i) => (closes.has(w) && closes.has(weeks[i]) ? closes.get(w) / closes.get(weeks[i]) - 1 : null));
  };
  const bp = (v) => (v == null ? null : Math.round(v * 1e4));
  const sectors = {};
  for (const [name, etf] of Object.entries(SECTOR_ETFS)) {
    const list = bars[etf] ?? [];
    sectors[name] = { etf, r6: round(change(list, 126)), r12: round(change(list, 252)), w: returnsOf(list).map((v) => bp(v) ?? 0) };
  }
  const pctOf = (v) => (v == null ? null : round(v / 100));
  const stocks = [],
    skipped = [];
  for (const r of scans.rows) {
    const list = bars[r.symbol] ?? [];
    if (list.length < limits.minWeeks * 5) {
      skipped.push(r.symbol);
      continue;
    }
    const split = marketBetaSplit(list, spy),
      shape = returnShape(list),
      own = returnsOf(list),
      sector = sectors[r.sectorName];
    stocks.push({
      s: r.symbol,
      n: r.name,
      g: r.sectorName,
      ind: r.industry,
      cap: Math.round(r.cap / 1e8) / 10, // $ billions
      px: r.price,
      books: r.books,
      kept: r.kept || undefined,
      beta: round(split.beta, 2),
      r2: round(split.marketShare, 2),
      tailKind: shape.verdict?.kind ?? null,
      r1: pctOf(r.perf1m),
      r3: pctOf(r.perf3m),
      r6: round(change(list, 126)) ?? pctOf(r.perf6m),
      r12: round(change(list, 252)),
      m121: round(change(list, 252, 21)),
      dd5: round(worstFall(list)),
      hi52: r.high52,
      sma50: round(r.sma50, 2),
      sma200: round(r.sma200, 2),
      runPeak: round(r.runPeak, 2),
      since: pctOf(r.perfAll),
      listed: r.listedDays != null && r.listedDays <= 1100 ? isoDay(r.listedAt) : null,
      revG: round(r.revGrowth, 1),
      epsG: round(r.epsGrowth, 1),
      up: r.target > 0 ? round(r.target / r.price - 1) : null,
      rec: round(r.recommendation, 2),
      pe: round(r.pe, 1),
      ps: round(r.ps, 1),
      roic: round(r.roic, 1),
      margin: round(r.netMargin, 1),
      div: round(r.dividendYield, 1),
      earn: isoDay(r.nextEarnings),
      scanG: Math.round(r.scanGrowth),
      scanB: Math.round(r.scanBear),
      scanS: Math.round(r.scanShort),
      q: Math.round((r.quality ?? 0.5) * 100),
      real: own.filter((v) => v != null).length,
      w: own.map((v, i) => bp(v) ?? sector?.w[i] ?? 0),
    });
  }
  const last = spy.at(-1).close,
    average200 = spy.slice(-200).reduce((t, b) => t + b.close, 0) / Math.min(200, spy.length),
    high252 = Math.max(...spy.slice(-252).map((b) => b.close));
  return {
    asOf: spy.at(-1).date,
    from: weekEnd.get(weeks[1]),
    weeks: weeks.slice(1).map((w) => weekEnd.get(w)),
    funnel: { ...scans.counts, candidates: stocks.length },
    regime: { spyVs200: round(last / average200 - 1), spyOffHigh: round(last / high252 - 1), above200: round(scans.breadth.above200), up3m: round(scans.breadth.up3m) },
    spy: { w: returnsOf(spy).map((v) => bp(v) ?? 0), r6: round(change(spy, 126)), r12: round(change(spy, 252)), dd5: round(worstFall(spy)) },
    sectors: Object.fromEntries(Object.entries(sectors).map(([name, s]) => [name, { etf: s.etf, r6: s.r6, r12: s.r12 }])),
    skipped,
    stocks,
  };
}
