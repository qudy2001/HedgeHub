// Alpha books, step 2: scoring. Pure functions over the data set of shared/alphaScan.js: no DOM, no I/O.
//
// A book is a list of stocks with weights. Its weekly return is b_t = Σ w_i · r_i,t; a long book earns b_t and a
// short book earns −b_t. Risk numbers (beta, volatility, correlation, risk share) use the last 104 weeks; crash,
// rally and drawdown numbers use every week in the data set (five years).
//
// Every book gets the same eight scores, 0 to 100, and a total that weights them by what the book is for:
//   sector exposure · market risk · crash resistance · growth engine · sector engine · balance ·
//   potential growth · potential drawdown
// The short book reads the same eight from the other side (squeeze resistance, crash engine, exhaustion,
// potential fall, potential squeeze).
//
// Three rules keep the scores honest about what price history can and cannot say:
//  - Hindsight. The scans pick stocks partly for how they did, so their measured behaviour in past sell-offs
//    flatters them. Measured capture is averaged with beta (CAPTURE_SHRINK), and the drawdown used is the worse of
//    the measured one and a stress estimate from the book's volatility.
//  - Timing. A short is only suggested once the stock has turned (hasTurned): shorting a stock still at its high is
//    where squeezes happen. An unturned stock can still be picked by hand, and is flagged.
//  - Fresh evidence. When the AI desk, Social & News or Seeking Alpha say something about a stock, or an AI risk
//    assessment grades it, the scores move (setSignals). Without them a stock is scored on price and fundamentals
//    alone and is never marked down for the silence.

export const RISK_WEEKS = 104;
export const TAIL_SHARE = 0.15; // SPY's worst and best 15% of weeks stand for crashes and rallies
export const CAPTURE_SHRINK = 0.5; // share of a measured capture ratio that is kept; the rest is beta
export const SQUEEZE_WEEKS = 13; // a short book is judged on its worst quarter
export const SQUEEZE_SIGMAS = 2.33; // the stress quarter for a short: a 1-in-100 move
export const SIGNAL_POINTS = 30; // a lean of ±1 moves potential growth (or fall) by this many points
export const RISK_POINTS = 3; // each tail-tolerance point of an AI risk assessment, on the drawdown score
export const SHORT_RISK_POINTS = 1.5; // and on a short's potential fall
export const TURN_OFF_HIGH = 0.1; // a short has turned when it is this far below its 52-week high and losing ground …
export const TURN_CLEAR = 0.2; // … or this far below it, whatever the last month did
export const SWAP_MIN_GAIN = 1; // a swap is only suggested when it lifts the total by this much

const clamp = (v, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));
const sum = (list) => list.reduce((t, v) => t + v, 0);

export const AXES = ["sector", "market", "crash", "engine", "sectorEngine", "balance", "growth", "drawdown"];

const LONG_NAMES = { sector: "Sector exposure", market: "Market risk", crash: "Crash resistance", engine: "Growth engine", sectorEngine: "Sector engine", balance: "Balance", growth: "Potential growth", drawdown: "Potential drawdown" };
export const BOOKS = {
  growth: {
    id: "growth", flag: "g", side: 1, label: "Growth book", target: 20, scanKey: "scanG",
    purpose: "Long stocks for a rising market: the strongest growth, quality and trend in each sector, held so that no sector or single name carries the book.",
    cap: 0.25, minSectors: 5, betaBand: [0.9, 1.2], betaSlope: 200, ddScale: [15, 45],
    weights: { sector: 8, market: 7, crash: 8, engine: 22, sectorEngine: 15, balance: 10, growth: 22, drawdown: 8 },
    names: LONG_NAMES,
  },
  bear: {
    id: "bear", flag: "b", side: 1, label: "Bear book", target: 20, scanKey: "scanB",
    purpose: "Long stocks for a falling market: low beta, calm, profitable names that lost less than the market in its worst weeks.",
    cap: 0.25, minSectors: 4, betaBand: [-9, 0.6], betaSlope: 200, ddScale: [15, 45],
    weights: { sector: 8, market: 12, crash: 28, engine: 4, sectorEngine: 8, balance: 12, growth: 8, drawdown: 20 },
    names: LONG_NAMES,
  },
  short: {
    id: "short", flag: "s", side: -1, label: "Blow-off shorts", target: 15, scanKey: "scanS",
    purpose: "Short stocks that ran far in a short time, new listings included, once they have turned. The same eight scores, read from the short side.",
    cap: 0.3, minSectors: 3, betaBand: [0.5, 1.3], betaSlope: 100, ddScale: [10, 50],
    weights: { sector: 6, market: 6, crash: 12, engine: 8, sectorEngine: 26, balance: 8, growth: 24, drawdown: 10 },
    names: { sector: "Theme exposure", market: "Market risk", crash: "Squeeze resistance", engine: "Crash engine", sectorEngine: "Exhaustion", balance: "Balance", growth: "Potential fall", drawdown: "Potential squeeze" },
  },
};
export const BOOK_IDS = Object.keys(BOOKS);
const STOCK_DD_SCALE = { long: [20, 70], short: [30, 120] };

// Worst peak-to-trough fall of an account that earns `side` × each weekly return. A negative fraction.
export function maxDrawdown(series, side = 1) {
  let equity = 1,
    peak = 1,
    worst = 0;
  for (let t = 0; t < series.length; t += 1) {
    equity *= 1 + side * series[t];
    if (equity > peak) peak = equity;
    else worst = Math.min(worst, equity / peak - 1);
  }
  return worst;
}

// Worst result over any `weeks` consecutive weeks for an account that earns `side` × each weekly return.
export function worstWindow(series, side = 1, weeks = SQUEEZE_WEEKS) {
  let worst = 0;
  for (let end = weeks - 1; end < series.length; end += 1) {
    let v = 1;
    for (let t = end - weeks + 1; t <= end; t += 1) v *= 1 + side * series[t];
    worst = Math.min(worst, v - 1);
  }
  return worst;
}

function percentileOf(values) {
  const sorted = values.filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  return (v) => {
    if (v == null || !Number.isFinite(v) || sorted.length < 2) return 0.5;
    let lo = 0,
      hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    return lo / (sorted.length - 1);
  };
}

// A short candidate has turned when it is 10% off its high and either below its 50-day average or down over a
// month, or when it is 20% off its high: the first leg down has happened.
export function hasTurned(stock) {
  const offHigh = stock.hi52 > 0 ? 1 - stock.px / stock.hi52 : 0;
  return offHigh >= TURN_CLEAR || (offHigh >= TURN_OFF_HIGH && ((stock.sma50 > 0 && stock.px < stock.sma50) || (stock.r1 ?? 0) < 0));
}

// signals: { SYMBOL: { lean (−1 bearish … +1 bullish, shared/signalView.js), hasSignal, tolerancePoints (0 or
// below, shared/riskAssessment.js riskView), tailRisk } }. Every field may be missing.
export function createEngine(data, { signals = {} } = {}) {
  const S = data.stocks,
    N = S.length,
    T = data.weeks.length;
  const R = S.map((s) => Float32Array.from(s.w, (v) => v / 1e4));
  const M = Float32Array.from(data.spy.w, (v) => v / 1e4);
  const index = new Map(S.map((s, i) => [s.s, i]));
  const riskWeeks = Math.min(RISK_WEEKS, T);

  // Covariance of weekly returns over the risk window, stocks against stocks and against SPY.
  const t0 = T - riskWeeks,
    n1 = Math.max(1, riskWeeks - 1);
  const meanOf = (r) => {
    let m = 0;
    for (let t = t0; t < T; t += 1) m += r[t];
    return m / riskWeeks;
  };
  const means = R.map(meanOf),
    mM = meanOf(M);
  const C = new Float64Array(N * N),
    covM = new Float64Array(N);
  let varM = 0;
  for (let t = t0; t < T; t += 1) varM += (M[t] - mM) ** 2;
  varM = varM / n1 || 1e-9;
  for (let i = 0; i < N; i += 1) {
    let cm = 0;
    for (let t = t0; t < T; t += 1) cm += (R[i][t] - means[i]) * (M[t] - mM);
    covM[i] = cm / n1;
    for (let j = i; j < N; j += 1) {
      let c = 0;
      for (let t = t0; t < T; t += 1) c += (R[i][t] - means[i]) * (R[j][t] - means[j]);
      C[i * N + j] = C[j * N + i] = c / n1;
    }
  }
  const sd = S.map((_, i) => Math.sqrt(C[i * N + i]) || 1e-6);
  const corr = (i, j) => C[i * N + j] / (sd[i] * sd[j]);
  const annual = (weekly) => weekly * Math.sqrt(52);

  // The weeks that stand for crashes and rallies.
  const order = [...M.keys()].sort((a, b) => M[a] - M[b]),
    k = Math.max(1, Math.round(T * TAIL_SHARE));
  const DOWN = order.slice(0, k),
    UP = order.slice(-k),
    UPALL = order.filter((t) => M[t] > 0);
  const over = (r, weeks) => {
    let s = 0;
    for (const t of weeks) s += r[t];
    return s;
  };
  const mDown = over(M, DOWN) || -1e-9,
    mUp = over(M, UP) || 1e-9,
    mUpAll = over(M, UPALL) || 1e-9;
  const shrink = (measured, beta) => CAPTURE_SHRINK * measured + (1 - CAPTURE_SHRINK) * beta;

  // Stress fall of a long holding: its volatility × the ratio of SPY's worst fall to SPY's own volatility. A book
  // as volatile as SPY is expected to fall as far as SPY did; one twice as volatile, twice as far.
  const spyVol = annual(Math.sqrt(varM)),
    spyDrawdown = maxDrawdown(M, 1),
    stressRatio = spyVol > 0 ? Math.abs(spyDrawdown) / spyVol : 1.65;
  const longFall = (measured, vol) => Math.max(-0.95, Math.min(measured, -stressRatio * vol));
  const shortSqueeze = (measured, vol) => Math.min(measured, -SQUEEZE_SIGMAS * vol * Math.sqrt(SQUEEZE_WEEKS / 52));

  // Per-stock numbers that do not depend on the book's other holdings.
  const lead = S.map((s) => (s.r6 != null ? s.r6 - (data.sectors[s.g]?.r6 ?? 0) : null));
  const tailwind = S.map((s) => (data.sectors[s.g]?.r6 ?? 0) - (data.spy.r6 ?? 0));
  const P = {
    lead: percentileOf(lead),
    tailwind: percentileOf(tailwind),
    up: percentileOf(S.map((s) => s.up)),
    rev: percentileOf(S.map((s) => s.revG)),
    eps: percentileOf(S.map((s) => s.epsG)),
    mom: percentileOf(S.map((s) => s.m121 ?? s.r6)),
    run: percentileOf(S.map((s) => Math.max(s.r6 ?? 0, s.runPeak ?? 0))),
  };
  const own = S.map((s, i) => {
    const offHigh = s.hi52 > 0 ? Math.max(0, 1 - s.px / s.hi52) : 0;
    const air = s.sma200 > 0 ? s.px / s.sma200 - 1 : s.since ?? 0; // listings under 200 days old: the rise since the debut
    const beta = covM[i] / varM,
      vol = annual(sd[i]);
    const measured = { dc: over(R[i], DOWN) / mDown, uc: over(R[i], UPALL) / mUpAll, uc15: over(R[i], UP) / mUp, fall: maxDrawdown(R[i], 1), squeeze: worstWindow(R[i], -1) };
    return {
      beta,
      vol,
      measured,
      dc: shrink(measured.dc, beta),
      uc: shrink(measured.uc, beta),
      uc15: shrink(measured.uc15, beta),
      dd: longFall(measured.fall, vol),
      squeeze: shortSqueeze(measured.squeeze, vol),
      offHigh,
      air,
      turned: hasTurned(s),
      lead: lead[i],
      sectorEngine: 100 * (0.6 * P.lead(lead[i]) + 0.4 * P.tailwind(tailwind[i])),
      growthBase: 100 * (0.35 * P.up(s.up) + 0.25 * P.rev(s.revG) + 0.15 * P.eps(s.epsG) + 0.25 * P.mom(s.m121 ?? s.r6)),
      exhaustion: 100 * (0.5 * clamp(offHigh / 0.3, 0, 1) + 0.3 * (s.sma50 > 0 && s.px < s.sma50 ? 1 : 0) + 0.2 * ((s.r1 ?? 0) < 0 ? 1 : 0)),
      fallBase: 100 * (0.45 * clamp(air, 0, 1) + 0.25 * P.run(Math.max(s.r6 ?? 0, s.runPeak ?? 0)) + 0.2 * (1 - (s.q ?? 50) / 100) + 0.1 * (s.up == null ? 0.5 : s.up < 0 ? 1 : 0)),
    };
  });

  // What the desk says about each stock, as points on its scores. Recomputed by setSignals().
  const cache = new Map();
  let live = {};
  function setSignals(next = {}) {
    live = next ?? {};
    S.forEach((s, i) => {
      const sig = live[s.s] ?? null,
        lean = clamp(Number(sig?.lean) || 0, -1, 1),
        tolerance = Math.min(0, Number(sig?.tolerancePoints) || 0);
      const o = own[i];
      o.signal = sig;
      o.signalPoints = SIGNAL_POINTS * lean; // + is bullish
      o.riskPoints = RISK_POINTS * tolerance; // 0 or below
      o.growth = clamp(o.growthBase + o.signalPoints);
      o.fall = clamp(o.fallBase - o.signalPoints + SHORT_RISK_POINTS * Math.abs(tolerance));
    });
    cache.clear();
  }
  setSignals(signals);

  const bandScore = (beta, [lo, hi], slope) => clamp(100 - slope * Math.max(0, lo - beta, beta - hi));
  const ddScore = (dd, [free, span]) => clamp(100 * (1 - (Math.abs(dd) * 100 - free) / span));
  const total = (book, scores) => {
    let t = 0,
      w = 0;
    for (const a of AXES)
      if (scores[a] != null) {
        t += book.weights[a] * scores[a];
        w += book.weights[a];
      }
    return w ? t / w : 0;
  };

  // Everything the page shows about a book made of `picks` (stock indexes). `mode` is "equal" or "risk".
  function evaluate(bookId, picks, mode = "equal") {
    const n = picks.length;
    if (!n) return null;
    const key = `${bookId}|${mode}|${[...picks].sort((a, b) => a - b).join(",")}`;
    if (cache.has(key)) return cache.get(key);
    const book = BOOKS[bookId],
      long = book.side > 0;
    const raw = picks.map((i) => (mode === "risk" ? 1 / sd[i] : 1)),
      rawSum = sum(raw),
      w = raw.map((v) => v / rawSum);
    const b = new Float32Array(T);
    for (let a = 0; a < n; a += 1) {
      const r = R[picks[a]],
        wa = w[a];
      for (let t = 0; t < T; t += 1) b[t] += wa * r[t];
    }
    let variance = 0,
      beta = 0,
      weightedSd = 0,
      pairs = 0,
      corrSum = 0;
    const cw = new Float64Array(n);
    for (let a = 0; a < n; a += 1) {
      let s = 0;
      for (let c = 0; c < n; c += 1) {
        s += C[picks[a] * N + picks[c]] * w[c];
        if (c > a) {
          corrSum += corr(picks[a], picks[c]);
          pairs += 1;
        }
      }
      cw[a] = s;
      variance += w[a] * s;
      beta += (w[a] * covM[picks[a]]) / varM;
      weightedSd += w[a] * sd[picks[a]];
    }
    variance = variance || 1e-12;
    const riskShare = Array.from(cw, (v, a) => (w[a] * v) / variance);
    const shares = riskShare.map(Math.abs),
      shareSum = sum(shares) || 1;
    const entropy = -sum(shares.map((v) => (v > 0 ? (v / shareSum) * Math.log(v / shareSum) : 0)));
    const bets = Math.exp(entropy),
      diversification = weightedSd / Math.sqrt(variance),
      avgCorr = pairs ? corrSum / pairs : null,
      vol = annual(Math.sqrt(variance));
    const sectorW = {};
    picks.forEach((i, a) => {
      sectorW[S[i].g] = (sectorW[S[i].g] ?? 0) + w[a];
    });
    const sectorList = Object.entries(sectorW).sort((x, y) => y[1] - x[1]);
    const overCap = sum(sectorList.map(([, v]) => Math.max(0, v - book.cap) * 100)),
      held = sectorList.filter(([, v]) => v >= 0.04).length;
    const measured = { dc: over(b, DOWN) / mDown, uc: over(b, UPALL) / mUpAll, uc15: over(b, UP) / mUp, fall: long ? maxDrawdown(b, 1) : worstWindow(b, -1) };
    const dc = shrink(measured.dc, beta),
      uc = shrink(measured.uc, beta),
      uc15 = shrink(measured.uc15, beta);
    // A long book is judged on its worst peak-to-trough fall, a short book on its worst quarter: shorts are held
    // for weeks, not years. Either way the worse of what happened and the stress estimate is used.
    const stress = long ? -stressRatio * vol : -SQUEEZE_SIGMAS * vol * Math.sqrt(SQUEEZE_WEEKS / 52),
      dd = long ? longFall(measured.fall, vol) : shortSqueeze(measured.fall, vol);
    const avg = (get) => sum(picks.map((i, a) => w[a] * get(i)));
    const riskPoints = long ? avg((i) => own[i].riskPoints) : 0;
    const scores = {
      sector: clamp(100 - 3 * overCap - 8 * Math.max(0, book.minSectors - held)),
      market: bandScore(beta, book.betaBand, book.betaSlope),
      crash: long ? clamp(100 * (1.5 - dc)) : clamp((100 * (2.5 - uc15)) / 2),
      engine: long ? clamp(100 * (uc - 0.5)) : clamp((100 * (dc - 0.5)) / 2),
      sectorEngine: avg((i) => (long ? own[i].sectorEngine : own[i].exhaustion)),
      balance: 0.5 * 100 * (n > 1 ? bets / n : 1) + 0.5 * clamp(100 * (diversification - 1)),
      growth: avg((i) => (long ? own[i].growth : own[i].fall)),
      drawdown: clamp(ddScore(dd, book.ddScale) + riskPoints),
    };
    const out = {
      bookId, picks, w, n, series: b, beta, vol, riskShare, bets, diversification, avgCorr, sectorW, sectorList, held, dc, uc, uc15, dd, stress, measured, riskPoints,
      signalPoints: avg((i) => own[i].signalPoints), withSignal: picks.filter((i) => own[i].signal?.hasSignal).length, withRisk: picks.filter((i) => own[i].signal?.tailRisk != null).length,
      scores, total: total(book, scores),
    };
    cache.set(key, out);
    if (cache.size > 40000) cache.clear();
    return out;
  }

  // One stock's own eight scores inside an evaluation that holds it.
  function stockScores(bookId, i, ev) {
    const book = BOOKS[bookId],
      o = own[i],
      a = ev.picks.indexOf(i),
      long = book.side > 0;
    const others = ev.picks.filter((j) => j !== i);
    const meanCorr = others.length ? sum(others.map((j) => corr(i, j))) / others.length : null;
    const ratio = a >= 0 ? ev.riskShare[a] / ev.w[a] : 1;
    const scores = {
      // 100 with the sector empty, 50 at the cap, 0 at twice the cap.
      sector: clamp(100 - (50 * (ev.sectorW[S[i].g] ?? 0)) / book.cap),
      market: bandScore(o.beta, book.betaBand, book.betaSlope),
      crash: long ? clamp(100 * (1.5 - o.dc)) : clamp((100 * (2.5 - o.uc15)) / 2),
      engine: long ? clamp(100 * (o.uc - 0.5)) : clamp((100 * (o.dc - 0.5)) / 2),
      sectorEngine: long ? o.sectorEngine : o.exhaustion,
      balance: meanCorr == null ? null : clamp((100 * (1 - meanCorr)) / Math.sqrt(Math.max(1, ratio))),
      growth: long ? o.growth : o.fall,
      drawdown: long ? clamp(ddScore(o.dd, STOCK_DD_SCALE.long) + o.riskPoints) : ddScore(o.squeeze, STOCK_DD_SCALE.short),
    };
    return { scores, total: total(book, scores), meanCorr, riskRatio: ratio };
  }

  const candidates = (bookId) => S.map((s, i) => (s.books.includes(BOOKS[bookId].flag) ? i : -1)).filter((i) => i >= 0);
  // A stock the engine may suggest: any long candidate, and a short candidate once it has turned.
  const eligible = (bookId, i) => BOOKS[bookId].side > 0 || own[i].turned;

  // Starts empty and adds, one at a time, the candidate that lifts the book's total most.
  function autoBuild(bookId, size, mode = "equal", allow = () => true) {
    const pool = candidates(bookId).filter((i) => eligible(bookId, i) && allow(i)),
      picks = [];
    while (picks.length < size) {
      let best = -1,
        bestTotal = -Infinity;
      for (const i of pool) {
        if (picks.includes(i)) continue;
        const t = evaluate(bookId, [...picks, i], mode).total;
        if (t > bestTotal) {
          bestTotal = t;
          best = i;
        }
      }
      if (best < 0) break;
      picks.push(best);
    }
    return picks;
  }

  const axisDeltas = (from, to) => AXES.map((a) => ({ axis: a, delta: (to?.scores[a] ?? 0) - (from?.scores[a] ?? 0) })).sort((x, y) => y.delta - x.delta);

  // What each candidate would do to the book if added, and the swaps that would lift the total by minGain or more.
  function suggest(bookId, picks, mode = "equal", { minGain = SWAP_MIN_GAIN, max = 3, allow = () => true } = {}) {
    const current = evaluate(bookId, picks, mode),
      base = current?.total ?? 0,
      pool = candidates(bookId).filter((i) => !picks.includes(i));
    const adds = pool
      .map((i) => {
        const ev = evaluate(bookId, [...picks, i], mode);
        return { i, ev, gain: ev.total - base, eligible: eligible(bookId, i), deltas: axisDeltas(current, ev) };
      })
      .sort((x, y) => y.gain - x.gain);
    const swaps = [];
    if (picks.length >= 2) {
      const incoming = pool.filter((i) => eligible(bookId, i) && allow(i));
      for (const out of picks) {
        const rest = picks.filter((j) => j !== out);
        let best = null;
        for (const i of incoming) {
          const ev = evaluate(bookId, [...rest, i], mode);
          if (!best || ev.total > best.ev.total) best = { out, in: i, ev };
        }
        if (best && best.ev.total - base >= minGain) swaps.push({ ...best, gain: best.ev.total - base, deltas: axisDeltas(current, best.ev) });
      }
      swaps.sort((x, y) => y.gain - x.gain);
    }
    // One swap per incoming stock, so the list does not offer the same name three times.
    const seen = new Set(),
      distinct = swaps.filter((s) => !seen.has(s.in) && seen.add(s.in)).slice(0, max);
    return { current, adds, swaps: distinct };
  }

  // SPY's falls of 7% or more (weekly closes), with what a book's weekly series earned over the same weeks.
  function episodes(series = null, side = 1) {
    const list = [];
    let equity = 1,
      peak = 1,
      peakT = -1,
      cur = null;
    const close = () => {
      if (cur && cur.spy <= -0.07) list.push(cur);
      cur = null;
    };
    for (let t = 0; t < T; t += 1) {
      equity *= 1 + M[t];
      if (equity >= peak) {
        close();
        peak = equity;
        peakT = t;
      } else if (!cur || equity / peak - 1 < cur.spy) cur = { from: peakT, to: t, spy: equity / peak - 1 };
    }
    close();
    return list.map((e) => {
      let v = 1;
      if (series) for (let t = e.from + 1; t <= e.to; t += 1) v *= 1 + side * series[t];
      return { ...e, fromDate: e.from >= 0 ? data.weeks[e.from] : data.from, toDate: data.weeks[e.to], book: series ? v - 1 : null };
    });
  }

  // Running drawdown (a fraction, 0 or below) of an account earning side × series.
  function underwater(series, side = 1) {
    const out = new Float32Array(series.length);
    let equity = 1,
      peak = 1;
    for (let t = 0; t < series.length; t += 1) {
      equity *= 1 + side * series[t];
      peak = Math.max(peak, equity);
      out[t] = equity / peak - 1;
    }
    return out;
  }

  // Market regime from up to four readings, each scaled to −1 (bear) … +1 (bull), and the split of capital between
  // the books it suggests. A starting rule: nothing here has been tested against later returns.
  function regime(desk = data.regime?.desk ?? null) {
    const r = { ...(data.regime ?? {}), desk };
    const parts = [];
    if (r.spyVs200 != null) parts.push({ id: "trend", value: r.spyVs200, score: clamp(r.spyVs200 / 0.05, -1, 1) });
    if (r.spyOffHigh != null) parts.push({ id: "high", value: r.spyOffHigh, score: clamp(1 + r.spyOffHigh / 0.075, -1, 1) });
    if (r.above200 != null) parts.push({ id: "breadth", value: r.above200, score: clamp((r.above200 - 0.5) / 0.2, -1, 1) });
    if (r.desk) parts.push({ id: "desk", value: r.desk, score: clamp((r.desk.bull - r.desk.bear) / 30, -1, 1) });
    const score = parts.length ? sum(parts.map((p) => p.score)) / parts.length : 0;
    const shorts = Math.round(10 + 10 * Math.max(0, -score)),
      growth = Math.round((100 - shorts) * (0.5 + 0.4 * score));
    return { parts, score, label: score > 0.33 ? "Bull" : score < -0.33 ? "Bear" : "Neutral", mix: { growth, bear: 100 - shorts - growth, short: shorts } };
  }

  return {
    S, N, T, M, index, own, corr, sd, evaluate, stockScores, candidates, eligible, autoBuild, suggest, episodes, underwater, regime, axisDeltas, setSignals,
    signals: () => live, tailWeeks: k, spyDrawdown, spyVol, stressRatio,
  };
}
