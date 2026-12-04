import {
  latestMarketDate,
  newYorkClock,
  priceRanges,
  rangeIndex,
} from "./stockVolumeProfile.js";

const num = (v) => (v == null || v === "" ? NaN : Number(v));
const same = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(a) * 1e-6);

// Tiger's daily capital flow: one net dollar figure per session, every order size together.
export function normalizeFlowHistory(rows) {
  const byDate = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const net = num(r?.net_inflow),
      stamp = num(r?.timestamp),
      date = /^\d{4}-\d{2}-\d{2}/.test(String(r?.time ?? ""))
        ? String(r.time).slice(0, 10)
        : Number.isFinite(stamp) && stamp > 0
          ? newYorkClock(stamp).date
          : null;
    if (date && Number.isFinite(net)) byDate.set(date, { date, net });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Tiger's order-size split (large / medium / small orders, dollars bought and sold) covers one session and
// carries no date. It belongs to the last daily row when their net figures agree; otherwise, when read on a
// weekday from the New York open onwards, to that day's session. Anything else stays undated and is not saved.
export function orderSizeSession(distribution, history, now = Date.now()) {
  const d = distribution ?? {},
    v = {
      largeIn: num(d.in_big),
      largeOut: num(d.out_big),
      midIn: num(d.in_mid),
      midOut: num(d.out_mid),
      smallIn: num(d.in_small),
      smallOut: num(d.out_small),
    };
  const amounts = Object.values(v);
  if (
    !amounts.every((x) => Number.isFinite(x) && x >= 0) ||
    !amounts.some((x) => x > 0)
  )
    return null;
  const net = num(d.net_inflow),
    last = history.at(-1),
    clock = newYorkClock(now);
  let day = null;
  if (last && Number.isFinite(net) && same(net, last.net)) day = last.date;
  else if (latestMarketDate(now) === clock.date) day = clock.date;
  return {
    ...v,
    net: Number.isFinite(net) ? net : null,
    day,
    final: day != null && (clock.date > day || clock.minutes >= 960),
  };
}

// Groups each session's net flow by that session's closing price, into the same price ranges as the chart.
// `closes` is [[date, close], ...]; `saved` holds the order-size sessions stored on earlier days.
export function flowProfile({
  buckets,
  closes,
  history,
  session = null,
  saved = [],
  from,
  to,
}) {
  const ranges = priceRanges(buckets),
    bins = ranges.map((r) => ({
      key: r.key,
      min: r.min,
      max: r.max,
      net: 0,
      days: 0,
      largeNet: 0,
      largeIn: 0,
      largeOut: 0,
      largeDays: 0,
    })),
    closeOf = new Map(closes),
    inWindow = (date) => date >= from && date <= to,
    bin = (date) => {
      const close = closeOf.get(date);
      return close > 0 ? (bins[rangeIndex(ranges, close)] ?? "outside") : null;
    };
  const daily = history.filter((r) => inWindow(r.date));
  // The session in progress reaches the daily history only once it has ended.
  if (
    session?.day &&
    session.net != null &&
    inWindow(session.day) &&
    !daily.some((r) => r.date === session.day)
  )
    daily.push({ date: session.day, net: session.net });
  let totalNet = 0,
    outsideNet = 0,
    days = 0,
    missingDays = 0;
  for (const r of daily) {
    const b = bin(r.date);
    if (!b) {
      missingDays++;
      continue;
    }
    days++;
    totalNet += r.net;
    if (b === "outside") outsideNet += r.net;
    else {
      b.net += r.net;
      b.days++;
    }
  }
  const sessions = new Map(saved.map((s) => [s.day, s]));
  if (session?.day) sessions.set(session.day, session);
  const large = { days: 0, net: 0, outsideNet: 0, firstDay: null, lastDay: null };
  for (const s of [...sessions.values()].sort((a, b) =>
    a.day.localeCompare(b.day),
  )) {
    const b = inWindow(s.day) ? bin(s.day) : null;
    if (!b) continue;
    const net = s.largeIn - s.largeOut;
    large.days++;
    large.net += net;
    large.firstDay ??= s.day;
    large.lastDay = s.day;
    if (b === "outside") large.outsideNet += net;
    else {
      b.largeNet += net;
      b.largeIn += s.largeIn;
      b.largeOut += s.largeOut;
      b.largeDays++;
    }
  }
  return {
    bins,
    totalNet,
    outsideNet,
    days,
    missingDays,
    firstDay: daily.length ? daily.reduce((a, r) => (r.date < a ? r.date : a), daily[0].date) : null,
    lastDay: daily.length ? daily.reduce((a, r) => (r.date > a ? r.date : a), daily[0].date) : null,
    large,
    session,
  };
}
