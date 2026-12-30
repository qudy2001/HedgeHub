import test from "node:test";
import assert from "node:assert/strict";
import {
  createProbabilityStore,
  createProbabilityRecorder,
  createStockLoader,
  registerProbabilityLogRoutes,
  slimMarket,
  marketProbability,
  marketOutcome,
  parseMarketLink,
  searchName,
  aiEvents,
  PROBABILITY_LOG_PATH,
} from "../server/probabilityLog.js";

// Wednesday 2026-12-16, 10:05 in New York.
const MORNING = Date.parse("2026-12-16T15:05:00Z");
const chain = (spot) =>
  ["2026-12-18", "2027-01-15"].flatMap((expiration) =>
    [0.8, 0.9, 1, 1.1, 1.2].flatMap((k) => [
      { expiration, optionType: "put", strike: spot * k, impliedVolatility: 0.4, bid: 1, volume: 100, openInterest: 500 },
      { expiration, optionType: "call", strike: spot * k, impliedVolatility: 0.4, bid: 1, volume: 200, openInterest: 500 },
    ]),
  );
const bar = (date, close) => ({ date, open: close, high: close + 1, low: close - 1, close });
const BARS = [bar("2026-12-11", 128), bar("2026-12-14", 129), bar("2026-12-15", 130)];
const market = (id, question, extra = {}) => ({ id, slug: `m-${id}`, question, endDate: "2026-12-18T21:00:00Z", startDate: "2026-12-14T14:00:00Z", closed: false, active: true, acceptingOrders: true, bestBid: 0.4, bestAsk: 0.44, lastTradePrice: 0.42, outcomePrices: '["0.42","0.58"]', liquidityNum: 5000, volume24hr: 900, feeSchedule: { rate: 0.05 }, ...extra });
const STOCK_EVENTS = [
  { slug: "nvda-above-on-december-18-2026", title: "Will NVIDIA (NVDA) finish week of December 14 above___?", markets: [market("1", "Will NVIDIA (NVDA) finish week of December 14 above $130?"), market("2", "Will NVIDIA (NVDA) finish week of December 14 above $140?", { bestBid: 0.05, bestAsk: 0.08 }), market("3", "Will NVIDIA (NVDA) finish week of December 14 above $150?", { closed: true })] },
  { slug: "nvda-up-or-down-on-december-16-2026", title: "NVIDIA (NVDA) Up or Down on December 16?", markets: [market("4", "NVIDIA (NVDA) Up or Down on December 16?", { endDate: "2026-12-16T21:00:00Z", outcomes: '["Up","Down"]' })] },
  { slug: "nvda-intraday", title: "NVIDIA (NVDA) Up or Down - December 16, 9:45AM-10:00AM ET", markets: [market("5", "NVIDIA (NVDA) Up or Down - December 16, 9:45AM-10:00AM ET")] },
  { slug: "tsla-above", title: "Will Tesla (TSLA) finish week of December 14 above___?", markets: [market("6", "Will Tesla (TSLA) finish week of December 14 above $400?")] },
];
const EVENT = { slug: "nvidia-resumes-china-ai-chip-shipments-by", title: "NVIDIA resumes China AI chip shipments by...?", markets: [market("70", "Will NVIDIA resume China AI chip shipments by December 17?", { slug: "by-december-17", bestBid: 0.28, bestAsk: 0.32, endDate: "2026-12-17T21:00:00Z" }), market("71", "Will NVIDIA resume China AI chip shipments by March 31, 2027", { slug: "by-march-31-2027" })] };
const RISK = {
  used: [
    {
      id: 11, platform: "grok", recordedAt: "2026-12-16T12:20:00Z", tailRisk: 3, upProbability: 0.58,
      events: [
        { date: "2026-12-17", kind: "regulatory", title: "Export licence decision", direction: "bullish", role: "company", probability: 0.6, moveIfYes: 6, market: "https://polymarket.com/event/nvidia-resumes-china-ai-chip-shipments-by/by-december-17" },
        { date: "2026-12-17", kind: "macro", title: "FOMC decision", direction: "two-sided", probability: 0.9, moveIfYes: 1 },
        { date: "2026-12-18", kind: "company", title: "Old style event", direction: "bearish" },
      ],
    },
  ],
};
function setup({ symbols = ["NVDA", "ADBE"] } = {}) {
  const clock = { at: MORNING, bars: BARS };
  const store = createProbabilityStore(":memory:");
  const calls = { search: [], byId: [], loaded: [] };
  const gamma = {
    // Polymarket lists a market only until it ends.
    stockEvents: async () => STOCK_EVENTS.map((e) => ({ ...e, markets: e.markets.filter((m) => Date.parse(m.endDate) > clock.at) })).filter((e) => e.markets.length),
    eventBySlug: async (slug) => (slug === EVENT.slug ? EVENT : null),
    marketById: async (id) => (calls.byId.push(id), { ...market(id, "q"), closed: true, outcomePrices: id === "1" ? '["1","0"]' : '["0","1"]' }),
    search: async (text) =>
      (calls.search.push(text),
      text === "NVIDIA"
        ? [EVENT, STOCK_EVENTS[0]]
        : text === "RCL"
          ? [{ slug: "rcl-earnings", title: "Will Royal Caribbean (RCL) beat quarterly earnings?", markets: [market("80", "Will Royal Caribbean (RCL) beat quarterly earnings?", { slug: "rcl-beat" })] }, { slug: "other", title: "Will an oracle win?", markets: [market("81", "Will an oracle win?")] }]
          : []),
  };
  const recorder = createProbabilityRecorder({
    store,
    symbols: async () => symbols,
    loadStock: async (symbol, options) => {
      calls.loaded.push([symbol, options]);
      if (symbol === "FAIL") throw new Error("no data");
      return { symbol, name: symbol === "ADBE" ? "Adobe Inc" : "NVDA", spot: clock.spot ?? 131, bars: clock.bars, chain: chain(131), warnings: [] };
    },
    inputsFor: async (symbol) => (symbol === "NVDA" ? { signal: { groups: [{ key: "topics", weight: 1, direction: 0.6 }] }, risk: RISK } : {}),
    gamma,
    now: () => clock.at,
  });
  return { store, recorder, clock, calls };
}

test("market helpers", () => {
  const m = slimMarket(STOCK_EVENTS[0].markets[0], STOCK_EVENTS[0]);
  assert.deepEqual([m.id, m.eventSlug, m.bid, m.ask, m.feeRate, m.liquidity], ["1", "nvda-above-on-december-18-2026", 0.4, 0.44, 0.05, 5000]);
  assert.ok(Math.abs(marketProbability(m) - 0.42) < 1e-12);
  assert.equal(marketProbability({ bid: 0.1, ask: 0.6, last: 0.3 }), 0.3, "a wide book falls back to the last trade");
  assert.equal(marketProbability({ bid: 0, ask: 1, last: 0 }), null);
  assert.equal(marketOutcome(m), null);
  assert.equal(marketOutcome({ closed: true, firstOutcomePrice: 1 }), 1);
  assert.equal(marketOutcome({ closed: true, firstOutcomePrice: 0.5 }), 0.5);
  assert.equal(marketOutcome({ closed: true, firstOutcomePrice: 0.7 }), null);
  assert.deepEqual(parseMarketLink("https://polymarket.com/event/abc-def/ghi-jkl?tid=1"), { eventSlug: "abc-def", marketSlug: "ghi-jkl" });
  assert.deepEqual(parseMarketLink("abc-def"), { eventSlug: "abc-def", marketSlug: null });
  assert.equal(parseMarketLink("https://example.com/x y"), null);
  assert.equal(searchName("Adobe Inc"), "Adobe");
  assert.equal(searchName("NVDA"), null);
  assert.deepEqual(aiEvents(RISK).map((e) => [e.title, e.role, e.q, e.movePct]), [["Export licence decision", "company", 0.6, 6], ["FOMC decision", "supporting", 0.9, 1]]);
});

test("a run records every question of the listed stocks with the three probabilities and their inputs", async () => {
  const { store, recorder, calls } = setup();
  const { counts } = await recorder.run({ slot: "morning" });
  assert.deepEqual([counts.stocks, counts.questions, counts.events, counts.failed.length], [2, 5, 2, 0]);
  const s = store.summary();
  assert.equal(s.latest.slot, "morning");
  const nvda = s.stocks.find((x) => x.symbol === "NVDA");
  assert.deepEqual(nvda.questions.map((q) => q.id).sort(), ["own:NVDA:2026-12-15:up5", "pm:1", "pm:2", "pm:4"]);
  const q130 = nvda.questions.find((q) => q.id === "pm:1");
  assert.deepEqual([q130.bid, q130.ask, q130.kind, q130.target, q130.resolveDay], [0.4, 0.44, "closeAbove", 130, "2026-12-18"]);
  assert.ok(q130.baseline > 0.5 && q130.baseline < 0.65, `baseline ${q130.baseline}`);
  assert.ok(q130.view > q130.baseline, "a bullish lean raises the probability");
  assert.ok(q130.company > q130.view, "the AI thinks the bullish event likelier than Polymarket does");
  assert.equal(q130.full, q130.company, "the macro event names no market, so it adds nothing");
  assert.ok(Math.abs(q130.gapYes - (q130.full - 0.44 - 0.05 * 0.44 * 0.56)) < 1e-4);
  assert.equal(nvda.lean, 0.3);
  assert.equal(nvda.z, 0.075);
  const up = nvda.questions.find((q) => q.id === "pm:4");
  assert.ok(up.baseline > 0.5, "131 against a previous close of 130");
  const own = nvda.questions.find((q) => q.source === "own");
  assert.deepEqual([own.kind, own.target, own.resolveDay, own.bid], ["upIn5", 130, "2026-12-22", null]);
  // Events: the linked one carries Polymarket's price, the other is kept without one.
  const linked = nvda.events.find((e) => e.market);
  assert.deepEqual([linked.story, linked.role, linked.q, linked.movePct, linked.p, linked.market], ["nvidia-resumes-china-ai-chip-shipments-by", "company", 0.6, 6, 0.3, "nvidia-resumes-china-ai-chip-shipments-by/by-december-17"]);
  assert.equal(nvda.events.find((e) => !e.market).p, null);
  // The stock Polymarket does not list still gets its own question.
  const adbe = s.stocks.find((x) => x.symbol === "ADBE");
  assert.deepEqual(adbe.questions.map((q) => q.id), ["own:ADBE:2026-12-15:up5"]);
  assert.equal(adbe.lean, 0);
  assert.equal(adbe.questions[0].view, adbe.questions[0].baseline);
  assert.equal(calls.loaded.find((c) => c[0] === "NVDA")[1].until, "2026-12-18");
  assert.equal(calls.loaded.find((c) => c[0] === "ADBE")[1].until, "2026-12-24");
  // Raw positioning is kept, with no direction on the first day.
  assert.equal(nvda.positioning.callVolumeShare, 0.66667);
  assert.equal(nvda.positioning.view, null);
  // What the AI is offered: titles and links of event markets, never a price and never a price question.
  assert.deepEqual(calls.search.sort(), ["Adobe", "NVIDIA"]);
  const offered = store.candidates(["NVDA", "ADBE"]);
  assert.deepEqual(Object.keys(offered), ["NVDA"]);
  assert.deepEqual(offered.NVDA.map((c) => c.market), ["nvidia-resumes-china-ai-chip-shipments-by/by-december-17", "nvidia-resumes-china-ai-chip-shipments-by/by-march-31-2027"]);
  assert.deepEqual(Object.keys(offered.NVDA[0]).sort(), ["endDate", "event", "market", "question"]);
  assert.equal(s.counts.upCalls, 1);
});

test("a stock known only by its ticker is searched by it, and only events naming the ticker are offered", async () => {
  const { store, recorder, calls } = setup({ symbols: ["RCL"] });
  await recorder.run();
  assert.deepEqual(calls.search, ["RCL"]);
  assert.deepEqual(store.candidates(["RCL"]).RCL.map((c) => c.market), ["rcl-earnings/rcl-beat"]);
  await recorder.run();
  assert.deepEqual(calls.search, ["RCL"], "not searched again the same day");
});

test("one stock failing does not stop the others, and the run says so", async () => {
  const { store, recorder } = setup({ symbols: ["FAIL", "NVDA"] });
  const { counts } = await recorder.run();
  assert.deepEqual([counts.stocks, counts.failed], [1, [{ symbol: "FAIL", error: "no data" }]]);
  assert.equal(store.runs(1)[0].status, "done");
});

test("runs are due twice a trading day and not twice for one slot", async () => {
  const { recorder, clock } = setup({ symbols: ["NVDA"] });
  assert.equal(recorder.dueSlot(Date.parse("2026-12-16T14:40:00Z")), null, "09:40: too early");
  assert.equal(recorder.dueSlot(), "morning");
  assert.equal((await recorder.tick()).counts.stocks, 1);
  assert.equal(recorder.dueSlot(), null);
  assert.equal(await recorder.tick(), null);
  assert.equal(recorder.dueSlot(Date.parse("2026-12-16T20:35:00Z")), "afternoon");
  assert.equal(recorder.dueSlot(Date.parse("2026-12-16T21:05:00Z")), null, "after the close");
  assert.equal(recorder.dueSlot(Date.parse("2026-12-19T15:05:00Z")), null, "a Saturday");
  assert.equal(recorder.dueSlot(Date.parse("2026-12-25T15:05:00Z")), null, "a holiday");
  assert.equal(recorder.dueSlot(Date.parse("2026-12-24T17:35:00Z")), "afternoon", "12:35 on a 13:00 close");
  clock.at = Date.parse("2026-12-16T20:35:00Z");
  await recorder.tick();
  assert.equal(recorder.dueSlot(), null);
});

test("answers are added once the day has passed, from the bars and from Polymarket", async () => {
  const { store, recorder, clock, calls } = setup({ symbols: ["NVDA"] });
  await recorder.run({ slot: "morning" });
  assert.equal(store.summary().counts.resolved, 0);
  // Thursday morning: Wednesday's up or down is known (131.5 against 130), Friday's close is not.
  clock.at = Date.parse("2026-12-17T15:05:00Z");
  clock.bars = [...BARS, bar("2026-12-16", 131.5), bar("2026-12-17", 133)];
  clock.spot = 134;
  await recorder.run({ slot: "morning" });
  const row = (id) => store.db.prepare("SELECT * FROM pp_questions WHERE id=?").get(id);
  assert.deepEqual([row("pm:4").outcome, row("pm:4").close, row("pm:4").market_outcome], [1, 131.5, 0]);
  assert.equal(row("pm:1").outcome, null);
  assert.deepEqual(calls.byId, ["4"]);
  // The next Wednesday: the week's close (Friday, 136) and the five-day questions are known.
  clock.at = Date.parse("2026-12-23T15:05:00Z");
  clock.bars = [...clock.bars, bar("2026-12-18", 136), bar("2026-12-21", 137), bar("2026-12-22", 129), bar("2026-12-23", 128)];
  await recorder.run({ slot: "morning" });
  assert.deepEqual([row("pm:1").outcome, row("pm:1").close, row("pm:1").market_outcome], [1, 136, 1]);
  assert.deepEqual([row("pm:2").outcome, row("pm:2").market_outcome], [0, 0]);
  assert.equal(row("own:NVDA:2026-12-15:up5").outcome, 0, "129 on the fifth day against 130");
  const call = store.db.prepare("SELECT * FROM pp_up_calls").get();
  assert.deepEqual([call.ref_day, call.ref_close, call.due_day, call.outcome, call.close], ["2026-12-15", 130, "2026-12-22", 0, 129]);
  const s = store.summary();
  assert.ok(s.accuracy.all.baseline.n >= 4 && s.accuracy.all.full.brier > 0);
  assert.equal(s.accuracy.polymarket.market.n, 3, "Polymarket's questions, each at its first record");
  assert.equal(s.accuracy.aiUpCalls.n, 1);
  // The second day's record of an event says what the stock's move alone implied for it.
  const second = store.db.prepare("SELECT implied, detail FROM pp_events WHERE link IS NOT NULL ORDER BY at").all()[1];
  assert.ok(second.implied > 0.3 && second.implied < 1, "the stock rose from 131 to 134, the bullish event looks likelier");
  assert.equal(JSON.parse(second.detail).previousP, 0.3);
});

test("the routes show the summary and only an admin starts a run", async () => {
  const { store, recorder } = setup({ symbols: ["NVDA"] });
  const routes = {};
  const app = { get: (path, fn) => (routes[`GET ${path}`] = fn), post: (path, fn) => (routes[`POST ${path}`] = fn) };
  registerProbabilityLogRoutes(app, { store, recorder, schedule: false });
  const call = (key, req = {}) => {
    const out = { code: 200 };
    routes[key](req, { status: (c) => ((out.code = c), { json: (b) => (out.body = b) }), json: (b) => (out.body = b) });
    return out;
  };
  const page = call(`GET ${PROBABILITY_LOG_PATH}`);
  assert.deepEqual([page.body.model, page.body.state.enabled, page.body.state.scheduled, page.body.state.dueSlot, page.body.stocks.length], ["pp-1", true, false, "morning", 0]);
  assert.equal(call(`POST ${PROBABILITY_LOG_PATH}/run`, { user: { role: "user" } }).code, 403);
  assert.equal(call(`POST ${PROBABILITY_LOG_PATH}/run`, { user: { role: "admin" } }).code, 202);
  assert.equal(call(`POST ${PROBABILITY_LOG_PATH}/run`, { user: { role: "admin" } }).code, 409, "already running");
  await recorder.run();
  assert.equal(call(`GET ${PROBABILITY_LOG_PATH}`).body.stocks.length, 1);
  const off = {};
  registerProbabilityLogRoutes({ get: () => {}, post: (path, fn) => (off.run = fn) }, { store });
  let code;
  off.run({ user: { role: "admin" } }, { status: (c) => ((code = c), { json: () => {} }) });
  assert.equal(code, 409);
});

test("the stock loader asks for the chain from today to a little past the last question", async () => {
  const asked = [];
  const load = createStockLoader({
    fetchQuotes: async () => [{ regularMarketPrice: 131, shortName: "NVIDIA Corp" }],
    fetchHistory: async () => ({ points: BARS }),
    fetchChain: async (args) => (asked.push(args), { contracts: [{ strike: 130, optionType: args.optionType }] }),
    now: () => MORNING,
  });
  const stock = await load("NVDA", { until: "2026-12-31" });
  assert.deepEqual([stock.spot, stock.name, stock.chain.length, stock.bars.length], [131, "NVIDIA Corp", 2, 3]);
  assert.deepEqual(asked.map((a) => [a.optionType, a.expirationFrom, a.expirationTo, a.currentSpot]), [["put", "2026-12-16", "2027-01-12", 131], ["call", "2026-12-16", "2027-01-12", 131]]);
  assert.deepEqual(await load("NVDA", { barsOnly: true }), { bars: BARS });
});

test("the stock loader takes daily bars from the backup source when the first one refuses the symbol", async () => {
  const base = { fetchQuotes: async () => [{ regularMarketPrice: 21, shortName: "GameStop" }], fetchChain: async () => ({ contracts: [] }), now: () => MORNING };
  const refused = async () => {
    throw new Error("Tiger permission denied (4000)");
  };
  const backup = async () => ({ points: BARS, sourceLabel: "Yahoo Finance" });
  const stock = await createStockLoader({ ...base, fetchHistory: refused, fetchBackupHistory: backup })("GME");
  assert.equal(stock.bars.length, 3);
  assert.deepEqual(stock.warnings, ["Daily bars from Yahoo Finance: Tiger permission denied (4000)"]);
  assert.equal((await createStockLoader({ ...base, fetchHistory: async () => ({ points: [] }), fetchBackupHistory: backup })("GME")).bars.length, 3, "an empty answer counts as none");
  assert.deepEqual((await createStockLoader({ ...base, fetchHistory: async () => ({ points: BARS }), fetchBackupHistory: refused })("GME")).warnings, [], "the backup is not asked when the first source answers");
  await assert.rejects(createStockLoader({ ...base, fetchHistory: refused })("GME"), /permission denied/, "without a backup the stock fails as before");
});

test("a touch question's window follows a corrected reading until it has an answer", () => {
  const store = createProbabilityStore(":memory:");
  const q = { id: "pm:90", source: "polymarket", symbol: "NVDA", kind: "hit", direction: "down", target: 120, resolveDay: "2026-12-31", question: "Will NVIDIA (NVDA) hit (LOW) $120 in December?", firstSeen: MORNING };
  const stored = () => store.db.prepare("SELECT window_start, first_seen FROM pp_questions WHERE id='pm:90'").get();
  store.saveQuestion({ ...q, windowStart: "2026-11-25" });
  store.saveQuestion({ ...q, windowStart: "2026-12-01", firstSeen: MORNING + 1 });
  assert.deepEqual(stored(), { window_start: "2026-12-01", first_seen: MORNING }, "the window is corrected, the first sighting stays");
  store.saveQuestion({ ...q, windowStart: null });
  assert.equal(stored().window_start, "2026-12-01", "an unknown start does not erase a known one");
  store.resolveQuestion("pm:90", { at: MORNING, outcome: 0, close: 130, day: "2026-12-31" });
  store.saveQuestion({ ...q, windowStart: "2026-12-05" });
  assert.equal(stored().window_start, "2026-12-01", "an answered question is left alone");
});

test("a touch question waits while Polymarket still lists its market, and days before its month never count", async () => {
  const store = createProbabilityStore(":memory:");
  const clock = { at: MORNING, listed: ["90", "91"], bars: [{ date: "2026-11-25", open: 125, high: 126, low: 119, close: 125 }, bar("2026-12-14", 129), bar("2026-12-15", 128)] };
  // Both listed on 25 November for December. NVDA's low was 119 that day, and 127 on 15 December.
  const dip = (id, level) => market(id, `Will NVIDIA (NVDA) hit (LOW) $${level} in December?`, { endDate: "2027-01-01T04:59:59.999Z", startDate: "2026-11-25T05:01:03Z" });
  const markets = [dip("90", 120), dip("91", 127.5)];
  const recorder = createProbabilityRecorder({
    store,
    symbols: async () => ["NVDA"],
    loadStock: async (symbol) => ({ symbol, name: "NVIDIA", spot: 131, bars: clock.bars, chain: chain(131), warnings: [] }),
    gamma: {
      stockEvents: async () => [{ slug: "what-price-will-nvda-hit-in-december-2026", title: "What will NVIDIA (NVDA) hit in December 2026?", markets: markets.filter((m) => clock.listed.includes(m.id)) }],
      eventBySlug: async () => null,
      marketById: async (id) => ({ ...dip(id, 127.5), closed: true, outcomePrices: '["1","0"]' }),
      search: async () => [],
    },
    now: () => clock.at,
  });
  const row = (id) => store.db.prepare("SELECT window_start, outcome, outcome_day, market_outcome FROM pp_questions WHERE id=?").get(id);
  await recorder.run({ slot: "morning" });
  assert.deepEqual([row("pm:90").window_start, row("pm:91").window_start], ["2026-12-01", "2026-12-01"]);
  assert.deepEqual([row("pm:90").outcome, row("pm:91").outcome], [null, null], "November's low is outside the month; December's touch waits for Polymarket");
  // Thursday: Polymarket has closed the $127.50 market, the $120 one is still listed.
  clock.at = Date.parse("2026-12-17T15:05:00Z");
  clock.bars = [...clock.bars, bar("2026-12-16", 131)];
  clock.listed = ["90"];
  await recorder.run({ slot: "morning" });
  assert.deepEqual(row("pm:91"), { window_start: "2026-12-01", outcome: 1, outcome_day: "2026-12-15", market_outcome: 1 });
  assert.equal(row("pm:90").outcome, null);
});

test("the stock loader tidies backup prices and fills a missing last session from the quote's previous close", async () => {
  const quote = (extra = {}) => async () => [{ regularMarketPrice: 21.3, shortName: "GameStop", regularMarketTime: new Date(MORNING).toISOString(), ...extra }];
  const refused = async () => {
    throw new Error("refused");
  };
  // The source has no bar for Tuesday 15 December (the session before MORNING).
  const holed = async () => ({ points: [{ date: "2026-12-11", open: 20.1, high: 20.850000381469727, low: 20.010000228881836, close: 20.31999969482422 }, bar("2026-12-14", 20.5)], sourceLabel: "Yahoo Finance" });
  const load = (extra) => createStockLoader({ fetchQuotes: quote({ previousClose: 20.54 }), fetchHistory: refused, fetchBackupHistory: holed, fetchChain: async () => ({ contracts: [] }), now: () => MORNING, ...extra });
  const stock = await load()("GME");
  assert.deepEqual(stock.bars[0], { date: "2026-12-11", open: 20.1, high: 20.85, low: 20.01, close: 20.32 });
  assert.deepEqual(stock.bars.at(-1), { date: "2026-12-15", open: 20.54, high: 20.54, low: 20.54, close: 20.54, volume: null, filled: true });
  assert.match(stock.warnings[1], /No daily bar for 2026-12-15/);
  // Nothing is filled when the last session is there, when the quote carries no previous close, when the quote is
  // not from today, or outside the session (the previous close then means another day).
  const complete = async () => ({ points: BARS });
  assert.equal((await load({ fetchBackupHistory: complete })("GME")).bars.length, 3);
  assert.equal((await load({ fetchQuotes: quote() })("GME")).bars.length, 2);
  assert.equal((await load({ fetchQuotes: quote({ previousClose: 20.54, regularMarketTime: "2026-12-15T20:59:00Z" }) })("GME")).bars.length, 2);
  assert.equal((await load({ now: () => Date.parse("2026-12-16T13:00:00Z") })("GME")).bars.length, 2, "08:00 in New York");
  assert.equal((await load({ now: () => Date.parse("2026-12-19T15:05:00Z") })("GME")).bars.length, 2, "a Saturday");
});
