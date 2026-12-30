// The Market scan page behind the "Market scan" link in Main. Once an hour of the US session the server reads the
// whole market from Tiger's screener and gives each stock its volume and price patterns and an activity score
// (shared/marketScan.js, server/builder/marketScan.js). This page lists the stocks that show a pattern in the latest
// scan, with filters by pattern and a switch between stocks and ETFs. A pattern says trading is unusual; it does not
// say which way the price goes next.
import { useCallback, useEffect, useMemo, useState } from "react";
import { SCAN_GROUPS, SCAN_TAGS, activityScore, flowLean, normalizeScanRow, scanSummary, scanTags } from "../../shared/marketScan.js";
import "./marketScan.css";

const pct = (v, digits = 1) => (v == null ? "–" : `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(digits)}%`);
const times = (v) => (v == null ? "–" : `${v >= 10 ? v.toFixed(0) : v.toFixed(1)}×`);
const price = (v) => (v == null ? "–" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const cap = (v) => (v == null ? "–" : v >= 1e12 ? `$${(v / 1e12).toFixed(2)}T` : v >= 1e9 ? `$${(v / 1e9).toFixed(v >= 1e11 ? 0 : 1)}B` : `$${(v / 1e6).toFixed(0)}M`);
const tone = (v) => (v == null || v === 0 ? "" : v > 0 ? "positive" : "negative");
const nyTime = (ms) => new Date(ms).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const barDay = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

async function call(path = "", options = {}) {
  const response = await fetch(`/api/builder/market-scan${path}`, { credentials: "same-origin", ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

// Sample rows for the demo: made-up numbers run through the same pattern rules as a real scan.
function sampleScan() {
  const base = (symbol, p, extra = {}) => ({ symbol, CurPrice: p, PreClosePrice: p / (1 + (extra.current_ChangeRate ?? 0)), OpenPrice: p, HighPrice: p * 1.008, LowPrice: p * 0.994, Volume: 4e6, Amount: 4e6 * p, MarketValue: 5e10, VolumeRatio: 1, current_ChangeRate: 0, Amplitude: 0.014, TurnoverRate: 0.01, Week52High: p * 1.3, Week52Low: p * 0.7, LargeInflowAmountToday: 0, ...extra });
  const raw = [
    base("TEVA", 31.42, { VolumeRatio: 9.2, current_ChangeRate: 0.0005, Amplitude: 0.029, LargeInflowAmountToday: 9.1e6 }),
    base("WCN", 178.6, { VolumeRatio: 6.4, current_ChangeRate: -0.0061, Amplitude: 0.024, LargeInflowAmountToday: -4.6e7 }),
    base("SHOP", 162.3, { VolumeRatio: 9.5, current_ChangeRate: 0.103, Amplitude: 0.11, Week52High: 162.5, HighPrice: 164, LowPrice: 147.8, LargeInflowAmountToday: 5.4e7 }),
    base("LIFE", 48.9, { VolumeRatio: 5.6, current_ChangeRate: 0.021, LowPrice: 46.1, HighPrice: 49.2, Amplitude: 0.065, LargeInflowAmountToday: 6.1e6 }),
    base("VSAT", 22.75, { VolumeRatio: 8.8, current_ChangeRate: -0.051, Amplitude: 0.07, HighPrice: 24.1, LowPrice: 22.6, LargeInflowAmountToday: -8.3e6 }),
    base("GMAB", 27.1, { VolumeRatio: 0.29, current_ChangeRate: -0.0101, LargeInflowAmountToday: -1.2e6 }),
    base("KO", 71.3, { VolumeRatio: 0.44, current_ChangeRate: 0.002, LargeInflowAmountToday: 2.1e6 }),
    base("NSA", 39.8, { VolumeRatio: 3.9, current_ChangeRate: 0.004, Amplitude: 0.012, LargeInflowAmountToday: 2.2e7 }),
    base("COST", 985.2, { VolumeRatio: 1.1, current_ChangeRate: 0.012, LargeInflowAmountToday: 9.5e7 }),
    base("IEUR", 68.4, { VolumeRatio: 5.7, current_ChangeRate: 0.0014, Amplitude: 0.01, LargeInflowAmountToday: 3.0e6 }),
  ];
  const etfs = new Set(["IEUR"]);
  const rows = raw
    .map((r) => normalizeScanRow(r, { etfs }))
    .map((r) => {
      const tags = scanTags(r, null, { marketChange: -0.012 });
      return { ...r, tags, score: activityScore(r, tags), history: null };
    })
    .filter((r) => r.tags.length)
    .sort((a, b) => b.score - a.score);
  return {
    run: { day: "2026-12-11", slot: 14, final: false, startedAt: Date.parse("2026-12-11T19:00:20Z"), finishedAt: Date.parse("2026-12-11T19:01:45Z"), rows: 2348, total: 2352, summary: { ...scanSummary(rows), count: 2348, advancers: 1065, decliners: 1240, medianChange: -0.0031, surging: 188, marketChange: -0.012, withHistory: 0 } },
    rows,
    tags: SCAN_TAGS,
    groups: SCAN_GROUPS,
    state: { enabled: true, scheduled: true, running: false, history: { symbols: 0, lastDay: null }, backfill: null },
  };
}

const COLUMNS = [
  ["symbol", "Stock", (r) => r.symbol],
  ["price", "Price", (r) => r.price],
  ["marketCap", "Market cap", (r) => r.marketCap],
  ["change", "Today", (r) => r.change],
  ["volumeRatio", "Volume vs normal", (r) => r.volumeRatio],
  ["flow", "Large orders", (r) => flowLean(r)?.share ?? null],
  ["change5", "5 days", (r) => r.history?.change5 ?? null],
  ["change20", "20 days", (r) => r.history?.change20 ?? null],
  ["patterns", "Patterns", null],
  ["score", "Activity", (r) => r.score],
];

export default function MarketScan({ demo = false, isAdmin = false }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [kind, setKind] = useState("stocks"),
    [tag, setTag] = useState(""),
    [sort, setSort] = useState({ key: "score", dir: -1 }),
    [notice, setNotice] = useState(""),
    [listed, setListed] = useState(() => new Set()),
    [adding, setAdding] = useState("");

  // The signed-in user's monitored stocks (the list in the sidebar), so each row can show whether it is already there.
  const loadListed = useCallback(() => {
    if (demo) return;
    fetch("/api/monitored-stocks", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => body && setListed(new Set((body.stocks ?? []).map((s) => s.symbol))))
      .catch(() => {});
  }, [demo]);
  useEffect(() => {
    loadListed();
    window.addEventListener("monitored-stocks-changed", loadListed);
    return () => window.removeEventListener("monitored-stocks-changed", loadListed);
  }, [loadListed]);

  const addToList = (symbol) => {
    setNotice("");
    if (demo) {
      setListed((s) => new Set(s).add(symbol));
      setNotice(`${symbol} added to your monitored stocks (sample only).`);
      return;
    }
    setAdding(symbol);
    fetch(`/api/monitored-stocks/${encodeURIComponent(symbol)}`, { method: "POST", credentials: "same-origin" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || `Could not add ${symbol} (${response.status})`);
        setListed(new Set((body.stocks ?? []).map((s) => s.symbol)));
        setNotice(`${symbol} added to your monitored stocks.`);
        window.dispatchEvent(new Event("monitored-stocks-changed"));
      })
      .catch((failure) => setNotice(failure.message))
      .finally(() => setAdding(""));
  };

  const load = useCallback(() => {
    if (demo) return setData(sampleScan());
    call(`?kind=${kind}`)
      .then((body) => {
        setData(body);
        setError("");
      })
      .catch((failure) => setError(failure.message));
  }, [demo, kind]);
  useEffect(() => {
    load();
    if (demo) return undefined;
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load, demo]);

  const act = (path, started) => {
    setNotice("");
    call(path, { method: "POST" })
      .then((state) => {
        setData((d) => (d ? { ...d, state } : d));
        setNotice(started);
      })
      .catch((failure) => setNotice(failure.message));
  };

  const rows = useMemo(() => (data?.rows ?? []).filter((r) => (demo ? (kind === "etfs") === !!r.etf : true)), [data, demo, kind]);
  const counts = useMemo(() => {
    const out = {};
    for (const row of rows) for (const t of row.tags) out[t.id] = (out[t.id] ?? 0) + 1;
    return out;
  }, [rows]);
  const shown = useMemo(() => {
    const value = COLUMNS.find(([key]) => key === sort.key)?.[2];
    const list = tag ? rows.filter((r) => r.tags.some((t) => t.id === tag)) : rows;
    if (!value) return list;
    return [...list].sort((a, b) => {
      const x = value(a),
        y = value(b);
      if (x == null || y == null) return (x == null) - (y == null); // blanks last either way
      return typeof x === "string" ? sort.dir * x.localeCompare(y) : sort.dir * (x - y);
    });
  }, [rows, tag, sort]);

  if (error && !data) return <div className="ms-page"><p className="ms-error">{error}</p></div>;
  if (!data) return <div className="studio-loading">Loading market scan…</div>;
  const { run, state } = data;
  const summary = run?.summary;
  const tags = data.tags ?? SCAN_TAGS;
  const picked = tags.find((t) => t.id === tag);
  const backfill = state?.backfill;

  return (
    <div className="ms-page">
      <div className="ms-head">
        <div>
          <h2>Market scan {demo && <span className="ms-sample">Sample data</span>}</h2>
          <p className="subtle">Every US stock over $2B in value and $20M in daily turnover, scanned each hour of the session for unusual volume and price behaviour.</p>
        </div>
        <div className="ms-last">
          {state?.running ? <b>Scanning now…</b> : run ? <>Scanned <b>{nyTime(run.finishedAt ?? run.startedAt)}</b> New York{run.final ? " · closing scan" : run.slot == null ? " · manual scan" : ""}</> : "No scan yet"}
          {run && <span> · {run.rows.toLocaleString("en-US")} names</span>}
          {isAdmin && state?.enabled && (
            <span className="ms-actions">
              <button disabled={state.running} onClick={() => act("/run", "Scan started. It takes about a minute and a half.")}>Scan now</button>
              <button disabled={!run || backfill?.running} onClick={() => act("/backfill", "History fill started.")}>Fill history</button>
            </span>
          )}
        </div>
      </div>
      {error && <p className="ms-error">{error}</p>}
      {notice && <p className="ms-notice">{notice}</p>}
      {backfill?.running && <p className="ms-notice">Filling daily history: {backfill.done.toLocaleString("en-US")} of {backfill.total.toLocaleString("en-US")} stocks{backfill.failed ? `, ${backfill.failed} failed` : ""}.</p>}
      {!state?.enabled && !demo && <p className="ms-notice">Scanning is off on this server: it needs Tiger as the market data provider. {run ? "The last stored scan is shown." : ""}</p>}
      {state?.lastAttempt?.status === "failed" && <p className="ms-error">The last scan failed: {state.lastAttempt.error}</p>}

      {summary && (
        <div className="ms-summary">
          <div><span>Rising</span><b className="positive">{summary.advancers.toLocaleString("en-US")}</b></div>
          <div><span>Falling</span><b className="negative">{summary.decliners.toLocaleString("en-US")}</b></div>
          <div><span>Middle stock</span><b className={tone(summary.medianChange)}>{pct(summary.medianChange, 2)}</b></div>
          <div><span>S&amp;P 500 (SPY)</span><b className={tone(summary.marketChange)}>{pct(summary.marketChange, 2)}</b></div>
          <div><span>Volume 2× normal or more</span><b>{summary.surging.toLocaleString("en-US")}</b></div>
        </div>
      )}

      <div className="ms-filters">
        <div className="ms-kind" role="group" aria-label="Kind">
          {[["stocks", "Stocks"], ["etfs", "ETFs"]].map(([id, label]) => (
            <button key={id} className={kind === id ? "on" : ""} onClick={() => { setKind(id); setTag(""); }}>{label}</button>
          ))}
        </div>
        <button className={`ms-chip ${tag === "" ? "on" : ""}`} onClick={() => setTag("")}>All patterns <b>{rows.length}</b></button>
        {(data.groups ?? SCAN_GROUPS).map((group) => {
          const inGroup = tags.filter((t) => t.group === group.id && counts[t.id]);
          if (!inGroup.length) return null;
          return (
            <span className="ms-group" key={group.id}>
              <span className="ms-group-name">{group.label}</span>
              {inGroup.map((t) => (
                <button key={t.id} className={`ms-chip ${tag === t.id ? "on" : ""}`} title={t.reading} onClick={() => setTag(tag === t.id ? "" : t.id)}>{t.label} <b>{counts[t.id]}</b></button>
              ))}
            </span>
          );
        })}
      </div>
      {picked && <p className="ms-reading"><b>{picked.label}.</b> {picked.reading}{picked.history ? " Read from completed daily bars, so it is as of the last close." : ""}</p>}

      {!run ? (
        <div className="ms-empty">No scan has run yet. Scans start at 10:00 New York on the next trading day{isAdmin && state?.enabled ? ", or use Scan now" : ""}.</div>
      ) : !shown.length ? (
        <div className="ms-empty">No {kind === "etfs" ? "ETF" : "stock"} shows {picked ? "this pattern" : "a pattern"} in this scan.</div>
      ) : (
        <div className="ms-table-wrap">
          <table className="ms-table">
            <thead>
              <tr>
                {COLUMNS.map(([key, label, value]) => (
                  <th key={key} className={key === "symbol" || key === "patterns" ? "" : "num"} aria-sort={sort.key === key ? (sort.dir > 0 ? "ascending" : "descending") : undefined}>
                    {value ? <button onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : key === "symbol" ? 1 : -1 }))}>{label}{sort.key === key ? (sort.dir > 0 ? " ▲" : " ▼") : ""}</button> : label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const lean = flowLean(r);
                return (
                  <tr key={r.symbol}>
                    <td className="ms-symbol">
                      {listed.has(r.symbol) ? (
                        <span className="ms-add listed" title="In your monitored stocks">✓</span>
                      ) : (
                        <button className="ms-add" disabled={adding === r.symbol} title={`Add ${r.symbol} to your monitored stocks`} aria-label={`Add ${r.symbol} to monitored stocks`} onClick={() => addToList(r.symbol)}>{adding === r.symbol ? "…" : "+"}</button>
                      )}
                      {r.symbol}{r.etf && <span className="ms-etf">ETF</span>}
                    </td>
                    <td className="num">{price(r.price)}</td>
                    <td className="num">{cap(r.marketCap)}</td>
                    <td className={`num ${tone(r.change)}`}>{pct(r.change, 2)}</td>
                    <td className="num"><span className={`ms-ratio ${r.volumeRatio >= 2 ? "high" : r.volumeRatio <= 0.5 ? "low" : ""}`}>{times(r.volumeRatio)}</span></td>
                    <td className={`num ${lean?.lean === "buying" ? "positive" : lean?.lean === "selling" ? "negative" : "subtle"}`} title="Net large-order money as a share of today's turnover">{lean ? `${lean.lean === "balanced" ? "Balanced" : lean.lean === "buying" ? "Buying" : "Selling"} ${pct(lean.share)}` : "–"}</td>
                    <td className={`num ${tone(r.history?.change5)}`}>{pct(r.history?.change5)}</td>
                    <td className={`num ${tone(r.history?.change20)}`}>{pct(r.history?.change20)}</td>
                    <td className="ms-patterns">
                      {r.tags.map((t) => {
                        const def = tags.find((x) => x.id === t.id);
                        return (
                          <div key={t.id}>
                            <span className={`ms-tag ${def?.group ?? ""}`}>{def?.label ?? t.id}</span>
                            <span className="subtle">{t.note}</span>
                          </div>
                        );
                      })}
                    </td>
                    <td className="num"><b>{r.score}</b></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="ms-foot subtle">
        A pattern says that trading is unusual. It does not say which way the price goes next. Activity (0 to 100) ranks how unusual a stock is: volume against normal, the size of the move and its strongest pattern.
        {run && !demo && state?.history && (
          <> Multi-day patterns and the 5- and 20-day columns need 25 daily bars: {(summary?.withHistory ?? 0).toLocaleString("en-US")} of {run.rows.toLocaleString("en-US")} names had them in this scan{state.history.lastDay ? ` (latest bar ${barDay(state.history.lastDay)})` : ""}.</>
        )}
      </p>
    </div>
  );
}
