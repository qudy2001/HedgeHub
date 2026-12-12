// Support zone under a stock's price (score v2). Pure function, shared by the server and the browser.
//
// Four kinds of evidence each name a price or a price range below today's price. The zone is the narrowest range
// that holds a level from most of them (all of them with one or two kinds, all but one with three or four): a
// range, not one number, and not stretched by one far-off level. A level left outside is still listed.
//   technical   - the price support level the scan already works out (swing lows, moving averages, ATR band);
//   optionWall  - the strikes below the price with the most put open interest in the loaded option chain;
//   volume      - the price range that traded the most shares over the last 120 sessions;
//   largeOrders - where the stock closed on the sessions when large orders were net buyers.
// The zone is shown beside the loss numbers as evidence only. It does not shrink them: a bad case is a case in
// which support did not hold, and open interest does not say who is long or short. Whether rows with support
// underneath really lose less is to be checked against the outcome ledger first.

export const SUPPORT_REACH = 0.25; // levels further than this below the price are not counted
export const VOLUME_SESSIONS = 120;
export const VOLUME_BIN = 0.02; // width of a volume range, as a share of the price
export const SUPPORT_SOURCES = ["technical", "optionWall", "volume", "largeOrders"];
// How many kinds of evidence the zone has to hold, out of the n that named a level.
export const kindsNeeded = (n) => (n <= 2 ? n : n - 1);

const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

function technicalSupport(zones, spot, floor) {
  const price = num(zones?.supportPrice);
  if (!(price > 0) || price > spot || price < floor) return null;
  const confidence = num(zones?.supportConfidenceScore);
  return { key: "technical", label: "Price support", low: price, high: price, confidence };
}

function optionWall(chain, spot, floor) {
  const byStrike = new Map();
  let total = 0;
  for (const c of chain ?? []) {
    const oi = num(c?.openInterest);
    if (c?.optionType !== "put" || !(oi > 0) || !(c.strike > 0)) continue;
    total += oi;
    if (c.strike < spot && c.strike >= floor) byStrike.set(c.strike, (byStrike.get(c.strike) ?? 0) + oi);
  }
  const top = [...byStrike.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
  if (!top.length || !(total > 0)) return null;
  const strikes = top.map(([strike, oi]) => ({ strike, share: oi / total }));
  return {
    key: "optionWall",
    label: "Put open interest",
    low: Math.min(...strikes.map((s) => s.strike)),
    high: Math.max(...strikes.map((s) => s.strike)),
    strikes,
  };
}

function volumeShelf(bars, spot, floor) {
  const recent = (bars ?? []).slice(-VOLUME_SESSIONS).filter((b) => b?.close > 0 && b.volume > 0);
  if (recent.length < 20) return null;
  const width = spot * VOLUME_BIN;
  const bins = new Map();
  let total = 0;
  for (const b of recent) {
    const typical = ((num(b.high) ?? b.close) + (num(b.low) ?? b.close) + b.close) / 3;
    const index = Math.floor(typical / width);
    bins.set(index, (bins.get(index) ?? 0) + b.volume);
    total += b.volume;
  }
  const below = [...bins.entries()]
    .filter(([index]) => (index + 1) * width <= spot && index * width >= floor)
    .sort((a, b) => b[1] - a[1])[0];
  if (!below) return null;
  return {
    key: "volume",
    label: "Most-traded price range",
    low: below[0] * width,
    high: (below[0] + 1) * width,
    share: below[1] / total,
    sessions: recent.length,
  };
}

function largeOrderBuying(flowSessions, bars, spot, floor) {
  const closeOf = new Map((bars ?? []).filter((b) => b?.close > 0).map((b) => [String(b.date).slice(0, 10), b.close]));
  const sessions = (flowSessions ?? [])
    .map((s) => ({ net: (num(s?.largeIn) ?? 0) - (num(s?.largeOut) ?? 0), close: closeOf.get(String(s?.day).slice(0, 10)) }))
    .filter((s) => s.close > 0);
  const buying = sessions.filter((s) => s.net > 0 && s.close <= spot && s.close >= floor);
  if (!buying.length) return null;
  const weight = buying.reduce((t, s) => t + s.net, 0);
  return {
    key: "largeOrders",
    label: "Large-order buying",
    low: Math.min(...buying.map((s) => s.close)),
    high: Math.max(...buying.map((s) => s.close)),
    average: buying.reduce((t, s) => t + s.net * s.close, 0) / weight,
    buyingSessions: buying.length,
    sessions: sessions.length,
  };
}

// The prices one kind of evidence stands at: each strike of the put wall, the middle of the most-traded range, the
// buying-weighted average close of the large-order sessions.
function levelsOf(source) {
  if (source.key === "optionWall") return source.strikes.map((s) => s.strike);
  if (source.key === "largeOrders") return [source.average];
  return [(source.low + source.high) / 2];
}

// Narrowest price range holding a level from at least `need` kinds; ties go to the range nearer the price.
function narrowest(sources, need) {
  const points = sources.flatMap((s) => levelsOf(s).map((price) => ({ price, key: s.key }))).sort((a, b) => a.price - b.price);
  let best = null;
  for (let i = 0; i < points.length; i++) {
    const keys = new Set();
    for (let j = i; j < points.length; j++) {
      keys.add(points[j].key);
      if (keys.size < need) continue;
      const width = points[j].price - points[i].price;
      if (!best || width < best.width - 1e-9 || (Math.abs(width - best.width) <= 1e-9 && points[i].price > best.low))
        best = { low: points[i].price, high: points[j].price, width };
      break;
    }
  }
  return best;
}

// Returns { low, high, sources, missing, needed } or null when no kind of evidence names a level below the price.
// Each source carries `inZone`: whether one of its levels lies in the zone.
export function supportZone({ spot, zones = null, bars = [], chain = [], flowSessions = [] } = {}) {
  if (!(spot > 0)) return null;
  const floor = spot * (1 - SUPPORT_REACH);
  const sources = [
    technicalSupport(zones, spot, floor),
    optionWall(chain, spot, floor),
    volumeShelf(bars, spot, floor),
    largeOrderBuying(flowSessions, bars, spot, floor),
  ].filter(Boolean);
  if (!sources.length) return null;
  const needed = kindsNeeded(sources.length);
  const band = narrowest(sources, needed);
  const inside = (s) => levelsOf(s).some((price) => price >= band.low - 1e-9 && price <= band.high + 1e-9);
  // The most-traded range is a range already: when it is part of the zone, the zone covers all of it.
  const shelf = sources.find((s) => s.key === "volume" && inside(s));
  return {
    low: Math.min(band.low, shelf?.low ?? Infinity),
    high: Math.min(spot, Math.max(band.high, shelf?.high ?? -Infinity)),
    needed,
    sources: sources.map((s) => ({ ...s, inZone: inside(s) })),
    missing: SUPPORT_SOURCES.filter((key) => !sources.some((s) => s.key === key)),
  };
}

// Where a price sits against the zone: "above", "inside" or "below".
export function againstZone(zone, price) {
  if (!zone || !(price > 0)) return null;
  return price > zone.high ? "above" : price < zone.low ? "below" : "inside";
}
