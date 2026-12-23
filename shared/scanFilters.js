// Filters for the Market scan page: conditions the user sets (field, at least / at most, threshold), kept as named
// filter sets. Pure functions, shared by the server (server/builder/scanFilters.js) and the page.
//
// Every stock of the latest scan gets one flat record of numbers ("metrics") from four sources:
//  - scan:    the live row of the latest scan (today, partial until the close);
//  - bars:    completed daily bars only, so "the last 3 sessions" never includes a half-traded day;
//  - options: one row a day per optionable stock from Tiger's screener: total open interest and the put/call ratio;
//  - chain:   the option chain itself, read once a day for the stocks with the most open interest only, which is
//             what splits open interest into in the money and out of the money.
// A value that is not known (too few bars, no options, not in the chain subset) fails its condition: a filter never
// matches on a guess. A filter says trading or positioning is unusual. It does not say which way the price goes next.

export const FILTER_MIN_BARS = 33; // 3 sessions against the 30 before them
export const FILTER_BACKFILL_BARS = 35; // 5 sessions against the 30 before them
export const OPTION_AVERAGE_DAYS = 20; // "its own average": up to this many earlier stored days
export const OPTION_AVERAGE_MIN_DAYS = 5; // and at least this many, or there is no average yet
export const OPTION_STALE_DAYS = 5; // calendar days after which stored option data is no longer shown as current
export const CONTRACT_SHARES = 100;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const ratio = (a, b) => (a != null && b != null && b > 0 ? a / b : null);
const dayGap = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400_000);

export const FILTER_GROUPS = [
  { id: "volume", label: "Share volume, completed sessions", source: "bars" },
  { id: "price", label: "Price, completed sessions", source: "bars" },
  { id: "today", label: "Today, from the latest scan", source: "scan" },
  { id: "options", label: "Option open interest, all strikes", source: "options" },
  { id: "moneyness", label: "Option open interest by moneyness", source: "chain" },
];

// unit: times (a multiple), percent (stored as a decimal: 0.02 is 2%), contracts, shares, usd, points.
const F = (id, group, label, unit, window, extra = {}) => ({ id, group, label, unit, window, ...extra });
const AVG = `its average over the earlier stored days (up to ${OPTION_AVERAGE_DAYS}, at least ${OPTION_AVERAGE_MIN_DAYS})`;
export const FILTER_FIELDS = [
  F("volume3v30", "volume", "3-day volume against the 30-day average", "times", "Average share volume of the last 3 completed sessions, divided by the average of the 30 sessions before them."),
  F("minDay3v30", "volume", "Quietest of the last 3 days against the 30-day average", "times", "The smallest of the last 3 completed sessions' volumes, divided by the average of the 30 sessions before them. Use it to ask that every one of the 3 days was heavy."),
  F("volume5v30", "volume", "5-day volume against the 30-day average", "times", "Average share volume of the last 5 completed sessions, divided by the average of the 30 sessions before them."),
  F("volume1v30", "volume", "Last day's volume against the 30-day average", "times", "Share volume of the last completed session, divided by the average of the 30 sessions before it."),
  F("avgVolume30", "volume", "Average daily volume", "shares", "Average share volume of the last 30 completed sessions."),
  F("absMove3", "price", "Size of the 3-day price move", "percent", "Change in the closing price over the last 3 completed sessions, up or down, without its sign."),
  F("move3", "price", "3-day price change", "percent", "Change in the closing price over the last 3 completed sessions."),
  F("range3", "price", "3-day price band", "percent", "Highest high minus lowest low of the last 3 completed sessions, as a share of the close before them."),
  F("move5", "price", "5-day price change", "percent", "Change in the closing price over the last 5 completed sessions."),
  F("move20", "price", "20-day price change", "percent", "Change in the closing price over the last 20 completed sessions."),
  F("volumeRatio", "today", "Today's volume pace", "times", "Tiger's volume ratio: the pace of today's trading against the recent average for the same time of day."),
  F("change", "today", "Today's price change", "percent", "Latest price against the previous close."),
  F("absChange", "today", "Size of today's price change", "percent", "Latest price against the previous close, up or down, without its sign."),
  F("flowShare", "today", "Large orders, net", "percent", "Net large-order money today as a share of today's turnover. Above zero is net buying."),
  F("amount", "today", "Today's turnover", "usd", "Dollar value traded today so far."),
  F("marketCap", "today", "Market value", "usd", "Market capitalisation."),
  F("price", "today", "Price", "usd", "Latest price in the scan."),
  F("score", "today", "Activity score", "points", "The scan's 0 to 100 activity score."),
  F("oiSharesToVolume", "options", "Open interest in shares against daily volume", "times", `Total open interest × ${CONTRACT_SHARES} shares, divided by the average daily share volume of the last 30 completed sessions.`),
  F("callOISharesToVolume", "options", "Call open interest in shares against daily volume", "times", `Call open interest × ${CONTRACT_SHARES} shares, divided by the average daily share volume of the last 30 completed sessions.`),
  F("putOISharesToVolume", "options", "Put open interest in shares against daily volume", "times", `Put open interest × ${CONTRACT_SHARES} shares, divided by the average daily share volume of the last 30 completed sessions.`),
  F("totalOI", "options", "Total open interest", "contracts", "Open contracts, calls and puts, all strikes and expiries, as counted before today's open."),
  F("callOI", "options", "Call open interest", "contracts", "Open call contracts, all strikes and expiries: the total split by Tiger's put/call ratio."),
  F("putOI", "options", "Put open interest", "contracts", "Open put contracts, all strikes and expiries: the total split by Tiger's put/call ratio."),
  F("putCallOI", "options", "Put/call open interest ratio", "times", "Put open interest divided by call open interest."),
  F("totalOIvsAvg", "options", "Total open interest against its average", "times", `Total open interest divided by ${AVG}.`, { baseline: true }),
  F("callOIvsAvg", "options", "Call open interest against its average", "times", `Call open interest divided by ${AVG}.`, { baseline: true }),
  F("putOIvsAvg", "options", "Put open interest against its average", "times", `Put open interest divided by ${AVG}.`, { baseline: true }),
  F("totalOIChange", "options", "Total open interest, change on the day before", "percent", "Total open interest against the stored day before it.", { previous: true }),
  F("otmCallOI", "moneyness", "Out-of-the-money call open interest", "contracts", "Open call contracts with a strike at or above the stock price, over the expiries read."),
  F("itmCallOI", "moneyness", "In-the-money call open interest", "contracts", "Open call contracts with a strike below the stock price, over the expiries read."),
  F("otmPutOI", "moneyness", "Out-of-the-money put open interest", "contracts", "Open put contracts with a strike at or below the stock price, over the expiries read."),
  F("itmPutOI", "moneyness", "In-the-money put open interest", "contracts", "Open put contracts with a strike above the stock price, over the expiries read."),
  F("otmCallOIvsAvg", "moneyness", "Out-of-the-money call open interest against its average", "times", `Out-of-the-money call open interest divided by ${AVG}.`, { baseline: true }),
  F("itmCallOIvsAvg", "moneyness", "In-the-money call open interest against its average", "times", `In-the-money call open interest divided by ${AVG}.`, { baseline: true }),
  F("otmPutOIvsAvg", "moneyness", "Out-of-the-money put open interest against its average", "times", `Out-of-the-money put open interest divided by ${AVG}.`, { baseline: true }),
  F("itmPutOIvsAvg", "moneyness", "In-the-money put open interest against its average", "times", `In-the-money put open interest divided by ${AVG}.`, { baseline: true }),
  F("otmCallShare", "moneyness", "Share of call open interest that is out of the money", "percent", "Out-of-the-money call open interest as a share of all call open interest read."),
  F("otmPutShare", "moneyness", "Share of put open interest that is out of the money", "percent", "Out-of-the-money put open interest as a share of all put open interest read."),
];
const FIELD_BY_ID = new Map(FILTER_FIELDS.map((f) => [f.id, f]));
const GROUP_BY_ID = new Map(FILTER_GROUPS.map((g) => [g.id, g]));
export const filterField = (id) => FIELD_BY_ID.get(id) ?? null;
export const fieldSource = (id) => GROUP_BY_ID.get(FIELD_BY_ID.get(id)?.group)?.source ?? null;

// Volume and price facts from completed daily bars, oldest first ({ day, close, high, low, volume }); today's bar
// must not be in unless the session is over. Null until there are 33 bars.
export function volumeStats(bars) {
  const clean = (bars ?? []).filter((b) => num(b?.close) != null && b.close > 0 && num(b?.volume) != null && b.volume >= 0);
  const n = clean.length;
  if (n < FILTER_MIN_BARS) return null;
  const volumes = clean.map((b) => b.volume);
  const closes = clean.map((b) => b.close);
  // Average volume of the 30 bars that come before the last `skip` bars; null when there are not 30.
  const base = (skip) => (n - skip - 30 >= 0 ? mean(volumes.slice(n - skip - 30, n - skip)) : null);
  const base3 = base(3);
  const last3 = clean.slice(n - 3);
  const band = last3.every((b) => num(b.high) != null && num(b.low) != null && b.high >= b.low) ? (Math.max(...last3.map((b) => b.high)) - Math.min(...last3.map((b) => b.low))) / closes[n - 4] : null;
  const move3 = closes[n - 1] / closes[n - 4] - 1;
  return {
    bars: n,
    lastDay: clean[n - 1].day ?? null,
    avgVolume30: base(0),
    volume3v30: ratio(mean(volumes.slice(n - 3)), base3),
    minDay3v30: ratio(Math.min(...volumes.slice(n - 3)), base3),
    volume5v30: ratio(mean(volumes.slice(n - 5)), base(5)),
    volume1v30: ratio(volumes[n - 1], base(1)),
    move3,
    absMove3: Math.abs(move3),
    range3: band,
    move5: closes[n - 1] / closes[n - 6] - 1,
    move20: closes[n - 1] / closes[n - 21] - 1,
  };
}

// Tiger's screener gives total open interest and one ratio of puts to calls. `reading` says which way round the
// ratio is: "put/call" (what the field's name says) or "call/put".
export function splitOpenInterest(total, pcRatio, reading = "put/call") {
  if (num(total) == null || total < 0 || num(pcRatio) == null || pcRatio < 0) return { callOI: null, putOI: null };
  const callOI = reading === "call/put" ? (total * pcRatio) / (1 + pcRatio) : total / (1 + pcRatio);
  return { callOI, putOI: total - callOI };
}

// Which way round the screener's ratio is, judged against chains read for the same stocks: `pairs` are
// { ratio, callOI, putOI } with the last two counted from a chain. Needs ten usable pairs and a clear majority;
// null otherwise (the caller then keeps "put/call").
export function ratioReading(pairs) {
  let asNamed = 0,
    inverted = 0;
  for (const p of pairs ?? []) {
    if (!(p?.ratio > 0) || !(p.callOI > 0) || !(p.putOI > 0)) continue;
    const seen = Math.log(p.putOI / p.callOI);
    const named = Math.abs(seen - Math.log(p.ratio)),
      other = Math.abs(seen + Math.log(p.ratio));
    if (Math.abs(named - other) < 0.1) continue; // a ratio near 1 reads the same both ways
    if (named < other) asNamed += 1;
    else inverted += 1;
  }
  const total = asNamed + inverted;
  if (total < 10) return null;
  if (asNamed >= total * 0.8) return { reading: "put/call", checked: total };
  if (inverted >= total * 0.8) return { reading: "call/put", checked: total };
  return null;
}

// One option chain as four counts. `contracts` are { optionType: "call" | "put", strike, openInterest }. A strike
// equal to the stock price counts as out of the money.
export function chainMoneyness(contracts, spot) {
  if (!(spot > 0)) return null;
  const out = { otmCall: 0, itmCall: 0, otmPut: 0, itmPut: 0, contracts: 0 };
  for (const c of contracts ?? []) {
    const oi = num(c?.openInterest),
      strike = num(c?.strike);
    if (oi == null || oi < 0 || strike == null || strike <= 0) continue;
    const type = String(c.optionType).toLowerCase();
    if (type === "call") out[strike >= spot ? "otmCall" : "itmCall"] += oi;
    else if (type === "put") out[strike <= spot ? "otmPut" : "itmPut"] += oi;
    else continue;
    out.contracts += 1;
  }
  return out.contracts ? out : null;
}

// The latest value of `key` in a day-by-day list against the average of the earlier days.
function againstAverage(history, key) {
  const latest = num(history[history.length - 1]?.[key]);
  const earlier = history.slice(0, -1).slice(-OPTION_AVERAGE_DAYS).map((h) => num(h[key])).filter((v) => v != null);
  return earlier.length >= OPTION_AVERAGE_MIN_DAYS ? ratio(latest, mean(earlier)) : null;
}

// The flat record the conditions read. `row` is a scan row, `bars` its completed daily bars, `options` its
// screener option rows by day ({ day, totalOI, pcRatio }) and `chains` its chain rows by day ({ day, otmCall,
// itmCall, otmPut, itmPut, expiries, complete }), all oldest first. `asOfDay` is the scan's day: option data older
// than OPTION_STALE_DAYS before it is left out.
export function scanMetrics({ row, bars = null, options = null, chains = null, asOfDay = null, reading = "put/call" }) {
  const m = {
    symbol: row.symbol,
    etf: !!row.etf,
    price: num(row.price),
    change: num(row.change),
    absChange: num(row.change) == null ? null : Math.abs(row.change),
    volumeRatio: num(row.volumeRatio),
    amount: num(row.amount),
    marketCap: num(row.marketCap),
    flowShare: num(row.largeFlow) != null && row.amount > 0 ? row.largeFlow / row.amount : null,
    score: num(row.score),
  };
  const stats = volumeStats(bars);
  if (stats) Object.assign(m, stats);
  const fresh = (list) => {
    const day = list?.[list.length - 1]?.day;
    return day && (!asOfDay || dayGap(day, asOfDay) <= OPTION_STALE_DAYS);
  };
  if (fresh(options)) {
    const days = options.map((o) => ({ day: o.day, totalOI: num(o.totalOI), ...splitOpenInterest(o.totalOI, o.pcRatio, reading) }));
    const now = days[days.length - 1],
      before = days[days.length - 2];
    if (now.totalOI != null) {
      Object.assign(m, {
        optionDay: now.day,
        optionDays: days.length,
        totalOI: now.totalOI,
        callOI: now.callOI,
        putOI: now.putOI,
        putCallOI: ratio(now.putOI, now.callOI),
        totalOIvsAvg: againstAverage(days, "totalOI"),
        callOIvsAvg: againstAverage(days, "callOI"),
        putOIvsAvg: againstAverage(days, "putOI"),
        totalOIChange: before?.totalOI > 0 ? now.totalOI / before.totalOI - 1 : null,
        oiSharesToVolume: ratio(now.totalOI * CONTRACT_SHARES, stats?.avgVolume30),
        callOISharesToVolume: ratio(now.callOI == null ? null : now.callOI * CONTRACT_SHARES, stats?.avgVolume30),
        putOISharesToVolume: ratio(now.putOI == null ? null : now.putOI * CONTRACT_SHARES, stats?.avgVolume30),
      });
    }
  }
  if (fresh(chains)) {
    const now = chains[chains.length - 1];
    Object.assign(m, {
      chainDay: now.day,
      chainDays: chains.length,
      chainExpiries: now.expiries ?? null,
      chainComplete: now.complete !== false,
      otmCallOI: num(now.otmCall),
      itmCallOI: num(now.itmCall),
      otmPutOI: num(now.otmPut),
      itmPutOI: num(now.itmPut),
      otmCallOIvsAvg: againstAverage(chains, "otmCall"),
      itmCallOIvsAvg: againstAverage(chains, "itmCall"),
      otmPutOIvsAvg: againstAverage(chains, "otmPut"),
      itmPutOIvsAvg: againstAverage(chains, "itmPut"),
      otmCallShare: ratio(num(now.otmCall), num(now.otmCall) + num(now.itmCall)),
      otmPutShare: ratio(num(now.otmPut), num(now.otmPut) + num(now.itmPut)),
    });
  }
  return m;
}

export const FILTER_LIMITS = { conditions: 12, name: 60, setsPerUser: 50 };

// A filter set as it is stored and run: { name, match: "all" | "any", conditions: [{ field, op: "gte" | "lte",
// value, on }] }. Throws with a plain message when the input cannot be used.
export function sanitizeFilterSet(input) {
  const name = String(input?.name ?? "").trim().replace(/\s+/g, " ");
  if (!name) throw new Error("Give the filter set a name");
  if (name.length > FILTER_LIMITS.name) throw new Error(`A name can be ${FILTER_LIMITS.name} characters at most`);
  const list = Array.isArray(input?.conditions) ? input.conditions : [];
  if (!list.length) throw new Error("A filter set needs at least one condition");
  if (list.length > FILTER_LIMITS.conditions) throw new Error(`A filter set can hold ${FILTER_LIMITS.conditions} conditions at most`);
  const conditions = list.map((c) => {
    if (!filterField(c?.field)) throw new Error(`Unknown field: ${String(c?.field).slice(0, 40)}`);
    if (c.op !== "gte" && c.op !== "lte") throw new Error("A condition is either 'at least' or 'at most'");
    const value = typeof c.value === "string" && c.value.trim() !== "" ? Number(c.value) : c.value;
    if (num(value) == null) throw new Error(`${filterField(c.field).label}: the threshold must be a number`);
    return { field: c.field, op: c.op, value, on: c.on !== false };
  });
  return { name, match: input?.match === "any" ? "any" : "all", conditions };
}

// One record against one set: whether it matches and each active condition's value and outcome.
export function evaluateSet(metrics, set) {
  const checks = set.conditions
    .filter((c) => c.on !== false)
    .map((c) => {
      const value = num(metrics[c.field]);
      return { field: c.field, value, pass: value != null && (c.op === "lte" ? value <= c.value : value >= c.value) };
    });
  return { match: checks.length > 0 && (set.match === "any" ? checks.some((c) => c.pass) : checks.every((c) => c.pass)), checks };
}

// A set run over every record: the matches, how many records were looked at and, per active condition, how many
// had a value at all and how many passed it alone. `kind` is "stocks", "etfs" or "all". Matches are sorted by the
// first active condition, strongest first.
export function runFilterSet(universe, set, { kind = "stocks", limit = 500 } = {}) {
  const pool = (universe ?? []).filter((m) => kind === "all" || (kind === "etfs") === !!m.etf);
  const active = set.conditions.filter((c) => c.on !== false);
  const conditions = active.map((c) => ({ field: c.field, known: 0, passing: 0 }));
  const rows = [];
  for (const metrics of pool) {
    const { match, checks } = evaluateSet(metrics, set);
    checks.forEach((check, i) => {
      if (check.value != null) conditions[i].known += 1;
      if (check.pass) conditions[i].passing += 1;
    });
    if (match) rows.push(metrics);
  }
  const lead = active[0];
  if (lead) {
    const dir = lead.op === "lte" ? 1 : -1;
    rows.sort((a, b) => {
      const x = num(a[lead.field]),
        y = num(b[lead.field]);
      if (x == null || y == null) return (x == null) - (y == null) || a.symbol.localeCompare(b.symbol);
      return dir * (x - y) || a.symbol.localeCompare(b.symbol);
    });
  }
  return { pool: pool.length, matched: rows.length, conditions, rows: rows.slice(0, limit) };
}

// Where a threshold sits: for each field, how many records have a value and the middle, top-tenth and top-hundredth
// values. The page shows these next to a condition so X can be set from the market as it is, not from a guess.
export function fieldDistribution(universe, { kind = "stocks" } = {}) {
  const pool = (universe ?? []).filter((m) => kind === "all" || (kind === "etfs") === !!m.etf);
  const out = {};
  for (const field of FILTER_FIELDS) {
    const values = pool.map((m) => num(m[field.id])).filter((v) => v != null).sort((a, b) => a - b);
    const at = (q) => (values.length ? values[Math.min(values.length - 1, Math.floor(q * values.length))] : null);
    out[field.id] = { known: values.length, p10: at(0.1), p50: at(0.5), p90: at(0.9), p99: at(0.99) };
  }
  return out;
}

// What the option data covers, for the page: how many records carry each kind, as of which day, how many days of
// baseline there are and the smallest total open interest inside the chain subset (a moneyness threshold below it
// can miss stocks that are outside the subset).
export function optionCoverage(universe) {
  const all = universe ?? [];
  const withOptions = all.filter((m) => m.totalOI != null);
  const withChain = all.filter((m) => m.otmCallOI != null);
  const latest = (list, key) => list.map((m) => m[key]).filter(Boolean).sort().pop() ?? null;
  const floor = withChain.map((m) => m.totalOI).filter((v) => v != null).sort((a, b) => a - b)[0] ?? null;
  return {
    names: all.length,
    options: { names: withOptions.length, day: latest(withOptions, "optionDay"), baselineDays: Math.max(0, ...withOptions.map((m) => (m.optionDays ?? 1) - 1)), withAverage: withOptions.filter((m) => m.totalOIvsAvg != null).length },
    chain: { names: withChain.length, day: latest(withChain, "chainDay"), oldestDay: withChain.map((m) => m.chainDay).filter(Boolean).sort()[0] ?? null, baselineDays: Math.max(0, ...withChain.map((m) => (m.chainDays ?? 1) - 1)), withAverage: withChain.filter((m) => m.otmCallOIvsAvg != null).length, incomplete: withChain.filter((m) => m.chainComplete === false).length, smallestTotalOI: floor },
  };
}

// The filter sets that come with the page. They cannot be changed or deleted; the page copies one to change it.
// `finds` is the plain reading, `silent` what it does not say. The thresholds are starting points: see
// docs/topology/04-logic/README.md ("Market scan filters") for where each comes from.
const C = (field, op, value, on = true) => ({ field, op, value, on });
export const BUILT_IN_SETS = [
  {
    id: "volume-surge-3d",
    name: "Three-day volume surge",
    match: "all",
    conditions: [C("volume3v30", "gte", 2)],
    finds: "Stocks whose last 3 sessions traded at least twice their 30-day average volume.",
    silent: "It does not say who traded or why: earnings, an index change and a takeover offer all look the same here.",
  },
  {
    id: "heavy-volume-flat",
    name: "Heavy volume, flat price",
    match: "all",
    conditions: [C("volume3v30", "gte", 2), C("absMove3", "lte", 0.02), C("range3", "lte", 0.08, false)],
    finds: "The same 3-day surge with the close within 2% of where it was before those days: heavy trading that the price absorbed.",
    silent: "It does not say whether the buyer or the seller was the one in a hurry.",
  },
  {
    id: "call-oi-building",
    name: "Call open interest building",
    match: "all",
    conditions: [C("otmCallOI", "gte", 100_000), C("otmCallOIvsAvg", "gte", 1.25), C("callOIvsAvg", "gte", 1.25, false)],
    finds: "Stocks with at least 100,000 out-of-the-money call contracts open and that count 25% above its own average.",
    silent: "Open interest does not say whether the calls were bought or sold, and a call can be a hedge of a short stock position.",
  },
  {
    id: "put-oi-building",
    name: "Put open interest building",
    match: "all",
    conditions: [C("otmPutOI", "gte", 100_000), C("otmPutOIvsAvg", "gte", 1.25), C("putOIvsAvg", "gte", 1.25, false)],
    finds: "Stocks with at least 100,000 out-of-the-money put contracts open and that count 25% above its own average.",
    silent: "Open interest does not say whether the puts were bought or sold, and most puts are bought as protection for stock that is held.",
  },
  {
    id: "options-larger-than-stock",
    name: "Options larger than the stock",
    match: "all",
    conditions: [C("oiSharesToVolume", "gte", 10), C("totalOI", "gte", 20_000)],
    finds: "Stocks whose open option contracts stand for at least 10 days of the stock's own average volume.",
    silent: "Open interest is a stock of positions and volume is a daily flow, and many contracts are far from the price and will never turn into shares.",
  },
  {
    id: "moneyness-split",
    name: "In the money against out of the money",
    match: "any",
    conditions: [C("otmCallOI", "gte", 200_000), C("itmCallOI", "gte", 200_000), C("otmPutOI", "gte", 200_000), C("itmPutOI", "gte", 200_000)],
    finds: "Stocks where any of the four corners (calls or puts, in or out of the money) holds at least 200,000 contracts. Switch conditions off to ask for one corner.",
    silent: "In-the-money open interest grows when the price moves through old strikes, with no new position opened.",
  },
];
export const builtInSet = (id) => BUILT_IN_SETS.find((s) => s.id === id) ?? null;

// A set as one line of plain words, for lists.
export function describeCondition(c) {
  const field = filterField(c.field);
  if (!field) return c.field;
  return `${field.label} ${c.op === "lte" ? "at most" : "at least"} ${formatFilterValue(c.value, field.unit)}`;
}

export function formatFilterValue(value, unit) {
  if (num(value) == null) return "–";
  const big = (v, digits = 1) => {
    const a = Math.abs(v);
    if (a >= 1e9) return `${(v / 1e9).toFixed(digits)}B`;
    if (a >= 1e6) return `${(v / 1e6).toFixed(digits)}M`;
    return Math.round(v).toLocaleString("en-US");
  };
  if (unit === "times") return `${Math.abs(value) >= 100 ? value.toFixed(0) : Math.abs(value) >= 10 ? value.toFixed(1) : value.toFixed(2)}×`;
  if (unit === "percent") return `${value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(1)}%`;
  if (unit === "contracts") return `${big(value)} contracts`;
  if (unit === "shares") return `${big(value)} shares`;
  if (unit === "usd") return Math.abs(value) >= 1e6 ? `$${big(value)}` : `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return String(Math.round(value * 100) / 100);
}
