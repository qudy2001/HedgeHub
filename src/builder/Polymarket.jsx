// Polymarket in Main: the "Polymarket odds" panel on a stock's page, and the pieces the Polymarket page shares
// with it. The server lists the open Polymarket bets about one stock (server/builder/polymarketBets.js) and
// shared/polymarketBets.js reads the price bets into odds by price level: the chance the stock closes above each
// price on a date, and the chance each price is touched before then. These are prices people are trading at, not
// a forecast by HedgeHub. Each Builder scan saves the odds of its moment, and the panel shows those when a saved
// scan is on screen.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { chanceAbove, optionChanceAbove, priceOutlook, samplePolymarketBets } from "../../shared/polymarketBets.js";
import { volFraction } from "../../shared/optionSummary.js";
import "./polymarket.css";

export const usd = (value, digits = 2) =>
  value == null ? "–" : `$${Number(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
// Whole dollars where the price is whole, cents otherwise: "$140", "$397.50".
export const level = (value) => usd(value, Number.isInteger(value) ? 0 : 2);
export const chance = (value) => {
  if (value == null) return "–";
  if (value > 0 && value < 0.01) return "<1%";
  if (value < 1 && value > 0.99) return ">99%";
  return `${Math.round(value * 100)}%`;
};
export const compactUsd = (value) =>
  value == null ? "–" : value >= 1e6 ? `$${(value / 1e6).toFixed(1)}M` : value >= 1e4 ? `$${Math.round(value / 1e3)}K` : value >= 1e3 ? `$${(value / 1e3).toFixed(1)}K` : `$${Math.round(value)}`;
export const dayLabel = (day, options = { month: "short", day: "numeric" }) =>
  day ? new Date(`${String(day).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { ...options, timeZone: "UTC" }) : "";
const PERIOD = { daily: "day", weekly: "week", monthly: "month" };
const signedPct = (value) => `${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(1)}%`;

// The open bets about one stock. In the demo they are built from a sample around the stock's price. A reload keeps
// what is on screen until the new answer arrives. `paused` loads nothing (a saved scan is on screen).
export function usePolymarketBets({ demo, symbol, spot = null, paused = false }) {
  const [state, setState] = useState({ loading: false, error: "", data: null });
  const [tick, setTick] = useState(0);
  const force = useRef(false);
  useEffect(() => {
    if (!symbol || paused) {
      setState({ loading: false, error: "", data: null });
      return undefined;
    }
    if (demo) {
      setState({ loading: false, error: "", data: samplePolymarketBets(symbol, spot) });
      return undefined;
    }
    let current = true;
    const refresh = force.current;
    force.current = false;
    setState((old) => ({ loading: true, error: "", data: old.data?.symbol === symbol ? old.data : null }));
    fetch(`/api/builder/polymarket/bets?symbol=${encodeURIComponent(symbol)}${refresh ? "&refresh=1" : ""}`, { credentials: "same-origin" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
        return body;
      })
      .then((data) => current && setState({ loading: false, error: "", data }))
      .catch((failure) => current && setState((old) => ({ loading: false, error: failure.message, data: old.data })));
    return () => {
      current = false;
    };
    // The demo's sample follows the stock's price; live odds do not depend on the page's own price.
  }, [demo, symbol, paused, tick, demo ? spot : null]);
  const reload = useCallback(() => {
    force.current = true;
    setTick((n) => n + 1);
  }, []);
  return { ...state, reload };
}

// The outlook for the price the page has: the server's own when it found a price, otherwise worked out again
// from the stock's last scan.
export function useOutlook(data, fallbackSpot) {
  return useMemo(() => {
    if (!data) return null;
    if (data.outlook?.spot || !(fallbackSpot > 0)) return data.outlook ?? priceOutlook(data.events, { spot: data.spot });
    return priceOutlook(data.events, { spot: fallbackSpot });
  }, [data, fallbackSpot]);
}

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => setWidth(Math.floor(element.clientWidth));
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return [ref, width];
}

const horizonName = (horizon) => `${dayLabel(horizon.resolvesOn)}${PERIOD[horizon.cadence] ? ` · ${PERIOD[horizon.cadence]}` : ""}`;
const daysUntil = (endDate, from) => Math.max((Date.parse(endDate) - from) / 86_400_000, 0);

// The part of a ladder worth drawing: from the last price the stock is all but sure to close above to the first it
// is all but sure to close below, always wide enough to hold today's price.
function drawnLadder(ladder, spot) {
  let first = 0,
    last = ladder.length - 1;
  while (first < last - 2 && ladder[first + 1].above >= 0.95 && !(spot != null && ladder[first + 1].strike >= spot)) first += 1;
  while (last > first + 2 && ladder[last - 1].above <= 0.05 && !(spot != null && ladder[last - 1].strike <= spot)) last -= 1;
  return ladder.slice(first, last + 1);
}

// The chance of closing above each price on one date: Polymarket's ladder as a line with a dot per market, the
// same chance from option prices as a second line, and today's price and the agent's target as dashed markers.
// `savedAt` is when saved odds were read (ms); null for live ones.
function CloseAboveChart({ horizon, spot, target, iv, symbol, savedAt = null }) {
  const [wrapRef, width] = useWidth();
  const [hover, setHover] = useState(null);
  const points = useMemo(() => drawnLadder(horizon.ladder, spot), [horizon, spot]);
  const days = daysUntil(horizon.endDate, savedAt ?? Date.now());
  const optionAt = (strike) => (iv > 0 && spot > 0 && days > 0 ? optionChanceAbove({ spot, strike, volatility: iv, days }) : null);
  const hasOptions = optionAt(points[0].strike) != null;

  const W = Math.max(width, 280),
    H = 232,
    pad = { top: 26, right: 24, bottom: 30, left: 40 };
  const lows = [points[0].strike, spot, target].filter((v) => v > 0),
    highs = [points.at(-1).strike, spot, target].filter((v) => v > 0);
  // A target far outside the quoted prices would squash the curve: it is then named under the chart instead.
  const span = points.at(-1).strike - points[0].strike;
  const targetShown = target > 0 && target >= points[0].strike - span * 0.25 && target <= points.at(-1).strike + span * 0.25;
  const min = Math.min(...lows.filter((v) => v !== target || targetShown)),
    max = Math.max(...highs.filter((v) => v !== target || targetShown));
  const x = (price) => pad.left + ((price - min) / (max - min || 1)) * (W - pad.left - pad.right);
  const y = (p) => pad.top + (1 - p) * (H - pad.top - pad.bottom);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.strike).toFixed(1)},${y(p.above).toFixed(1)}`).join("");
  const optionLine = hasOptions
    ? Array.from({ length: 49 }, (_, i) => min + ((max - min) * i) / 48)
        .map((price, i) => `${i ? "L" : "M"}${x(price).toFixed(1)},${y(optionAt(price)).toFixed(1)}`)
        .join("")
    : "";
  // Price labels under the axis: as many of the ladder's own prices as fit without touching.
  const every = Math.max(Math.ceil((points.length * 52) / (W - pad.left - pad.right)), 1);
  const markers = [
    spot > 0 ? { price: spot, text: `${savedAt ? "Then" : "Now"} ${usd(spot)}` } : null,
    targetShown ? { price: target, text: `Agent target ${usd(target, 0)}` } : null,
  ].filter(Boolean);
  // Two marker labels close together would overlap: the second drops to a lower line.
  if (markers.length === 2 && Math.abs(x(markers[0].price) - x(markers[1].price)) < 150) markers[1].drop = true;

  const onMove = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    let nearest = 0;
    points.forEach((p, i) => {
      if (Math.abs(x(p.strike) - px) < Math.abs(x(points[nearest].strike) - px)) nearest = i;
    });
    setHover(nearest);
  };
  const shown = hover == null ? null : points[hover];
  // Beside the crosshair, on the side with more room, so it covers neither the point nor the line through it.
  const tipRight = shown ? x(shown.strike) < W / 2 : false;

  return (
    <div className="pm-chart" ref={wrapRef}>
      <div className="pm-legend">
        <span>
          <i className="pm-key pm-key-1" />
          Polymarket
        </span>
        {hasOptions && (
          <span title="The chance a lognormal curve gives at one flat implied volatility. It ignores skew: a yardstick, not a second market.">
            <i className="pm-key pm-key-2" />
            Options, flat {Math.round(iv * 100)}% IV
          </span>
        )}
        {horizon.low != null && horizon.high != null && (
          <span>
            <i className="pm-key pm-key-band" />
            10%–90% range
          </span>
        )}
      </div>
      {width > 0 && (
        <svg
          width={W}
          height={H}
          role="img"
          aria-label={`Chance that ${symbol} closes above each price on ${dayLabel(horizon.resolvesOn)}, from Polymarket`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
            <g key={tick}>
              <line className="pm-grid" x1={pad.left} x2={W - pad.right} y1={y(tick)} y2={y(tick)} />
              <text className="pm-tick" x={pad.left - 6} y={y(tick) + 3.5} textAnchor="end">
                {tick * 100}%
              </text>
            </g>
          ))}
          {horizon.low != null && horizon.high != null && (
            <rect className="pm-band" x={x(Math.max(horizon.low, min))} width={Math.max(x(Math.min(horizon.high, max)) - x(Math.max(horizon.low, min)), 0)} y={pad.top} height={H - pad.top - pad.bottom} />
          )}
          {points.map((p, i) =>
            i % every === 0 ? (
              <text key={p.strike} className="pm-tick" x={x(p.strike)} y={H - 10} textAnchor="middle">
                {level(p.strike)}
              </text>
            ) : null,
          )}
          {markers.map((marker) => (
            <g key={marker.text}>
              <line className="pm-ref" x1={x(marker.price)} x2={x(marker.price)} y1={pad.top - (marker.drop ? 0 : 12)} y2={H - pad.bottom} />
              <text
                className="pm-ref-label"
                x={Math.min(Math.max(x(marker.price), pad.left + 4), W - pad.right - 4)}
                y={marker.drop ? pad.top + 11 : pad.top - 15}
                dx={x(marker.price) > W / 2 ? -5 : 5}
                textAnchor={x(marker.price) > W / 2 ? "end" : "start"}
              >
                {marker.text}
              </text>
            </g>
          ))}
          {optionLine && <path className="pm-line pm-line-2" d={optionLine} />}
          <path className="pm-line pm-line-1" d={line} />
          {shown && <line className="pm-cross" x1={x(shown.strike)} x2={x(shown.strike)} y1={pad.top} y2={H - pad.bottom} />}
          {points.map((p, i) => (
            <circle key={p.strike} className={`pm-dot${p.wide ? " wide" : ""}${hover === i ? " on" : ""}`} cx={x(p.strike)} cy={y(p.above)} r={hover === i ? 5 : 4} />
          ))}
        </svg>
      )}
      {shown && (
        <div className={`pm-tip${tipRight ? "" : " left"}`} style={{ left: x(shown.strike) }} role="status">
          <b>Closes above {level(shown.strike)}</b>
          <span>
            <i className="pm-key pm-key-1" />
            <strong>{chance(shown.above)}</strong> Polymarket
          </span>
          {shown.bid != null && shown.ask != null && (
            <em>
              Bid {chance(shown.bid)}, ask {chance(shown.ask)}
            </em>
          )}
          {hasOptions && (
            <span>
              <i className="pm-key pm-key-2" />
              <strong>{chance(optionAt(shown.strike))}</strong> options
            </span>
          )}
          {shown.wide && <em>Wide bid–ask: thinly traded</em>}
        </div>
      )}
      <details className="pm-table">
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th>Closes above</th>
              <th>Polymarket</th>
              <th>Bid – ask</th>
              {hasOptions && <th>Options</th>}
            </tr>
          </thead>
          <tbody>
            {horizon.ladder.map((p) => (
              <tr key={p.strike}>
                <td>{level(p.strike)}</td>
                <td>{chance(p.above)}</td>
                <td>{p.bid != null && p.ask != null ? `${chance(p.bid)} – ${chance(p.ask)}` : "–"}</td>
                {hasOptions && <td>{chance(optionAt(p.strike))}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {target > 0 && !targetShown && (
        <p className="pm-foot">The agent's target of {usd(target, 0)} is outside the prices this bet quotes.</p>
      )}
    </div>
  );
}

// The chance each price is touched before the period ends: prices above today's on top, below it underneath.
function TouchLadder({ touch, spot, savedAt = null }) {
  // The nearest levels each way, and any further one that still has a real chance.
  const keep = (levels) => levels.filter((entry, index) => index < 4 || entry.prob >= 0.03).slice(0, 6);
  const ups = keep(touch.up.filter((entry) => !(spot > 0) || entry.strike > spot)).reverse();
  const downs = keep(touch.down.filter((entry) => !(spot > 0) || entry.strike < spot));
  const row = (entry, arrow) => (
    <li key={`${arrow}${entry.strike}`} className={entry.wide ? "wide" : ""} title={`${arrow === "↑" ? "Trades at or above" : "Trades at or below"} ${level(entry.strike)} by ${dayLabel(touch.resolvesOn)}: ${chance(entry.prob)}${entry.bid != null && entry.ask != null ? ` (bid ${chance(entry.bid)}, ask ${chance(entry.ask)})` : ""}${entry.volume != null ? `. ${compactUsd(entry.volume)} traded in all, ${compactUsd(entry.volume24h)} in the last 24 hours` : ""}`}>
      <span>
        {arrow} {level(entry.strike)}
      </span>
      <div className="pm-bar">
        <i style={{ width: `${Math.max(entry.prob * 100, 0.5)}%` }} />
      </div>
      <b>{chance(entry.prob)}</b>
      <span className="pm-volume">{compactUsd(entry.volume)}</span>
    </li>
  );
  return (
    <div className="pm-touch">
      <h3>
        Chance to touch by {dayLabel(touch.resolvesOn)}
        <a href={touch.url} target="_blank" rel="noopener noreferrer" title={touch.title}>
          Polymarket ↗
        </a>
      </h3>
      <ul>
        <li className="pm-cols">
          <span>Price</span>
          <span />
          <span>Chance</span>
          <span title="Dollars traded on this price level since its bet opened">Volume</span>
        </li>
        {ups.map((entry) => row(entry, "↑"))}
        {spot > 0 && (
          <li className="pm-now">
            <span>
              {savedAt ? "Then" : "Now"} {usd(spot)}
            </span>
          </li>
        )}
        {downs.map((entry) => row(entry, "↓"))}
      </ul>
      <p className="pm-foot">
        {touch.evenLow != null || touch.evenHigh != null ? (
          <>
            Even odds to touch: {[touch.evenLow != null ? `${usd(touch.evenLow)} below` : null, touch.evenHigh != null ? `${usd(touch.evenHigh)} above` : null].filter(Boolean).join(" · ")}.{" "}
          </>
        ) : null}
        {touch.reachedLow != null || touch.reachedHigh != null
          ? `Already touched this ${PERIOD[touch.cadence] ?? "period"}: ${[touch.reachedLow != null ? `as low as ${level(touch.reachedLow)}` : null, touch.reachedHigh != null ? `as high as ${level(touch.reachedHigh)}` : null].filter(Boolean).join(", ")}.`
          : ""}
        {[...ups, ...downs].some((entry) => entry.wide) ? " Paler bars are thinly traded." : ""}
      </p>
    </div>
  );
}

function Tile({ label, value, note, tone = "" }) {
  return (
    <div className="pm-tile">
      <span>{label}</span>
      <b className={tone}>{value}</b>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

// What Polymarket's price bets say about one stock: the headline numbers for one date, the curve behind them and
// the chance of touching each price. `target` (the agent's price target) and `iv` are optional extras. `savedAt`
// (ms) is given for odds saved with a scan: the labels then speak of the price at that time.
export function PriceOutlook({ outlook, symbol, target = null, iv: rawIv = null, savedAt = null }) {
  const [picked, setPicked] = useState(null);
  const iv = volFraction(rawIv);
  const horizons = outlook?.horizons ?? [];
  const horizon = horizons.find((entry) => entry.key === picked) ?? horizons.find((entry) => entry.key === outlook?.pick) ?? horizons[0] ?? null;
  const spot = outlook?.spot ?? null;
  const touches = outlook?.touch ?? [];
  // The touch bets that end with the chosen date, else the longest running ones.
  const touch = touches.find((entry) => horizon && entry.resolvesOn === horizon.resolvesOn) ?? touches.at(-1) ?? null;
  if (!horizon && !touch && !outlook?.today) return null;

  const top = horizon?.ladder.at(-1),
    bottom = horizon?.ladder[0];
  const median = !horizon
    ? null
    : horizon.median != null
      ? usd(horizon.median)
      : top.above > 0.5
        ? `Above ${level(top.strike)}`
        : bottom.above < 0.5
          ? `Below ${level(bottom.strike)}`
          : "–";
  const targetChance = horizon && target > 0 ? chanceAbove(horizon.ladder, target) : null;
  return (
    <div className="pm-outlook">
      {horizons.length > 1 && (
        <div className="pm-horizons" role="tablist" aria-label="Date the close is bet on">
          <span>Close on</span>
          {horizons.map((entry) => (
            <button key={entry.key} role="tab" aria-selected={entry === horizon} className={entry === horizon ? "active" : ""} onClick={() => setPicked(entry.key)}>
              {horizonName(entry)}
            </button>
          ))}
        </div>
      )}
      <div className="pm-tiles">
        {horizon && (
          <>
            <Tile
              label={`Median close · ${dayLabel(horizon.resolvesOn)}`}
              value={median}
              note={horizon.median != null && spot ? `${signedPct(horizon.median / spot - 1)} versus ${usd(spot)} ${savedAt ? "then" : "now"}` : "Even odds of closing above or below"}
            />
            <Tile
              label="10%–90% range"
              value={horizon.low != null && horizon.high != null ? `${usd(horizon.low, 0)} – ${usd(horizon.high, 0)}` : "–"}
              note={horizon.low != null && horizon.high != null ? "4 in 5 odds of closing inside it" : "The quoted prices do not reach both ends"}
            />
            {spot ? (
              <Tile label={savedAt ? "Closes above the price then" : "Closes above today's price"} value={chance(horizon.aboveSpot)} note={horizon.aboveSpot == null ? `${savedAt ? "That" : "Today's"} price is outside the quoted prices` : `Above ${usd(spot)} on ${dayLabel(horizon.resolvesOn)}`} />
            ) : null}
            {target > 0 ? (
              <Tile
                label={`Closes above the agent's target`}
                value={targetChance != null ? chance(targetChance) : target > top.strike ? `Under ${chance(top.above)}` : `Over ${chance(bottom.above)}`}
                note={`${usd(target, 0)} by ${dayLabel(horizon.resolvesOn)}`}
              />
            ) : null}
          </>
        )}
        {outlook.today ? <Tile label={`Up day · ${dayLabel(outlook.today.resolvesOn)}`} value={chance(outlook.today.up)} note={`${chance(1 - outlook.today.up)} down${outlook.today.wide ? " · thinly traded" : ""}`} /> : null}
      </div>
      <div className={`pm-body${horizon && touch ? "" : " single"}`}>
        {horizon && (
          <div className="pm-curve">
            <h3>
              Chance of closing above each price on {dayLabel(horizon.resolvesOn)}
              <a href={horizon.url} target="_blank" rel="noopener noreferrer" title={horizon.title}>
                Polymarket ↗
              </a>
            </h3>
            <CloseAboveChart horizon={horizon} spot={spot} target={target} iv={iv} symbol={symbol} savedAt={savedAt} />
          </div>
        )}
        {touch && <TouchLadder touch={touch} spot={spot} savedAt={savedAt} />}
      </div>
    </div>
  );
}

// The Polymarket odds panel on a stock's page. `saved` holds the odds kept with the saved scan on screen (null for a
// scan from before odds were saved); left out, the panel loads the live ones.
export default function PolymarketPanel({ demo, symbol, spot = null, target = null, iv = null, saved = undefined, onViewAll }) {
  const isSaved = saved !== undefined;
  const live = usePolymarketBets({ demo, symbol, spot, paused: isSaved });
  const { loading, error, data } = isSaved ? { loading: false, error: "", data: saved } : live;
  const outlook = useOutlook(data, spot);
  const savedAt = isSaved ? Date.parse(data?.asOf ?? "") || null : null;
  if (!symbol) return null;
  if (isSaved && !data) return <p className="subtle">Polymarket odds were not saved with this scan.</p>;
  if (!data) return <p className="subtle">{error ? `Polymarket bets could not be loaded: ${error}` : loading ? "Loading Polymarket odds…" : ""}</p>;
  const total = data.counts.events;
  const hasPrice = outlook.horizons.length > 0 || outlook.touch.length > 0 || outlook.today;
  return (
    <div className={`pm-panel${loading ? " is-loading" : ""}`}>
      {hasPrice ? (
        <PriceOutlook outlook={outlook} symbol={symbol} target={target} iv={iv} savedAt={savedAt} />
      ) : (
        <p className="subtle">
          {`Polymarket ${isSaved ? "had" : "has"} no open bets ${total ? `on the ${symbol} share price` : `filed under ${symbol}`} ${isSaved ? "when this was saved" : "right now"}.`}
        </p>
      )}
      <p className="pm-source">
        <span>
          {savedAt
            ? `Odds as they stood on ${new Date(savedAt).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. `
            : ""}
          Prices people {isSaved ? "were" : "are"} trading at on Polymarket (middle of bid and ask), not a forecast by HedgeHub. Thinly traded prices read a little high.
          {error ? ` Last reload failed: ${error}.` : ""}
          {data.stale ? " Polymarket could not be reached: these are the last odds loaded." : ""}
        </span>
        {total > 0 && (
          <button className="text-button" onClick={() => onViewAll?.(symbol)}>
            {isSaved ? `View the live ${symbol} bets →` : `View all ${total} ${symbol} ${total === 1 ? "bet" : "bets"} →`}
          </button>
        )}
      </p>
    </div>
  );
}
