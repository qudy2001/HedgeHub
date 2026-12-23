// The Alpha books page behind the "Alpha books" link in Main. Three stock books, each picked by hand from its own
// daily scan of the whole market (shared/alphaScan.js) and scored on the same eight measures as you pick
// (shared/alphaBooks.js): a growth book, a bear book and a book of blow-off shorts.
//
// The server keeps the scan data, your picks and what the desk knows about every candidate
// (server/builder/alphaBooks.js). Scoring runs here, in the browser, so a pick re-scores at once. Picking a stock
// is also what puts it into AI tracking; as topics, snapshots and risk grades arrive for it, its scores move.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AXES, BOOKS, BOOK_IDS, createEngine } from "../../shared/alphaBooks.js";
import { sampleAlphaData, sampleAlphaDesk } from "../../shared/alphaBooksSample.js";
import "./alphaBooks.css";

const pct = (v, d = 0) => (v == null || !Number.isFinite(v) ? "–" : `${(v * 100).toFixed(d)}%`);
const spct = (v, d = 0) => (v == null || !Number.isFinite(v) ? "–" : `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)}%`);
const sgn = (v, d = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}`;
const x2 = (v) => (v == null ? "–" : `${v.toFixed(2)}×`);
const size = (b) => (b >= 1000 ? `$${(b / 1000).toFixed(1)}T` : `$${b.toFixed(b >= 100 ? 0 : 1)}B`);
const day = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "–");
const tone = (v) => (v > 0.0001 ? "positive" : v < -0.0001 ? "negative" : "");
const list = (items) => items.join(", ");
const SIZES = [[0, "Any size"], [10, "$10B and up"], [50, "$50B and up"], [200, "$200B and up"]];
const DESK_POLL_MS = 60_000;

async function call(path = "", options = {}) {
  const response = await fetch(`/api/builder/alpha-books${path}`, {
    credentials: "same-origin",
    ...options,
    ...(options.body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) } : {}),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

const AXIS_HELP = {
  long: {
    sector: "Points come off for each sector above the cap and for holding too few sectors.",
    market: "Beta against SPY over two years of weekly returns, judged against this book's target.",
    crash: "The book's loss as a multiple of SPY's in SPY's worst 15% of weeks over five years, averaged half and half with its beta: past sell-offs flatter stocks that were picked for how they did. Lower is better.",
    engine: "The book's gain as a multiple of SPY's in the weeks SPY rose, averaged half and half with its beta. Higher is better.",
    sectorEngine: "Whether each holding leads its sector over six months, and whether that sector leads the market.",
    balance: "How evenly risk is spread across holdings and how little they move together.",
    growth: "Analyst target upside, revenue and earnings growth and 12-month momentum, ranked against all candidates. It then moves with what AI tracking, Social & News and Seeking Alpha say about each holding: up to 30 points either way.",
    drawdown: "The worse of two numbers: the worst fall of today's picks over five years, and a stress estimate from the book's volatility. An AI risk grade of 3 or more on a holding takes points off.",
  },
  short: {
    sector: "Points come off when one theme is more than the cap, so one story cannot sink the book.",
    market: "Beta of the stocks you are short. Above 1.3 the book is mostly a bet against the market.",
    crash: "How much the shorted stocks rose in SPY's best 15% of weeks, averaged with their beta. Lower hurts you less in a rally.",
    engine: "How much the shorted stocks fell in SPY's worst 15% of weeks, averaged with their beta. Higher pays you more in a sell-off.",
    sectorEngine: "How far each stock has turned: distance below its high, below its 50-day average, down over a month.",
    balance: "How evenly risk is spread across shorts and how little they move together.",
    growth: "Room to fall: distance above the 200-day average, size of the run, weak profitability, price above analyst targets. Bearish desk signals and a high AI risk grade add points, bullish signals take them away.",
    drawdown: "The worse of the worst 13 weeks against you in five years and a 1-in-100 quarter at the book's volatility.",
  },
};

// Eight thin bars, one per score, with the number and a line saying where it comes from.
function Axes({ book, scores, read = {} }) {
  const help = AXIS_HELP[book.side > 0 ? "long" : "short"];
  return (
    <div className="ab-axes">
      {AXES.map((a) => {
        const v = scores[a];
        return (
          <div className="ab-axis" key={a} title={`${help[a]} Weight in this book's total: ${book.weights[a]}%.`}>
            <div className="ab-axis-name">{book.names[a]}</div>
            <div className="ab-meter" role="img" aria-label={`${book.names[a]} ${v == null ? "not scored" : Math.round(v)} of 100`}>
              <i style={{ width: `${v == null ? 0 : Math.max(2, v)}%` }} />
            </div>
            <div className="ab-axis-value">{v == null ? "–" : Math.round(v)}</div>
            {read[a] && <div className="ab-axis-read">{read[a]}</div>}
          </div>
        );
      })}
    </div>
  );
}

// The eight scores of one holding as a strip of shaded cells.
function Strip({ book, scores }) {
  return (
    <span className="ab-strip" title={AXES.map((a) => `${book.names[a]} ${scores[a] == null ? "–" : Math.round(scores[a])}`).join("\n")}>
      {AXES.map((a) => (
        <i key={a} className={`q${scores[a] == null ? 1 : Math.min(5, 1 + Math.floor(scores[a] / 20))}`} />
      ))}
    </span>
  );
}

// Three lights per stock: AI tracking (topics), Social & News (snapshots) and the AI risk grade.
function Tracking({ signal, tracked }) {
  const cover = signal?.coverage;
  const waiting = tracked ? `asked for since ${day(tracked.since)}` : "not asked for";
  const lines = [
    `AI tracking: ${cover?.research.topics ? `${cover.research.topics} topic${cover.research.topics > 1 ? "s" : ""}, last ${day(cover.research.at)}` : waiting}`,
    `Social & News: ${cover?.social.snapshots ? `${cover.social.snapshots} snapshot${cover.social.snapshots > 1 ? "s" : ""}, last ${day(cover.social.at)}` : waiting}`,
    `AI risk: ${signal?.tailRisk != null ? `grade ${signal.tailRisk} of 5, ${day(cover?.risk.at)}` : tracked?.riskList ? "on the risk assessment list, waiting for its first grade" : "not on the risk assessment list"}`,
  ];
  return (
    <span className="ab-lights" title={lines.join("\n")}>
      <i className={cover?.research.on ? "on" : ""} />
      <i className={cover?.social.on ? "on" : ""} />
      <i className={signal?.tailRisk != null ? "on" : ""} />
    </span>
  );
}

// Distance below the previous peak, weekly: the book against SPY.
function DrawdownChart({ engine, data, book, ev }) {
  const box = useRef(null);
  const [width, setWidth] = useState(900),
    [hover, setHover] = useState(null);
  useEffect(() => {
    const measure = () => box.current && setWidth(Math.max(320, box.current.clientWidth));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const series = useMemo(() => ({ book: engine.underwater(ev.series, book.side), spy: engine.underwater(engine.M, 1) }), [engine, ev, book]);
  const T = engine.T,
    H = 250,
    m = { l: 44, r: 14, t: 10, b: 24 };
  let min = 0;
  for (let t = 0; t < T; t += 1) min = Math.min(min, series.book[t], series.spy[t]);
  const step = min < -0.6 ? 0.2 : min < -0.25 ? 0.1 : 0.05,
    lo = Math.floor(min / step - 1e-9) * step || -step;
  const x = (t) => m.l + ((width - m.l - m.r) * t) / (T - 1),
    y = (v) => m.t + ((H - m.t - m.b) * v) / lo;
  const path = (arr) => Array.from(arr, (v, t) => `${t ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const ticks = [];
  for (let v = 0; v >= lo - 1e-9; v -= step) ticks.push(v);
  const years = [];
  data.weeks.forEach((d, t) => {
    if (t && d.slice(0, 4) !== data.weeks[t - 1].slice(0, 4)) years.push([t, d.slice(0, 4)]);
  });
  const move = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setHover(Math.min(T - 1, Math.max(0, Math.round(((e.clientX - rect.left) / rect.width) * (T - 1)))));
  };
  return (
    <div className="ab-chart" ref={box}>
      <svg width={width} height={H} role="img" aria-label={`Drawdown of the ${book.label} and of SPY, weekly`}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={width - m.r} y1={y(v)} y2={y(v)} className={v === 0 ? "axis" : "grid"} />
            <text x={m.l - 6} y={y(v) + 4} textAnchor="end">{(v * 100).toFixed(0)}%</text>
          </g>
        ))}
        {years.map(([t, label]) => (
          <g key={label}>
            <line x1={x(t)} x2={x(t)} y1={H - m.b} y2={H - m.b + 4} className="axis" />
            <text x={x(t)} y={H - 6} textAnchor="middle">{label}</text>
          </g>
        ))}
        <path d={`${path(series.book)}L${x(T - 1)},${y(0)}L${x(0)},${y(0)}Z`} className="wash" />
        <path d={path(series.spy)} className="line spy" />
        <path d={path(series.book)} className="line book" />
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={H - m.b} className="cross" />
            <circle cx={x(hover)} cy={y(series.spy[hover])} r="4" className="dot spy" />
            <circle cx={x(hover)} cy={y(series.book[hover])} r="4" className="dot book" />
          </g>
        )}
        <rect x={m.l} y={m.t} width={width - m.l - m.r} height={H - m.t - m.b} fill="transparent" onPointerMove={move} onPointerLeave={() => setHover(null)} />
      </svg>
      {hover != null && (
        <div className="ab-chart-tip" style={{ left: Math.min(width - 190, Math.max(0, x(hover) + 12)) }}>
          <span className="subtle">Week to {day(data.weeks[hover])}</span>
          <span><i className="key book" /><b>{spct(series.book[hover], 1)}</b> {book.label}</span>
          <span><i className="key spy" /><b>{spct(series.spy[hover], 1)}</b> SPY</span>
        </div>
      )}
    </div>
  );
}

export default function AlphaBooks({ demo = false, isAdmin = false }) {
  const [payload, setPayload] = useState(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [book, setBook] = useState("growth"),
    [query, setQuery] = useState(""),
    [sector, setSector] = useState(""),
    [sort, setSort] = useState({ key: "fit", dir: -1 }),
    [selected, setSelected] = useState(null);

  const load = useCallback(() => {
    if (demo) {
      const data = sampleAlphaData();
      const engine = createEngine(data, { signals: sampleAlphaDesk().signals });
      const picks = Object.fromEntries(BOOK_IDS.map((id) => [id, engine.autoBuild(id, id === "short" ? 8 : 12).map((i) => data.stocks[i].s)]));
      setPayload({ data, picks, settings: { target: { growth: 12, bear: 12, short: 8 }, mode: "equal", minCap: 0 }, desk: sampleAlphaDesk(), state: { enabled: false, running: false, builtAt: null } });
      return;
    }
    call()
      .then((body) => {
        setPayload(body);
        setError("");
      })
      .catch((failure) => setError(failure.message));
  }, [demo]);
  useEffect(load, [load]);

  // New signals and tracking arrive without loading the data set again; a newer data set triggers a full load.
  const builtAt = payload?.state?.builtAt ?? null,
    refreshing = payload?.state?.running ?? false;
  useEffect(() => {
    if (demo) return undefined;
    const timer = setInterval(
      () =>
        call("/desk")
          .then((body) => {
            if (body.state.builtAt !== builtAt) load();
            else setPayload((p) => (p ? { ...p, desk: body.desk, state: body.state } : p));
          })
          .catch(() => {}),
      refreshing || !builtAt ? 5000 : DESK_POLL_MS,
    );
    return () => clearInterval(timer);
  }, [demo, builtAt, refreshing, load]);

  const data = payload?.data ?? null,
    desk = payload?.desk ?? null,
    settings = payload?.settings ?? { target: {}, mode: "equal", minCap: 0 };
  const engine = useMemo(() => (data ? createEngine(data) : null), [data]);
  // The desk's signals are applied to the engine before anything is scored, and again whenever they change.
  const applied = useRef(null);
  if (engine && (applied.current?.engine !== engine || applied.current?.signals !== desk?.signals)) {
    engine.setSignals(desk?.signals ?? {});
    applied.current = { engine, signals: desk?.signals };
  }
  const spec = BOOKS[book],
    long = spec.side > 0,
    target = settings.target?.[book] ?? spec.target,
    mode = settings.mode ?? "equal",
    minCap = settings.minCap ?? 0;
  const indexes = useCallback((id) => (engine ? (payload.picks[id] ?? []).map((s) => engine.index.get(s)).filter((i) => i != null && engine.S[i].books.includes(BOOKS[id].flag)) : []), [engine, payload]);
  const allow = useCallback((i) => engine.S[i].cap >= minCap, [engine, minCap]);
  const model = useMemo(() => (engine ? engine.suggest(book, indexes(book), mode, { allow }) : null), [engine, book, indexes, mode, allow, desk]);

  // ---- changes ------------------------------------------------------------------------------------------
  const savePicks = (id, symbols, chosen = undefined) => {
    setPayload((p) => ({ ...p, picks: { ...p.picks, [id]: symbols } }));
    if (chosen !== undefined) setSelected(chosen);
    if (demo) return;
    call("/picks", { method: "PUT", body: { book: id, symbols } })
      .then((body) => {
        setPayload((p) => ({ ...p, picks: body.picks, desk: body.desk }));
        const t = body.tracking,
          added = body.changed.added,
          names = added.length > 6 ? `${added.length} stocks` : list(added),
          many = added.length > 1;
        if (!added.length) setNotice(t.riskRemoved.length ? `${list(t.riskRemoved)} left AI tracking.` : "");
        else if (!body.desk.available) setNotice(`${names} saved. AI tracking needs Postgres on this server, so nothing was sent to the AI lanes.`);
        else if (!t.tracked) setNotice(`${names} saved. Only an admin's books are sent to the AI lanes, so no tracking was started.`);
        else setNotice(`${names} ${many ? "are" : "is"} now in AI tracking: the AI lanes will cover ${many ? "them" : "it"} on their next runs${t.riskAdded.length ? `, and ${t.riskAdded.length === added.length ? (many ? "all" : "it") : list(t.riskAdded)} joined the risk assessment list` : ""}.${t.riskError ? ` ${t.riskError}.` : ""}`);
        setError("");
      })
      .catch((failure) => {
        setError(failure.message);
        load();
      });
  };
  const saveSettings = (change) => {
    const next = { ...settings, ...change, target: { ...settings.target, ...(change.target ?? {}) } };
    setPayload((p) => ({ ...p, settings: next }));
    if (!demo) call("/settings", { method: "PUT", body: next }).catch((failure) => setError(failure.message));
  };
  const refreshScan = () => {
    setNotice("");
    call("/refresh", { method: "POST" })
      .then((body) => setPayload((p) => ({ ...p, state: body.state })))
      .catch((failure) => setNotice(failure.message));
  };

  if (error && !payload) return <div className="ab-page"><p className="ab-error">{error}</p></div>;
  if (!payload) return <div className="studio-loading">Loading alpha books…</div>;
  const state = payload.state ?? {};
  const progress = state.running ? `${state.phase ?? "Working"}${state.total ? ` ${state.done} of ${state.total}` : ""}…` : "";

  if (!engine) {
    return (
      <div className="ab-page">
        <div className="ab-head"><div><h2>Alpha books</h2><p className="subtle">Three stock books, each picked by hand from its own daily scan of the market.</p></div></div>
        <div className="ab-card ab-empty">
          <strong>{state.running ? "Building the first scan" : "No scan data yet"}</strong>
          <p className="subtle">
            {state.running
              ? `${progress} The first scan reads the whole market and five years of prices for about 290 candidates, which takes a few minutes.`
              : state.enabled
                ? "The scan runs by itself after the US close and once at start-up. It reads public sources and needs no account."
                : "The alpha books scan is turned off on this server (ALPHA_BOOKS=off)."}
          </p>
          {state.lastError && !state.running && <p className="ab-error">Last attempt failed: {state.lastError}</p>}
          {isAdmin && state.enabled && !state.running && <button className="primary" onClick={refreshScan}>Run the scan now</button>}
          {notice && <p className="subtle">{notice}</p>}
        </div>
      </div>
    );
  }

  const S = engine.S,
    own = engine.own,
    ev = model.current,
    picks = indexes(book),
    held = new Set(picks);
  const symbols = (list_) => list_.map((i) => S[i].s);
  const toggle = (i) => savePicks(book, held.has(i) ? symbols(picks.filter((j) => j !== i)) : [...symbols(picks), S[i].s], S[i].s);
  const pool = engine.candidates(book),
    ready = pool.filter((i) => engine.eligible(book, i)).length;
  const regime = engine.regime(desk?.regime ?? null);
  const asOf = Date.parse(`${data.asOf}T21:00:00Z`);

  // ---- what each score is made of, in words ---------------------------------------------------------------
  const readings = () => {
    const n = ev.n,
      avg = (get) => ev.picks.reduce((t, i, a) => t + ev.w[a] * (get(i) ?? 0), 0);
    const [topName, topW] = ev.sectorList[0];
    const stressed = ev.dd < ev.measured.fall - 1e-6;
    const deskLine = ev.withSignal ? ` · desk signals on ${ev.withSignal} of ${n}` : " · no desk signals yet";
    const base = {
      sector: <><b>{topName} {pct(topW)}</b> is the largest of {ev.sectorList.length} {long ? "sectors" : "themes"} · cap {pct(spec.cap)}</>,
      balance: <>Risk spread like <b>{ev.bets.toFixed(1)} equal positions</b> of {n}{ev.avgCorr == null ? "" : ` · average correlation ${ev.avgCorr.toFixed(2)}`}</>,
    };
    if (long)
      return {
        ...base,
        market: <><b>Beta {ev.beta.toFixed(2)}</b> against SPY · target {spec.betaBand[0] < 0 ? `under ${spec.betaBand[1]}` : `${spec.betaBand[0]} to ${spec.betaBand[1]}`}</>,
        crash: <>Expect <b>{x2(ev.dc)}</b> SPY's fall in a sell-off · measured {x2(ev.measured.dc)} in SPY's worst {engine.tailWeeks} weeks</>,
        engine: <>Expect <b>{x2(ev.uc)}</b> SPY's rise in up weeks · measured {x2(ev.measured.uc)}</>,
        sectorEngine: <><b>{ev.picks.filter((i) => own[i].lead > 0).length} of {n}</b> beat their sector over six months</>,
        growth: <>Analyst targets <b>{spct(avg((i) => S[i].up))}</b> from price · revenue growth {spct(avg((i) => (S[i].revG ?? 0) / 100))}{deskLine}{ev.withSignal ? `: ${sgn(ev.signalPoints)} points` : ""}</>,
        drawdown: <><b>{spct(ev.dd, 1)}</b> {stressed ? "stress estimate" : "worst fall in five years"} · {stressed ? `history ${spct(ev.measured.fall, 1)}` : `stress ${spct(ev.stress, 1)}`} · SPY {spct(engine.spyDrawdown, 1)}{ev.withRisk ? ` · AI risk grades on ${ev.withRisk}: ${sgn(ev.riskPoints)} points` : ""}</>,
      };
    return {
      ...base,
      market: <><b>Beta {ev.beta.toFixed(2)}</b> of the stocks you are short · target under {spec.betaBand[1]}</>,
      crash: <>Expect them to rise <b>{x2(ev.uc15)}</b> SPY in a rally · measured {x2(ev.measured.uc15)} in SPY's best {engine.tailWeeks} weeks</>,
      engine: <>Expect them to fall <b>{x2(ev.dc)}</b> SPY in a sell-off · measured {x2(ev.measured.dc)}</>,
      sectorEngine: <><b>{ev.picks.filter((i) => own[i].turned).length} of {n}</b> have turned · {pct(avg((i) => own[i].offHigh))} off their highs on average</>,
      growth: <><b>{pct(avg((i) => Math.max(0, own[i].air)))}</b> above their 200-day average on average{deskLine}</>,
      drawdown: <><b>{spct(ev.dd, 1)}</b> {stressed ? "stress quarter" : "worst 13 weeks against you in five years"} · {stressed ? `history ${spct(ev.measured.fall, 1)}` : `stress ${spct(ev.stress, 1)}`}</>,
    };
  };

  const flags = () => {
    const out = [];
    for (const [name, w] of ev.sectorList) if (w > spec.cap + 0.001) out.push(`${name} is ${pct(w)} of the book, above the ${pct(spec.cap)} cap.`);
    const heavy = [], early = [], against = [], tails = [], reports = [], locks = [], silent = [];
    ev.picks.forEach((i, a) => {
      const s = S[i],
        sig = own[i].signal;
      if (ev.riskShare[a] >= 2 * ev.w[a] && ev.n >= 5) heavy.push(`${s.s} (${pct(ev.riskShare[a])} of the risk on a ${pct(ev.w[a], 1)} weight)`);
      if (!long && !own[i].turned) early.push(`${s.s} (${pct(own[i].offHigh)} off its high)`);
      if (sig?.hasSignal && Math.abs(sig.lean) >= 0.15 && Math.sign(sig.lean) !== spec.side) against.push(`${s.s} (${String(sig.direction).toLowerCase()})`);
      if (long && sig?.tailRisk >= 4) tails.push(`${s.s} (${sig.tailRisk} of 5)`);
      if (!sig?.hasSignal && sig?.tailRisk == null) silent.push(s.s);
      const days = s.earn ? (Date.parse(`${s.earn}T12:00:00Z`) - asOf) / 86400e3 : null;
      if (days != null && days >= 0 && days <= 21) reports.push(`${s.s} (${day(s.earn)})`);
      if (s.listed) {
        const lock = Date.parse(`${s.listed}T12:00:00Z`) + 180 * 86400e3;
        if (Math.abs(lock - asOf) <= 30 * 86400e3) locks.push(`${s.s} (around ${day(new Date(lock).toISOString())})`);
      }
    });
    if (heavy.length) out.push(`Carrying at least twice their share of risk: ${list(heavy)}.`);
    if (early.length) out.push(`Picked by hand before they turned: ${list(early)}. Shorting before the turn is where squeezes happen.`);
    if (against.length) out.push(`The desk leans the other way on ${list(against)}.`);
    if (tails.length) out.push(`High AI tail-risk grade: ${list(tails)}.`);
    if (reports.length) out.push(`Earnings within three weeks: ${list(reports)}.`);
    if (locks.length) out.push(`180-day lock-up ending near now: ${list(locks)}.`);
    if (silent.length) out.push(`No AI or Social & News data yet on ${silent.length} of ${ev.n}: ${list(silent.slice(0, 8))}${silent.length > 8 ? " and others" : ""}. They are scored on price and fundamentals alone until it arrives.`);
    return out;
  };
  const reasons = (deltas) => {
    const best = deltas.filter((d) => d.delta >= 1).slice(0, 2).map((d) => `${spec.names[d.axis]} ${sgn(d.delta, 0)}`);
    const worst = deltas.at(-1);
    if (worst.delta <= -3) best.push(`${spec.names[worst.axis]} ${sgn(worst.delta, 0)}`);
    return best.join(" · ");
  };

  // ---- candidates -----------------------------------------------------------------------------------------
  const addOf = new Map(model.adds.map((a) => [a.i, a]));
  const pe = ["pe", "P/E", "Price to earnings over the last twelve months. A dash means no profit."];
  const columns = long
    ? [["sym", "Stock"], ["fit", "Fit", "Change in the book's total if you add it"], ["score", "Score", "The stock's own total inside this book"], pe, ["beta", "Beta"], ["dc", "Crash×", "Its expected loss as a multiple of SPY's in a sell-off"], ["uc", "Rise×", "Its expected gain as a multiple of SPY's in up weeks"], ["r6", "6 mo"], ["up", "Target", "Average analyst target against price"], ["dd", "Fall", "Potential fall: the worse of its worst fall in five years and a stress estimate"]]
    : [["sym", "Stock"], ["fit", "Fit", "Change in the book's total if you add it"], ["score", "Score", "The stock's own total inside this book"], pe, ["r6", "6 mo"], ["off", "Off high", "Distance below its 52-week high"], ["air", "Over 200d", "Distance above its 200-day average"], ["beta", "Beta"], ["uc15", "Rally×", "Its expected rise as a multiple of SPY's in a rally"], ["squeeze", "Squeeze", "Potential loss to a short over 13 weeks"]];
  const missing = sort.dir < 0 ? -1e9 : 1e9;
  const value = {
    fit: (r) => (r.held ? -Infinity : (r.fit ?? -1e9) - (r.ok ? 0 : 1000)), score: (r) => r.score ?? -1, sym: (r) => r.s.s, pe: (r) => r.s.pe ?? missing, beta: (r) => r.o.beta, dc: (r) => r.o.dc, uc: (r) => r.o.uc, uc15: (r) => r.o.uc15,
    r6: (r) => r.s.r6 ?? missing, up: (r) => r.s.up ?? missing, dd: (r) => r.o.dd, off: (r) => r.o.offHigh, air: (r) => r.o.air, squeeze: (r) => r.o.squeeze,
  }[sort.key];
  const text = query.trim().toUpperCase();
  const rows = pool
    .map((i) => {
      const inBook = held.has(i),
        withIt = inBook ? ev : addOf.get(i)?.ev;
      return { i, s: S[i], o: own[i], ok: engine.eligible(book, i), held: inBook, fit: inBook ? null : addOf.get(i)?.gain ?? null, score: withIt ? engine.stockScores(book, i, withIt).total : null };
    })
    .filter((r) => (!text || r.s.s.includes(text) || r.s.n.toUpperCase().includes(text)) && (!sector || r.s.g === sector) && (r.held || r.s.cap >= minCap))
    .sort((a, b) => {
      const x = value(a),
        y = value(b);
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * sort.dir || a.s.s.localeCompare(b.s.s);
    });
  const cell = (r, key) =>
    ({
      fit: r.held ? <span className="ab-chip">held</span> : r.fit == null ? "–" : <span className={tone(r.fit)}>{sgn(r.fit)}</span>,
      score: r.score == null ? "–" : Math.round(r.score), pe: r.s.pe == null ? "–" : r.s.pe.toFixed(1), beta: r.o.beta.toFixed(2), dc: x2(r.o.dc), uc: x2(r.o.uc), uc15: x2(r.o.uc15),
      r6: <span className={tone(r.s.r6)}>{spct(r.s.r6)}</span>, up: <span className={tone(r.s.up)}>{spct(r.s.up)}</span>, dd: spct(r.o.dd), off: pct(r.o.offHigh), air: spct(r.o.air), squeeze: spct(r.o.squeeze),
    })[key];
  const sectors = [...new Set(pool.map((i) => S[i].g))].sort();

  // ---- the selected stock ---------------------------------------------------------------------------------
  const chosen = selected != null ? engine.index.get(selected) : null;
  const detail = () => {
    if (chosen == null || !S[chosen].books.includes(spec.flag)) return <p className="subtle">Click any row to see a stock's eight scores and what adding or removing it does to the {spec.label}.</p>;
    const i = chosen,
      s = S[i],
      o = own[i],
      sig = o.signal,
      inBook = held.has(i);
    const withIt = inBook ? ev : engine.evaluate(book, [...picks, i], mode),
      other = inBook ? engine.evaluate(book, picks.filter((j) => j !== i), mode) : ev;
    const st = engine.stockScores(book, i, withIt),
      a = withIt.picks.indexOf(i);
    const deltas = engine.axisDeltas(inBook ? ev : other, inBook ? other : withIt),
      gain = (inBook ? other?.total ?? 0 : withIt.total) - (ev?.total ?? 0);
    const sectorLine = `${s.g} ${inBook ? "is" : "would be"} ${pct(withIt.sectorW[s.g])} of the book · cap ${pct(spec.cap)}`;
    const corr = st.meanCorr == null ? "No other holdings to compare with" : `Average correlation ${st.meanCorr.toFixed(2)} with the other ${long ? "holdings" : "shorts"}`;
    const read = long
      ? {
          sector: sectorLine, market: `Beta ${o.beta.toFixed(2)}`, crash: `Expect ${x2(o.dc)} SPY's fall · measured ${x2(o.measured.dc)}`, engine: `Expect ${x2(o.uc)} SPY's rise · measured ${x2(o.measured.uc)}`,
          sectorEngine: `${spct(o.lead)} against its sector over six months`, balance: corr,
          growth: `Target ${spct(s.up)} · revenue ${s.revG == null ? "–" : spct(s.revG / 100)}${sig?.hasSignal ? ` · desk signal ${sgn(o.signalPoints)} points` : ""}`,
          drawdown: <><b>{spct(o.dd)}</b> {o.dd < o.measured.fall - 1e-6 ? `stress estimate · history ${spct(o.measured.fall)}` : "worst fall in five years"}{o.riskPoints ? ` · AI risk grade ${sgn(o.riskPoints, 0)} points` : ""}</>,
        }
      : {
          sector: sectorLine, market: `Beta ${o.beta.toFixed(2)}`, crash: `Expect ${x2(o.uc15)} SPY's rise in a rally · measured ${x2(o.measured.uc15)}`, engine: `Expect ${x2(o.dc)} SPY's fall in a sell-off · measured ${x2(o.measured.dc)}`,
          sectorEngine: `${pct(o.offHigh)} off its high · ${s.sma50 > 0 && s.px < s.sma50 ? "below" : "above"} its 50-day average · ${o.turned ? "has turned" : "has not turned"}`, balance: corr,
          growth: `${spct(o.air)} against its 200-day average${sig?.hasSignal ? ` · desk signal ${sgn(-o.signalPoints)} points` : ""}`,
          drawdown: <><b>{spct(o.squeeze)}</b> {o.squeeze < o.measured.squeeze - 1e-6 ? `stress quarter · history ${spct(o.measured.squeeze)}` : "worst 13 weeks for a short"}</>,
        };
    const facts = [["Price", `$${s.px.toFixed(2)}`], ["P/E", s.pe ?? "–"], ["Revenue growth", s.revG == null ? "–" : spct(s.revG / 100)], ["Earnings growth", s.epsG == null ? "–" : spct(s.epsG / 100)], ["Price to sales", s.ps ?? "–"], ["Return on capital", s.roic == null ? "–" : `${s.roic}%`], ["1 / 3 / 6 months", `${spct(s.r1)} / ${spct(s.r3)} / ${spct(s.r6)}`], ["Volatility a year", pct(o.vol)], ["Next earnings", day(s.earn)], ...(s.listed ? [["Listed", day(s.listed)]] : [])];
    const tracked = desk?.tracking?.[s.s];
    return (
      <div className="ab-detail">
        <div>
          <h3>{s.s} <span className="subtle">{s.n}</span></h3>
          <p className="subtle small">{s.g} · {s.ind} · {size(s.cap)}</p>
          <div className="ab-facts">{facts.map(([label, v]) => <div key={label}><span>{label}</span>{v}</div>)}</div>
          {sig?.hasSignal || sig?.tailRisk != null ? (
            <p className="small"><b>From the desk.</b> {[sig.hasSignal ? `${sig.direction}: ${sig.text ?? ""}` : "", sig.riskText ? `${sig.riskText}` : ""].filter(Boolean).join(" ")}</p>
          ) : (
            <p className="small subtle">{tracked ? `In AI tracking since ${day(tracked.since)}. Nothing has arrived yet, so it is scored on price and fundamentals alone.` : "Nothing on the desk about it yet, so it is scored on price and fundamentals alone. Picking it starts its AI tracking."}</p>
          )}
          {!long && !o.turned && <p className="ab-note">On watch: it has not turned yet, so it is not suggested. You can still pick it by hand.</p>}
          {s.real < engine.T && <p className="small subtle">Only {s.real} weeks of its own history. Earlier weeks use its sector ETF, which understates its swings.</p>}
          <div className="ab-row"><h4>{inBook ? "If you remove it" : "If you add it"}</h4><b className={`ab-big ${tone(gain)}`}>{sgn(gain)}</b></div>
          <p className="small subtle">Book total {ev ? Math.round(ev.total) : "–"} → {Math.round(inBook ? other?.total ?? 0 : withIt.total)}{inBook ? ` · now ${pct(withIt.w[a], 1)} of capital, ${pct(withIt.riskShare[a], 1)} of risk` : ""}</p>
          <div className="ab-deltas">{[...deltas].sort((p, q) => AXES.indexOf(p.axis) - AXES.indexOf(q.axis)).map((d) => <div key={d.axis}><span>{spec.names[d.axis]}</span><span className={tone(Math.abs(d.delta) < 0.05 ? 0 : d.delta)}>{sgn(d.delta)}</span></div>)}</div>
          <button className={inBook ? "" : "primary"} onClick={() => toggle(i)}>{inBook ? "Remove from" : "Add to"} the {spec.label}</button>
        </div>
        <div>
          <div className="ab-row"><h4>Its own scores in the {spec.label}</h4><b className="ab-big">{Math.round(st.total)}</b></div>
          <Axes book={spec} scores={st.scores} read={read} />
        </div>
      </div>
    );
  };

  const funnel = {
    growth: [[data.funnel.universe, "US common stocks over $2B", "The same floor the hourly market scan uses"], [data.funnel.liquid, "trade $50M or more a day", "Easy to enter and leave"], [data.funnel.growth, "growth candidates", "Best growth, quality, trend and analyst view in every sector, plus the stocks the desk follows"], [picks.length, "picked by you", `Target ${target}`]],
    bear: [[data.funnel.liquid, "liquid US stocks over $2B", "From the same scan"], [data.funnel.bearPool, "with beta under 1.1", "Move less than the market"], [data.funnel.bear, "bear candidates", "Low beta, calm, profitable, paying a dividend"], [picks.length, "picked by you", `Target ${target}`]],
    short: [[data.funnel.liquid, "liquid US stocks over $2B", "From the same scan"], [data.funnel.blowOffPool, "ran far and are still extended", "Up 50% in 3 months, 90% in 6, 60% over the 200-day average, or listed under 2 years and up 40%"], [data.funnel.short, "blow-off candidates", `${ready} have turned and can be suggested; the rest are on watch`], [picks.length, "picked by you", `Target ${target}`]],
  }[book];
  const mix = [["growth", "Growth", regime.mix.growth], ["bear", "Bear", regime.mix.bear], ["short", "Shorts", regime.mix.short]];
  const tiles = [
    ["SPY against its 200-day average", spct(data.regime.spyVs200, 1)],
    ["SPY below its 52-week high", spct(data.regime.spyOffHigh, 1)],
    [`Of ${data.funnel.liquid.toLocaleString("en-US")} liquid stocks, above their 200-day average`, pct(data.regime.above200)],
    ...(desk?.regime ? [[`AI desk regime topic, bullish / bearish (${day(desk.regime.updated)})`, `${desk.regime.bull} / ${desk.regime.bear}`]] : []),
  ];
  const sortBy = (key) => setSort((s) => (s.key === key ? { key, dir: -s.dir } : { key, dir: key === "sym" ? 1 : -1 }));
  const adds = picks.length < target ? model.adds.filter((a) => a.eligible && allow(a.i)).slice(0, 3) : [];
  const warnings = ev ? flags() : [];
  const maxW = ev ? Math.max(spec.cap * 1.4, ev.sectorList[0][1]) : 1;
  const covered = picks.filter((i) => own[i].signal?.hasSignal || own[i].signal?.tailRisk != null).length;
  const holdings = ev ? picks.map((i, a) => ({ i, a, s: S[i], st: engine.stockScores(book, i, ev) })).sort((p, q) => q.st.total - p.st.total) : [];
  const episodes = ev ? engine.episodes(ev.series, spec.side) : [];
  const shortHistory = ev ? ev.picks.filter((i) => S[i].real < engine.T).length : 0;

  return (
    <div className="ab-page">
      <div className="ab-head">
        <div>
          <h2>Alpha books {(demo || data.sample) && <span className="ab-sample">Sample data</span>}</h2>
          <p className="subtle">Three stock books, each picked by hand from its own daily scan of the market and re-scored as you pick. Picking a stock starts its AI tracking.</p>
        </div>
        <div className="ab-last">
          {state.running ? <b>{progress}</b> : <>Prices to <b>{day(data.asOf)}</b>{state.builtAt ? ` · scanned ${day(state.builtAt)}` : ""}</>}
          {isAdmin && state.enabled && !state.running && <button onClick={refreshScan} title="Read the market again and rebuild the three scans. Takes a few minutes.">Refresh scan</button>}
        </div>
      </div>
      {error && <p className="ab-error">{error}</p>}
      {notice && <p className="ab-notice">{notice}</p>}
      {!demo && desk && !desk.available && <p className="ab-notice">AI topics, Social & News and risk assessments need Postgres. Without it the books are scored on price and fundamentals alone.</p>}

      <section className="ab-card ab-regime">
        <div>
          <div className="ab-row"><h3>Market regime: {regime.label}</h3><span className="subtle small">reading {sgn(regime.score, 2)} on a scale from −1 (bear) to +1 (bull)</span></div>
          <div className="ab-tiles">{tiles.map(([label, v]) => <div key={label}><span>{label}</span><b>{v}</b></div>)}</div>
        </div>
        <div>
          <h4>Suggested split of capital</h4>
          <div className="ab-mix" role="img" aria-label={mix.map((x) => `${x[1]} ${x[2]}%`).join(", ")}>{mix.map(([id, , v]) => <i key={id} className={id} style={{ width: `${v}%` }} />)}</div>
          <div className="ab-legend">{mix.map(([id, label, v]) => <span key={id}><i className={`key ${id}`} />{label} <b>{v}%</b></span>)}</div>
          <p className="subtle small">A starting rule, not a tested one: the readings are averaged, a bull reading moves long capital toward Growth, a bear reading toward Bear and doubles the shorts.</p>
        </div>
      </section>

      <div className="ab-tabs" role="tablist" aria-label="Books">
        {BOOK_IDS.map((id) => {
          const other = engine.evaluate(id, indexes(id), mode);
          return (
            <button key={id} role="tab" aria-selected={book === id} className={book === id ? "active" : ""} onClick={() => { setBook(id); setSelected(null); setSector(""); setQuery(""); setSort({ key: "fit", dir: -1 }); }}>
              <span><strong>{BOOKS[id].label}</strong><small>{indexes(id).length} of {settings.target?.[id] ?? BOOKS[id].target} picked · {BOOKS[id].side > 0 ? "long" : "short"}</small></span>
              <b>{other ? Math.round(other.total) : "–"}</b>
            </button>
          );
        })}
      </div>
      <p className="subtle ab-purpose">{spec.purpose}</p>

      <section className="ab-card">
        <div className="ab-row"><h3>1 · Market scan</h3><span className="subtle small">Fundamentals and prices as of {day(data.asOf)}</span></div>
        <div className="ab-funnel">
          {funnel.map(([v, label, note]) => (
            <div key={label}><b>{v.toLocaleString("en-US")}</b> <span>{label}</span><div className="ab-bar"><i style={{ width: `${Math.max(1, (100 * v) / funnel[0][0])}%` }} /></div><small className="subtle">{note}</small></div>
          ))}
        </div>
      </section>

      <div className="ab-cols">
        <div className="ab-stack">
          <section className="ab-card">
            <div className="ab-row">
              <h3>2 · Candidates <small className="subtle">{rows.length} shown · best additions first, held last · click a row for its scores, + to pick</small></h3>
              <div className="ab-tools">
                <input type="search" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search candidates" />
                <select value={sector} onChange={(e) => setSector(e.target.value)} aria-label="Sector"><option value="">All sectors</option>{sectors.map((name) => <option key={name}>{name}</option>)}</select>
                <select value={minCap} onChange={(e) => saveSettings({ minCap: Number(e.target.value) })} aria-label="Smallest company size">{SIZES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
              </div>
            </div>
            <div className="ab-scroll">
              <table className="ab-table ab-candidates">
                <thead>
                  <tr>
                    <th />
                    {columns.map(([key, label, tip]) => (
                      <th key={key} title={tip} aria-sort={sort.key === key ? (sort.dir < 0 ? "descending" : "ascending") : "none"}>
                        <button onClick={() => sortBy(key)}>{label}{sort.key === key ? (sort.dir < 0 ? " ↓" : " ↑") : ""}</button>
                      </th>
                    ))}
                    <th>Signals</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const sig = r.o.signal;
                    return (
                      <tr key={r.i} className={`${r.held ? "held" : ""}${selected === r.s.s ? " selected" : ""}`} onClick={() => setSelected(r.s.s)}>
                        <td><button className={`ab-pick${r.held ? " on" : ""}`} aria-label={`${r.held ? "Remove" : "Add"} ${r.s.s}`} title={`${r.held ? "Remove from" : "Add to"} the ${spec.label}`} onClick={(e) => { e.stopPropagation(); toggle(r.i); }}>{r.held ? "✓" : "+"}</button></td>
                        <td className="ab-stock">{r.s.s}{!long && !r.o.turned && <span className="ab-chip watch" title="Has not turned yet, so it is not suggested. You can still pick it by hand.">watch</span>}<small>{r.s.n} · {r.s.g}</small></td>
                        {columns.slice(1).map(([key]) => <td key={key}>{cell(r, key)}</td>)}
                        <td className="ab-signals">
                          {sig?.hasSignal && <span className="ab-chip" title={`The desk's signal. ${sig.text ?? ""}`}>{String(sig.direction).toLowerCase()}</span>}
                          {sig?.tailRisk != null && <span className="ab-chip" title="AI tail-risk grade, 1 calm to 5 severe">tail {sig.tailRisk}/5</span>}
                          {r.s.listed && !long && <span className="ab-chip" title={`Listed ${day(r.s.listed)}`}>new</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {!rows.length && <tr><td colSpan={columns.length + 2} className="subtle ab-none">No candidate matches these filters.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
          <section className="ab-card">{detail()}</section>
        </div>

        <aside className="ab-stack">
          <section className="ab-card">
            <div className="ab-row">
              <h3>3 · {spec.label}</h3>
              <div className="ab-tools">
                <span className="ab-stepper" title="How many stocks this book aims to hold">
                  <button aria-label="Fewer stocks" onClick={() => saveSettings({ target: { [book]: Math.max(10, target - 1) } })}>−</button>
                  <span>{target} stocks</span>
                  <button aria-label="More stocks" onClick={() => saveSettings({ target: { [book]: Math.min(30, target + 1) } })}>+</button>
                </span>
                <span className="ab-seg" title="Equal: the same weight for every stock. Risk-balanced: calmer stocks get more weight, so each adds a similar amount of risk.">
                  <button aria-pressed={mode === "equal"} onClick={() => saveSettings({ mode: "equal" })}>Equal</button>
                  <button aria-pressed={mode === "risk"} onClick={() => saveSettings({ mode: "risk" })}>Risk-balanced</button>
                </span>
                <button className="primary" onClick={() => savePicks(book, symbols(engine.autoBuild(book, target, mode, allow)), null)}>Suggest {long ? target : Math.min(target, ready)}</button>
                <button onClick={() => savePicks(book, [], null)}>Clear</button>
              </div>
            </div>
            {!long && <p className="ab-note">{ready} of {pool.length} blow-off candidates have turned and can be suggested. The other {pool.length - ready} are on watch: still near their highs, where a short gets squeezed.</p>}
            {!ev ? (
              <p className="subtle">Nothing picked yet. Add stocks from the candidates with +, or press Suggest for a starting book you can then change by hand.</p>
            ) : (
              <>
                <div className="ab-hero">
                  <b>{Math.round(ev.total)}</b>
                  <div><strong>{spec.label} score, of 100</strong><span className="subtle small">{ev.n} of {target} picked{ev.n > target ? " (over target)" : ""} · {mode === "equal" ? "equal weights" : "risk-balanced weights"} · volatility {pct(ev.vol)} a year · desk data on {covered} of {ev.n}</span></div>
                </div>
                <Axes book={spec} scores={ev.scores} read={readings()} />
                <h4>{long ? "Sector" : "Theme"} weights against the {pct(spec.cap)} cap</h4>
                <div className="ab-sectors">
                  {ev.sectorList.map(([name, w]) => (
                    <div key={name} title={`${name}: ${pct(w, 1)} of the book${w > spec.cap ? ", over the cap" : ""}`}><span>{name}</span><div className="track"><i style={{ width: `${(100 * w) / maxW}%` }} /><u style={{ left: `${(100 * spec.cap) / maxW}%` }} /></div><span className="n">{pct(w)}</span></div>
                  ))}
                </div>
                <h4>Holdings, best own score first</h4>
                <div className="ab-scroll short">
                  <table className="ab-table ab-holdings">
                    <thead><tr><th /><th>Stock</th><th title="Share of the book's capital">Weight</th><th title="Share of the book's risk this stock carries. Well above its weight means it is the volatile one.">Risk</th><th>Score</th><th title="The eight scores in order, pale is low and strong is high">Eight scores</th><th title="Three lights: AI tracking has topics on it, Social & News has snapshots of it, it has a fresh AI risk grade. Empty lights fill in as the data arrives, and the scores move with them.">Tracking</th></tr></thead>
                    <tbody>
                      {holdings.map(({ i, a, s, st }) => (
                        <tr key={i} className={selected === s.s ? "selected" : ""} onClick={() => setSelected(s.s)}>
                          <td><button className="ab-pick" aria-label={`Remove ${s.s}`} title="Remove" onClick={(e) => { e.stopPropagation(); toggle(i); }}>×</button></td>
                          <td className="ab-stock">{s.s}<small>{s.g}</small></td><td>{pct(ev.w[a], 1)}</td><td>{pct(ev.riskShare[a], 1)}</td><td><b>{Math.round(st.total)}</b></td><td><Strip book={spec} scores={st.scores} /></td><td><Tracking signal={own[i].signal} tracked={desk?.tracking?.[s.s]} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          <section className="ab-card">
            <div className="ab-row"><h3>4 · Today's suggestions</h3><span className="subtle small">{day(data.asOf)}</span></div>
            {adds.length || model.swaps.length ? (
              <ul className="ab-suggestions">
                {adds.map((a) => (
                  <li key={`add-${a.i}`}><span><b>Add {S[a.i].s}</b> <span className="subtle">{S[a.i].n}</span><small className="subtle">{reasons(a.deltas) || "Keeps the scores level"}</small></span><span><b className={tone(a.gain)}>{sgn(a.gain)}</b><button onClick={() => toggle(a.i)}>Add</button></span></li>
                ))}
                {model.swaps.map((s) => (
                  <li key={`swap-${s.out}-${s.in}`}><span><b>Swap {S[s.out].s} for {S[s.in].s}</b><small className="subtle">{reasons(s.deltas)}</small></span><span><b className="positive">{sgn(s.gain)}</b><button onClick={() => savePicks(book, symbols(picks.map((i) => (i === s.out ? s.in : i))), S[s.in].s)}>Apply</button></span></li>
                ))}
              </ul>
            ) : (
              <p className="subtle">{!ev ? "Pick a few stocks to get suggestions." : picks.length < target && !long ? "No other candidate has turned yet, so nothing more is suggested for this book today." : "No change suggested today. No swap lifts the score by 1 point or more, so the book is left alone."}</p>
            )}
            {warnings.length > 0 && <><h4>Worth a look</h4>{warnings.map((w) => <p className="ab-flag" key={w}>{w}</p>)}</>}
            <p className="subtle small">Swaps are only shown when they add at least 1 point, so small daily wobbles do not make you trade.</p>
          </section>
        </aside>
      </div>

      <section className="ab-card">
        <div className="ab-row">
          <h3>{long ? "How these picks fell in the past" : "What holding these shorts would have cost in the past"}</h3>
          {ev && <div className="ab-legend"><span><i className="key line book" />{spec.label}{long ? "" : " (your profit and loss)"}</span><span><i className="key line spy" />SPY</span></div>}
        </div>
        {!ev ? (
          <p className="subtle">Pick stocks to see their past drawdowns against SPY.</p>
        ) : (
          <>
            <p className="subtle small">Distance below the previous peak, weekly, {day(data.from)} to {day(data.asOf)}, for today's picks at today's weights.</p>
            <DrawdownChart engine={engine} data={data} book={spec} ev={ev} />
            <table className="ab-table ab-episodes">
              <thead><tr><th>SPY sell-off</th><th>From</th><th>To</th><th>SPY</th><th>{spec.label}</th><th>Difference</th></tr></thead>
              <tbody>{episodes.map((e, k) => <tr key={e.to}><td>{k + 1}</td><td>{day(e.fromDate)}</td><td>{day(e.toDate)}</td><td className="negative">{spct(e.spy, 1)}</td><td className={tone(e.book)}>{spct(e.book, 1)}</td><td className={tone(e.book - e.spy)}>{spct(e.book - e.spy, 1)}</td></tr>)}</tbody>
            </table>
            <p className="subtle small ab-caveat">
              Read this as how the picks move together, not as a track record. The scan chose them partly for how they did ({long ? "strength for the long books" : "a large run-up for the shorts, which makes a past short look worse than it would have been"}), which is why the scores above do not take this history at face value.
              {shortHistory ? ` ${shortHistory} of ${ev.n} holdings have under five years of history; their earlier weeks use a sector ETF.` : ""}
              {long ? "" : " Borrow fees and the chance a broker recalls the shares are not included."}
            </p>
          </>
        )}
      </section>
    </div>
  );
}
