// The Filters view of the Market scan page. A filter set is a list of conditions (field, at least / at most, a
// threshold X); the page comes with built-in sets, lets every X be changed, shows the stocks that match with the
// values that made them match, and keeps named sets per user (shared/scanFilters.js, server/builder/scanFilters.js).
// A filter says trading or positioning is unusual. It does not say which way the price goes next.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BUILT_IN_SETS, FILTER_FIELDS, FILTER_GROUPS, FILTER_LIMITS, fieldDistribution, fieldSource, filterField, formatFilterValue, optionCoverage, runFilterSet, sanitizeFilterSet } from "../../shared/scanFilters.js";
import { SAMPLE_FILTER_RUN, sampleFilterUniverse } from "./scanFilterSample.js";

const UNIT_SUFFIX = { times: "×", percent: "%", contracts: "contracts", shares: "shares", usd: "$", points: "points" };
const SHORT = {
  volume3v30: "3d vol / 30d", minDay3v30: "Quietest of 3d / 30d", volume5v30: "5d vol / 30d", volume1v30: "Last day vol / 30d", avgVolume30: "Avg volume",
  absMove3: "3d move, size", move3: "3d change", range3: "3d band", move5: "5d change", move20: "20d change",
  volumeRatio: "Volume pace today", change: "Today", absChange: "Today, size", flowShare: "Large orders", amount: "Turnover today", marketCap: "Market value", price: "Price", score: "Activity",
  oiSharesToVolume: "OI shares / volume", callOISharesToVolume: "Call OI shares / volume", putOISharesToVolume: "Put OI shares / volume", totalOI: "Total OI", callOI: "Call OI", putOI: "Put OI", putCallOI: "Put/call OI",
  totalOIvsAvg: "Total OI / avg", callOIvsAvg: "Call OI / avg", putOIvsAvg: "Put OI / avg", totalOIChange: "OI change, 1 day",
  otmCallOI: "OTM call OI", itmCallOI: "ITM call OI", otmPutOI: "OTM put OI", itmPutOI: "ITM put OI",
  otmCallOIvsAvg: "OTM call OI / avg", itmCallOIvsAvg: "ITM call OI / avg", otmPutOIvsAvg: "OTM put OI / avg", itmPutOIvsAvg: "ITM put OI / avg", otmCallShare: "Calls OTM", otmPutShare: "Puts OTM",
};
const SIGNED = new Set(["move3", "move5", "move20", "change", "flowShare", "totalOIChange"]);

const day = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "–");
const count = (n) => (n ?? 0).toLocaleString("en-US");
const money = (v) => (v == null ? "–" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (v, digits = 2) => (v == null ? "–" : `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(digits)}%`);
const tone = (v) => (v == null || v === 0 ? "" : v > 0 ? "positive" : "negative");
// A value as the table shows it: no unit word (the column header carries it), a sign where direction matters.
const cell = (value, field) => {
  if (value == null) return "–";
  if (field.unit === "percent") return SIGNED.has(field.id) ? pct(value, 1) : `${(value * 100).toFixed(1)}%`;
  return formatFilterValue(value, field.unit).replace(/ (contracts|shares)$/, "");
};

// The threshold as typed: percentages are typed as 2 for 2%, stored as 0.02.
const toInput = (value, unit) => String(unit === "percent" ? Math.round(value * 1e8) / 1e6 : value);
const fromInput = (text, unit) => {
  const v = text.trim() === "" ? NaN : Number(text.replace(/,/g, ""));
  return unit === "percent" ? v / 100 : v;
};
const draftOf = (set, origin) => ({
  origin, // "built-in", "mine" or "new"
  id: set.id ?? null,
  name: set.name,
  match: set.match === "any" ? "any" : "all",
  finds: set.finds ?? "",
  silent: set.silent ?? "",
  conditions: set.conditions.map((c, i) => ({ key: `${i}-${c.field}`, field: c.field, op: c.op, on: c.on !== false, input: toInput(c.value, filterField(c.field)?.unit) })),
});
const definitionOf = (draft, name = draft.name) => ({
  name,
  match: draft.match,
  conditions: draft.conditions.map((c) => ({ field: c.field, op: c.op, on: c.on, value: fromInput(c.input, filterField(c.field)?.unit) })),
});

async function call(path = "", options = {}) {
  const response = await fetch(`/api/builder/market-scan/filters${path}`, { credentials: "same-origin", ...options, ...(options.body ? { method: options.method ?? "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) } : {}) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

// The demo's stand-in for the server: the same shared functions over sample records, with sets kept in memory.
function demoInfo(kind, mine) {
  const records = sampleFilterUniverse();
  const counted = (set) => ({ ...set, matched: runFilterSet(records, set, { kind, limit: 0 }).matched });
  return {
    run: SAMPLE_FILTER_RUN,
    fields: FILTER_FIELDS,
    groups: FILTER_GROUPS,
    limits: FILTER_LIMITS,
    builtIn: BUILT_IN_SETS.map(counted),
    sets: mine.map(counted),
    distribution: fieldDistribution(records, { kind }),
    coverage: { ...optionCoverage(records), bars: { names: records.filter((m) => m.volume3v30 != null).length, day: records[0].lastDay }, ratio: { reading: "put/call", checked: 0 } },
    chains: { enabled: true, running: false, names: 120, maxExpiries: 24, done: 0, total: 0, failed: 0 },
  };
}

export default function ScanFilters({ demo = false, isAdmin = false }) {
  const [info, setInfo] = useState(null),
    [kind, setKind] = useState("stocks"),
    [draft, setDraft] = useState(null),
    [result, setResult] = useState(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [saveAs, setSaveAs] = useState(null), // the name being typed for a new set, or null
    [sort, setSort] = useState(null),
    [demoSets, setDemoSets] = useState([]);
  const nextKey = useRef(100);

  const load = useCallback(() => {
    if (demo) return setInfo(demoInfo(kind, demoSets));
    call(`?kind=${kind}`)
      .then((body) => {
        setInfo(body);
        setError("");
      })
      .catch((failure) => setError(failure.message));
  }, [demo, kind, demoSets]);
  useEffect(() => {
    load();
    if (demo) return undefined;
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load, demo]);
  // The first built-in set is open when the page loads.
  useEffect(() => {
    if (info && !draft) setDraft(draftOf(info.builtIn[0], "built-in"));
  }, [info, draft]);

  // The draft as a runnable set, or the reason it cannot run yet.
  const parsed = useMemo(() => {
    if (!draft) return { set: null, problem: "" };
    try {
      return { set: sanitizeFilterSet(definitionOf(draft, draft.name || "Unsaved")), problem: "" };
    } catch (failure) {
      return { set: null, problem: failure.message };
    }
  }, [draft]);
  const runId = info?.run?.id ?? null;
  useEffect(() => {
    if (!parsed.set) return undefined;
    if (demo) return setResult(runFilterSet(sampleFilterUniverse(), parsed.set, { kind }));
    let stale = false;
    const timer = setTimeout(() => {
      call("/run", { body: { set: parsed.set, kind } })
        .then((body) => !stale && (setResult(body), setError("")))
        .catch((failure) => !stale && setError(failure.message));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [parsed.set, kind, demo, runId]);

  const open = (set, origin) => {
    setDraft(draftOf(set, origin));
    setSort(null);
    setSaveAs(null);
    setNotice("");
  };
  const change = (key, patch) => setDraft((d) => ({ ...d, conditions: d.conditions.map((c) => (c.key === key ? { ...c, ...patch } : c)) }));
  const changeField = (key, field) => {
    const dist = info?.distribution?.[field];
    const unit = filterField(field).unit;
    // A new condition starts at the top tenth of the market as it is now.
    change(key, { field, input: dist?.p90 != null ? toInput(Number(dist.p90.toPrecision(2)), unit) : "" });
  };
  const addCondition = () => {
    nextKey.current += 1;
    const field = "volume3v30";
    setDraft((d) => ({ ...d, conditions: [...d.conditions, { key: `n${nextKey.current}`, field, op: "gte", on: true, input: toInput(2, "times") }] }));
  };

  const save = async (name) => {
    try {
      const definition = sanitizeFilterSet(definitionOf(draft, name));
      const update = draft.origin === "mine" && saveAs == null;
      let saved;
      if (demo) {
        saved = { ...definition, id: update ? draft.id : Date.now() };
        setDemoSets((list) => (update ? list.map((s) => (s.id === draft.id ? saved : s)) : [...list, saved]));
      } else {
        saved = await call(update ? `/sets/${draft.id}` : "/sets", { method: update ? "PUT" : "POST", body: definition });
        load();
      }
      setDraft(draftOf(saved, "mine"));
      setSaveAs(null);
      setNotice(`Saved "${saved.name}".${demo ? " In the demo it is kept until the page is reloaded." : ""}`);
    } catch (failure) {
      setNotice(failure.message);
    }
  };
  const remove = async () => {
    if (!window.confirm(`Delete the filter set "${draft.name}"?`)) return;
    try {
      if (demo) setDemoSets((list) => list.filter((s) => s.id !== draft.id));
      else {
        await call(`/sets/${draft.id}`, { method: "DELETE" });
        load();
      }
      setDraft(draftOf(info.builtIn[0], "built-in"));
      setNotice("Deleted.");
    } catch (failure) {
      setNotice(failure.message);
    }
  };
  const readChains = () =>
    call("/chains", { method: "POST" })
      .then(() => (setNotice("Reading option chains. It takes one to two hours; the page fills in as they arrive."), load()))
      .catch((failure) => setNotice(failure.message));

  const columns = useMemo(() => [...new Set((parsed.set?.conditions ?? []).filter((c) => c.on).map((c) => c.field))].map((id) => filterField(id)), [parsed.set]);
  const rows = useMemo(() => {
    const list = result?.rows ?? [];
    if (!sort) return list;
    return [...list].sort((a, b) => {
      const x = a[sort.key],
        y = b[sort.key];
      if (x == null || y == null) return (x == null) - (y == null);
      return typeof x === "string" ? sort.dir * x.localeCompare(y) : sort.dir * (x - y);
    });
  }, [result, sort]);

  if (error && !info) return <p className="ms-error">{error}</p>;
  if (!info || !draft) return <div className="studio-loading">Loading filters…</div>;
  const { coverage, chains } = info;
  const sources = new Set(draft.conditions.filter((c) => c.on).map((c) => fieldSource(c.field)));
  const stats = (i) => {
    const active = draft.conditions.filter((c) => c.on);
    const index = active.indexOf(draft.conditions[i]);
    return index < 0 ? null : result?.conditions?.[index] ?? null;
  };
  const header = (key, label, title) => (
    <th key={key} className={key === "symbol" ? "" : "num"} title={title} aria-sort={sort?.key === key ? (sort.dir > 0 ? "ascending" : "descending") : undefined}>
      <button onClick={() => setSort((s) => ({ key, dir: s?.key === key ? -s.dir : key === "symbol" ? 1 : -1 }))}>{label}{sort?.key === key ? (sort.dir > 0 ? " ▲" : " ▼") : ""}</button>
    </th>
  );
  const setButton = (set, origin) => (
    <button key={`${origin}-${set.id}`} className={`ms-f-set ${draft.origin === origin && draft.id === set.id ? "on" : ""}`} onClick={() => open(set, origin)} title={set.finds ?? ""}>
      <span>{set.name}</span>
      <b title="Stocks that match now">{count(set.matched)}</b>
    </button>
  );

  return (
    <div className="ms-f">
      {error && <p className="ms-error">{error}</p>}
      <div className="ms-f-layout">
        <aside className="ms-f-sets" aria-label="Filter sets">
          <div className="ms-kind" role="group" aria-label="Kind">
            {[["stocks", "Stocks"], ["etfs", "ETFs"], ["all", "Both"]].map(([id, label]) => (
              <button key={id} className={kind === id ? "on" : ""} onClick={() => setKind(id)}>{label}</button>
            ))}
          </div>
          <h3>Built in</h3>
          {info.builtIn.map((set) => setButton(set, "built-in"))}
          <h3>Mine</h3>
          {info.sets.length ? info.sets.map((set) => setButton(set, "mine")) : <p className="subtle">None yet. Change a built-in set and save it, or start a new one.</p>}
          <button className="ms-f-new" onClick={() => open({ name: "", match: "all", conditions: [{ field: "volume3v30", op: "gte", value: 2 }] }, "new")}>New filter set</button>
          <p className="subtle ms-f-count-note">The number is how many {kind === "etfs" ? "ETFs" : kind === "all" ? "names" : "stocks"} match now.</p>
        </aside>

        <section className="ms-f-main">
          <div className="ms-f-title">
            <h3>{draft.name || "New filter set"} {draft.origin === "built-in" && <span className="ms-sample">Built in</span>}</h3>
            <div className="ms-f-save">
              {saveAs == null ? (
                <>
                  {draft.origin === "mine" && <button onClick={() => save(draft.name)} disabled={!parsed.set}>Save</button>}
                  <button onClick={() => setSaveAs(draft.origin === "built-in" ? `${draft.name} (mine)` : draft.name)} disabled={!!parsed.problem && draft.origin !== "new"}>{draft.origin === "mine" ? "Save as new" : "Save as mine"}</button>
                  {draft.origin === "mine" && <button onClick={remove}>Delete</button>}
                </>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); save(saveAs); }}>
                  <input autoFocus value={saveAs} maxLength={FILTER_LIMITS.name} onChange={(e) => setSaveAs(e.target.value)} placeholder="Name of the set" aria-label="Name of the set" />
                  <button type="submit">Save</button>
                  <button type="button" onClick={() => setSaveAs(null)}>Cancel</button>
                </form>
              )}
            </div>
          </div>
          {draft.finds && <p className="ms-f-reading"><b>Finds:</b> {draft.finds} <b>Does not say:</b> {draft.silent}</p>}
          {draft.origin === "built-in" && <p className="subtle ms-f-hint">Change any number below to try it. A built-in set stays as it is; "Save as mine" keeps your version.</p>}
          {notice && <p className="ms-notice">{notice}</p>}

          <div className="ms-f-match">
            Match
            <div className="ms-kind" role="group" aria-label="Match">
              {[["all", "every condition"], ["any", "any condition"]].map(([id, label]) => (
                <button key={id} className={draft.match === id ? "on" : ""} onClick={() => setDraft((d) => ({ ...d, match: id }))}>{label}</button>
              ))}
            </div>
          </div>

          <div className="ms-f-conditions">
            {draft.conditions.map((c, i) => {
              const field = filterField(c.field);
              const dist = info.distribution?.[c.field];
              const s = stats(i);
              const bad = !Number.isFinite(fromInput(c.input, field.unit));
              return (
                <div key={c.key} className={`ms-f-condition ${c.on ? "" : "off"}`}>
                  <div className="ms-f-row">
                    <label className="ms-f-on" title={c.on ? "Switch this condition off" : "Switch this condition on"}>
                      <input type="checkbox" checked={c.on} onChange={(e) => change(c.key, { on: e.target.checked })} />
                    </label>
                    <select value={c.field} onChange={(e) => changeField(c.key, e.target.value)} aria-label="Field">
                      {info.groups.map((g) => (
                        <optgroup key={g.id} label={g.label}>
                          {info.fields.filter((f) => f.group === g.id).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                        </optgroup>
                      ))}
                    </select>
                    <select value={c.op} onChange={(e) => change(c.key, { op: e.target.value })} aria-label="Comparison">
                      <option value="gte">at least</option>
                      <option value="lte">at most</option>
                    </select>
                    <span className={`ms-f-value ${bad ? "bad" : ""}`}>
                      <input inputMode="decimal" value={c.input} onChange={(e) => change(c.key, { input: e.target.value })} aria-label={`Threshold in ${UNIT_SUFFIX[field.unit]}`} />
                      <em>{UNIT_SUFFIX[field.unit]}</em>
                    </span>
                    <button className="ms-f-remove" onClick={() => setDraft((d) => ({ ...d, conditions: d.conditions.filter((x) => x.key !== c.key) }))} disabled={draft.conditions.length === 1} aria-label="Remove condition">×</button>
                  </div>
                  <p className="subtle">
                    {field.window}
                    {dist?.known ? <> In the market now: middle {formatFilterValue(dist.p50, field.unit)}, top tenth from {formatFilterValue(dist.p90, field.unit)}, top hundredth from {formatFilterValue(dist.p99, field.unit)}.</> : <> No {kind === "etfs" ? "ETF" : "stock"} has this value yet.</>}
                    {s && <> <b>{count(s.passing)}</b> pass this condition alone, of {count(s.known)} with a value{s.known < (result?.pool ?? 0) ? ` (${count(result.pool - s.known)} have none and cannot match)` : ""}.</>}
                    {field.baseline && coverage && (fieldSource(field.id) === "chain" ? coverage.chain : coverage.options).withAverage === 0 && <> <b className="ms-f-warn">No stock has an average yet:</b> it needs 5 earlier stored days, and {(fieldSource(field.id) === "chain" ? coverage.chain : coverage.options).baselineDays} are stored. Switch this condition off to use the set today.</>}
                  </p>
                </div>
              );
            })}
            <button className="ms-f-add" onClick={addCondition} disabled={draft.conditions.length >= FILTER_LIMITS.conditions}>Add a condition</button>
            {parsed.problem && <p className="ms-error">{parsed.problem}</p>}
          </div>

          <div className="ms-f-coverage subtle">
            {sources.has("bars") && <p><b>Share volume and price:</b> completed sessions only{coverage.bars.day ? `, the latest ${day(coverage.bars.day)}` : ""}. {count(coverage.bars.names)} of {count(coverage.names)} names have the 33 sessions a 3-day against 30-day comparison needs.</p>}
            {sources.has("options") && (
              <p>
                <b>Open interest, all strikes:</b> {coverage.options.names ? <>{count(coverage.options.names)} of {count(coverage.names)} names have options data, read {day(coverage.options.day)} from Tiger's screener (one count a day, taken before the open). {coverage.options.baselineDays} earlier day{coverage.options.baselineDays === 1 ? "" : "s"} stored for averages.</> : <>not read yet. It is read with the first scan of each day.</>}
                {coverage.options.names > 0 && <> Calls and puts are the total split by Tiger's put/call ratio{coverage.ratio?.checked ? `, checked against ${coverage.ratio.checked} option chains${coverage.ratio.reading === "call/put" ? " (Tiger's ratio turned out to be calls over puts and is read that way)" : ""}` : ", not yet checked against option chains"}.</>}
              </p>
            )}
            {sources.has("chain") && (
              <p>
                <b>In and out of the money:</b> {coverage.chain.names ? <>known for {count(coverage.chain.names)} names only: those with the most open interest (up to {count(chains?.names ?? coverage.chain.names)}), whose chains are read once a day ({coverage.chain.oldestDay !== coverage.chain.day ? `${day(coverage.chain.oldestDay)} to ` : ""}{day(coverage.chain.day)}; the nearest {chains?.maxExpiries ?? 24} expiries). The smallest of them has {formatFilterValue(coverage.chain.smallestTotalOI, "contracts")} in total, so a threshold below that can miss stocks outside the list.{coverage.chain.incomplete ? ` ${count(coverage.chain.incomplete)} chains were read in part.` : ""}</> : <>not read yet. The chains of the {count(chains?.names ?? 120)} stocks with the most open interest are read after the first scan of each day.</>}
                {chains?.running && <> Reading now: {count(chains.done)} of {count(chains.total)}{chains.failed ? `, ${chains.failed} failed` : ""}.</>}
                {isAdmin && chains?.enabled && !chains.running && <> <button className="ms-f-link" onClick={readChains}>Read option chains now</button></>}
              </p>
            )}
          </div>

          <div className="ms-f-result-head">
            <b>{count(result?.matched)}</b> of {count(result?.pool)} {kind === "etfs" ? "ETFs" : kind === "all" ? "names" : "stocks"} match{result && result.matched > rows.length ? `, the first ${count(rows.length)} shown` : ""}
            {info.run && <span className="subtle"> · scan of {day(info.run.day)}</span>}
          </div>
          {!info.run ? (
            <div className="ms-empty">No scan has run yet, so there is nothing to filter.</div>
          ) : !rows.length ? (
            <div className="ms-empty">Nothing matches. Lower a threshold, or switch a condition off.</div>
          ) : (
            <div className="ms-table-wrap">
              <table className="ms-table ms-f-table">
                <thead>
                  <tr>
                    {header("symbol", "Stock")}
                    {header("price", "Price")}
                    {header("change", "Today")}
                    {columns.filter((f) => !["price", "change"].includes(f.id)).map((f) => header(f.id, SHORT[f.id] ?? f.label, `${f.label}. ${f.window}`))}
                    {(sources.has("options") || sources.has("chain")) && <th className="num">Options data</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.symbol}>
                      <td className="ms-symbol">{r.symbol}{r.etf && <span className="ms-etf">ETF</span>}</td>
                      <td className="num">{money(r.price)}</td>
                      <td className={`num ${tone(r.change)}`}>{pct(r.change)}</td>
                      {columns.filter((f) => !["price", "change"].includes(f.id)).map((f) => {
                        const conditions = parsed.set.conditions.filter((c) => c.on && c.field === f.id);
                        const pass = r[f.id] != null && conditions.every((c) => (c.op === "lte" ? r[f.id] <= c.value : r[f.id] >= c.value));
                        return <td key={f.id} className={`num ${pass ? "ms-f-pass" : "ms-f-miss"} ${SIGNED.has(f.id) ? tone(r[f.id]) : ""}`}>{cell(r[f.id], f)}</td>;
                      })}
                      {(sources.has("options") || sources.has("chain")) && <td className="num subtle">{r.optionDay ? `total ${day(r.optionDay)}` : "none"}{r.chainDay ? ` · chain ${day(r.chainDay)}` : sources.has("chain") ? " · no chain" : ""}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      <p className="ms-foot subtle">A filter says that trading or positioning is unusual. It does not say which way the price goes next. Volume and price conditions read completed sessions, so they do not change during the day; open interest is counted once a day by the exchanges' clearing house and is a day behind the trading that caused it.</p>
    </div>
  );
}
