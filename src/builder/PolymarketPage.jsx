// The Polymarket page behind the "Polymarket" link in Main: every open Polymarket bet about one stock. The price
// outlook from the stock's panel is on top; under it each event with its markets, with filters by kind of bet.
// Which events count as about the stock is decided on the server (server/builder/polymarketBets.js).
import { useEffect, useMemo, useState } from "react";
import { BET_CATEGORIES, BET_KIND_LABEL, cleanBetSymbol } from "../../shared/polymarketBets.js";
import { PriceOutlook, chance, compactUsd, dayLabel, useOutlook, usePolymarketBets } from "./Polymarket.jsx";

const COLLAPSED_ROWS = 6;
const SORTS = [
  ["grouped", "Price bets first"],
  ["traded", "Most traded today"],
  ["volume", "Most traded overall"],
  ["ends", "Decided soonest"],
  ["liquidity", "Deepest order book"],
];
const SORTERS = {
  // The order the server sends: price bets, then earnings, then the rest, each by what traded today.
  grouped: () => 0,
  traded: (a, b) => b.volume24h - a.volume24h || b.volume - a.volume,
  volume: (a, b) => b.volume - a.volume,
  ends: (a, b) => String(a.endDate).localeCompare(String(b.endDate)),
  liquidity: (a, b) => b.liquidity - a.liquidity,
};
const points = (value) => (value == null || Math.abs(value) < 0.0005 ? "" : `${value > 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(1)}`);
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "");

// The rows to show before "Show all": a ladder keeps the prices whose odds are least settled, in ladder order;
// anything else keeps its first rows.
function shortList(event) {
  const open = event.markets.filter((market) => !market.closed);
  if (open.length <= COLLAPSED_ROWS) return open;
  if (!["hit", "close-above", "range"].includes(event.kind)) return open.slice(0, COLLAPSED_ROWS);
  const keep = new Set([...open].sort((a, b) => Math.abs(a.prob - 0.5) - Math.abs(b.prob - 0.5)).slice(0, COLLAPSED_ROWS));
  return open.filter((market) => keep.has(market));
}

function EventCard({ event }) {
  const [all, setAll] = useState(false);
  const open = event.markets.filter((market) => !market.closed);
  const resolved = event.markets.length - open.length;
  const rows = all ? event.markets : shortList(event);
  const single = open.length === 1 && !open[0].label;
  return (
    <article className="pm-event">
      <header>
        <h3>
          {event.url ? (
            <a href={event.url} target="_blank" rel="noopener noreferrer">
              {event.title} ↗
            </a>
          ) : (
            event.title
          )}
        </h3>
        <p>
          {BET_KIND_LABEL[event.kind] ? <span className="pm-kind">{BET_KIND_LABEL[event.kind]}</span> : null}
          <span>Decided {dayLabel(event.resolvesOn, { month: "short", day: "numeric", year: "numeric" })}</span>
          <span>{compactUsd(event.volume24h)} traded today</span>
          <span>{compactUsd(event.volume)} in all</span>
          <span>{compactUsd(event.liquidity)} on the book</span>
        </p>
      </header>
      <table className="pm-markets">
        <thead>
          <tr>
            <th>{single ? "Bet" : "Outcome"}</th>
            <th>Chance</th>
            <th>Bid – ask</th>
            <th title="Change in the chance over the last day, in percentage points">1 day</th>
            <th>Traded</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((market) => (
            <tr key={market.id} className={market.closed ? "done" : ""}>
              <td title={market.question}>{market.label ?? (single ? market.outcome : market.question)}</td>
              <td>
                {market.closed ? (
                  <span className="pm-resolved">Resolved {market.resolved === "yes" ? market.outcome : market.resolved === "no" ? "No" : ""}</span>
                ) : (
                  <span className="pm-chance">
                    <span className="pm-bar">
                      <i style={{ width: `${Math.max(market.prob * 100, 0.5)}%` }} />
                    </span>
                    <b>{chance(market.prob)}</b>
                  </span>
                )}
              </td>
              <td className={market.spread > 0.1 ? "wide" : ""} title={market.spread > 0.1 ? "Wide bid–ask: thinly traded, so the chance is rough" : undefined}>
                {market.closed || market.bid == null || market.ask == null ? "–" : `${chance(market.bid)} – ${chance(market.ask)}`}
              </td>
              <td className={market.change1d > 0 ? "positive" : market.change1d < 0 ? "negative" : ""}>{market.closed ? "" : points(market.change1d)}</td>
              <td>{compactUsd(market.volume)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(open.length > COLLAPSED_ROWS || resolved > 0) && (
        <button className="text-button pm-more" onClick={() => setAll((value) => !value)}>
          {all
            ? "Show fewer"
            : `Show all ${open.length} ${open.length === 1 ? "market" : "markets"}${resolved ? ` and ${resolved} resolved` : ""}`}
        </button>
      )}
    </article>
  );
}

export default function PolymarketPage({ demo, symbol, spot = null, target = null, iv = null, onSymbol }) {
  const [draft, setDraft] = useState(symbol);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("grouped");
  useEffect(() => setDraft(symbol), [symbol]);
  useEffect(() => setFilter("all"), [symbol]);
  const { loading, error, data, reload } = usePolymarketBets({ demo, symbol, spot });
  const outlook = useOutlook(data, spot);
  const events = data?.events ?? [];
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return events
      .filter((event) => (filter === "intraday" ? event.kind === "intraday" : event.kind !== "intraday" && (filter === "all" || event.category === filter)))
      .filter((event) => !words || event.title.toLowerCase().includes(words) || event.markets.some((market) => market.question.toLowerCase().includes(words)))
      .sort(SORTERS[sort]);
  }, [events, filter, search, sort]);
  const counts = data?.counts;
  const chips = [
    ["all", "All", counts?.events ?? 0],
    ...BET_CATEGORIES.map(([id, label]) => [id, label, counts?.byCategory[id] ?? 0]),
    ["intraday", "Intraday", counts?.intraday ?? 0],
  ].filter(([id, , count]) => id === "all" || count > 0);

  return (
    <div className="pm-page">
      <div className="pm-head">
        <div>
          <span className="eyebrow">PREDICTION MARKETS</span>
          <h2>
            Polymarket bets{symbol ? ` · ${symbol}` : ""}
            {data?.sample && <span className="pm-sample">Sample data</span>}
          </h2>
          <p className="subtle">
            {symbol
              ? `Every open Polymarket bet filed under ${symbol}${data?.company?.name ? `, and the ones about ${data.company.name}` : ""}. Odds are prices people are trading at, not a forecast.`
              : "Every open Polymarket bet about one stock. Pick a stock in the sidebar, or enter a ticker."}
          </p>
        </div>
        <form
          className="pm-lookup"
          onSubmit={(e) => {
            e.preventDefault();
            const ticker = cleanBetSymbol(draft);
            if (ticker) onSymbol?.(ticker);
          }}
        >
          <label>
            Ticker
            <input value={draft} onChange={(e) => setDraft(e.target.value.toUpperCase())} placeholder="NVDA" maxLength={10} aria-label="Ticker to look up" />
          </label>
          <button type="submit" disabled={!cleanBetSymbol(draft) || cleanBetSymbol(draft) === symbol}>
            Look up
          </button>
          {!demo && symbol && (
            <button type="button" onClick={reload} disabled={loading} title="Odds are kept for a minute; this loads them again now">
              {loading ? "Loading…" : "Reload"}
            </button>
          )}
        </form>
      </div>
      {error && <p className="pm-error">Polymarket bets could not be loaded: {error}</p>}
      {(data?.notes ?? []).map((note) => (
        <p key={note} className="pm-notice">
          {note}
        </p>
      ))}
      {!data && loading && <div className="studio-loading">Loading Polymarket bets…</div>}
      {data && (
        <div className={loading ? "is-loading" : ""}>
          <div className="pm-summary">
            <div>
              <span>Open bets</span>
              <b>{counts.events}</b>
            </div>
            <div>
              <span>Markets</span>
              <b>{counts.markets}</b>
            </div>
            <div>
              <span>Traded today</span>
              <b>{compactUsd(counts.volume24h)}</b>
            </div>
            <div>
              <span>On the order books</span>
              <b>{compactUsd(counts.liquidity)}</b>
            </div>
            <div>
              <span>Odds as of</span>
              <b>{clock(data.asOf)}</b>
            </div>
          </div>
          {(outlook.horizons.length > 0 || outlook.touch.length > 0 || outlook.today) && (
            <section className="panel pm-outlook-panel">
              <header className="panel-head">
                <h2>What the price bets say</h2>
              </header>
              <PriceOutlook outlook={outlook} symbol={symbol} target={target} iv={iv} />
            </section>
          )}
          {counts.events + counts.intraday > 0 && (
            <div className="pm-filters">
              <div className="pm-chips" role="tablist" aria-label="Kind of bet">
                {chips.map(([id, label, count]) => (
                  <button key={id} role="tab" aria-selected={filter === id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>
                    {label} <span>{count}</span>
                  </button>
                ))}
              </div>
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search bets" aria-label="Search bets" />
              <label>
                Order
                <select value={sort} onChange={(e) => setSort(e.target.value)}>
                  {SORTS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <div className="pm-events">
            {shown.map((event) => (
              <EventCard key={event.id} event={event} />
            ))}
          </div>
          {events.length > 0 && !shown.length && <p className="subtle">No bet matches these filters.</p>}
        </div>
      )}
    </div>
  );
}
