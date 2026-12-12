// The Charts tab of the Seeking Alpha page: four charts counted by the server from the tags an AI put on each alert
// email (shared/seekingAlphaCharts.js) and from the imported ratings. Every chart has a hover read-out and a table
// view, and no mark's meaning rests on colour alone (fixed stack order, labels, marker shapes).
import { useEffect, useState } from "react";
import { CHART_RANGES, HEAT_BINS, buildCharts, heatBin, sampleChartRows } from "../../shared/seekingAlphaCharts.js";
import { sampleRatings } from "../../shared/seekingAlphaRatings.js";
import { load } from "./SeekingAlphaPanel.jsx";
import { useSnapshotChart } from "./snapshots/capture.js";

const LEANS = [
  ["bullish", "Bullish"],
  ["neutral", "Neutral"],
  ["bearish", "Bearish"]
];
const SOURCES = [
  ["quant", "Quant"],
  ["saAnalysts", "SA Analysts"],
  ["wallStreet", "Wall Street"]
];
const SCALE = ["1 Strong Sell", "2 Sell", "3 Hold", "4 Buy", "5 Strong Buy"];
const shortDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function useCharts({ demo, days, scope, frozen }) {
  const [state, setState] = useState(() => (frozen ? { loading: false, error: "", data: frozen.data } : { loading: true, error: "", data: null }));
  useEffect(() => {
    if (frozen) return undefined;
    if (demo) {
      const ratings = sampleRatings().ratings;
      const own = ["AAPL", "NVDA", "TSLA"];
      setState({
        loading: false,
        error: "",
        data: {
          available: true,
          sample: true,
          range: days,
          scope,
          watchlist: own.length,
          ...buildCharts(sampleChartRows(), { days, symbols: scope === "watch" ? own : null }),
          ratings: scope === "watch" ? ratings.filter((card) => own.includes(card.symbol)) : ratings
        }
      });
      return undefined;
    }
    let current = true;
    setState((old) => ({ ...old, loading: true, error: "" }));
    load(`/api/builder/seeking-alpha/charts?days=${days}&scope=${scope}`)
      .then((data) => current && setState({ loading: false, error: "", data }))
      .catch((failure) => current && setState({ loading: false, error: failure.message, data: null }));
    return () => {
      current = false;
    };
  }, [demo, days, scope, frozen]);
  return state;
}

// One hover read-out for the whole tab: `show(event, lines)` puts it beside the pointer.
function useTip() {
  const [tip, setTip] = useState(null);
  const show = (event, title, lines = []) => setTip({ x: event.clientX, y: event.clientY, title, lines });
  const hide = () => setTip(null);
  const node = tip ? (
    <div className="sa-tip" role="status" style={{ left: Math.min(tip.x + 14, window.innerWidth - 220), top: tip.y + 14 }}>
      <b>{tip.title}</b>
      {tip.lines.map(([label, value, mark]) => (
        <span key={label}>
          {mark ? <i className={mark} /> : null}
          {label}
          <em>{value}</em>
        </span>
      ))}
    </div>
  ) : null;
  return { show, hide, node };
}

function Legend({ items }) {
  return (
    <div className="sa-legend">
      {items.map(([mark, label]) => (
        <span key={label}>
          <i className={mark} />
          {label}
        </span>
      ))}
    </div>
  );
}

// A chart's frame: title, what it counts, legend, the plot, a note, and a switch to the same numbers as a table.
function ChartCard({ title, sub, legend, note, table, empty, children }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="sa-card sa-chart">
      <header>
        <div>
          <h4>{title}</h4>
          <p className="sa-cap">{sub}</p>
        </div>
        {!empty && (
          <button className="text-button" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>
            {asTable ? "Chart" : "Table"}
          </button>
        )}
      </header>
      {empty ? (
        <p className="sa-chart-empty">{empty}</p>
      ) : asTable ? (
        <div className="sa-chart-table">{table}</div>
      ) : (
        <>
          {legend && <Legend items={legend} />}
          {children}
        </>
      )}
      {note && <p className="sa-note">{note}</p>}
    </section>
  );
}

// A round number at or above the largest value, and the gridlines under it.
function axis(max) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find((size) => max / size <= 4) ?? 1000;
  const top = Math.max(step, Math.ceil(max / step) * step);
  return { top, ticks: Array.from({ length: top / step + 1 }, (_, index) => index * step) };
}
// Which day labels to print so they never touch: about seven across.
const labelEvery = (count) => Math.max(1, Math.ceil(count / 7));

function StanceChart({ data, tip }) {
  const { top, ticks } = axis(Math.max(1, ...data.stance.map((day) => day.bullish + day.neutral + day.bearish)));
  const every = labelEvery(data.stance.length);
  return (
    <div className="sa-bars">
      <div className="sa-bars-y">
        {ticks.map((tick) => (
          <span key={tick} style={{ bottom: `${(tick / top) * 100}%` }}>
            {tick}
          </span>
        ))}
      </div>
      <div className="sa-bars-plot">
        {ticks.map((tick) => (
          <i key={tick} className="sa-grid" style={{ bottom: `${(tick / top) * 100}%` }} />
        ))}
        {data.stance.map((day) => {
          const total = day.bullish + day.neutral + day.bearish;
          return (
            <div
              key={day.day}
              className="sa-bar"
              onMouseMove={(event) =>
                tip.show(event, shortDay(day.day), [
                  ...LEANS.map(([key, label]) => [label, day[key], `sa-mark sa-mark-${key}`]),
                  ["Analysis articles", total]
                ])
              }
              onMouseLeave={tip.hide}
            >
              {LEANS.filter(([key]) => day[key]).map(([key]) => (
                <i key={key} className={`sa-seg sa-mark-${key}`} style={{ height: `${(day[key] / top) * 100}%` }} />
              ))}
            </div>
          );
        })}
      </div>
      <div className="sa-bars-x">
        {data.stance.map((day, index) => (
          <span key={day.day}>{(data.stance.length - 1 - index) % every === 0 ? shortDay(day.day) : ""}</span>
        ))}
      </div>
    </div>
  );
}

function ThemeHeat({ data, tip }) {
  const every = labelEvery(data.days.length);
  return (
    <div className="sa-heat" style={{ "--days": data.days.length }}>
      {data.themes.map((theme) => (
        <div key={theme.name} className="sa-heat-row">
          <span title={theme.name}>{theme.name}</span>
          <div>
            {theme.counts.map((count, index) => (
              <i
                key={data.days[index]}
                className={`sa-heat-${heatBin(count)}`}
                onMouseMove={(event) => tip.show(event, theme.name, [[shortDay(data.days[index]), plural(count, "email")]])}
                onMouseLeave={tip.hide}
              />
            ))}
          </div>
        </div>
      ))}
      <div className="sa-heat-row sa-heat-x">
        <span />
        <div>
          {data.days.map((day, index) => (
            <em key={day}>{(data.days.length - 1 - index) % every === 0 ? shortDay(day) : ""}</em>
          ))}
        </div>
      </div>
    </div>
  );
}

function TickerBars({ data, tip, onSymbol }) {
  const top = Math.max(1, ...data.tickers.map((ticker) => ticker.total));
  return (
    <div className="sa-hbars">
      {data.tickers.map((ticker) => (
        <button
          key={ticker.symbol}
          className="sa-hbar"
          onClick={() => onSymbol?.(ticker.symbol)}
          title={`Show ${ticker.symbol} in the Inbox`}
          onMouseMove={(event) =>
            tip.show(event, ticker.symbol, [
              ...LEANS.map(([key, label]) => [label, ticker[key], `sa-mark sa-mark-${key}`]),
              ...(ticker.untagged ? [["Not tagged yet", ticker.untagged, "sa-mark sa-mark-untagged"]] : []),
              ["Emails", ticker.total]
            ])
          }
          onMouseLeave={tip.hide}
        >
          <b>{ticker.symbol}</b>
          <span>
            {[...LEANS.map(([key]) => key), "untagged"]
              .filter((key) => ticker[key])
              .map((key) => (
                <i key={key} className={`sa-seg sa-mark-${key}`} style={{ width: `${(ticker[key] / top) * 100}%` }} />
              ))}
            <em>{ticker.total}</em>
          </span>
        </button>
      ))}
    </div>
  );
}

function RatingDots({ ratings, tip }) {
  const at = (score) => `${((score - 1) / 4) * 100}%`;
  return (
    <div className="sa-dots">
      {ratings.map((card) => {
        const scores = card.sources.filter((source) => source.score !== null);
        const low = Math.min(...scores.map((source) => source.score));
        const high = Math.max(...scores.map((source) => source.score));
        return (
          <div
            key={card.symbol}
            className="sa-dot-row"
            onMouseMove={(event) =>
              tip.show(
                event,
                card.symbol,
                card.sources.map((source) => [
                  source.name,
                  `${source.score !== null ? `${source.score.toFixed(2)} ${source.label}` : source.label ?? "Not rated"}${source.outdated ? ` · outdated, now ${source.outdated.to}` : ""}`,
                  `sa-mark sa-mark-${source.key}`
                ])
              )
            }
            onMouseLeave={tip.hide}
          >
            <b>
              {card.symbol}
              {card.outdated && <small className="sa-outdated">Outdated</small>}
            </b>
            <div>
              {[0, 25, 50, 75, 100].map((left) => (
                <i key={left} className="sa-grid-v" style={{ left: `${left}%` }} />
              ))}
              {scores.length > 1 && <i className="sa-dot-line" style={{ left: at(low), width: `calc(${at(high)} - ${at(low)})` }} />}
              {scores.map((source) => (
                <i key={source.key} className={`sa-dot sa-mark-${source.key}`} style={{ left: at(source.score) }} />
              ))}
            </div>
          </div>
        );
      })}
      <div className="sa-dot-row sa-dot-x">
        <b />
        <div>
          {SCALE.map((label, index) => (
            <em key={label} style={{ left: `${index * 25}%` }}>
              {label}
            </em>
          ))}
        </div>
      </div>
    </div>
  );
}

const Table = ({ head, rows }) => (
  <table>
    <thead>
      <tr>
        {head.map((cell) => (
          <th key={cell}>{cell}</th>
        ))}
      </tr>
    </thead>
    <tbody>
      {rows.map((row) => (
        <tr key={row[0]}>
          {row.map((cell, index) => (
            <td key={head[index]}>{cell}</td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);

// `frozen` ({ data, days, scope }): a page snapshot's copy, drawn from the saved chart data with the range and
// scope locked (see snapshots/capture.js).
export default function SeekingAlphaCharts({ demo, onSymbol, onOpenRatings, frozen = null }) {
  const [days, setDays] = useState(frozen?.days ?? CHART_RANGES[0]);
  const [scope, setScope] = useState(frozen?.scope ?? "all");
  const { loading, error, data } = useCharts({ demo, days, scope, frozen });
  const tip = useTip();
  const snapRef = useSnapshotChart("sa-charts", () => ({ frozen: { data, days, scope } }));
  const locked = Boolean(frozen);
  if (locked) onSymbol = onOpenRatings = undefined;

  if (error) return <p className="sa-error">{error}</p>;
  if (!data) return <p className="sa-empty">{loading ? "Loading…" : ""}</p>;
  if (!data.available) return <p className="subtle">Seeking Alpha charts need the Postgres database.</p>;

  const leanLegend = LEANS.map(([key, label]) => [`sa-mark sa-mark-${key}`, label]);
  const sampleNote = data.sample ? "Sample data" : null;
  const untagged = data.totals.emails - data.totals.tagged;
  const waiting = untagged ? `${plural(untagged, "email")} in this range ${untagged === 1 ? "is" : "are"} not tagged yet; the next brief tags them.` : null;
  const noneTagged = !data.totals.tagged;
  const outdated = data.ratings.filter((card) => card.outdated).length;
  const emptyTags = noneTagged
    ? data.totals.emails
      ? "No email in this range has been tagged yet. Tags are added when the Seeking Alpha brief task runs."
      : scope === "watch"
        ? "No email in this range names one of your stocks."
        : "No email in this range."
    : null;

  return (
    <div className="sa-charts" ref={snapRef}>
      <div className="sa-filters">
        {CHART_RANGES.map((range) => (
          <button key={range} className={days === range ? "sa-chip on" : "sa-chip"} disabled={locked} onClick={() => setDays(range)}>
            {range} days
          </button>
        ))}
        <span className="sa-filter-gap" />
        <button className={scope === "all" ? "sa-chip on" : "sa-chip"} disabled={locked} onClick={() => setScope("all")}>
          All tickers
        </button>
        <button className={scope === "watch" ? "sa-chip on" : "sa-chip"} disabled={locked} onClick={() => setScope("watch")} title="Only emails naming a stock in your Workspace">
          My Workspace <b>{data.watchlist}</b>
        </button>
        <span className="sa-last">
          {plural(data.totals.emails, "email")} · {data.totals.tagged} tagged
        </span>
      </div>

      <div className="sa-chart-grid">
        <ChartCard
          title="Analysis articles by stance, per day"
          sub="Count of analysis emails the AI brief tagged bullish, neutral or bearish · days in UTC"
          legend={leanLegend}
          empty={emptyTags ?? (data.totals.analysis - data.totals.untaggedAnalysis ? null : "No tagged analysis article in this range.")}
          note={sampleNote ?? (data.totals.untaggedAnalysis ? `${plural(data.totals.untaggedAnalysis, "analysis article")} not tagged yet and left out.` : null)}
          table={<Table head={["Day", "Bullish", "Neutral", "Bearish"]} rows={data.stance.filter((day) => day.bullish + day.neutral + day.bearish).map((day) => [shortDay(day.day), day.bullish, day.neutral, day.bearish])} />}
        >
          <StanceChart data={data} tip={tip} />
        </ChartCard>

        <ChartCard
          title="Emails per theme, per day"
          sub="Themes are the ones named in the briefs · a stronger cell = more emails on that theme that day"
          legend={HEAT_BINS.map(([, label], index) => [`sa-mark sa-heat-${index}`, label])}
          empty={emptyTags ?? (data.themes.length ? null : "No tagged email in this range carries a theme.")}
          note={sampleNote ?? waiting}
          table={<Table head={["Theme", "Emails", "Busiest day"]} rows={data.themes.map((theme) => [theme.name, theme.total, shortDay(data.days[theme.counts.indexOf(Math.max(...theme.counts))])])} />}
        >
          <ThemeHeat data={data} tip={tip} />
        </ChartCard>

        <ChartCard
          title={`Mentions by ticker, last ${data.mentionDays} days`}
          sub="Emails naming the ticker, split by the email's stance · click a row to open it in the Inbox"
          legend={[...leanLegend, ...(data.tickers.some((ticker) => ticker.untagged) ? [["sa-mark sa-mark-untagged", "Not tagged yet"]] : [])]}
          empty={data.tickers.length ? null : scope === "watch" ? "No email in the last 7 days names one of your stocks." : "No email in the last 7 days names a ticker."}
          note={sampleNote}
          table={<Table head={["Ticker", "Emails", "Bullish", "Neutral", "Bearish", "Not tagged"]} rows={data.tickers.map((ticker) => [ticker.symbol, ticker.total, ticker.bullish, ticker.neutral, ticker.bearish, ticker.untagged])} />}
        >
          <TickerBars data={data} tip={tip} onSymbol={onSymbol} />
        </ChartCard>

        <ChartCard
          title="Ratings by source"
          sub="1 = Strong Sell, 5 = Strong Buy · a long line means the sources disagree"
          legend={SOURCES.map(([key, label]) => [`sa-mark sa-mark-${key}`, label])}
          empty={data.ratings.length ? null : scope === "watch" ? "No ratings imported for your stocks yet." : "No ratings imported yet."}
          note={
            sampleNote ??
            (data.ratings.length ? (
              <>
                {`Imported ${shortDay(String(data.ratings[0].asOf).slice(0, 10))}${data.ratings.some((card) => card.stale) ? " · over a week old" : ""} · up to 12 stocks, yours first`}
                {outdated > 0 && (
                  <>
                    {` · ${plural(outdated, "stock")} with a rating that changed after the import `}
                    {onOpenRatings && (
                      <button className="text-button" onClick={onOpenRatings}>
                        Update ratings →
                      </button>
                    )}
                  </>
                )}
              </>
            ) : (
              <button className="text-button" onClick={onOpenRatings}>
                Import your portfolio ratings →
              </button>
            ))
          }
          table={
            <Table
              head={["Ticker", ...SOURCES.map(([, label]) => label), "Outdated"]}
              rows={data.ratings.map((card) => [
                card.symbol,
                ...card.sources.map((source) => (source.score !== null ? source.score.toFixed(2) : source.label ?? "–")),
                card.sources.filter((source) => source.outdated).map((source) => `${source.name} now ${source.outdated.to}`).join(", ") || "–"
              ])}
            />
          }
        >
          <RatingDots ratings={data.ratings} tip={tip} />
        </ChartCard>
      </div>
      {tip.node}
    </div>
  );
}
