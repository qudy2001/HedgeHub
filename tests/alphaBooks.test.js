import test from "node:test";
import assert from "node:assert/strict";
import { AXES, BOOKS, BOOK_IDS, CAPTURE_SHRINK, RISK_POINTS, SIGNAL_POINTS, SQUEEZE_SIGMAS, SQUEEZE_WEEKS, createEngine, hasTurned, maxDrawdown, worstWindow } from "../shared/alphaBooks.js";
import { sampleAlphaData, sampleAlphaDesk } from "../shared/alphaBooksSample.js";

const data = sampleAlphaData();
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);
const picksOf = (engine, symbols) => symbols.map((s) => engine.index.get(s));

test("drawdown and worst window are read off the compounded account, on either side", () => {
  const series = [0.1, -0.2, -0.1, 0.3, -0.05];
  near(maxDrawdown(series), 0.8 * 0.9 - 1); // 1.1 -> 0.792: −28% from the peak
  near(maxDrawdown(series, -1), -0.3); // a short's account peaks at 1.188 and loses the +30% week
  assert.ok(maxDrawdown([0.01, 0.02, 0.03]) === 0);
  near(worstWindow(series, 1, 2), 0.8 * 0.9 - 1);
  near(worstWindow(series, -1, 1), -0.3);
  assert.equal(worstWindow([0.01, 0.02], 1, 13), 0); // shorter than the window: nothing to measure
});

test("the books weigh the same eight scores, each to 100%", () => {
  assert.deepEqual(BOOK_IDS, ["growth", "bear", "short"]);
  for (const book of Object.values(BOOKS)) {
    assert.deepEqual(Object.keys(book.weights), AXES);
    assert.equal(Object.values(book.weights).reduce((a, b) => a + b, 0), 100, book.id);
    assert.deepEqual(Object.keys(book.names), AXES);
  }
  assert.equal(BOOKS.short.side, -1);
  // What each book is for shows in its heaviest scores.
  assert.ok(BOOKS.growth.weights.engine + BOOKS.growth.weights.growth > 40);
  assert.ok(BOOKS.bear.weights.crash + BOOKS.bear.weights.drawdown > 40);
  assert.ok(BOOKS.short.weights.sectorEngine + BOOKS.short.weights.growth > 40);
});

test("a book's weights, risk shares and total add up", () => {
  const engine = createEngine(data);
  const picks = picksOf(engine, ["NVDA", "MSFT", "JPM", "LLY", "COST", "XOM", "GE", "NEM"]);
  for (const mode of ["equal", "risk"]) {
    const ev = engine.evaluate("growth", picks, mode);
    near(ev.w.reduce((a, b) => a + b, 0), 1);
    near(ev.riskShare.reduce((a, b) => a + b, 0), 1, 1e-9);
    near(Object.values(ev.sectorW).reduce((a, b) => a + b, 0), 1);
    const expected = AXES.reduce((t, a) => t + BOOKS.growth.weights[a] * ev.scores[a], 0) / 100;
    near(ev.total, expected);
    for (const a of AXES) assert.ok(ev.scores[a] >= 0 && ev.scores[a] <= 100, `${a} ${ev.scores[a]}`);
  }
  const equal = engine.evaluate("growth", picks, "equal"),
    risk = engine.evaluate("growth", picks, "risk");
  assert.ok(equal.w.every((w) => Math.abs(w - 1 / 8) < 1e-9));
  // Risk-balanced weights give the calmest stock the most capital and spread risk more evenly.
  const calmest = picks.reduce((best, i, k) => (engine.sd[i] < engine.sd[picks[best]] ? k : best), 0);
  assert.equal(risk.w.indexOf(Math.max(...risk.w)), calmest);
  assert.ok(risk.bets > equal.bets);
  assert.equal(engine.evaluate("growth", []), null);
  assert.equal(engine.evaluate("growth", picks), engine.evaluate("growth", [...picks].reverse())); // one answer per set of picks
});

test("sector and market scores punish a crowded sector and a beta outside the book's band", () => {
  const engine = createEngine(data);
  const tech = engine.evaluate("growth", picksOf(engine, ["NVDA", "MSFT", "AVGO", "ANET", "JPM"]));
  const spread = engine.evaluate("growth", picksOf(engine, ["NVDA", "JPM", "LLY", "COST", "XOM", "GE"]));
  assert.ok(tech.sectorW.Technology > BOOKS.growth.cap);
  assert.ok(tech.scores.sector < spread.scores.sector);
  assert.equal(spread.scores.sector, 100);
  // The same low-beta stocks suit the bear book's band and miss the growth book's.
  const calm = picksOf(engine, ["KO", "PG", "JNJ", "CME", "XOM", "V"]);
  assert.equal(engine.evaluate("bear", calm).scores.market, 100);
  assert.ok(engine.evaluate("growth", calm).scores.market < 100);
  // A stock's own sector score falls as its sector fills up: 100 empty, 50 at the cap.
  const nvda = engine.index.get("NVDA");
  assert.ok(engine.stockScores("growth", nvda, tech).scores.sector < engine.stockScores("growth", nvda, spread).scores.sector);
});

test("hindsight is taken out: capture is averaged with beta and the drawdown is the worse of history and stress", () => {
  const engine = createEngine(data);
  const picks = picksOf(engine, ["NVDA", "MSFT", "JPM", "LLY", "COST", "XOM"]);
  const ev = engine.evaluate("growth", picks);
  near(ev.dc, CAPTURE_SHRINK * ev.measured.dc + (1 - CAPTURE_SHRINK) * ev.beta);
  near(ev.uc, CAPTURE_SHRINK * ev.measured.uc + (1 - CAPTURE_SHRINK) * ev.beta);
  near(ev.stress, -engine.stressRatio * ev.vol);
  near(ev.dd, Math.max(-0.95, Math.min(ev.measured.fall, ev.stress)));
  assert.ok(ev.dd <= ev.measured.fall && ev.dd <= ev.stress);
  near(engine.stressRatio, Math.abs(engine.spyDrawdown) / engine.spyVol);
  // The short book is judged on a quarter, not on five years.
  const shorts = engine.evaluate("short", picksOf(engine, ["MRNA", "CELH", "AVAV"]));
  near(shorts.stress, -SQUEEZE_SIGMAS * shorts.vol * Math.sqrt(SQUEEZE_WEEKS / 52));
  near(shorts.measured.fall, worstWindow(shorts.series, -1));
  assert.ok(shorts.dd <= shorts.measured.fall && shorts.dd <= shorts.stress);
  for (const o of engine.own) assert.ok(o.dd <= o.measured.fall + 1e-12 && o.squeeze <= o.measured.squeeze + 1e-12);
});

test("a short has turned when it is off its high and losing ground, or far off its high", () => {
  const stock = (px, extra = {}) => ({ px, hi52: 100, sma50: 95, r1: 0.02, ...extra });
  assert.equal(hasTurned(stock(98)), false); // 2% off the high
  assert.equal(hasTurned(stock(88, { sma50: 80 })), false); // 12% off but above its average and up on the month
  assert.equal(hasTurned(stock(88)), true); // 12% off and below its 50-day average
  assert.equal(hasTurned(stock(88, { sma50: 80, r1: -0.03 })), true); // … or down over a month
  assert.equal(hasTurned(stock(79, { sma50: 70 })), true); // 21% off: the first leg down has happened
  assert.equal(hasTurned({ px: 50, hi52: null }), false);
});

test("only turned shorts are suggested; an unturned one can still be picked by hand", () => {
  const engine = createEngine(data);
  const pool = engine.candidates("short"),
    turned = pool.filter((i) => engine.own[i].turned);
  assert.ok(turned.length > 0 && turned.length < pool.length, "the sample needs both kinds");
  const built = engine.autoBuild("short", 30);
  assert.deepEqual([...built].sort(), [...turned].sort());
  const waiting = pool.find((i) => !engine.own[i].turned);
  assert.equal(engine.eligible("short", waiting), false);
  assert.equal(engine.eligible("growth", engine.candidates("growth")[0]), true);
  const model = engine.suggest("short", built.slice(0, 3));
  assert.ok(model.adds.some((a) => a.i === waiting && a.eligible === false)); // listed with its fit, marked
  assert.ok(model.swaps.every((s) => engine.own[s.in].turned));
  assert.ok(engine.evaluate("short", [waiting, ...built.slice(0, 2)])); // hand-picked: scored like any other
});

test("the suggested book is built one best addition at a time and swaps need a real gain", () => {
  const engine = createEngine(data);
  const picks = engine.autoBuild("growth", 10);
  assert.equal(picks.length, 10);
  assert.equal(new Set(picks).size, 10);
  assert.ok(picks.every((i) => engine.S[i].books.includes("g")));
  // Each step took the best addition available at that point.
  for (let n = 1; n < 4; n += 1) {
    const before = picks.slice(0, n),
      best = engine.suggest("growth", before).adds[0];
    assert.equal(best.i, picks[n]);
  }
  const allow = (i) => engine.S[i].cap >= 100;
  assert.ok(engine.autoBuild("growth", 8, "equal", allow).every(allow));
  const model = engine.suggest("growth", picks, "equal", { minGain: 1 });
  assert.ok(model.swaps.every((s) => s.gain >= 1 && picks.includes(s.out) && !picks.includes(s.in)));
  assert.equal(new Set(model.swaps.map((s) => s.in)).size, model.swaps.length);
  assert.ok(engine.suggest("growth", picks, "equal", { minGain: 1000 }).swaps.length === 0);
  assert.ok(model.adds.every((a, k, all) => !k || all[k - 1].gain >= a.gain));
});

test("desk signals move potential growth, and an AI risk grade the drawdown score", () => {
  const quiet = createEngine(data);
  const picks = picksOf(quiet, ["NVDA", "MSFT", "JPM", "LLY", "COST", "XOM"]);
  const base = quiet.evaluate("growth", picks);
  assert.equal(base.withSignal, 0);
  assert.equal(base.signalPoints, 0);

  const engine = createEngine(data, { signals: { NVDA: { lean: -0.5, hasSignal: true, tolerancePoints: -6, tailRisk: 4 }, MSFT: { lean: 0.2, hasSignal: true } } });
  const nvda = engine.index.get("NVDA"),
    msft = engine.index.get("MSFT");
  near(engine.own[nvda].growth, Math.max(0, quiet.own[nvda].growth - SIGNAL_POINTS * 0.5));
  near(engine.own[msft].growth, Math.min(100, quiet.own[msft].growth + SIGNAL_POINTS * 0.2));
  near(engine.own[nvda].riskPoints, RISK_POINTS * -6);
  const ev = engine.evaluate("growth", picks);
  assert.equal(ev.withSignal, 2);
  assert.equal(ev.withRisk, 1);
  assert.ok(ev.scores.growth < base.scores.growth); // the bearish lean outweighs the bullish one
  near(ev.scores.drawdown, Math.max(0, base.scores.drawdown + (RISK_POINTS * -6) / picks.length));
  for (const a of ["sector", "market", "crash", "engine", "sectorEngine", "balance"]) near(ev.scores[a], base.scores[a]);
  // A stock nothing is known about keeps exactly its price-and-fundamentals scores.
  const jpm = engine.index.get("JPM");
  assert.deepEqual(engine.stockScores("growth", jpm, ev).scores.growth, quiet.stockScores("growth", jpm, base).scores.growth);

  // For a short the same bearish news is good news, and a high risk grade adds room to fall.
  const shortQuiet = createEngine(data),
    shortLive = createEngine(data, { signals: { MRNA: { lean: -0.4, hasSignal: true, tolerancePoints: -5, tailRisk: 4 } } });
  const mrna = shortLive.index.get("MRNA");
  assert.ok(shortLive.own[mrna].fall >= shortQuiet.own[mrna].fall);

  // New signals replace the old ones and re-score what was cached.
  engine.setSignals({});
  near(engine.evaluate("growth", picks).scores.growth, base.scores.growth);
  engine.setSignals(sampleAlphaDesk().signals);
  assert.ok(engine.evaluate("growth", picks).withSignal >= 2);
});

test("the regime reading turns into a split of capital that adds to 100", () => {
  const engine = createEngine(data);
  const calm = engine.regime(),
    bull = engine.regime({ bull: 90, bear: 20 }),
    bear = createEngine({ ...data, regime: { spyVs200: -0.08, spyOffHigh: -0.18, above200: 0.25 } }).regime({ bull: 20, bear: 85 });
  for (const r of [calm, bull, bear]) assert.equal(r.mix.growth + r.mix.bear + r.mix.short, 100);
  assert.equal(calm.parts.length, 3);
  assert.equal(bull.parts.length, 4);
  assert.ok(bull.mix.growth > calm.mix.growth);
  assert.equal(bear.label, "Bear");
  assert.ok(bear.mix.bear > bear.mix.growth && bear.mix.short > calm.mix.short);
});

test("sell-off episodes compare the book with SPY over the same weeks", () => {
  const engine = createEngine(data);
  const ev = engine.evaluate("bear", engine.autoBuild("bear", 8));
  const episodes = engine.episodes(ev.series, 1);
  assert.ok(episodes.length >= 1);
  for (const e of episodes) {
    assert.ok(e.spy <= -0.07 && e.fromDate < e.toDate);
    assert.ok(e.book > e.spy, "a low-beta book falls less than SPY in SPY's own sell-offs");
  }
  const water = engine.underwater(ev.series, 1);
  assert.equal(water.length, engine.T);
  near(Math.min(...water), ev.measured.fall, 1e-6);
});
