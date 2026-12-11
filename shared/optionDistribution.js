import { concentration } from "./quantStats.js";

const DAY = 86400000;
const iso = (value) => new Date(value).toISOString().slice(0, 10);
export function expiryBucket(date, grouping) {
  if (grouping === "month") return date.slice(0, 7);
  if (grouping === "week") {
    const day = new Date(date + "T00:00:00Z").getUTCDay();
    return iso(Date.parse(date) - ((day + 6) % 7) * DAY);
  }
  return date;
}
// A contract is "unusual" when today's volume is large in absolute terms and
// large relative to the positions that already existed (prior-session OI).
export const UNUSUAL_DEFAULTS = Object.freeze({
  minVolume: 500,
  minRatio: 1.25,
  minPremium: 100000,
});
export function unusualActivity(
  c,
  { minVolume, minRatio, minPremium } = UNUSUAL_DEFAULTS,
) {
  if (c.volume == null || c.openInterest == null) return null;
  const volume = Number(c.volume),
    openInterest = Number(c.openInterest);
  if (
    !Number.isFinite(volume) ||
    !Number.isFinite(openInterest) ||
    openInterest < 0 ||
    volume < minVolume ||
    volume < openInterest * minRatio
  )
    return null;
  // Last trade is preferred over the current mid; either is only an estimate
  // of what the session's volume actually traded at.
  const price = [c.lastPrice, c.mark].map(Number).find((p) => p > 0),
    multiplier = Number(c.multiplier) > 0 ? Number(c.multiplier) : 100,
    premium = price ? volume * price * multiplier : null;
  // Without a price the premium floor cannot be applied; keep the contract.
  if (premium != null && premium < minPremium) return null;
  // Where the most recent print sits inside the current quote. This describes
  // one trade against a quote that may have moved since; it is a hint, not a
  // buy/sell split of the session's volume.
  const bid = Number(c.bid),
    ask = Number(c.ask),
    last = Number(c.lastPrice);
  let lastSide = null;
  if (bid > 0 && ask >= bid && last > 0) {
    const band = (ask - bid) * 0.25;
    if (last > ask || (ask > bid && last >= ask - band)) lastSide = "ask";
    else if (last < bid || (ask > bid && last <= bid + band)) lastSide = "bid";
    else lastSide = "mid";
  }
  // Present only on a saved session with a later session saved after it:
  // that later open interest is the first count to include this day's trades.
  const next = c.nextOpenInterest == null ? null : Number(c.nextOpenInterest);
  return {
    volume,
    openInterest,
    ratio: openInterest > 0 ? volume / openInterest : null,
    premium,
    lastSide,
    oiChange: Number.isFinite(next) ? next - openInterest : null,
  };
}
export function distribution(
  contracts,
  metric,
  {
    asOf = iso(Date.now()),
    grouping = "auto",
    axis = "strike",
    maxBars = 48,
    unusual = UNUSUAL_DEFAULTS,
  } = {},
) {
  const seen = new Set();
  let missing = 0;
  const valid = contracts.filter((c) => {
    if (
      !["call", "put"].includes(c.optionType) ||
      !(c.strike > 0) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(c.expiration) ||
      !Number.isFinite(Date.parse(c.expiration)) ||
      c.expiration < asOf
    )
      return false;
    const id =
      c.contractSymbol || `${c.expiration}:${c.strike}:${c.optionType}`;
    if (seen.has(id)) return false;
    seen.add(id);
    if (
      c[metric] == null ||
      !Number.isFinite(Number(c[metric])) ||
      Number(c[metric]) < 0
    ) {
      missing++;
      return false;
    }
    return true;
  });
  const dates = [...new Set(valid.map((c) => c.expiration))].sort();
  const resolvedGrouping =
    grouping === "auto"
      ? dates.length <= 12
        ? "day"
        : new Set(dates.map((d) => expiryBucket(d, "week"))).size <= 24
          ? "week"
          : "month"
      : grouping;
  const strikes = [...new Set(valid.map((c) => c.strike))].sort(
      (a, b) => a - b,
    ),
    step = Math.max(1, Math.ceil(strikes.length / maxBars));
  const strikeIndices = new Map(
      strikes.map((s, i) => [s, Math.floor(i / step)]),
    ),
    buckets = new Map();
  let total = 0,
    near = 0,
    mid = 0,
    far = 0,
    unusualTotal = 0,
    unusualCount = 0,
    unusualChecked = 0,
    unusualRose = 0;
  // Calls plus puts at each listed strike, before strikes are grouped into bars, for the concentration measure.
  const byStrike = new Map();
  for (const c of valid) {
    const value = Number(c[metric]),
      dte = (Date.parse(c.expiration) - Date.parse(asOf)) / DAY;
    total += value;
    byStrike.set(c.strike, (byStrike.get(c.strike) ?? 0) + value);
    if (dte <= 30) near += value;
    else if (dte <= 90) mid += value;
    else far += value;
    const index = strikeIndices.get(c.strike),
      lo = strikes[index * step],
      hi = strikes[Math.min(strikes.length - 1, (index + 1) * step - 1)];
    const key =
      axis === "strike"
        ? String(index)
        : expiryBucket(c.expiration, resolvedGrouping);
    if (!buckets.has(key))
      buckets.set(key, {
        key,
        sort: axis === "strike" ? lo : key,
        label:
          axis === "strike" ? (lo === hi ? `$${lo}` : `$${lo}–${hi}`) : key,
        lowStrike: lo,
        highStrike: hi,
        call: 0,
        put: 0,
        unusualCall: 0,
        unusualPut: 0,
        // Net next-session OI change of the flagged contracts; null until
        // at least one of them has a later count to compare with.
        unusualCallOiChange: null,
        unusualPutOiChange: null,
        unusualItems: [],
        dates: new Map(),
        from: c.expiration,
        to: c.expiration,
      });
    const b = buckets.get(key);
    b[c.optionType] += value;
    b.from = b.from < c.expiration ? b.from : c.expiration;
    b.to = b.to > c.expiration ? b.to : c.expiration;
    const dk = expiryBucket(
      c.expiration,
      axis === "strike" ? resolvedGrouping : "day",
    );
    if (!b.dates.has(dk)) b.dates.set(dk, { date: dk, call: 0, put: 0 });
    b.dates.get(dk)[c.optionType] += value;
    const flagged = unusualActivity(c, unusual);
    if (flagged) {
      unusualTotal += flagged.volume;
      unusualCount++;
      b[c.optionType === "call" ? "unusualCall" : "unusualPut"] +=
        flagged.volume;
      if (flagged.oiChange != null) {
        const side =
          c.optionType === "call"
            ? "unusualCallOiChange"
            : "unusualPutOiChange";
        b[side] = (b[side] ?? 0) + flagged.oiChange;
        unusualChecked++;
        if (flagged.oiChange > 0) unusualRose++;
      }
      b.unusualItems.push({
        ...flagged,
        expiration: c.expiration,
        strike: c.strike,
        optionType: c.optionType,
      });
    }
  }
  const bars = [...buckets.values()]
    .sort((a, b) => (a.sort < b.sort ? -1 : 1))
    .map((b) => ({
      ...b,
      topDates: [...b.dates.values()]
        .sort(
          (a, b) =>
            b.call + b.put - (a.call + a.put) || a.date.localeCompare(b.date),
        )
        .filter((d) => d.call + d.put > 0)
        .slice(0, 5),
      unusualTop: b.unusualItems
        .sort(
          (a, b) =>
            (b.premium ?? -1) - (a.premium ?? -1) || b.volume - a.volume,
        )
        .slice(0, 3),
      unusualItems: undefined,
      dates: undefined,
    }));
  return {
    bars,
    total,
    near,
    mid,
    far,
    missing,
    unusualTotal,
    unusualCount,
    unusualChecked,
    unusualRose,
    unusualRule: unusual,
    contracts: valid.length,
    grouping: resolvedGrouping,
    from: dates[0],
    to: dates.at(-1),
    strikeGrouped: step > 1,
    concentration: concentration([...byStrike].map(([key, value]) => ({ key, value }))),
  };
}
