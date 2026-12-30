// The Probability log page behind the "Probabilities" link in Main. Twice each trading day the server writes down,
// for every stock on the list, what Polymarket, the option chain and HedgeHub's own model say about each question
// on the stock's price (shared/platformProbability.js, server/probabilityLog.js), and later adds what really
// happened. This page shows the newest record side by side and how each source has done so far. It records and
// compares: nothing on it is a suggestion to trade. Above the picked stock's record, the page draws the same live
// Polymarket charts as the stock's own page (Polymarket.jsx).
import { useCallback, useEffect, useMemo, useState } from "react";
import { PriceOutlook, useOutlook, usePolymarketBets } from "./Polymarket.jsx";
import "./probabilityLog.css";

const pc = (v, digits = 1) => (v == null ? "–" : `${(v * 100).toFixed(digits)}%`);
const usd = (v) => (v == null ? "–" : `$${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const signed = (v, digits = 2) => (v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}`);
const nyTime = (ms) => new Date(ms).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const dayLabel = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const GROUP_NAMES = { topics: "Social & News", seekingAlpha: "Seeking Alpha", flow: "Capital flow", market: "Market topics", positioning: "Option positioning" };
const VERSIONS = [
  ["market", "Polymarket price"],
  ["baseline", "Option market"],
  ["view", "+ stock view"],
  ["company", "+ company events"],
  ["full", "+ supporting events"],
];

// A question in a few words.
export function questionLabel(q) {
  if (q.kind === "upDown") return "Closes up on the day";
  if (q.kind === "upIn5") return `Closes above ${usd(q.target)} five trading days on`;
  if (q.kind === "hit") return `Touches ${usd(q.target)} (${q.direction === "down" ? "low" : "high"})`;
  if (q.kind === "closeBucket") return q.lower == null ? `Closes below ${usd(q.upper)}` : q.upper == null ? `Closes above ${usd(q.lower)}` : `Closes ${usd(q.lower)} to ${usd(q.upper)}`;
  return `Closes above ${usd(q.target)}`;
}
const KIND_NAMES = { closeAbove: "Close above a level", closeBucket: "Close in a range", upDown: "Up or down on the day", hit: "Touch a level", upIn5: "HedgeHub's own question" };

async function call(path = "", options = {}) {
  const response = await fetch(`/api/builder/probability-log${path}`, { credentials: "same-origin", ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

// Made-up numbers for the demo, in the shape the server sends.
function sampleLog() {
  const q = (id, kind, extra) => ({ id, source: "polymarket", kind, direction: "up", target: null, lower: null, upper: null, resolveDay: "2026-12-24", bid: null, ask: null, ...extra });
  const none = { n: 0, brier: null, logLoss: null };
  return {
    model: "pp-1",
    state: { enabled: false, scheduled: false, running: false, dueSlot: null },
    runs: [],
    latest: { id: 1, day: "2026-12-23", slot: "morning", finishedAt: Date.parse("2026-12-23T15:04:00Z"), counts: { stocks: 1, questions: 5, events: 1, resolved: 0, failed: [] } },
    counts: { questions: 5, resolved: 0, since: Date.parse("2026-12-23T15:00:00Z"), records: 5, upCalls: 1, eventMarkets: 1 },
    accuracy: { all: { baseline: none, view: none, company: none, full: none }, polymarket: { market: none, baseline: none, view: none, company: none, full: none }, aiUpCalls: none, events: { ai: none, market: none } },
    stocks: [
      {
        symbol: "DEMO", name: "Demo Corp", at: Date.parse("2026-12-23T15:00:00Z"), spot: 134.2, prevClose: 133.1, lean: 0.21, z: 0.0525, sd5: 0.052,
        groups: [{ key: "topics", weight: 1.1, direction: 0.42 }, { key: "flow", weight: 0.5, direction: 0.1 }],
        events: [{ story: "demo-export-licence", role: "company", title: "Export licence granted", date: "2026-12-24", market: "demo-export-licence/by-december-24", q: 0.45, movePct: 5, p: 0.3, impliedByStock: 0.34 }],
        questions: [
          q("pm:1", "closeAbove", { target: 130, bid: 0.78, ask: 0.82, baseline: 0.776, view: 0.791, company: 0.823, full: 0.823 }),
          q("pm:2", "closeAbove", { target: 135, bid: 0.41, ask: 0.45, baseline: 0.438, view: 0.459, company: 0.511, full: 0.511 }),
          q("pm:3", "closeAbove", { target: 140, bid: 0.11, ask: 0.14, baseline: 0.131, view: 0.142, company: 0.178, full: 0.178 }),
          q("pm:4", "upDown", { resolveDay: "2026-12-23", bid: 0.55, ask: 0.59, baseline: 0.602, view: 0.622, company: 0.622, full: 0.622 }),
          q("own:DEMO:2026-12-22:up5", "upIn5", { source: "own", target: 133.1, resolveDay: "2026-12-30", baseline: 0.561, view: 0.582, company: 0.61, full: 0.61 }),
        ],
      },
    ],
  };
}

// One yearly volatility from the record's usual five-day move, for the option line beside Polymarket's curve. None
// where the record had no usable option chain or stale quotes.
function recordedVolatility(stock) {
  if (!(stock.sd5 > 0) || stock.smile?.usable === false || Math.abs(stock.smile?.forwardGap ?? 0) > 0.5) return null;
  return stock.sd5 * Math.sqrt(252 / 5);
}

// What Polymarket's price bets on the picked stock say right now. The record under it is from its own time.
function LiveOdds({ demo, stock }) {
  const { symbol } = stock;
  const { loading, error, data, reload } = usePolymarketBets({ demo, symbol, spot: stock.spot });
  // Without a live price the charts go without one: the recorded price may be a day old.
  const outlook = useOutlook(data, null);
  const drawn = outlook && (outlook.horizons.length > 0 || outlook.touch.length > 0 || outlook.today);
  return (
    <section className="panel pm-outlook-panel pl-live" aria-label={`Live Polymarket odds on ${symbol}`}>
      <header className="panel-head">
        <h2>Polymarket now · {symbol}</h2>
        {data && (
          <div>
            <span className="muted">As of {new Date(data.asOf).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
            {!demo && (
              <button className="quiet" onClick={reload} disabled={loading} title="Odds are kept for a minute; this loads them again now">
                {loading ? "Loading…" : "Reload"}
              </button>
            )}
          </div>
        )}
      </header>
      {error && <p className="pl-error">Polymarket bets could not be loaded: {error}</p>}
      {(data?.notes ?? []).map((note) => (
        <p key={note} className="pl-notice">{note}</p>
      ))}
      {!data && loading && <p className="pl-notice">Loading Polymarket odds…</p>}
      {data && !drawn && !data.notes?.length && <p className="pl-notice">Polymarket has no open bets on the {symbol} share price right now.</p>}
      {drawn ? <PriceOutlook key={symbol} outlook={outlook} symbol={symbol} iv={recordedVolatility(stock)} /> : null}
    </section>
  );
}

export default function ProbabilityLog({ demo = false, isAdmin = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [picked, setPicked] = useState("");
  const load = useCallback(async () => {
    if (demo) return setData(sampleLog());
    try {
      setData(await call());
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }, [demo]);
  useEffect(() => {
    load();
  }, [load]);
  const running = data?.state?.running === true;
  useEffect(() => {
    if (!running || demo) return undefined;
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [running, demo, load]);
  const stocks = data?.stocks ?? [];
  const stock = useMemo(() => stocks.find((s) => s.symbol === picked) ?? stocks.find((s) => s.questions.some((q) => q.source === "polymarket")) ?? stocks[0] ?? null, [stocks, picked]);
  const byDay = useMemo(() => {
    const days = new Map();
    for (const q of stock?.questions ?? []) (days.get(q.resolveDay) ?? days.set(q.resolveDay, []).get(q.resolveDay)).push(q);
    return [...days.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [stock]);
  async function recordNow() {
    setNotice("");
    try {
      await call("/run", { method: "POST" });
      setNotice("Recording started. It takes a few minutes.");
      load();
    } catch (e) {
      setError(e.message);
    }
  }
  if (error && !data) return <div className="pl-page"><p className="pl-error">{error}</p></div>;
  if (!data) return <div className="studio-loading">Loading the probability log…</div>;
  const { state, latest, counts, accuracy } = data;
  const failedRun = data.runs?.[0]?.status === "failed" ? data.runs[0] : null;
  const answered = accuracy?.all?.baseline?.n ?? 0;
  return (
    <div className="pl-page">
      <div className="pl-head">
        <div>
          <h2>Probabilities {demo && <span className="pl-sample">Sample data</span>}</h2>
          <p className="muted">What Polymarket, the option market and HedgeHub's own model say about each question on a stock's price, written down twice each trading day and compared with what happened. A record to judge the model by, not a suggestion to trade.</p>
        </div>
        <div className="pl-last">
          {latest ? <>Last record <b>{nyTime(latest.finishedAt)}</b> New York</> : "No record yet"}
          {isAdmin && state?.enabled && (
            <span className="pl-actions">
              <button onClick={recordNow} disabled={running}>{running ? "Recording…" : "Record now"}</button>
            </span>
          )}
        </div>
      </div>
      {error && <p className="pl-error">{error}</p>}
      {notice && <p className="pl-notice">{notice}</p>}
      {!state?.enabled && !demo && <p className="pl-notice">Recording is off on this server. {latest ? "The last stored record is shown." : ""}</p>}
      {failedRun && <p className="pl-error">The last run failed: {failedRun.note}</p>}
      {latest?.counts?.failed?.length > 0 && <p className="pl-notice">Not recorded in the last run: {latest.counts.failed.map((f) => `${f.symbol} (${f.error})`).join(", ")}</p>}
      <div className="pl-summary">
        <div><span>Recording since</span><b>{counts?.since ? dayLabel(new Date(counts.since).toISOString().slice(0, 10)) : "–"}</b></div>
        <div><span>Questions</span><b>{(counts?.questions ?? 0).toLocaleString("en-US")}</b></div>
        <div><span>Answered</span><b>{(counts?.resolved ?? 0).toLocaleString("en-US")}</b></div>
        <div><span>Records</span><b>{(counts?.records ?? 0).toLocaleString("en-US")}</b></div>
        <div><span>AI five-day calls</span><b>{(counts?.upCalls ?? 0).toLocaleString("en-US")}</b></div>
      </div>
      <h3 className="pl-title">How each source has done so far</h3>
      {answered === 0 ? (
        <p className="pl-empty">No question has been answered yet. The first answers arrive the trading day after the first record.</p>
      ) : (
        <div className="pl-table-wrap">
          <table className="pl-table">
            <thead>
              <tr>
                <th>Source</th>
                <th className="num">Polymarket questions</th>
                <th className="num">Error (Brier)</th>
                <th className="num">All questions</th>
                <th className="num">Error (Brier)</th>
              </tr>
            </thead>
            <tbody>
              {VERSIONS.map(([key, label]) => {
                const listed = accuracy.polymarket?.[key],
                  all = accuracy.all?.[key];
                return (
                  <tr key={key}>
                    <td>{label}</td>
                    <td className="num">{listed?.n ?? "–"}</td>
                    <td className="num">{listed?.brier == null ? "–" : listed.brier.toFixed(4)}</td>
                    <td className="num">{all?.n ?? "–"}</td>
                    <td className="num">{all?.brier == null ? "–" : all.brier.toFixed(4)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="pl-foot muted">
        Error is the Brier score: the average squared gap between the probability and what happened (0 is perfect, 0.25 is a coin flip). Each question counts once, at its first record. Each row adds one input to the row above it. With fewer than about 100 answers the differences say little.
        {accuracy?.aiUpCalls?.n > 0 && ` The AI's own five-day calls: ${accuracy.aiUpCalls.n} answered, error ${accuracy.aiUpCalls.brier.toFixed(4)}.`}
        {accuracy?.events?.ai?.n > 0 && ` Events with a Polymarket market: ${accuracy.events.ai.n} answered, AI error ${accuracy.events.ai.brier.toFixed(4)}, Polymarket error ${accuracy.events.market.brier.toFixed(4)}.`}
      </p>
      <h3 className="pl-title">By stock: live odds and the newest record</h3>
      {!stock ? (
        <p className="pl-empty">Nothing recorded yet. Records are written at 10:00 and half an hour before the close, New York time, on trading days.</p>
      ) : (
        <>
          <div className="pl-stocks" role="group" aria-label="Stock">
            {stocks.map((s) => (
              <button key={s.symbol} className={s.symbol === stock.symbol ? "active" : ""} onClick={() => setPicked(s.symbol)}>
                {s.symbol}
                <small>{s.questions.length}</small>
              </button>
            ))}
          </div>
          <LiveOdds demo={demo} stock={stock} />
          <h4 className="pl-title">Recorded {nyTime(stock.at ?? latest.finishedAt)} New York</h4>
          <div className="pl-stock">
            <div><span>{stock.name && stock.name !== stock.symbol ? stock.name : stock.symbol}</span><b>{usd(stock.spot)}</b></div>
            <div><span>Previous close</span><b>{usd(stock.prevClose)}</b></div>
            <div><span>Usual five-day move</span><b>{stock.sd5 == null ? "–" : `±${pc(stock.sd5)}`}</b></div>
            <div><span>Lean (−1 bearish to +1 bullish)</span><b>{signed(stock.lean)}</b></div>
            <div><span>View shift</span><b>{signed(stock.z, 3)} sd</b></div>
          </div>
          <p className="pl-notice">
            {(stock.groups ?? []).length
              ? `The lean comes from: ${stock.groups.map((g) => `${GROUP_NAMES[g.key] ?? g.key} ${signed(g.direction)} (weight ${g.weight.toFixed(2)})`).join(", ")}.`
              : "No signal on this stock: the view leaves the option market's number as it is."}
            {stock.positioning?.callVolumeShare != null && ` Calls are ${pc(stock.positioning.callVolumeShare, 0)} of today's option volume${stock.positioning.view ? "" : "; positioning gets a direction once there are 8 days to compare with"}.`}
            {stock.smile && !stock.smile.usable && " No usable option chain, so no question could be priced."}
            {Math.abs(stock.smile?.forwardGap ?? 0) > 0.5 && " The option quotes look stale against the stock price in this record (the market was closed or the quotes were late), so its option numbers are unreliable."}
          </p>
          {(stock.events ?? []).length > 0 && (
            <div className="pl-table-wrap">
              <table className="pl-table">
                <thead>
                  <tr>
                    <th>Linked event</th>
                    <th>Kind</th>
                    <th>Date</th>
                    <th className="num">AI probability</th>
                    <th className="num">Polymarket</th>
                    <th className="num">Stock move if it happens</th>
                  </tr>
                </thead>
                <tbody>
                  {stock.events.map((e) => (
                    <tr key={e.story}>
                      <td>{e.title}{!e.market && <small className="muted"> · no Polymarket market, so it does not move the number</small>}</td>
                      <td>{e.role === "supporting" ? "Supporting" : "Company"}</td>
                      <td>{e.date ? dayLabel(e.date) : "–"}</td>
                      <td className="num">{pc(e.q, 0)}</td>
                      <td className="num">{pc(e.p, 0)}</td>
                      <td className="num">{e.movePct == null ? "–" : `${signed(e.movePct, 1)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!byDay.length ? (
            <p className="pl-empty">No question on {stock.symbol} could be priced in this record.</p>
          ) : (
            <div className="pl-table-wrap">
              <table className="pl-table">
                <thead>
                  <tr>
                    <th>Question</th>
                    <th>Kind</th>
                    <th className="num">Polymarket bid – ask</th>
                    <th className="num">Option market</th>
                    <th className="num">+ stock view</th>
                    <th className="num">+ company events</th>
                    <th className="num">+ supporting events</th>
                  </tr>
                </thead>
                <tbody>
                  {byDay.map(([day, list]) => [
                    <tr key={day} className="pl-day"><td colSpan={7}>Answered at the close on {dayLabel(day)}</td></tr>,
                    ...list.map((q) => (
                      <tr key={q.id}>
                        <td>{questionLabel(q)}</td>
                        <td className="muted">{KIND_NAMES[q.kind] ?? q.kind}</td>
                        <td className="num">{q.source === "own" ? <span className="muted">not listed</span> : q.bid == null && q.ask == null ? "–" : `${pc(q.bid)} – ${pc(q.ask)}`}</td>
                        <td className="num">{pc(q.baseline)}</td>
                        <td className="num">{pc(q.view)}</td>
                        <td className="num">{pc(q.company)}</td>
                        <td className="num"><b>{pc(q.full)}</b></td>
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
