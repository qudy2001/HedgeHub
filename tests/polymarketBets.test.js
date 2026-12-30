import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  betCard,
  betCards,
  betCounts,
  chanceAbove,
  classifyEvent,
  companyName,
  mentions,
  monotoneDecreasing,
  optionChanceAbove,
  priceAtChance,
  priceOutlook,
  resolutionDay,
  samplePolymarketBets,
  tickerTag,
} from "../shared/polymarketBets.js";
import { POLYMARKET_BETS_PATH, createPolymarketBetsLoader, registerPolymarketBetsRoutes } from "../server/builder/polymarketBets.js";

const NOW = Date.parse("2026-12-23T11:00:00Z");
const tags = (...slugs) => slugs.map((slug) => ({ slug }));
// One market as the Gamma API sends it: lists arrive as JSON text.
const market = (question, yes, extra = {}) => ({
  id: question,
  question,
  outcomes: '["Yes", "No"]',
  outcomePrices: JSON.stringify([String(yes), String(1 - yes)]),
  bestBid: Math.max(yes - 0.02, 0),
  bestAsk: Math.min(yes + 0.02, 1),
  volumeNum: 1000,
  volume24hr: 100,
  liquidityNum: 500,
  active: true,
  closed: false,
  ...extra,
});
const event = (slug, title, tagSlugs, markets, extra = {}) => ({ id: slug, slug, title, endDate: "2026-12-31T21:00:00Z", active: true, closed: false, volume: 5000, volume24hr: 400, liquidity: 3000, tags: tags(...tagSlugs), markets, ...extra });

const closeAbove = event(
  "nvda-above-in-december-2026",
  "Will NVIDIA (NVDA) close above ___ end of December?",
  ["nvda", "equities", "stocks", "multi-strikes", "monthly"],
  [
    [120, 0.95],
    [130, 0.75],
    [140, 0.35],
    [150, 0.1],
    [160, 0.05],
  ].map(([strike, yes], order) => market(`Will NVIDIA (NVDA) close above $${strike} end of December?`, yes, { groupItemTitle: `$${strike}`, groupItemThreshold: String(order) })),
);
const hit = event(
  "what-price-will-nvda-hit-in-december-2026",
  "What will NVIDIA (NVDA) hit in December 2026?",
  ["nvda", "hit-price", "monthly", "stocks"],
  [
    market("Will NVIDIA (NVDA) hit (HIGH) $144 in December?", 0.4, { groupItemTitle: "↑ $144" }),
    market("Will NVIDIA (NVDA) hit (HIGH) $152 in December?", 0.1, { groupItemTitle: "↑ $152" }),
    market("Will NVIDIA (NVDA) hit (LOW) $128 in December?", 0.3, { groupItemTitle: "↓ $128" }),
    market("Will NVIDIA (NVDA) hit (LOW) $120 in December?", 0.1, { groupItemTitle: "↓ $120" }),
    // Levels touched earlier in the month have paid out; Polymarket lists the level again afterwards.
    market("Will NVIDIA (NVDA) hit (HIGH) $152 in December?", 1, { id: "old-152", closed: true }),
    market("Will NVIDIA (NVDA) hit (LOW) $120 in December?", 1, { id: "old-120", closed: true }),
  ],
  { endDate: "2027-01-01T04:59:59.999Z" },
);
const upDown = event(
  "nvda-up-or-down-on-december-23-2026",
  "NVIDIA (NVDA) Up or Down on December 23?",
  ["nvda", "up-or-down", "daily", "equities"],
  [market("NVIDIA (NVDA) Up or Down on December 23?", 0.62, { outcomes: '["Up", "Down"]' })],
  { endDate: "2026-12-23T21:00:00Z" },
);
const intraday = event("nvda-updown-15m-1798058700", "Nvidia (NVDA) Up or Down - December 23, 3:45PM-4:00PM ET", ["nvda", "15M", "up-or-down", "stocks"], [market("Up or Down?", 0.5, { outcomes: '["Up", "Down"]' })], { endDate: "2026-12-23T21:00:00Z" });
const earnings = event("will-nvidia-nvda-beat-q4-fy2027-quarterly-earnings", "Will Nvidia (NVDA) beat Q4 FY2027 quarterly earnings?", ["finance", "earnings", "nvda", "equities"], [market("Will Nvidia (NVDA) beat Q4 FY2027 quarterly earnings?", 0.77)], { endDate: "2027-02-23T22:00:00Z" });
const marketCap = event("nvidias-market-cap-end-of-2026", "Nvidia’s Market Cap end of 2026?", ["nvda", "nvidia", "stocks", "market-cap"], [market("Will Nvidia’s market capitalization be less than $4.00T at the end of 2026?", 0.96, { groupItemTitle: "<$4.00T" })]);
const ceo = event("jensen-huang-out-as-nvidia-ceo", "Jensen Huang out as NVIDIA CEO again by...?", ["nvidia", "ceo", "business"], [market("Will Jensen Huang be out as NVIDIA CEO by March 31?", 0.13)], { endDate: "2027-04-01T03:59:00Z" });
const range = event(
  "nvda-week-december-25-2026",
  "NVIDIA (NVDA) closes week of Dec 21 at ___?",
  ["nvda", "stock-prices", "weekly"],
  [
    ["<$130", 0.12],
    ["$130-$135", 0.36],
    ["$135-$140", 0.48],
    ["$140-$145", 0.18],
    [">$145", 0.06],
  ].map(([label, yes]) => market(`Will NVIDIA (NVDA) close at ${label} on the final day of trading of the week of Dec 21 – Dec 25?`, yes, { groupItemTitle: label })),
  { endDate: "2026-12-25T21:00:00Z", negRisk: true, volume: 900 },
);

test("an event is sorted by what it is a bet on", () => {
  assert.deepEqual(classifyEvent(closeAbove), { kind: "close-above", category: "price", cadence: "monthly" });
  assert.deepEqual(classifyEvent(hit), { kind: "hit", category: "price", cadence: "monthly" });
  assert.deepEqual(classifyEvent(range), { kind: "range", category: "price", cadence: "weekly" });
  assert.deepEqual(classifyEvent(upDown), { kind: "up-down", category: "price", cadence: "daily" });
  assert.equal(classifyEvent(intraday).kind, "intraday");
  // A market-cap bet is about the price, but has no price ladder to read.
  assert.deepEqual(classifyEvent(marketCap), { kind: "other", category: "price", cadence: null });
  // An earnings bet also carries the "equities" tag: it is still an earnings bet.
  assert.equal(classifyEvent(earnings).category, "earnings");
  assert.equal(classifyEvent(ceo).category, "company");
  // The wording decides when the tags say nothing.
  assert.equal(classifyEvent({ ...closeAbove, tags: [] }).kind, "close-above");
  assert.equal(classifyEvent({ ...hit, tags: [] }).kind, "hit");
});

test("the company's name is read from the titles that name the ticker", () => {
  assert.equal(companyName([closeAbove.title, hit.title, earnings.title, "How far below the low will NVDA close?"], "NVDA"), "NVIDIA");
  assert.equal(companyName(["What will Tesla, Inc. (TSLA) hit in December 2026?", "Tesla (TSLA) Up or Down on December 23?"], "TSLA"), "Tesla");
  assert.equal(companyName(["What will Palantir Technologies Inc. (PLTR) hit Week of December 21 2026?"], "PLTR"), "Palantir");
  assert.equal(companyName(["Something else entirely"], "NVDA"), "");
  assert.equal(tickerTag("BRK.B"), "brk-b");
  assert.equal(tickerTag("S&P 500"), "s-p-500");
});

test("an event filed under the company's name counts only when it names the company or the ticker", () => {
  const who = { symbol: "NVDA", company: "NVIDIA" };
  assert.equal(mentions(ceo, who), true);
  assert.equal(mentions(marketCap, who), true); // "Nvidia’s"
  assert.equal(mentions(event("gpu", "GPU rental prices (H100) end of 2026?", ["nvidia"], [market("Will H100 rent above $2?", 0.4)]), who), false);
  assert.equal(mentions(event("x", "Jensen Huang divorce by...?", ["nvidia"], [market("Will NVDA stock fall after it?", 0.2)]), who), true);
  // A longer word that only contains the name is not the name.
  assert.equal(mentions(event("y", "Will Metaverse spending rise?", ["meta"], []), { symbol: "META", company: "Meta" }), false);
});

test("a card carries each market's chance, its price level and whether it has paid out", () => {
  const card = betCard(hit);
  assert.deepEqual([card.kind, card.resolvesOn, card.openCount, card.markets.length], ["hit", "2026-12-31", 4, 6]);
  assert.equal(card.url, "https://polymarket.com/event/what-price-will-nvda-hit-in-december-2026");
  // Open markets first, in price order; the ones that paid out after them.
  assert.deepEqual(card.markets.map((m) => [m.strike, m.side, m.closed]), [
    [120, "down", false],
    [128, "down", false],
    [144, "up", false],
    [152, "up", false],
    [120, "down", true],
    [152, "up", true],
  ]);
  assert.equal(card.markets.at(-1).resolved, "yes");
  const up = betCard(upDown).markets[0];
  assert.deepEqual([up.outcome, up.prob], ["Up", 0.62]);
  const buckets = betCard(range).markets.map((m) => [m.low, m.high]);
  assert.deepEqual(buckets, [
    [null, 130],
    [130, 135],
    [135, 140],
    [140, 145],
    [145, null],
  ]);
  // The US Eastern day: a monthly event ends at midnight Eastern, which is already the 1st in UTC.
  assert.equal(resolutionDay("2027-01-01T04:59:59.999Z"), "2026-12-31");
  assert.equal(resolutionDay("not a date"), null);
});

test("cards leave out events that are over and list the price bets first", () => {
  const over = event("old", "NVIDIA (NVDA) Up or Down on December 22?", ["nvda", "up-or-down"], [market("Up?", 0.5)], { endDate: "2026-12-22T21:00:00Z" });
  const closed = { ...ceo, slug: "closed", id: "closed", closed: true };
  const cards = betCards([ceo, earnings, intraday, closeAbove, over, closed, closeAbove, hit], { now: NOW });
  assert.deepEqual(cards.map((card) => card.slug), [closeAbove.slug, hit.slug, intraday.slug, earnings.slug, ceo.slug]);
  const counts = betCounts(cards);
  assert.deepEqual([counts.events, counts.intraday, counts.markets], [4, 1, 11]);
  assert.deepEqual(counts.byCategory, { price: 2, earnings: 1, company: 1 });
});

test("quotes that run the wrong way are pooled so the chance only falls as the price rises", () => {
  assert.deepEqual(monotoneDecreasing([0.9, 0.5, 0.6, 0.1]), [0.9, 0.55, 0.55, 0.1]);
  assert.deepEqual(monotoneDecreasing([0.2, 0.4, 0.6]).map((v) => Number(v.toFixed(6))), [0.4, 0.4, 0.4]);
  assert.deepEqual(monotoneDecreasing([]), []);
});

test("the outlook reads a median, a range and the chance of closing above today's price off the ladder", () => {
  const outlook = priceOutlook(betCards([closeAbove, hit, upDown, ceo], { now: NOW }), { spot: 136 });
  assert.equal(outlook.horizons.length, 1);
  const [horizon] = outlook.horizons;
  assert.deepEqual([horizon.resolvesOn, horizon.source, outlook.pick], ["2026-12-31", "close-above", closeAbove.slug]);
  assert.deepEqual(horizon.ladder.map((p) => [p.strike, p.above]), [
    [120, 0.95],
    [130, 0.75],
    [140, 0.35],
    [150, 0.1],
    [160, 0.05],
  ]);
  // Even odds sit between $130 (75%) and $140 (35%): 130 + 10 × 25/40.
  assert.equal(Number(horizon.median.toFixed(4)), 136.25);
  assert.equal(Number(horizon.low.toFixed(4)), 122.5); // closes above it 9 times in 10
  assert.equal(Number(horizon.high.toFixed(4)), 150); // closes above it 1 time in 10
  assert.equal(Number(horizon.aboveSpot.toFixed(4)), 0.51);
  assert.equal(chanceAbove(horizon.ladder, 200), null); // outside the quoted prices
  assert.equal(priceAtChance(horizon.ladder, 0.99), null);
  assert.deepEqual(outlook.today, { up: 0.62, resolvesOn: "2026-12-23", title: upDown.title, url: "https://polymarket.com/event/nvda-up-or-down-on-december-23-2026", wide: false });
});

test("the chance of a touch gives the even-odds levels and what was touched already", () => {
  const [touch] = priceOutlook(betCards([hit], { now: NOW }), { spot: 136 }).touch;
  assert.deepEqual(touch.up.map((l) => [l.strike, l.prob]), [[144, 0.4], [152, 0.1]]);
  assert.deepEqual(touch.down.map((l) => [l.strike, l.prob]), [[128, 0.3], [120, 0.1]]);
  assert.deepEqual([touch.reachedLow, touch.reachedHigh], [120, 152]);
  // From certain at $136 to 40% at $144: one half is 136 + 8 × 0.5/0.6. Below: 136 − 8 × 0.5/0.7.
  assert.equal(Number(touch.evenHigh.toFixed(3)), 142.667);
  assert.equal(Number(touch.evenLow.toFixed(3)), 130.286);
  // Each level carries what was traded on its own market; one that was paid out and listed again starts afresh.
  const volumes = { "↑ $144": [406.5, 179], "↑ $152": [6238, 300], "↓ $128": [5924, 196], "↓ $120": [0, 0] };
  const traded = {
    ...hit,
    markets: hit.markets.map((m) => {
      const [volumeNum, volume24hr] = volumes[m.groupItemTitle] ?? [99999, 99999];
      return { ...m, volumeNum, volume24hr };
    }),
  };
  const [busy] = priceOutlook(betCards([traded], { now: NOW }), { spot: 136 }).touch;
  assert.deepEqual(busy.up.map((l) => [l.strike, l.volume, l.volume24h]), [[144, 406.5, 179], [152, 6238, 300]]);
  assert.deepEqual(busy.down.map((l) => [l.strike, l.volume, l.volume24h]), [[128, 5924, 196], [120, 0, 0]]);
  // Without today's price there is nowhere to measure from.
  const [blind] = priceOutlook(betCards([hit], { now: NOW })).touch;
  assert.deepEqual([blind.evenLow, blind.evenHigh], [null, null]);
});

test("closing-range buckets are scaled to add up to one and read as a ladder", () => {
  const outlook = priceOutlook(betCards([range], { now: NOW }), { spot: 136 });
  const [horizon] = outlook.horizons;
  assert.equal(horizon.source, "range");
  // The buckets add up to 1.2, so each is divided by it: 10%, 30%, 40%, 15%, 5%.
  assert.deepEqual(horizon.ladder.map((p) => [p.strike, Number(p.above.toFixed(4))]), [
    [130, 0.9],
    [135, 0.6],
    [140, 0.2],
    [145, 0.05],
  ]);
  assert.equal(Number(horizon.median.toFixed(4)), 136.25);
  // A busier close-above ladder for the same day replaces it; a quieter one does not.
  const sameDay = { ...closeAbove, slug: "nvda-above-on-december-25-2026", id: "w", endDate: "2026-12-25T21:00:00Z" };
  assert.equal(priceOutlook(betCards([range, { ...sameDay, volume: 5000 }], { now: NOW })).horizons[0].source, "close-above");
  assert.equal(priceOutlook(betCards([range, { ...sameDay, volume: 100 }], { now: NOW })).horizons[0].source, "range");
  // Too few prices to call a ladder.
  assert.deepEqual(priceOutlook(betCards([{ ...closeAbove, markets: closeAbove.markets.slice(0, 2) }], { now: NOW })).horizons, []);
});

test("the option yardstick is the lognormal chance at one implied volatility", () => {
  const atMoney = optionChanceAbove({ spot: 100, strike: 100, volatility: 0.3, days: 30, riskFreeRate: 0 });
  assert.ok(atMoney > 0.47 && atMoney < 0.5); // just under one half: the drift of a lognormal price
  assert.ok(optionChanceAbove({ spot: 100, strike: 120, volatility: 0.3, days: 30 }) < 0.03);
  assert.equal(optionChanceAbove({ spot: 100, strike: 100, volatility: 0, days: 30 }), null);
});

test("the demo sample runs through the same code and gives a full outlook", () => {
  const sample = samplePolymarketBets("AAPL", 220, NOW);
  assert.equal(sample.sample, true);
  assert.deepEqual(sample.counts.byCategory, { price: 3, earnings: 2, company: 1 });
  const [horizon] = sample.outlook.horizons;
  assert.ok(Math.abs(horizon.median - 220) < 3);
  assert.ok(horizon.low < 220 && horizon.high > 220);
  assert.ok(sample.outlook.touch[0].evenHigh > 220 && sample.outlook.touch[0].evenLow < 220);
  assert.equal(sample.outlook.today.up, 0.54);
});

test("the loader reads the ticker's events, then the company's, and keeps the answer for a minute", async () => {
  const clock = { now: NOW };
  const calls = [];
  const supplier = event("gpu", "GPU rental prices (H100) end of 2026?", ["nvidia"], [market("Will H100 rent above $2?", 0.4)]);
  const state = { fail: false };
  const load = createPolymarketBetsLoader({
    now: () => clock.now,
    spotFn: async () => 136,
    fetchEvents: async (tag) => {
      calls.push(tag);
      if (state.fail) throw new Error("Request failed with 503");
      return tag === "nvda" ? [closeAbove, hit, earnings] : tag === "nvidia" ? [ceo, supplier, earnings] : [];
    },
  });
  const first = await load(" nvda ");
  assert.deepEqual(calls, ["nvda", "nvidia"]);
  assert.deepEqual([first.symbol, first.spot, first.company], ["NVDA", 136, { name: "NVIDIA", tag: "nvidia" }]);
  // The supplier's event is filed under the company but does not name it; the earnings event came twice.
  assert.deepEqual(first.events.map((card) => card.slug), [closeAbove.slug, hit.slug, earnings.slug, ceo.slug]);
  assert.equal(Number(first.outlook.horizons[0].median.toFixed(2)), 136.25);
  assert.deepEqual(first.notes, []);

  assert.equal(await load("NVDA"), first); // kept
  assert.equal(calls.length, 2);
  clock.now += 61_000;
  state.fail = true;
  const stale = await load("NVDA");
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.events, first.events);
  assert.match(stale.notes.at(-1), /could not be reached/);

  await assert.rejects(load("$$"), /valid ticker/);
  await assert.rejects(load("TSLA"), (error) => error.status === 502);
  state.fail = false;
  const none = await load("ZZZQ");
  assert.deepEqual([none.events.length, none.company], [0, null]);
  assert.match(none.notes[0], /no open bets filed under ZZZQ/);
});

test("a missing stock price or company lookup does not stop the answer", async () => {
  const load = createPolymarketBetsLoader({
    spotFn: async () => {
      throw new Error("quote feed down");
    },
    fetchEvents: async (tag) => {
      if (tag === "nvidia") throw new Error("timeout");
      return [closeAbove];
    },
    now: () => NOW,
  });
  const data = await load("NVDA");
  assert.equal(data.spot, null);
  assert.equal(data.events.length, 1);
  assert.equal(data.outlook.horizons[0].aboveSpot, null);
  assert.equal(data.notes.length, 2);
});

test("the route answers for a ticker and refuses a bad one", async () => {
  const app = express();
  const seen = [];
  registerPolymarketBetsRoutes(app, {
    load: async (symbol, options) => {
      seen.push([symbol, options.force]);
      if (symbol === "BAD!") throw Object.assign(new Error("Enter a valid ticker symbol."), { status: 400 });
      return { symbol, events: [] };
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const root = `http://127.0.0.1:${server.address().port}${POLYMARKET_BETS_PATH}`;
    assert.deepEqual(await (await fetch(`${root}?symbol=NVDA&refresh=1`)).json(), { symbol: "NVDA", events: [] });
    const bad = await fetch(`${root}?symbol=${encodeURIComponent("BAD!")}`);
    assert.equal(bad.status, 400);
    assert.deepEqual(seen, [["NVDA", true], ["BAD!", false]]);
  } finally {
    server.close();
  }
});
