import test from "node:test";
import assert from "node:assert/strict";
import { LANES, LANE_IDS, TRACKED_BY, portfolioRotation, regimeFromTopics, stockSignals } from "../shared/alphaDesk.js";
import { createAlphaDesk, AlphaDeskError } from "../server/alphaDesk.js";
import { ROTATION } from "../shared/riskAssessment.js";

const NOW = Date.parse("2026-12-18T15:00:00Z");
const ago = (days) => new Date(NOW - days * 86400e3).toISOString();
const topic = (id, title, category, symbols, extra = {}) => ({ id, title, category, symbols, status: "active", weight: 60, bullishScore: 50, bearishScore: 50, updatedAt: ago(1), ...extra });
const snapshot = (topicId, sourceType, days, extra = {}) => ({ id: topicId * 100 + days, topicId, sourceType, recordedAt: ago(days), attention: 70, netSentiment: 40, manipulationRisk: "low", stage: "active", ...extra });
const assessment = (symbol, tailRisk, days = 1, platform = "claude") => ({ id: tailRisk * 10 + days, recordedAt: ago(days), platform, symbol, tailRisk, conviction: "high", reason: "A specific risk.", detail: { events: [] } });

test("a stock's signal is built from its topics, snapshots, ratings and risk grade, and silence is not a signal", () => {
  const topics = [
    topic(1, "NVDA: overall outlook", "ticker", ["NVDA"], { bullishScore: 20, bearishScore: 80, weight: 90 }),
    topic(2, "Social: NVDA crowd view", "social", ["NVDA"]),
    topic(3, "MSFT: overall outlook", "ticker", ["MSFT"], { bullishScore: 85, bearishScore: 20, weight: 80 }),
    topic(4, "Old story", "ticker", ["KO"], { status: "archived", bullishScore: 90, bearishScore: 5 }),
    topic(5, "US market risk regime", "general", [], { bullishScore: 62, bearishScore: 48 }),
  ];
  const snapshots = [snapshot(2, "social", 1, { netSentiment: -60 }), snapshot(2, "social", 3, { netSentiment: 10 }), snapshot(3, "news", 2, { netSentiment: 50 })];
  const out = stockSignals(["nvda", "MSFT", "KO", "JPM", "COIN"], { topics, snapshots, risks: [assessment("NVDA", 4), assessment("COIN", 5, 2)] }, NOW);
  assert.deepEqual(Object.keys(out).sort(), ["COIN", "MSFT", "NVDA"]); // KO's topic is archived, JPM has nothing

  const nvda = out.NVDA;
  assert.ok(nvda.hasSignal && nvda.lean < -0.15, `lean ${nvda.lean}`);
  assert.match(nvda.direction, /bearish/i);
  assert.equal(nvda.tailRisk, 4);
  assert.equal(nvda.tolerancePoints, -6);
  assert.match(nvda.riskText, /AI tail risk 4 of 5/);
  assert.deepEqual([nvda.coverage.research.on, nvda.coverage.social.on, nvda.coverage.risk.on], [true, true, true]);
  assert.equal(nvda.coverage.research.topics, 2);
  assert.equal(nvda.coverage.social.snapshots, 2);
  assert.equal(nvda.coverage.social.at, ago(1));
  assert.deepEqual(nvda.coverage.risk.platforms, ["claude"]);

  assert.ok(out.MSFT.lean > 0.05 && out.MSFT.lean < 0.15, `lean ${out.MSFT.lean}`); // one reading: bullish, but little evidence stays near 0
  assert.equal(out.MSFT.tailRisk, null);
  assert.equal(out.MSFT.tolerancePoints, null);
  assert.equal(out.MSFT.coverage.risk.on, false);
  // A risk grade alone still shows, with no lean.
  assert.equal(out.COIN.hasSignal, false);
  assert.equal(out.COIN.lean, 0);
  assert.equal(out.COIN.tailRisk, 5);
  assert.deepEqual(stockSignals(["NVDA"], {}, NOW), {});

  assert.deepEqual(regimeFromTopics(topics), { bull: 62, bear: 48, updated: ago(1).slice(0, 10) });
  assert.equal(regimeFromTopics([]), null);
});

test("each AI lane gets the stocks it never covered first, then the ones it covered longest ago", () => {
  const tracked = [
    { symbol: "AAA", book: "growth", pickedAt: NOW - 9 * 86400e3 },
    { symbol: "BBB", book: "growth", pickedAt: NOW - 2 * 86400e3 },
    { symbol: "CCC", book: "bear", pickedAt: NOW - 5 * 86400e3 },
    { symbol: "DDD", book: "short", pickedAt: NOW - 1 * 86400e3 },
    { symbol: "DDD", book: "growth", pickedAt: NOW - 3 * 86400e3 },
    { symbol: "EEE", book: "short", pickedAt: NOW - 4 * 86400e3 },
  ];
  const topics = [
    topic(1, "AAA: overall outlook", "ticker", ["AAA"], { updatedAt: ago(6) }),
    topic(2, "BBB: overall outlook", "ticker", ["BBB"], { updatedAt: ago(1) }),
    topic(3, "Social: CCC crowd view", "social", ["CCC"], { updatedAt: ago(1) }),
    topic(4, "Gone", "ticker", ["EEE"], { status: "archived" }),
  ];
  const snapshots = [snapshot(3, "social", 4), snapshot(1, "news", 1)];
  const details = { AAA: { name: "Triple A", sector: "Technology" } };

  const research = portfolioRotation(tracked, { topics, snapshots }, { lane: "research", batch: 10, details, now: NOW });
  // CCC (a social topic is not research), EEE and DDD were never researched: longest in the books first. Then AAA,
  // six days stale. BBB was researched yesterday and waits.
  assert.deepEqual(research.stocks.map((s) => s.symbol), ["CCC", "EEE", "DDD", "AAA"]);
  assert.deepEqual(research.rotation, { due: 4, waiting: 1, listSize: 5 });
  const [ccc, eee, ddd, aaa] = research.stocks;
  assert.equal(ccc.lastCoveredAt, null);
  assert.deepEqual(ccc.topics, []); // nothing in this lane to reuse
  assert.deepEqual(aaa.topics.map((t) => t.title), ["AAA: overall outlook"]);
  assert.deepEqual([aaa.name, aaa.sector, aaa.lastCoveredAt], ["Triple A", "Technology", ago(6)]);
  assert.deepEqual([ccc.side, eee.side, ddd.side], ["long", "short", "long and short"]);
  assert.deepEqual(ddd.books.sort(), ["growth", "short"]);
  assert.equal(ddd.pickedAt, new Date(NOW - 3 * 86400e3).toISOString());

  const social = portfolioRotation(tracked, { topics, snapshots }, { lane: "social", batch: 2, now: NOW });
  assert.deepEqual(social.stocks.map((s) => s.symbol), ["AAA", "EEE"]); // the two longest in the books of the four never covered
  assert.equal(social.rotation.due, 5); // CCC's social snapshot is four days old: due again, after the never-covered
  assert.deepEqual(portfolioRotation(tracked, { topics, snapshots }, { lane: "social", batch: 20, now: NOW }).stocks.map((s) => s.symbol).at(-1), "CCC");
  const news = portfolioRotation(tracked, { topics, snapshots }, { lane: "news", now: NOW });
  assert.ok(!news.stocks.some((s) => s.symbol === "AAA")); // its news snapshot is a day old
  assert.equal(news.stocks.length, Math.min(LANES.news.batch, 4));
  assert.equal(portfolioRotation(tracked, {}, { lane: "research", batch: 99, now: NOW }).stocks.length, 5); // batch is capped, not the list
  assert.deepEqual(portfolioRotation([], { topics }, { now: NOW }).stocks, []);
  assert.throws(() => portfolioRotation(tracked, {}, { lane: "options" }), /lane must be one of/);
  assert.deepEqual(LANE_IDS, ["research", "social", "news"]);
});

test("the desk reads Postgres through its readers, and keeps the risk list in step with the picks", () => {
  const riskList = [{ symbol: "TSLA", addedBy: "admin" }, { symbol: "OLD", addedBy: TRACKED_BY }];
  const calls = [];
  const read = {
    topics: () => [topic(1, "NVDA: overall outlook", "ticker", ["NVDA"], { bullishScore: 80, bearishScore: 20 }), topic(2, "US market risk regime", "general", [])],
    snapshots: () => [],
    ratingRows: () => [],
    ratingChanges: () => [],
    briefs: () => [],
    risks: () => [assessment("NVDA", 3)],
    riskList: () => riskList,
    addToRiskList: (symbols, by) => {
      calls.push(["add", symbols, by]);
      return symbols.map((symbol) => (riskList.push({ symbol, addedBy: by }), { symbol }));
    },
    removeFromRiskList: (symbol) => {
      calls.push(["remove", symbol]);
      const at = riskList.findIndex((s) => s.symbol === symbol);
      return at >= 0 && Boolean(riskList.splice(at, 1));
    },
  };
  const desk = createAlphaDesk({ read, now: () => NOW });
  const view = desk.signals(["NVDA", "KO"]);
  assert.equal(view.available, true);
  assert.deepEqual(Object.keys(view.signals), ["NVDA"]);
  assert.equal(view.signals.NVDA.tailRisk, 3);
  assert.deepEqual(view.regime, { bull: 50, bear: 50, updated: ago(1).slice(0, 10) });
  assert.deepEqual(view.riskList, ["TSLA", "OLD"]);
  assert.deepEqual(desk.followed().sort(), ["NVDA", "OLD", "TSLA"]);

  // A new pick joins the list under this feature's name; one already there is left as it is.
  assert.deepEqual(desk.track(["nvda", "TSLA", "NVDA"]), { added: ["NVDA"], already: ["TSLA"], error: null });
  assert.deepEqual(calls, [["add", ["NVDA"], TRACKED_BY]]);
  assert.deepEqual(desk.track([]), { added: [], already: [], error: null });
  // Only what this feature added is taken off again: the admin's own TSLA stays.
  assert.deepEqual(desk.untrack(["TSLA", "OLD", "NVDA", "NEVER"]), ["OLD", "NVDA"]);
  assert.deepEqual(riskList.map((s) => s.symbol), ["TSLA"]);

  // The list has a size limit: what fits is added and the rest is reported.
  for (let k = riskList.length; k < ROTATION.listMax - 1; k += 1) riskList.push({ symbol: `X${k}`, addedBy: "admin" });
  const full = desk.track(["AAA", "BBB"]);
  assert.deepEqual(full.added, ["AAA"]);
  assert.match(full.error, /at most/);

  const rotation = desk.portfolioForAi([{ symbol: "KO", book: "bear", pickedAt: NOW - 86400e3 }], { lane: "research", details: { KO: { name: "Coca-Cola", sector: "Staples" } } });
  assert.deepEqual(rotation.stocks.map((s) => [s.symbol, s.name, s.side]), [["KO", "Coca-Cola", "long"]]);
  assert.throws(() => desk.portfolioForAi([], { lane: "nope" }), AlphaDeskError);
});

test("without Postgres the desk has nothing to say and nothing breaks", () => {
  const boom = () => {
    throw new Error("This feature needs Postgres");
  };
  const desk = createAlphaDesk({ read: { topics: boom, snapshots: boom, ratingRows: boom, ratingChanges: boom, briefs: boom, risks: boom, riskList: boom, addToRiskList: boom, removeFromRiskList: boom }, now: () => NOW });
  assert.deepEqual(desk.signals(["NVDA"]), { available: false, signals: {}, regime: null, riskList: [] });
  assert.deepEqual(desk.followed(), []);
  assert.equal(desk.track(["NVDA"]).added.length, 0);
  assert.match(desk.track(["NVDA"]).error, /Postgres/);
  assert.deepEqual(desk.untrack(["NVDA"]), []);
  assert.deepEqual(desk.portfolioForAi([{ symbol: "NVDA", book: "growth", pickedAt: NOW }]).stocks.map((s) => s.symbol), ["NVDA"]);
});
