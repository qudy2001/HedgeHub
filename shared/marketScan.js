// Market-wide scan: turns one row per stock from Tiger's screener (server/builder/marketScan.js) into volume and
// price patterns and an activity score. Pure functions, shared by the server and the Market scan page.
//
// Two kinds of pattern:
//  - today's, read from the row itself. Tiger's volume ratio compares the pace of today's trading with the recent
//    average for the same time of day, so these hold at any hour of the session.
//  - multi-day ones, read from completed daily bars only. Today's volume is partial until the close, so these are
//    "as of the last close" and do not change during the day.
// A pattern says that trading is unusual. It does not say which way the price goes next.

export const SCAN_GROUPS = [
  { id: "surge", label: "Volume up" },
  { id: "quiet", label: "Volume down" },
  { id: "other", label: "Other" },
];

export const SCAN_TAGS = [
  { id: "surge-flat", group: "surge", label: "Volume surge, flat price", weight: 25, reading: "Heavy trading that the price absorbed. Large buyers and sellers met; direction is open." },
  { id: "multi-day-surge-flat", group: "surge", label: "Days of heavy volume, no progress", weight: 25, history: true, reading: "Three sessions of heavy trading with the price where it started: steady buying or selling into the other side." },
  { id: "surge-breakout", group: "surge", label: "Breakout on volume", weight: 25, reading: "A new high with heavy trading behind it." },
  { id: "surge-reversal", group: "surge", label: "Sold off, bought back", weight: 20, reading: "Fell hard on heavy volume and closed near the day's high: the selling was taken up." },
  { id: "hour-surge", group: "surge", label: "Sudden hour", weight: 20, reading: "The last hour traded far more than this hour usually does." },
  { id: "surge-up", group: "surge", label: "Up on volume", weight: 12, reading: "A large rise with heavy trading." },
  { id: "surge-down", group: "surge", label: "Down on volume", weight: 12, reading: "A large fall with heavy trading." },
  { id: "quiet-range", group: "quiet", label: "Quiet and tight", weight: 20, history: true, reading: "Volume and daily range have both shrunk for a week. Often comes before a larger move." },
  { id: "quiet-pullback", group: "quiet", label: "Pullback on low volume", weight: 15, history: true, reading: "A dip inside a rising month with little selling behind it." },
  { id: "rise-fading-volume", group: "quiet", label: "New high, fading volume", weight: 15, history: true, reading: "The price is at a 20-day high while fewer shares trade each day: the rise is losing support." },
  { id: "quiet-decline", group: "quiet", label: "Drifting down, no volume", weight: 12, history: true, reading: "Three lower closes on light trading: nobody is buying the dip, nobody is rushing out." },
  { id: "dry-up", group: "quiet", label: "Volume dried up", weight: 10, reading: "Trading at half the usual pace or less." },
  { id: "holds-up", group: "other", label: "Up while the market falls", weight: 15, reading: "Rose on a day the market fell 1% or more." },
];
const TAG_BY_ID = new Map(SCAN_TAGS.map((t) => [t.id, t]));
export const scanTag = (id) => TAG_BY_ID.get(id) ?? null;

export const SCAN_THRESHOLDS = {
  surgeRatio: 2,
  flatChange: 0.01,
  flatAmplitude: 0.03,
  bigMove: 0.03,
  dryRatio: 0.5,
  pullbackRatio: 0.7,
  flowLean: 0.03,
  hourSurge: 3,
  hourBaselineDays: 5,
  minBars: 25,
};

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const pct = (v, digits = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(digits)}%`;
const times = (v) => `${v >= 10 ? v.toFixed(0) : v.toFixed(1)}×`;

// One screener item (the bridge keeps Tiger's field names) as a scan row. Rates stay decimals: 0.01 is 1%.
export function normalizeScanRow(raw, { etfs = null } = {}) {
  const symbol = String(raw?.symbol ?? "").trim().toUpperCase();
  const price = num(raw?.CurPrice);
  if (!symbol || price == null || price <= 0) return null;
  return {
    symbol,
    price,
    prevClose: num(raw.PreClosePrice),
    open: num(raw.OpenPrice),
    high: num(raw.HighPrice),
    low: num(raw.LowPrice),
    volume: num(raw.Volume),
    amount: num(raw.Amount),
    marketCap: num(raw.MarketValue),
    volumeRatio: num(raw.VolumeRatio),
    change: num(raw.current_ChangeRate),
    amplitude: num(raw.Amplitude),
    turnover: num(raw.TurnoverRate),
    high52: num(raw.Week52High),
    low52: num(raw.Week52Low),
    largeFlow: num(raw.LargeInflowAmountToday),
    etf: etfs ? etfs.has(symbol) : false,
  };
}

// Where the price sits in today's range: 0 at the low, 1 at the high.
export function closeLocation(row) {
  if (row.high == null || row.low == null || !(row.high > row.low)) return null;
  return Math.min(Math.max((row.price - row.low) / (row.high - row.low), 0), 1);
}

// Net large-order money as a share of the day's turnover, and which way it leans.
export function flowLean(row, threshold = SCAN_THRESHOLDS.flowLean) {
  if (row.largeFlow == null || !(row.amount > 0)) return null;
  const share = row.largeFlow / row.amount;
  return { share, lean: share >= threshold ? "buying" : share <= -threshold ? "selling" : "balanced" };
}

// Facts from completed daily bars, oldest first ({ day, close, high, low, volume }); today's bar must not be in.
// Null until there are enough bars.
export function historyStats(bars, minBars = SCAN_THRESHOLDS.minBars) {
  const clean = (bars ?? []).filter((b) => num(b?.close) != null && b.close > 0 && num(b?.volume) != null);
  if (clean.length < minBars) return null;
  const n = clean.length;
  const volumes = clean.map((b) => b.volume);
  const closes = clean.map((b) => b.close);
  const ranges = clean.map((b) => (num(b.high) != null && num(b.low) != null && b.high >= b.low ? (b.high - b.low) / b.close : null));
  // Average volume of the 20 bars that come before the last `skip` bars.
  const base = (skip) => mean(volumes.slice(n - skip - 20, n - skip));
  const rangeMean = (from, to) => mean(ranges.slice(from, to).filter((r) => r != null));
  const base3 = base(3),
    base5 = base(5);
  return {
    bars: n,
    lastDay: clean[n - 1].day,
    lastClose: closes[n - 1],
    close5: closes[n - 5],
    close20: closes[n - 20],
    high20: Math.max(...closes.slice(n - 20)),
    avgVolume20: base(0),
    last3: clean.slice(n - 3).map((b, i) => ({ close: b.close, volume: b.volume, before: closes[n - 4 + i], ratio: base3 > 0 ? b.volume / base3 : null })),
    move3: closes[n - 1] / closes[n - 4] - 1,
    move5: closes[n - 1] / closes[n - 6] - 1,
    priorHigh20: Math.max(...closes.slice(n - 21, n - 1)),
    volume3Ratio: base3 > 0 ? mean(volumes.slice(n - 3)) / base3 : null,
    volume5Ratio: base5 > 0 ? mean(volumes.slice(n - 5)) / base5 : null,
    range5Ratio: (() => {
      const recent = rangeMean(n - 5, n),
        before = rangeMean(n - 25, n - 5);
      return recent != null && before > 0 ? recent / before : null;
    })(),
  };
}

// The patterns one row shows. `history` is historyStats() of its completed daily bars (or null), `context` carries
// the market's change today (SPY) and, for the last hour, { hourVolume, hourBaseline, hourBaselineDays }.
export function scanTags(row, history = null, context = {}, t = SCAN_THRESHOLDS) {
  const tags = [];
  const add = (id, note) => tags.push({ id, note });
  const vr = row.volumeRatio,
    ch = row.change;
  const surge = vr != null && vr >= t.surgeRatio;
  const location = closeLocation(row);
  const lean = flowLean(row, t.flowLean);

  if (surge && ch != null && Math.abs(ch) <= t.flatChange && row.amplitude != null && row.amplitude <= t.flatAmplitude) {
    const flow = lean?.lean === "buying" ? `, large orders net buying (${pct(lean.share)} of turnover)` : lean?.lean === "selling" ? `, large orders net selling (${pct(lean.share)} of turnover)` : "";
    add("surge-flat", `Volume ${times(vr)} normal, price ${pct(ch)}${flow}`);
  }
  if (surge && ch != null && ch > 0) {
    if (row.high52 != null && row.price >= row.high52 * 0.995) add("surge-breakout", `At a 52-week high on ${times(vr)} normal volume`);
    else if (history && row.price > history.high20) add("surge-breakout", `Above its 20-day high on ${times(vr)} normal volume`);
  }
  const reversal = surge && row.low != null && row.prevClose > 0 && row.low <= row.prevClose * (1 - t.bigMove) && location != null && location >= 0.7;
  if (reversal) add("surge-reversal", `Fell ${pct(row.low / row.prevClose - 1)} at the low, now ${pct(ch ?? 0)} on ${times(vr)} normal volume`);
  if (surge && ch != null && ch >= t.bigMove) add("surge-up", `${pct(ch)} on ${times(vr)} normal volume`);
  if (surge && ch != null && ch <= -t.bigMove && !reversal) add("surge-down", `${pct(ch)} on ${times(vr)} normal volume`);
  if (context.hourVolume > 0 && context.hourBaseline > 0 && (context.hourBaselineDays ?? 0) >= t.hourBaselineDays && context.hourVolume >= t.hourSurge * context.hourBaseline)
    add("hour-surge", `Last hour traded ${times(context.hourVolume / context.hourBaseline)} its usual volume for this hour`);

  if (vr != null && vr <= t.dryRatio) add("dry-up", `Trading at ${times(vr)} the usual pace`);
  if (history) {
    const change20 = history.close20 > 0 ? row.price / history.close20 - 1 : null;
    if (vr != null && vr <= t.pullbackRatio && ch != null && ch <= -0.005 && change20 != null && change20 >= 0.05)
      add("quiet-pullback", `${pct(ch)} today at ${times(vr)} the usual pace, still ${pct(change20)} over 20 days`);
    if (history.last3.every((d) => d.ratio != null && d.ratio >= 1.5) && Math.abs(history.move3) <= 0.02)
      add("multi-day-surge-flat", `Three sessions at ${times(mean(history.last3.map((d) => d.ratio)))} normal volume, price ${pct(history.move3)} over them`);
    if (history.volume5Ratio != null && history.volume5Ratio <= 0.7 && history.range5Ratio != null && history.range5Ratio <= 0.6)
      add("quiet-range", `Last five sessions: volume ${times(history.volume5Ratio)} and daily range ${times(history.range5Ratio)} of the month before`);
    if (history.lastClose >= history.priorHigh20 && history.move5 >= 0.03 && history.volume3Ratio != null && history.volume3Ratio <= 0.75)
      add("rise-fading-volume", `Closed at a 20-day high, ${pct(history.move5)} in five sessions, on ${times(history.volume3Ratio)} normal volume`);
    if (history.last3.every((d) => d.close < d.before && d.ratio != null && d.ratio <= 0.8) && history.move3 <= -0.02)
      add("quiet-decline", `Three lower closes (${pct(history.move3)}) at ${times(mean(history.last3.map((d) => d.ratio)))} normal volume`);
  }
  if (context.marketChange != null && context.marketChange <= -0.01 && ch != null && ch >= 0.005)
    add("holds-up", `${pct(ch)} while the market is ${pct(context.marketChange)}`);
  return tags;
}

// How unusual the row is, 0 to 100: volume against normal (up to 50), size of the move (up to 25), strongest
// pattern (up to 25). It ranks rows for attention; it is not a forecast and says nothing about direction.
export function activityScore(row, tags = []) {
  const vr = row.volumeRatio;
  const volume = vr == null ? 0 : vr >= 1 ? Math.min(50, (50 * Math.log2(vr)) / 3) : Math.min(30, (30 * (1 - vr)) / 0.75);
  const move = row.change == null ? 0 : Math.min(25, (25 * Math.abs(row.change)) / 0.08);
  const pattern = Math.max(0, ...tags.map((t) => scanTag(t.id)?.weight ?? 0));
  return Math.round(Math.min(100, volume + move + pattern));
}

// Counts for the page header and, later, the market state: how many rose and fell, the middle move, and how many
// rows carry each pattern.
export function scanSummary(rows) {
  const changes = rows.map((r) => r.change).filter((c) => c != null).sort((a, b) => a - b);
  const tagCounts = {};
  for (const row of rows) for (const tag of row.tags ?? []) tagCounts[tag.id] = (tagCounts[tag.id] ?? 0) + 1;
  return {
    count: rows.length,
    advancers: changes.filter((c) => c > 0).length,
    decliners: changes.filter((c) => c < 0).length,
    medianChange: changes.length ? changes[Math.floor(changes.length / 2)] : null,
    surging: rows.filter((r) => r.volumeRatio != null && r.volumeRatio >= SCAN_THRESHOLDS.surgeRatio).length,
    tagCounts,
  };
}

const NY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });
// New York calendar day, hour and minute of a moment.
export function marketClock(at = Date.now()) {
  const p = Object.fromEntries(NY.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute), weekend: p.weekday === "Sat" || p.weekday === "Sun" };
}

// The scan that is due at a moment, or null. One scan per hour of the regular session, on the hour from 10:00 to
// 15:00 New York, and a closing one from 16:10 that also fixes the day's bar (still due until 20:00 if it was
// missed). Holidays are the caller's to rule out: this only knows the clock.
export function dueScanSlot(at = Date.now()) {
  const { day, hour, minute, weekend } = marketClock(at);
  if (weekend) return null;
  if (hour >= 10 && hour <= 15) return { day, slot: hour, key: `${day}T${String(hour).padStart(2, "0")}`, final: false };
  if ((hour === 16 && minute >= 10) || (hour > 16 && hour < 20)) return { day, slot: 16, key: `${day}T16`, final: true };
  return null;
}
