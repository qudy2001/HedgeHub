// Polymarket bets for one stock: what the Polymarket panel and the Polymarket page are built from.
//
// Polymarket tags each event with the ticker it is about (nvda, tsla, ...). This file turns those events, as the
// Gamma API returns them, into small cards the page can draw (betCard), sorts them into kinds, and reads a price
// outlook out of the ones that are about the share price (priceOutlook):
//   - "close above $K" ladders and "closes at $A-$B" buckets give the chance the stock closes above each price on
//     a date, and from that a median and a range;
//   - "hit (HIGH) / (LOW) $K" ladders give the chance each price is touched before the event ends;
//   - the daily "Up or Down" market gives the chance of an up day.
// A price is the middle of the bid and the ask as Polymarket reports it. On a thinly traded market that middle can
// sit a few points above zero with nobody trading there, so far-out prices read a little high.
import { normalCdf } from "./optionMath.js";
import { parsePolymarketQuestionSignal } from "./polymarketSignals.js";

export const BET_CATEGORIES = [
  ["price", "Price"],
  ["earnings", "Earnings & results"],
  ["company", "Company & news"],
];
export const BET_KIND_LABEL = {
  "close-above": "Closes above",
  range: "Closing range",
  hit: "Price touched",
  "up-down": "Up or down",
  intraday: "Intraday up or down",
  other: "",
};
// A bid and ask further apart than this is too wide to take the middle at face value.
export const WIDE_SPREAD = 0.1;
const MIN_LADDER_POINTS = 3;

const list = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
const num = (value) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const dollars = (text) => num(String(text ?? "").replace(/,/g, "").replace(/\.$/, ""));
const sum = (values) => values.reduce((total, value) => total + (value ?? 0), 0);

// The tag Polymarket files a ticker under: "NVDA" -> "nvda", "BRK.B" -> "brk-b".
export function tickerTag(symbol) {
  return String(symbol ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
export function cleanBetSymbol(value) {
  const symbol = String(value ?? "").trim().toUpperCase();
  return /^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol) ? symbol : "";
}

// The US Eastern day an event is decided on. Monthly events end at midnight Eastern, i.e. on the 1st in UTC.
export function resolutionDay(endDate) {
  const time = Date.parse(endDate ?? "");
  if (!Number.isFinite(time)) return null;
  return new Date(time - 60_000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

const QUESTION_WORDS = /^(?:what|which|will|how|when|does|do|is|are|can|price|the|far|many|much)\b[\s,]*/i;
const COMPANY_SUFFIX = /[\s,]+(?:inc|incorporated|corp|corporation|co|company|ltd|limited|plc|holdings?|group|technologies|technology|platforms|n\.?v|s\.?a|ag|class [a-c])\.?$/i;
// The company's name as Polymarket writes it, read from titles such as "What will Tesla, Inc. (TSLA) hit in
// December 2026?" -> "Tesla". The name most titles agree on wins; "" when no title names the ticker.
export function companyName(titles = [], symbol = "") {
  const ticker = cleanBetSymbol(symbol);
  if (!ticker) return "";
  const marker = new RegExp(`^(.*?)\\s*\\(${ticker.replace(/[.-]/g, "\\$&")}\\)`, "i");
  const votes = new Map();
  for (const title of titles) {
    let name = String(title ?? "").match(marker)?.[1]?.trim() ?? "";
    let before;
    do {
      before = name;
      name = name.replace(QUESTION_WORDS, "").replace(COMPANY_SUFFIX, "").trim();
    } while (name !== before);
    name = name.replace(/[’']s$/i, "");
    if (!name || name.length > 40) continue;
    // "NVIDIA" and "Nvidia" are one name; the spelling used most often is the one shown.
    const vote = votes.get(name.toLowerCase()) ?? { count: 0, spellings: new Map() };
    vote.count += 1;
    vote.spellings.set(name, (vote.spellings.get(name) ?? 0) + 1);
    votes.set(name.toLowerCase(), vote);
  }
  const winner = [...votes.values()].sort((a, b) => b.count - a.count)[0];
  return winner ? [...winner.spellings].sort((a, b) => b[1] - a[1])[0][0] : "";
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Whether an event's own words name the company or the ticker. Used for events Polymarket files under the
// company's name: that tag also holds loosely linked events (a supplier, an executive's private life).
export function mentions(event, { symbol = "", company = "" } = {}) {
  const words = [cleanBetSymbol(symbol), company].filter(Boolean).map(escapeRegExp);
  if (!words.length) return false;
  const pattern = new RegExp(`(?:^|[^a-z0-9])(?:${words.join("|")})(?![a-z0-9])`, "i");
  return [event?.title, ...(event?.markets ?? []).map((market) => market?.question)].some((text) => pattern.test(String(text ?? "")));
}

const tagSet = (event) => new Set((event?.tags ?? []).map((tag) => String(tag?.slug ?? tag ?? "").toLowerCase()).filter(Boolean));
const INTRADAY_TAG = /^\d+(?:m|h)$/;
const RANGE_QUESTION = /close[sd]?\s+at\s*(<|>)?\s*\$\s*([\d,.]+)(?:\s*[-–]\s*\$\s*([\d,.]+))?/i;
const HIT_QUESTION = /hit\s*\(\s*(?:high|low)\s*\)/i;
const CLOSE_ABOVE_QUESTION = /\b(?:close[sd]?|finish(?:es|ed)?|settle[sd]?|end[sd]?)\b[^$?]*\b(?:above|over)\s*\$\s*[\d,.]+/i;

// What an event is a bet on. Tags decide where Polymarket supplies them; the wording of the questions decides the
// rest, so an event with new tags is still read correctly.
export function classifyEvent(event) {
  const tags = tagSet(event);
  const questions = (event?.markets ?? []).map((market) => String(market?.question ?? ""));
  const outcomes = list(event?.markets?.[0]?.outcomes).map((outcome) => String(outcome).toLowerCase());
  const upDown = tags.has("up-or-down") || (outcomes.includes("up") && outcomes.includes("down"));
  let kind = "other";
  if (upDown && ([...tags].some((tag) => INTRADAY_TAG.test(tag)) || /-updown-\d+[mh]-/.test(String(event?.slug ?? "")))) kind = "intraday";
  else if (upDown) kind = "up-down";
  else if (tags.has("hit-price") || (questions.length && questions.every((q) => HIT_QUESTION.test(q)))) kind = "hit";
  else if (questions.length && questions.every((q) => RANGE_QUESTION.test(q))) kind = "range";
  else if (questions.length && questions.every((q) => CLOSE_ABOVE_QUESTION.test(q))) kind = "close-above";

  // Earnings bets also carry the "equities" tag, so they are checked before the tags that only say "a stock".
  let category = "company";
  if (kind !== "other") category = "price";
  else if ([...tags].some((tag) => tag === "earnings" || tag === "kpis" || tag.endsWith("-earnings"))) category = "earnings";
  else if (["stocks", "equities", "stock-prices", "market-cap"].some((tag) => tags.has(tag))) category = "price";

  const recurrence = String(event?.series?.[0]?.recurrence ?? "").toLowerCase();
  const cadence = ["daily", "weekly", "monthly"].find((word) => tags.has(word)) ?? (["daily", "weekly", "monthly"].includes(recurrence) ? recurrence : null);
  return { kind, category, cadence };
}

// One market of an event, with the numbers the page shows. `prob` is the price of the first outcome (Yes, or Up).
function marketCard(raw, kind, eventEnd) {
  const outcomes = list(raw.outcomes).map(String);
  const prices = list(raw.outcomePrices).map((price) => num(price));
  const lead = Math.max(outcomes.findIndex((outcome) => /^(yes|up)$/i.test(outcome)), 0);
  const prob = prices[lead] ?? null;
  const closed = raw.closed === true;
  const bid = lead === 0 ? num(raw.bestBid) : null;
  const ask = lead === 0 ? num(raw.bestAsk) : null;
  const card = {
    id: String(raw.id ?? raw.conditionId ?? raw.slug ?? raw.question ?? ""),
    question: String(raw.question ?? raw.title ?? ""),
    label: raw.groupItemTitle ? String(raw.groupItemTitle) : null,
    outcome: outcomes[lead] ?? "Yes",
    prob,
    bid,
    ask,
    spread: bid != null && ask != null ? Math.max(ask - bid, 0) : num(raw.spread),
    last: num(raw.lastTradePrice),
    volume: num(raw.volumeNum ?? raw.volume) ?? 0,
    volume24h: num(raw.volume24hr) ?? 0,
    liquidity: num(raw.liquidityNum ?? raw.liquidity) ?? 0,
    change1d: num(raw.oneDayPriceChange),
    change1w: num(raw.oneWeekPriceChange),
    closed,
    // A closed market has paid out: its price is 1 or 0.
    resolved: closed && prob != null ? (prob >= 0.99 ? "yes" : prob <= 0.01 ? "no" : null) : null,
    endDate: raw.endDate ?? eventEnd ?? null,
    order: num(raw.groupItemThreshold),
    strike: null,
    side: null,
    low: null,
    high: null,
  };
  if (kind === "range") {
    const match = card.question.match(RANGE_QUESTION);
    if (match) {
      const [, bound, first, second] = match;
      if (second) [card.low, card.high] = [dollars(first), dollars(second)];
      else if (bound === "<") card.high = dollars(first);
      else card.low = dollars(first);
    }
  } else if (kind === "hit" || kind === "close-above") {
    const signal = parsePolymarketQuestionSignal(card.question);
    if (signal) {
      card.strike = signal.targetValue;
      card.side = signal.direction;
    }
  }
  return card;
}

const byLadder = (a, b) => (a.strike ?? a.low ?? a.high ?? Infinity) - (b.strike ?? b.low ?? b.high ?? Infinity) || (a.order ?? 0) - (b.order ?? 0);
const byOrder = (a, b) => (a.order ?? Infinity) - (b.order ?? Infinity);

// One event as the page draws it: what kind of bet it is, when it is decided, and its markets (open ones first).
export function betCard(event) {
  const { kind, category, cadence } = classifyEvent(event);
  const markets = (event?.markets ?? [])
    .filter((market) => market && market.active !== false && market.archived !== true)
    .map((market) => marketCard(market, kind, event.endDate))
    .filter((market) => market.question && market.prob != null);
  const ladder = kind === "hit" || kind === "close-above" || kind === "range";
  const open = markets.filter((market) => !market.closed).sort(ladder ? byLadder : byOrder);
  const done = markets.filter((market) => market.closed).sort(ladder ? byLadder : byOrder);
  const slug = String(event?.slug ?? "");
  return {
    id: String(event?.id ?? slug),
    slug,
    url: slug ? `https://polymarket.com/event/${slug}` : null,
    title: String(event?.title ?? slug),
    category,
    kind,
    cadence,
    endDate: event?.endDate ?? null,
    resolvesOn: resolutionDay(event?.endDate),
    volume: num(event?.volume) ?? sum(markets.map((market) => market.volume)),
    volume24h: num(event?.volume24hr) ?? sum(markets.map((market) => market.volume24h)),
    liquidity: num(event?.liquidity) ?? sum(open.map((market) => market.liquidity)),
    openCount: open.length,
    markets: [...open, ...done],
  };
}

const CATEGORY_ORDER = Object.fromEntries(BET_CATEGORIES.map(([id], index) => [id, index]));
// Cards for the events that are still open, ones about the price first, then by what traded in the last day.
export function betCards(events = [], { now = Date.now() } = {}) {
  const seen = new Set();
  return events
    .filter((event) => {
      const key = String(event?.slug ?? event?.id ?? "");
      if (!key || seen.has(key) || event.closed === true || event.active === false) return false;
      seen.add(key);
      const end = Date.parse(event.endDate ?? "");
      return !Number.isFinite(end) || end > now;
    })
    .map(betCard)
    .filter((card) => card.openCount > 0)
    .sort(
      (a, b) =>
        CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category] ||
        (a.kind === "intraday") - (b.kind === "intraday") ||
        b.volume24h - a.volume24h ||
        b.volume - a.volume ||
        String(a.endDate).localeCompare(String(b.endDate)),
    );
}

export function betCounts(cards = []) {
  const byCategory = Object.fromEntries(BET_CATEGORIES.map(([id]) => [id, 0]));
  let intraday = 0;
  for (const card of cards) {
    if (card.kind === "intraday") intraday += 1;
    else byCategory[card.category] += 1;
  }
  return {
    events: cards.length - intraday,
    intraday,
    markets: sum(cards.filter((card) => card.kind !== "intraday").map((card) => card.openCount)),
    volume24h: sum(cards.map((card) => card.volume24h)),
    liquidity: sum(cards.map((card) => card.liquidity)),
    byCategory,
  };
}

// --- Price outlook -------------------------------------------------------------------------------------------

// The chance of closing above a price can only fall as the price rises. Quotes on separate markets do not always
// agree, so neighbours that run the wrong way are pooled to their average (isotonic regression).
export function monotoneDecreasing(values = []) {
  const blocks = [];
  for (const value of values) {
    blocks.push({ total: value, count: 1 });
    while (blocks.length > 1 && blocks.at(-2).total / blocks.at(-2).count < blocks.at(-1).total / blocks.at(-1).count) {
      const last = blocks.pop();
      blocks.at(-1).total += last.total;
      blocks.at(-1).count += last.count;
    }
  }
  return blocks.flatMap((block) => Array(block.count).fill(block.total / block.count));
}

// The chance of closing above `price`, read between the two nearest ladder prices. null outside the ladder.
export function chanceAbove(ladder = [], price) {
  if (!(price > 0) || ladder.length < 2 || price < ladder[0].strike || price > ladder.at(-1).strike) return null;
  for (let i = 1; i < ladder.length; i += 1) {
    const [left, right] = [ladder[i - 1], ladder[i]];
    if (price <= right.strike) {
      const share = (price - left.strike) / (right.strike - left.strike || 1);
      return left.above + (right.above - left.above) * share;
    }
  }
  return null;
}

// The price the stock closes above with the given chance. null when the ladder does not reach that chance.
export function priceAtChance(ladder = [], chance) {
  for (let i = 1; i < ladder.length; i += 1) {
    const [left, right] = [ladder[i - 1], ladder[i]];
    if (left.above >= chance && right.above <= chance) {
      if (left.above === right.above) return left.above === chance ? (left.strike + right.strike) / 2 : null;
      return left.strike + ((left.above - chance) / (left.above - right.above)) * (right.strike - left.strike);
    }
  }
  return null;
}

const point = (market, above) => ({
  strike: market.strike,
  quoted: above,
  bid: market.bid,
  ask: market.ask,
  wide: market.spread != null && market.spread > WIDE_SPREAD,
  liquidity: market.liquidity,
  volume: market.volume,
});

function ladderOf(card) {
  const open = card.markets.filter((market) => !market.closed);
  let points = [];
  if (card.kind === "close-above") {
    const byStrike = new Map();
    for (const market of open) {
      if (!(market.strike > 0) || market.side !== "up") continue;
      const held = byStrike.get(market.strike);
      if (!held || market.liquidity > held.liquidity) byStrike.set(market.strike, market);
    }
    points = [...byStrike.values()].sort((a, b) => a.strike - b.strike).map((market) => point(market, market.prob));
  } else if (card.kind === "range") {
    // Buckets that together cover every close: scale them to add up to 1, then add up from the top.
    const buckets = open.filter((market) => market.low != null || market.high != null).sort(byLadder);
    const total = sum(buckets.map((bucket) => bucket.prob));
    if (!(total > 0)) return [];
    let above = 1;
    for (const bucket of buckets) {
      above -= bucket.prob / total;
      if (bucket.high != null) points.push({ ...point({ ...bucket, strike: bucket.high, bid: null, ask: null }, Math.max(above, 0)) });
    }
  }
  if (points.length < MIN_LADDER_POINTS) return [];
  const smooth = monotoneDecreasing(points.map((p) => p.quoted));
  return points.map((p, index) => ({ ...p, above: smooth[index] }));
}

function horizonOf(card, spot) {
  const ladder = ladderOf(card);
  if (!ladder.length) return null;
  return {
    key: card.slug,
    title: card.title,
    url: card.url,
    source: card.kind,
    cadence: card.cadence,
    resolvesOn: card.resolvesOn,
    endDate: card.endDate,
    volume: card.volume,
    liquidity: card.liquidity,
    ladder,
    median: priceAtChance(ladder, 0.5),
    low: priceAtChance(ladder, 0.9),
    high: priceAtChance(ladder, 0.1),
    aboveSpot: chanceAbove(ladder, spot),
  };
}

// Where the chance of a touch crosses one half, walking away from today's price (which is touched for certain).
function evenOddsLevel(spot, levels) {
  let last = { strike: spot, prob: 1 };
  for (const level of levels) {
    if (level.prob <= 0.5) {
      if (last.prob === level.prob) return level.strike;
      return last.strike + ((last.prob - 0.5) / (last.prob - level.prob)) * (level.strike - last.strike);
    }
    last = level;
  }
  return null;
}

function touchOf(card, spot) {
  const open = card.markets.filter((market) => !market.closed && market.strike > 0 && market.side);
  const reached = card.markets.filter((market) => market.resolved === "yes" && market.strike > 0);
  const level = (market) => ({
    strike: market.strike,
    prob: market.prob,
    bid: market.bid,
    ask: market.ask,
    volume: market.volume,
    volume24h: market.volume24h,
    wide: market.spread != null && market.spread > WIDE_SPREAD,
  });
  const up = open.filter((market) => market.side === "up").sort((a, b) => a.strike - b.strike).map(level);
  const down = open.filter((market) => market.side === "down").sort((a, b) => b.strike - a.strike).map(level);
  if (!up.length && !down.length) return null;
  const highs = reached.filter((market) => market.side === "up").map((market) => market.strike);
  const lows = reached.filter((market) => market.side === "down").map((market) => market.strike);
  return {
    key: card.slug,
    title: card.title,
    url: card.url,
    cadence: card.cadence,
    resolvesOn: card.resolvesOn,
    endDate: card.endDate,
    volume: card.volume,
    liquidity: card.liquidity,
    up,
    down,
    // Levels that have already paid out. Polymarket lists a level again after it is touched, so an open market
    // can sit inside this range: it asks whether the level is touched once more.
    reachedHigh: highs.length ? Math.max(...highs) : null,
    reachedLow: lows.length ? Math.min(...lows) : null,
    evenHigh: spot ? evenOddsLevel(spot, up.filter((l) => l.strike > spot)) : null,
    evenLow: spot ? evenOddsLevel(spot, down.filter((l) => l.strike < spot)) : null,
  };
}

// What the price bets say, soonest date first:
//   horizons - per date, the chance of closing above each price, with the median close and the 10%-90% range;
//   touch    - per period, the chance each price is touched;
//   today    - the chance of an up day.
// `pick` is the horizon to open on: the most traded one.
export function priceOutlook(cards = [], { spot = null } = {}) {
  const price = spot > 0 ? spot : null;
  const byDay = new Map();
  for (const card of cards) {
    if (card.kind !== "close-above" && card.kind !== "range") continue;
    const horizon = horizonOf(card, price);
    if (!horizon) continue;
    // A closing-range event and a close-above ladder for the same day say the same thing: keep the busier one.
    const held = byDay.get(horizon.resolvesOn);
    if (!held || horizon.volume > held.volume) byDay.set(horizon.resolvesOn, horizon);
  }
  const horizons = [...byDay.values()].sort((a, b) => String(a.endDate).localeCompare(String(b.endDate)));
  const touch = cards
    .filter((card) => card.kind === "hit")
    .map((card) => touchOf(card, price))
    .filter(Boolean)
    .sort((a, b) => String(a.endDate).localeCompare(String(b.endDate)));
  const daily = cards.find((card) => card.kind === "up-down" && card.markets.some((market) => !market.closed));
  const dailyMarket = daily?.markets.find((market) => !market.closed);
  const pick = [...horizons].sort((a, b) => b.volume - a.volume || String(b.endDate).localeCompare(String(a.endDate)))[0]?.key ?? null;
  return {
    spot: price,
    horizons,
    touch,
    today: dailyMarket ? { up: dailyMarket.prob, resolvesOn: daily.resolvesOn, title: daily.title, url: daily.url, wide: dailyMarket.spread > WIDE_SPREAD } : null,
    pick,
  };
}

// The same chance from option prices, as a yardstick: the stock ends above `strike` with the chance a lognormal
// curve gives it at one flat implied volatility. It ignores skew, so it is a reference and not a second market.
export function optionChanceAbove({ spot, strike, volatility, days, riskFreeRate = 0.0425 }) {
  if (!(spot > 0) || !(strike > 0) || !(volatility > 0) || !(days > 0)) return null;
  const years = days / 365;
  const d2 = (Math.log(spot / strike) + (riskFreeRate - volatility ** 2 / 2) * years) / (volatility * Math.sqrt(years));
  return normalCdf(d2);
}

// --- Sample data for the demo --------------------------------------------------------------------------------

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SAMPLE_NAMES = { AAPL: "Apple", MSFT: "Microsoft", SPY: "S&P 500", NVDA: "NVIDIA", TSLA: "Tesla" };
// Made-up events in the Gamma API's own shape, priced off a lognormal curve around `spot`, so the demo runs
// through the same code as live data.
export function samplePolymarketEvents(symbol, spot, now = Date.now()) {
  const ticker = cleanBetSymbol(symbol) || "AAPL";
  const base = spot > 0 ? spot : 100;
  const name = SAMPLE_NAMES[ticker] ?? ticker;
  const tag = tickerTag(ticker);
  const today = new Date(now);
  const monthEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1, 4, 59, 59));
  // Keep at least a week to run, so the sample always has a curve to show.
  const end = monthEnd.getTime() - now < 7 * 86_400_000 ? new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 1, 4, 59, 59)) : monthEnd;
  const month = MONTH_NAMES[new Date(end.getTime() - 86_400_000).getUTCMonth()];
  const days = Math.max((end.getTime() - now) / 86_400_000, 1);
  const vol = 0.34;
  const step = Math.max(Math.round((base * 0.04) / 5) * 5, 1);
  const centre = Math.round(base / step) * step;
  const round = (value) => Math.min(Math.max(Math.round(value * 200) / 200, 0.005), 0.995);
  const market = (id, question, title, order, prob, extra = {}) => {
    const half = prob > 0.9 || prob < 0.1 ? 0.012 : 0.02;
    return {
      id: `${tag}-${id}`,
      question,
      groupItemTitle: title,
      groupItemThreshold: String(order),
      outcomes: '["Yes", "No"]',
      outcomePrices: JSON.stringify([String(round(prob)), String(round(1 - prob))]),
      bestBid: round(prob - half),
      bestAsk: round(prob + half),
      lastTradePrice: round(prob),
      volumeNum: Math.round(900 + 4200 * (1 - Math.abs(prob - 0.5) * 2)),
      volume24hr: Math.round(60 + 500 * (1 - Math.abs(prob - 0.5) * 2)),
      liquidityNum: Math.round(700 + 1600 * (1 - Math.abs(prob - 0.5) * 2)),
      oneDayPriceChange: Math.round(Math.sin(order * 1.7) * 30) / 1000,
      closed: false,
      active: true,
      ...extra,
    };
  };
  const event = (slug, title, tags, markets, extra = {}) => ({
    id: `${tag}-${slug}`,
    slug,
    title,
    endDate: end.toISOString(),
    active: true,
    closed: false,
    volume: sum(markets.map((m) => m.volumeNum)),
    volume24hr: sum(markets.map((m) => m.volume24hr)),
    liquidity: sum(markets.map((m) => m.liquidityNum)),
    tags: [tag, ...tags].map((slug) => ({ slug })),
    markets,
    ...extra,
  });
  const strikes = Array.from({ length: 9 }, (_, i) => centre + (i - 4) * step);
  const above = strikes.map((strike, i) =>
    market(`above-${strike}`, `Will ${name} (${ticker}) close above $${strike} end of ${month}?`, `$${strike}`, i, optionChanceAbove({ spot: base, strike, volatility: vol, days })),
  );
  // Chance of a touch before the end: about twice the chance of ending beyond the level.
  const touch = (strike) => Math.min(2 * (strike > base ? optionChanceAbove({ spot: base, strike, volatility: vol, days }) : 1 - optionChanceAbove({ spot: base, strike, volatility: vol, days })), 0.97);
  const ups = [1, 2, 3, 4].map((n) => centre + n * step).filter((strike) => strike > base);
  const downs = [1, 2, 3, 4].map((n) => centre - n * step).filter((strike) => strike < base);
  const hit = [
    ...ups.map((strike, i) => market(`high-${strike}`, `Will ${name} (${ticker}) hit (HIGH) $${strike} in ${month}?`, `↑ $${strike}`, i, touch(strike))),
    ...downs.map((strike, i) => market(`low-${strike}`, `Will ${name} (${ticker}) hit (LOW) $${strike} in ${month}?`, `↓ $${strike}`, ups.length + i, touch(strike))),
  ];
  const session = new Date(now + 6 * 3_600_000).toISOString();
  const later = new Date(now + 48 * 86_400_000).toISOString();
  return [
    event(`${tag}-above-in-${month.toLowerCase()}-sample`, `Will ${name} (${ticker}) close above ___ end of ${month}?`, ["stocks", "equities", "multi-strikes", "monthly"], above),
    event(`what-price-will-${tag}-hit-in-${month.toLowerCase()}-sample`, `What will ${name} (${ticker}) hit in ${month}?`, ["stocks", "equities", "hit-price", "monthly"], hit),
    event(
      `${tag}-up-or-down-sample`,
      `${name} (${ticker}) Up or Down today?`,
      ["stocks", "equities", "up-or-down", "daily"],
      [{ ...market("updown", `${name} (${ticker}) Up or Down today?`, null, 0, 0.54), outcomes: '["Up", "Down"]', groupItemTitle: null }],
      { endDate: session },
    ),
    event(
      `will-${tag}-beat-quarterly-earnings-sample`,
      `Will ${name} (${ticker}) beat quarterly earnings?`,
      ["earnings", "finance"],
      [{ ...market("earnings", `Will ${name} (${ticker}) beat quarterly earnings?`, null, 0, 0.71), groupItemTitle: null }],
      { endDate: later },
    ),
    event(
      `${tag}-revenue-above-sample`,
      `Will ${name} (${ticker}) quarterly revenue be above __?`,
      ["kpis", "finance"],
      [["The low estimate", 0.86], ["The average estimate", 0.62], ["The high estimate", 0.31], ["Its best quarter yet", 0.09]].map(([label, prob], i) => (
        market(`revenue-${i}`, `Will ${name} (${ticker}) quarterly revenue be above ${label.toLowerCase()}?`, label, i, prob)
      )),
      { endDate: later },
    ),
    event(
      `${tag}-ceo-out-sample`,
      `${name} CEO out by...?`,
      ["business", "ceo"],
      [0.03, 0.08].map((prob, i) => market(`ceo-${i}`, `Will the ${name} CEO be out by the end of ${i ? "next quarter" : "this quarter"}?`, i ? "Next quarter" : "This quarter", i, prob)),
      { endDate: later },
    ),
  ];
}

// The same answer the server gives for a live stock, built from the sample.
export function samplePolymarketBets(symbol, spot, now = Date.now()) {
  const ticker = cleanBetSymbol(symbol);
  const events = betCards(samplePolymarketEvents(ticker, spot, now), { now });
  return {
    symbol: ticker,
    company: { name: SAMPLE_NAMES[ticker] ?? ticker, tag: null },
    asOf: new Date(now).toISOString(),
    spot: spot > 0 ? spot : null,
    events,
    counts: betCounts(events),
    outlook: priceOutlook(events, { spot }),
    notes: [],
    sample: true,
  };
}
