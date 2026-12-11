// The Ratings tab of the Seeking Alpha page: Seeking Alpha's three ratings per stock. No alert email carries the
// scores and HedgeHub never fetches the Seeking Alpha site, so an admin brings them in: drop the portfolio export
// (.xlsx or .csv) or paste the portfolio table. The file is read here in the browser; only the tickers and their
// ratings are sent to HedgeHub.
import { useRef, useState } from "react";
import { RATING_SOURCES, readRatingsSheets, readRatingsText } from "../../shared/seekingAlphaRatings.js";
import { xlsxRows } from "../../shared/xlsxRows.js";
import { RatingBadge, load, stamp, useSeekingAlphaRatings } from "./SeekingAlphaPanel.jsx";

const NAMES = Object.fromEntries(RATING_SOURCES.map(([key, name]) => [key, name]));
const MAX_FILE_BYTES = 8 * 1024 * 1024;

async function readFile(file) {
  if (file.size > MAX_FILE_BYTES) throw new Error("The file is larger than 8 MB.");
  if (/\.xlsx$/i.test(file.name)) return readRatingsSheets(await xlsxRows(await file.arrayBuffer()));
  if (/\.xls$/i.test(file.name)) throw new Error("Old .xls files are not read. Save it as .xlsx or .csv, or paste the table.");
  return readRatingsText(await file.text());
}

// What changed for a stock since the import before, in words.
function changeNote(card) {
  const moved = card.sources.filter((source) => source.change);
  if (!moved.length) return card.sources.some((source) => source.change === 0) ? "No change" : "First import";
  return moved.map((source) => `${source.name} ${source.change > 0 ? "+" : "−"}${Math.abs(source.change).toFixed(2)}`).join(" · ");
}

export default function SeekingAlphaRatings({ demo, isAdmin, onSymbol }) {
  const [version, setVersion] = useState(0);
  const { loading, error, data } = useSeekingAlphaRatings({ demo, version });
  const [draft, setDraft] = useState(null); // { name, entries, columns, problems } read from a file or the paste box
  const [status, setStatus] = useState({ busy: false, error: "", done: "" });
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [over, setOver] = useState(false);
  const picker = useRef(null);

  const take = (name, read) => {
    setStatus({ busy: false, error: "", done: "" });
    setDraft({ name, ...read });
  };
  const takeFile = (file) => {
    if (!file) return;
    readFile(file)
      .then((read) => take(file.name, read))
      .catch((failure) => {
        setDraft(null);
        setStatus({ busy: false, error: failure.message, done: "" });
      });
  };
  const save = () => {
    setStatus({ busy: true, error: "", done: "" });
    load("/api/builder/seeking-alpha/ratings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: draft.name, entries: draft.entries })
    })
      .then((result) => {
        setStatus({ busy: false, error: "", done: `Saved ratings for ${result.imported} ${result.imported === 1 ? "stock" : "stocks"}.` });
        setDraft(null);
        setPasted("");
        setPasting(false);
        setVersion((old) => old + 1);
      })
      .catch((failure) => setStatus({ busy: false, error: failure.message, done: "" }));
  };

  if (data && !data.available) return <p className="subtle">Seeking Alpha ratings need the Postgres database.</p>;
  const ratings = data?.ratings ?? [];
  const last = data?.lastImport ?? null;
  const stale = ratings.some((card) => card.stale);

  return (
    <div className="sa-two sa-ratings-tab">
      <section className="sa-card">
        <h4>Portfolio ratings</h4>
        <p className="sa-cap">
          Quant, SA Analysts and Wall Street scores from your Seeking Alpha portfolio · 1 = Strong Sell, 5 = Strong Buy
        </p>

        {(isAdmin || demo) && (
          <>
            <div
              className={over ? "sa-drop over" : "sa-drop"}
              onDragOver={(event) => {
                event.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setOver(false);
                takeFile(event.dataTransfer.files?.[0]);
              }}
            >
              <b>Drop your portfolio export here</b>
              <span>.xlsx or .csv from the Seeking Alpha portfolio page · read in this browser, only tickers and ratings are saved</span>
              <div>
                <button onClick={() => picker.current?.click()}>Choose file</button>
                <button onClick={() => setPasting(!pasting)}>{pasting ? "Hide paste box" : "Paste the table instead"}</button>
              </div>
              <input
                ref={picker}
                type="file"
                accept=".xlsx,.csv,.tsv,.txt"
                hidden
                onChange={(event) => {
                  takeFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </div>
            {pasting && (
              <div className="sa-paste">
                <textarea
                  value={pasted}
                  onChange={(event) => setPasted(event.target.value)}
                  placeholder="Select the ratings table on your Seeking Alpha portfolio page, header row included, copy it and paste it here."
                  rows={6}
                  aria-label="Pasted ratings table"
                />
                <button disabled={!pasted.trim()} onClick={() => take("pasted table", readRatingsText(pasted))}>
                  Read the pasted table
                </button>
              </div>
            )}
            {draft && (
              <div className="sa-draft">
                {draft.entries.length ? (
                  <>
                    <p>
                      <b>
                        {draft.entries.length} {draft.entries.length === 1 ? "stock" : "stocks"}
                      </b>{" "}
                      read from {draft.name}
                      {draft.sheet ? ` (sheet "${draft.sheet}")` : ""}. Columns taken:{" "}
                      {Object.entries(draft.columns)
                        .map(([key, header]) => `${NAMES[key]} ← "${header}"`)
                        .join(", ")}
                      .
                    </p>
                    {RATING_SOURCES.filter(([key]) => !(key in draft.columns)).length > 0 && (
                      <p className="sa-warn">
                        No column found for {RATING_SOURCES.filter(([key]) => !(key in draft.columns)).map(([, name]) => name).join(" and ")}; those stay empty.
                      </p>
                    )}
                    <p className="subtle">
                      First rows:{" "}
                      {draft.entries
                        .slice(0, 4)
                        .map((entry) => `${entry.symbol} ${RATING_SOURCES.map(([key]) => entry[key] ?? entry[`${key}Label`] ?? "–").join(" / ")}`)
                        .join(" · ")}
                    </p>
                  </>
                ) : null}
                {draft.problems.map((problem) => (
                  <p key={problem} className="sa-warn">
                    {problem}
                  </p>
                ))}
                <div>
                  {draft.entries.length > 0 && (
                    <button className="primary" disabled={status.busy || demo} onClick={save} title={demo ? "The demo saves nothing" : undefined}>
                      {status.busy ? "Saving…" : `Save ratings for ${draft.entries.length} ${draft.entries.length === 1 ? "stock" : "stocks"}`}
                    </button>
                  )}
                  <button disabled={status.busy} onClick={() => setDraft(null)}>
                    Discard
                  </button>
                </div>
              </div>
            )}
            {status.error && <p className="sa-error">{status.error}</p>}
            {status.done && <p className="sa-done">{status.done}</p>}
          </>
        )}

        <p className={stale ? "sa-rating-asof stale" : "sa-rating-asof"}>
          {data?.sample
            ? "Sample data"
            : last
              ? `Last import: ${stamp(last.createdAt)} · ${last.symbols} ${last.symbols === 1 ? "symbol" : "symbols"}${last.filename ? ` · ${last.filename}` : ""}${stale ? " · over a week old" : ""}`
              : loading
                ? "Loading…"
                : isAdmin
                  ? "Nothing imported yet."
                  : "Nothing imported yet. An admin imports the ratings."}
        </p>
        {error && <p className="sa-error">{error}</p>}

        {ratings.length > 0 && (
          <table className="sa-tickers sa-rating-table">
            <thead>
              <tr>
                <th>Symbol</th>
                {RATING_SOURCES.map(([key, name]) => (
                  <th key={key}>{name}</th>
                ))}
                <th>Change vs last import</th>
              </tr>
            </thead>
            <tbody>
              {ratings.map((card) => (
                <tr key={card.symbol} onClick={() => onSymbol?.(card.symbol)} title={`Show ${card.symbol} in the Inbox`}>
                  <td>
                    <b className="sa-sym">{card.symbol}</b>
                  </td>
                  {card.sources.map((source) => (
                    <td key={source.key}>
                      <RatingBadge source={source} /> <span className="sa-rating-word">{source.score !== null ? source.label : ""}</span>
                    </td>
                  ))}
                  <td>{changeNote(card)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="sa-card">
        <h4>Rating changes from alert emails</h4>
        <p className="sa-cap">Arrive on their own between imports · label only, no score</p>
        {data?.changes?.length ? (
          <ul className="sa-missed">
            {data.changes.map((change) => (
              <li key={`${change.symbol}-${change.at}`}>
                <b className="sa-sym">{change.symbol}</b> {change.source}: {change.from} → {change.to}
                <span>{stamp(change.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sa-chart-empty">
            No rating-change email has arrived yet. When Seeking Alpha sends the first one, its format can be added and the changes will list here.
          </p>
        )}
      </section>
    </div>
  );
}
