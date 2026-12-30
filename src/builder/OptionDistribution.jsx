import useStockVolumeProfile from "./useStockVolumeProfile.js";
import { STOCK_INTERVAL_LABELS } from "../../shared/stockVolumeProfile.js";
import { useMemo, useRef, useState } from "react";
import { useSnapshotChart } from "./snapshots/capture.js";
import { distribution } from "../../shared/optionDistribution.js";
const compact = (n) =>
  new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
const full = (n) => new Intl.NumberFormat("en-US").format(n);
const UNUSUAL_COLOR = "#a855f7";
// Capital flow lanes: direction is shown by position (above or below the lane's zero line) as well as hue.
const INFLOW_COLOR = "#2a78d6",
  OUTFLOW_COLOR = "#eb6834",
  LANE_HEIGHT = 56,
  LANE_AMPLITUDE = 16;
const usd = (n) =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}$${compact(Math.abs(n))}`;
const LAST_SIDE_LABELS = { ask: "Near ask", bid: "Near bid", mid: "Mid" };
const signed = (n) =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${compact(Math.abs(n))}`;
const dateLabel = (date, group) =>
  group === "month"
    ? new Date(date + "-01T00:00:00Z").toLocaleDateString("en-GB", {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : `${group === "week" ? "Week of " : ""}${new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" })}`;
// The scale only grows under one key, and starts again from this chart's own when the key changes or is cleared.
function heldMax(ref, key, own) {
  if (!key) {
    ref.current = { key: null, max: 0 };
    return own;
  }
  if (ref.current.key !== key) ref.current = { key, max: 0 };
  ref.current.max = Math.max(ref.current.max, own);
  return ref.current.max;
}
export default function OptionDistribution({
  data,
  metric,
  loading,
  error,
  days,
  onDays,
  // The chain on screen is being replaced by a newer one (busy), or could not be (error). onRefresh: null when saved.
  update = null,
  onRefresh = null,
  stockSymbol,
  stockBars,
  demo,
  stockSettings = { visible: true, interval: "60min", days: 30, preset: "30" },
  onStockSettings = () => {},
  savedStock = null,
  // While stepping through saved scans: a key (symbol and horizon) under which the chart keeps the largest scale it
  // has drawn, so bars grow and shrink between scans instead of the axis rescaling. null draws each scan on its own.
  holdScale = null,
  // A page snapshot's copy (see snapshots/capture.js): the computed bars and stock layer as they were shown, with
  // every control locked. { model, axis, grouping, stockSettings, stockResult, data } with data minus the chain.
  frozen = null,
}) {
  const [axis, setAxis] = useState(frozen?.axis ?? "strike"),
    [grouping, setGrouping] = useState(frozen?.grouping ?? "auto"),
    [hover, setHover] = useState(null);
  const locked = Boolean(frozen);
  if (frozen) {
    data = frozen.data;
    stockSettings = frozen.stockSettings ?? stockSettings;
  }
  const model = useMemo(
    () =>
      frozen?.model ??
      distribution(data?.contracts ?? [], metric, {
        asOf: data?.asOf?.slice(0, 10),
        grouping,
        axis,
      }),
    [frozen, data, metric, grouping, axis],
  );
  const [customDays, setCustomDays] = useState(String(stockSettings.days)),
    [stockRefresh, setStockRefresh] = useState(0);
  const stockVisible =
    metric === "volume" && stockSettings.visible && axis === "strike";
  const stock = useStockVolumeProfile({
    active: !locked && stockVisible && !loading && !error,
    symbol: stockSymbol,
    buckets: model.bars,
    interval: stockSettings.interval,
    days: stockSettings.days,
    demo,
    dailyBars: stockBars,
    refresh: stockRefresh,
    saved: savedStock,
  });
  const stockResult = locked ? (frozen.stockResult ?? null) : stock.result,
    stockMax = Math.max(1, ...(stockResult?.bins ?? []).map((b) => b.volume));
  const stockChange = (patch) =>
    onStockSettings({ ...stockSettings, ...patch });
  // One small chart per measure under the main plot, on the same price columns: dollars of net flow cannot
  // share the contract or share scales.
  const flow =
      stockVisible && stockSettings.flow !== false && stockResult?.flow?.bins
        ? stockResult.flow
        : null,
    flowSession = flow?.session ?? null,
    lanes = flow
      ? [
          {
            key: "net",
            title: `Net capital flow · all order sizes · ${full(flow.days)} session${flow.days === 1 ? "" : "s"}, each placed at its closing price`,
            value: (b) => b.net,
          },
          ...(flow.large.days
            ? [
                {
                  key: "large",
                  title: `Large orders, bought minus sold · ${full(flow.large.days)} saved session${flow.large.days === 1 ? "" : "s"} (${flow.large.firstDay === flow.large.lastDay ? dateLabel(flow.large.lastDay, "day") : `${dateLabel(flow.large.firstDay, "day")} → ${dateLabel(flow.large.lastDay, "day")}`})`,
                  value: (b) => b.largeNet,
                },
              ]
            : []),
        ]
          // A measure whose sessions all closed outside the price ranges has nothing to draw.
          .filter((lane) => flow.bins.some((b) => lane.value(b) !== 0))
          .map((lane, i) => ({
            ...lane,
            zero: 254 + i * LANE_HEIGHT + 34,
            max: Math.max(...flow.bins.map((b) => Math.abs(lane.value(b)))),
          }))
      : [];
  const held = useRef({ key: null, max: 0 });
  const selected = model.bars.find((b) => b.key === hover),
    // On the OI chart the unusual volume is drawn against the same contract
    // scale and can be taller than the OI bar it sits in.
    ownMax = Math.max(
      1,
      ...model.bars.flatMap((b) => [
        b.call,
        b.put,
        ...(metric === "openInterest" ? [b.unusualCall, b.unusualPut] : []),
      ]),
    ),
    max = heldMax(held, holdScale && !locked ? `${holdScale}|${metric}|${axis}|${grouping}` : null, ownMax),
    width = 720,
    left = 52,
    right = stockVisible && stockResult ? 62 : 12,
    zero = 116,
    amplitude = 78,
    step = (width - left - right) / Math.max(1, model.bars.length),
    barWidth = Math.max(1, step * 0.65),
    unusualWidth =
      metric === "openInterest" ? Math.max(1, barWidth * 0.5) : barWidth,
    rule = model.unusualRule,
    // Set only on a saved session that has a later session saved after it.
    nextDay = data?.nextSession?.day
      ? dateLabel(data.nextSession.day, "day")
      : null;
  const title = metric === "openInterest" ? "open interest" : "session volume";
  const snapRef = useSnapshotChart("option-distribution", () => {
    const { contracts, ...rest } = data ?? {};
    return {
      metric,
      days,
      frozen: { model, axis, grouping, stockSettings, stockResult, data: data ? rest : null },
    };
  });
  return (
    <div className="option-distribution" ref={snapRef}>
      <div className="distribution-controls">
        <label>
          View
          <select
            aria-label={`${title} view`}
            disabled={locked}
            value={axis}
            onChange={(e) => {
              setAxis(e.target.value);
              setHover(null);
            }}
          >
            <option value="strike">Strike price</option>
            <option value="expiry">Expiry dates</option>
          </select>
        </label>
        <label>
          Dates
          <select
            aria-label={`${title} date grouping`}
            disabled={locked}
            value={grouping}
            onChange={(e) => {
              setGrouping(e.target.value);
              setHover(null);
            }}
          >
            {["auto", "day", "week", "month"].map((v) => (
              <option key={v} value={v}>
                {v === "auto"
                  ? `Auto (${model.grouping}s)`
                  : v === "day"
                    ? "Exact dates"
                    : v === "week"
                      ? "Weeks"
                      : "Months"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Horizon
          <select
            aria-label={`${title} horizon`}
            disabled={locked}
            value={days}
            onChange={(e) => onDays(Number(e.target.value))}
          >
            <option value={365}>1 year</option>
            <option value={730}>2 years</option>
          </select>
        </label>
        {!locked && onRefresh && data && (
          <button
            type="button"
            disabled={loading || update?.busy}
            title="Load the option chain again now. It is prepared about once an hour."
            onClick={onRefresh}
          >
            {update?.busy ? "Updating…" : "Refresh chain"}
          </button>
        )}
        <span className="distribution-legend">
          <i />
          Calls <i />
          Puts <i className="unusual-key" />
          Unusual volume
        </span>
      </div>
      {metric === "volume" && (
        <div className="stock-volume-controls">
          <label className="stock-volume-toggle">
            <input
              type="checkbox"
              checked={stockSettings.visible}
              disabled={locked}
              onChange={(e) => stockChange({ visible: e.target.checked })}
            />
            Stock volume layer
          </label>
          {stockSettings.visible && (
            <>
              <label>
                Bars
                <select
                  aria-label="Stock volume bar interval"
            disabled={locked}
                  value={stockSettings.interval}
                  onChange={(e) => stockChange({ interval: e.target.value })}
                >
                  {Object.entries(STOCK_INTERVAL_LABELS).map(
                    ([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Lookback
                <select
                  aria-label="Stock volume lookback"
            disabled={locked}
                  value={stockSettings.preset ?? String(stockSettings.days)}
                  onChange={(e) => {
                    const preset = e.target.value;
                    if (preset === "custom") setCustomDays(String(stockSettings.days));
                    stockChange({
                      preset,
                      ...(preset !== "custom" ? { days: Number(preset) } : {}),
                    });
                  }}
                >
                  {[
                    ["1", "1 day"],
                    ["7", "1 week"],
                    ["30", "1 month"],
                    ["180", "6 months"],
                    ["365", "1 year"],
                    ["custom", "Custom days"],
                  ].map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {stockSettings.preset === "custom" && (
                <>
                  <input
                    aria-label="Custom stock history days"
            disabled={locked}
                    type="number"
                    min="1"
                    max="365"
                    value={customDays}
                    onChange={(e) => setCustomDays(e.target.value)}
                  />
                  <button
                    disabled={
                      locked ||
                      !Number.isInteger(Number(customDays)) ||
                      Number(customDays) < 1 ||
                      Number(customDays) > 365
                    }
                    onClick={() => stockChange({ days: Number(customDays) })}
                  >
                    Apply
                  </button>
                </>
              )}
              <button
                disabled={locked || stock.loading || axis !== "strike" || Boolean(savedStock)}
                title={savedStock ? "Saved snapshot: go back to live to refresh" : undefined}
                onClick={() => setStockRefresh((v) => v + 1)}
              >
                Refresh
              </button>
              <span className="stock-volume-key">
                ● Stock shares · right scale
              </span>
              <label>
                <input
                  type="checkbox"
                  checked={stockSettings.flow !== false}
                  disabled={locked}
                  onChange={(e) => stockChange({ flow: e.target.checked })}
                />
                Capital flow
              </label>
              {flow && (
                <span className="capital-flow-key">
                  <i style={{ background: INFLOW_COLOR }} />
                  Net inflow
                  <i style={{ background: OUTFLOW_COLOR }} />
                  Net outflow
                </span>
              )}
              {axis !== "strike" && (
                <p className="subtle">
                  Stock volume has no expiry date. Switch to Strike price to
                  display this layer.
                </p>
              )}
            </>
          )}
        </div>
      )}
      {!locked && !loading && update?.error && (
        <p className="subtle" role="status">
          Not updated: {update.error}. Showing the chain from {data?.asOf?.slice(0, 16).replace("T", " ")} UTC.
        </p>
      )}
      {!locked && stockVisible && stock.loading && (
        <div className="stock-volume-status" role="status">
          <span>
            {stock.waiting
              ? "Waiting for Tiger’s rate limit…"
              : stock.processing
                ? "Grouping cached bars by price…"
                : `Loading stock history · ${stock.processed ?? 0}/${stock.total ?? "…"} windows · ${stock.cacheHits ?? 0} cached`}
          </span>
          <progress max="100" value={stock.progress ?? 0} />
          <button onClick={() => stockChange({ visible: false })}>
            Cancel
          </button>
        </div>
      )}
      {!locked && stockVisible && stock.error && (
        <p className="negative" role="alert">
          Stock layer: {stock.error}
        </p>
      )}
      {loading ? (
        <div className="distribution-empty" role="status">
          Loading expiry coverage… Full-chain requests may take a minute.
        </div>
      ) : error ? (
        <div className="distribution-empty">{error}</div>
      ) : !model.bars.length ? (
        <div className="distribution-empty">
          {data
            ? "No reported " + title + " available."
            : "Select a scanned stock to load its option chain."}
        </div>
      ) : (
        <>
          <div className="distribution-summary">
            {[
              ["≤30 days", model.near],
              ["31–90 days", model.mid],
              [">90 days", model.far],
            ].map(([label, value]) => (
              <span key={label}>
                {label}
                <b>
                  {model.total
                    ? `${Math.round((value / model.total) * 100)}%`
                    : "—"}
                </b>
              </span>
            ))}
            <span>
              Total<b>{compact(model.total)}</b>
            </span>
            {model.concentration && (
              <span
                title={`How crowded ${title.toLowerCase()} is across strikes, calls and puts together. 0 = spread evenly over every strike with a value, 100 = all at one strike. Entropy ${model.concentration.entropy.toFixed(2)} bits; Gini impurity ${model.concentration.gini.toFixed(3)}.`}
              >
                Concentration
                <b>
                  {model.concentration.score} / 100 · like{" "}
                  {model.concentration.effectiveCount < 10
                    ? model.concentration.effectiveCount.toFixed(1)
                    : Math.round(model.concentration.effectiveCount)}{" "}
                  equal strikes of {full(model.concentration.count)}
                </b>
              </span>
            )}
            {model.concentration && model.concentration.count > 1 && (
              <span>
                Top {model.concentration.top.length} strikes
                <b>
                  {model.concentration.top.map((t) => `$${t.key}`).join(", ")} ·{" "}
                  {Math.round(model.concentration.topShare * 100)}%
                </b>
              </span>
            )}
            <span>
              Unusual volume
              <b>
                {model.unusualCount
                  ? `${compact(model.unusualTotal)} · ${full(model.unusualCount)} contract${model.unusualCount === 1 ? "" : "s"}`
                  : "None"}
              </b>
            </span>
            {nextDay && model.unusualChecked > 0 && (
              <span>
                OI higher on {nextDay}
                <b>
                  {full(model.unusualRose)} of {full(model.unusualChecked)}
                </b>
              </span>
            )}
            {flow && (
              <span>
                Net capital flow · {full(flow.days)} sessions
                <b>{usd(flow.totalNet)}</b>
              </span>
            )}
            {flowSession && (
              <span>
                Large orders ·{" "}
                {flowSession.day
                  ? `${dateLabel(flowSession.day, "day")}${flowSession.final ? "" : ", session open"}`
                  : "latest session"}
                <b>
                  bought ${compact(flowSession.largeIn)} · sold $
                  {compact(flowSession.largeOut)} · net{" "}
                  {usd(flowSession.largeIn - flowSession.largeOut)}
                </b>
              </span>
            )}
          </div>
          <div
            className="distribution-chart"
            onMouseLeave={() => setHover(null)}
          >
            <svg
              viewBox={`0 0 720 ${254 + lanes.length * LANE_HEIGHT}`}
              role="group"
              aria-label={`${title} by ${axis}. Calls above baseline, puts below. Hover, focus or tap bars for expiry details.`}
            >
              {lanes.map((lane) => (
                <g key={lane.key} aria-hidden="true">
                  <text
                    x={left}
                    y={lane.zero - LANE_AMPLITUDE - 7}
                    className="distribution-tick capital-flow-title"
                  >
                    {lane.title}
                  </text>
                  <line
                    x1={left}
                    x2={width - right}
                    y1={lane.zero}
                    y2={lane.zero}
                    className="distribution-baseline"
                  />
                  {[1, -1].map((sign) => (
                    <text
                      key={sign}
                      x={left - 6}
                      y={lane.zero - sign * LANE_AMPLITUDE + 4}
                      textAnchor="end"
                      className="distribution-tick"
                    >
                      {usd(sign * lane.max)}
                    </text>
                  ))}
                </g>
              ))}
              {[0, 0.5, 1].flatMap((f) =>
                [-1, 1].map((sign) => (
                  <g key={`${f}:${sign}`}>
                    <line
                      x1={left}
                      x2={width - right}
                      y1={zero + sign * f * amplitude}
                      y2={zero + sign * f * amplitude}
                      className={
                        f ? "distribution-gridline" : "distribution-baseline"
                      }
                    />
                    {(f || sign === 1) && (
                      <text
                        x={left - 6}
                        y={zero + sign * f * amplitude + 4}
                        textAnchor="end"
                        className="distribution-tick"
                      >
                        {compact(f * max)}
                      </text>
                    )}
                  </g>
                )),
              )}
              {stockVisible && stockResult && (
                <g className="stock-volume-axis" aria-hidden="true">
                  <text x={width - right + 7} y="22">
                    Shares
                  </text>
                  {[0, 0.5, 1].map((f) => (
                    <text
                      key={f}
                      x={width - right + 7}
                      y={zero - f * amplitude + 4}
                    >
                      {compact(stockMax * f)}
                    </text>
                  ))}
                </g>
              )}
              {model.bars.map((b, i) => {
                const x = left + step * (i + 0.5),
                  label =
                    axis === "strike"
                      ? b.label
                      : dateLabel(b.key, model.grouping);
                return (
                  <g
                    key={b.key}
                    tabIndex={0}
                    role="button"
                    aria-label={`${label}: calls ${full(b.call)}, puts ${full(b.put)}${b.unusualCall + b.unusualPut > 0 ? `, unusual volume calls ${full(b.unusualCall)}, puts ${full(b.unusualPut)}` : ""}${flow?.bins[i] ? `, net capital flow ${usd(flow.bins[i].net)}` : ""}. Show expiry details.`}
                    onMouseEnter={() => setHover(b.key)}
                    onFocus={() => setHover(b.key)}
                    onBlur={() => setHover(null)}
                    onClick={() => setHover(b.key)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setHover(null);
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setHover(b.key);
                      }
                    }}
                  >
                    <rect
                      x={left + i * step}
                      y="26"
                      width={step}
                      height="182"
                      fill={hover === b.key ? "var(--s-tint)" : "transparent"}
                    />
                    {lanes.map((lane) => {
                      const value = flow.bins[i] ? lane.value(flow.bins[i]) : 0,
                        height = value
                          ? Math.max(
                              1,
                              (Math.abs(value) / lane.max) * LANE_AMPLITUDE,
                            )
                          : 0;
                      return (
                        <g key={lane.key}>
                          <rect
                            x={left + i * step}
                            y={lane.zero - LANE_AMPLITUDE - 3}
                            width={step}
                            height={LANE_AMPLITUDE * 2 + 6}
                            fill={
                              hover === b.key ? "var(--s-tint)" : "transparent"
                            }
                          />
                          {value !== 0 && (
                            <rect
                              x={x - barWidth / 2}
                              y={value > 0 ? lane.zero - height : lane.zero}
                              width={barWidth}
                              height={height}
                              fill={value > 0 ? INFLOW_COLOR : OUTFLOW_COLOR}
                            />
                          )}
                        </g>
                      );
                    })}
                    {stockVisible && stockResult?.bins[i] && (
                      <rect
                        className="stock-volume-bar"
                        x={left + i * step + 1}
                        y={
                          zero -
                          (stockResult.bins[i].volume / stockMax) * amplitude
                        }
                        width={Math.max(1, step - 2)}
                        height={
                          (stockResult.bins[i].volume / stockMax) * amplitude
                        }
                        fill="#7386e8"
                        fillOpacity=".32"
                      />
                    )}
                    <rect
                      x={x - barWidth / 2}
                      y={zero - (b.call / max) * amplitude}
                      width={barWidth}
                      height={(b.call / max) * amplitude}
                      fill="#1abd83"
                    />
                    <rect
                      x={x - barWidth / 2}
                      y={zero}
                      width={barWidth}
                      height={(b.put / max) * amplitude}
                      fill="#f15b65"
                    />
                    {b.unusualCall > 0 && (
                      <rect
                        className="unusual-volume-bar"
                        x={x - unusualWidth / 2}
                        y={zero - (b.unusualCall / max) * amplitude}
                        width={unusualWidth}
                        height={(b.unusualCall / max) * amplitude}
                        fill={UNUSUAL_COLOR}
                      />
                    )}
                    {b.unusualPut > 0 && (
                      <rect
                        className="unusual-volume-bar"
                        x={x - unusualWidth / 2}
                        y={zero}
                        width={unusualWidth}
                        height={(b.unusualPut / max) * amplitude}
                        fill={UNUSUAL_COLOR}
                      />
                    )}
                    {/* The purple segment can be under a pixel next to the
                        largest bar, so every flagged side also gets a dot. */}
                    {b.unusualCall > 0 && (
                      <circle
                        className={`unusual-volume-marker${b.unusualCallOiChange != null && b.unusualCallOiChange <= 0 ? " hollow" : ""}`}
                        cx={x}
                        cy={
                          zero -
                          (Math.max(b.call, b.unusualCall) / max) * amplitude -
                          6
                        }
                        r="3"
                        fill={UNUSUAL_COLOR}
                      />
                    )}
                    {b.unusualPut > 0 && (
                      <circle
                        className={`unusual-volume-marker${b.unusualPutOiChange != null && b.unusualPutOiChange <= 0 ? " hollow" : ""}`}
                        cx={x}
                        cy={
                          zero +
                          (Math.max(b.put, b.unusualPut) / max) * amplitude +
                          6
                        }
                        r="3"
                        fill={UNUSUAL_COLOR}
                      />
                    )}
                    {(i % Math.max(1, Math.ceil(model.bars.length / 5)) === 0 ||
                      i === model.bars.length - 1) && (
                      <text
                        x={x}
                        y="225"
                        textAnchor="middle"
                        className="distribution-tick"
                      >
                        {axis === "strike"
                          ? b.label
                          : dateLabel(b.key, model.grouping).replace(
                              "Week of ",
                              "",
                            )}
                      </text>
                    )}
                  </g>
                );
              })}
              <text
                x="380"
                y="250"
                textAnchor="middle"
                className="distribution-tick"
              >
                {axis === "strike"
                  ? model.strikeGrouped
                    ? "Strike ranges"
                    : "Strike price"
                  : `Expiry ${model.grouping === "day" ? "date" : model.grouping}`}
              </text>
            </svg>
            {selected && (
              <div className="distribution-tooltip" role="status">
                <strong>
                  {axis === "strike"
                    ? selected.label
                    : dateLabel(selected.key, model.grouping)}
                </strong>
                <div>
                  Calls {full(selected.call)} · Puts {full(selected.put)}
                </div>
                {stockVisible &&
                  stockResult &&
                  (() => {
                    const bucket =
                      stockResult.bins[
                        model.bars.findIndex((b) => b.key === hover)
                      ];
                    return bucket ? (
                      <div className="stock-volume-tooltip">
                        Stock: {full(bucket.volume)} shares · {bucket.bars} bars
                        <br />
                        Close-price bin ${bucket.min.toFixed(2)}–$
                        {bucket.max.toFixed(2)}
                        <br />
                        {STOCK_INTERVAL_LABELS[stockSettings.interval]} bars ·{" "}
                        {stockResult.from} → {stockResult.to}
                      </div>
                    ) : null;
                  })()}
                {flow &&
                  (() => {
                    const bucket =
                      flow.bins[model.bars.findIndex((b) => b.key === hover)];
                    return bucket ? (
                      <div className="capital-flow-tooltip">
                        Net capital flow: {usd(bucket.net)} ·{" "}
                        {full(bucket.days)} session
                        {bucket.days === 1 ? "" : "s"} closed here
                        {bucket.largeDays > 0 && (
                          <>
                            <br />
                            Large orders: bought ${compact(bucket.largeIn)} ·
                            sold ${compact(bucket.largeOut)} · net{" "}
                            {usd(bucket.largeNet)} · {full(bucket.largeDays)}{" "}
                            saved session{bucket.largeDays === 1 ? "" : "s"}
                          </>
                        )}
                      </div>
                    ) : null;
                  })()}
                <small>
                  Top 5{" "}
                  {axis === "expiry"
                    ? "expiry dates"
                    : model.grouping === "day"
                      ? "expiry dates"
                      : `expiry ${model.grouping}s`}{" "}
                  · ranked by combined {title}
                </small>
                <table>
                  <thead>
                    <tr>
                      <th>Expiry</th>
                      <th>Calls</th>
                      <th>Puts</th>
                      <th>Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.topDates.map((d) => (
                      <tr key={d.date}>
                        <td>
                          {dateLabel(
                            d.date,
                            axis === "expiry" ? "day" : model.grouping,
                          )}
                        </td>
                        <td>{compact(d.call)}</td>
                        <td>{compact(d.put)}</td>
                        <td>
                          {Math.round(
                            ((d.call + d.put) /
                              (selected.call + selected.put)) *
                              100,
                          )}
                          %
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!selected.topDates.length && <p>Reported values are zero.</p>}
                {selected.unusualTop.length > 0 && (
                  <>
                    <small className="unusual-heading">
                      <i className="unusual-key" />
                      Unusual volume · calls {full(selected.unusualCall)} ·
                      puts {full(selected.unusualPut)}
                    </small>
                    <table className="unusual-table">
                      <thead>
                        <tr>
                          <th>Contract</th>
                          <th>Vol</th>
                          <th>OI</th>
                          <th>Est. $</th>
                          <th>{nextDay ? `OI by ${nextDay}` : "Last print"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selected.unusualTop.map((u) => (
                          <tr
                            key={`${u.expiration}:${u.strike}:${u.optionType}`}
                          >
                            <td>
                              {dateLabel(u.expiration, "day")} ${u.strike}{" "}
                              {u.optionType === "call" ? "C" : "P"}
                            </td>
                            <td>{compact(u.volume)}</td>
                            <td>{compact(u.openInterest)}</td>
                            <td>
                              {u.premium == null
                                ? "—"
                                : `$${compact(u.premium)}`}
                            </td>
                            <td>
                              {nextDay
                                ? u.oiChange == null
                                  ? "—"
                                  : signed(u.oiChange)
                                : (LAST_SIDE_LABELS[u.lastSide] ?? "—")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            )}
          </div>
          <p className="subtle">
            {model.from} → {model.to} · {model.contracts} contracts ·{" "}
            {model.missing > 0
              ? `${model.missing} missing values excluded · `
              : ""}
            Hover, focus or tap a bar for top expiries.
          </p>
          <p className="subtle">
            Purple dots and segments mark contracts with session volume of at
            least{" "}
            {full(rule.minVolume)} and at least {rule.minRatio}× their open
            interest (and an estimated premium of ${compact(rule.minPremium)}{" "}
            or more where a price is returned).{" "}
            {metric === "openInterest"
              ? "It is that volume drawn on the OI scale, not a share of OI. "
              : ""}
            Size only: the chain does not say whether the volume was bought or
            sold, and OI is the prior session’s count.
            {nextDay &&
              ` A filled dot means those contracts’ open interest was higher on ${nextDay}, the next saved session, so positions stayed open; a hollow dot means it was not.`}
          </p>
        </>
      )}
      {stockVisible && stockResult && (
        <div className="stock-volume-footnote">
          <p>
            {stockResult.sample ? "Sample stock bars" : stockResult.source} ·{" "}
            {STOCK_INTERVAL_LABELS[stockSettings.interval]} · {stockResult.from}{" "}
            → {stockResult.to} · {full(stockResult.barCount)} bars
            {!stockResult.sample && ` · ${stockResult.cacheHits}/${stockResult.requestedWindows} windows from local cache`}
            .
          </p>
          <p>
            {compact(stockResult.displayedShares)} shares shown;{" "}
            {compact(stockResult.outsideShares)} outside the option price range.
            Each bar’s entire volume is grouped by its closing price; this is
            not tick-by-tick volume at price. Latest bar may still be forming.
          </p>
          {stockResult.barCount === 0 && (
            <p>No stock bars returned for this range.</p>
          )}
          {stockSettings.flow !== false && stockResult.flow?.error && (
            <p>Capital flow not loaded: {stockResult.flow.error}.</p>
          )}
          {flow && (
            <>
              <p>
                {flow.source}. Net capital flow is all order sizes together;{" "}
                {flow.firstDay} → {flow.lastDay}, each session’s net placed at
                that session’s closing price. {usd(flow.outsideNet)} closed
                outside the option price range
                {flow.missingDays > 0 &&
                  `; ${full(flow.missingDays)} session${flow.missingDays === 1 ? " has" : "s have"} no stock bar here and ${flow.missingDays === 1 ? "is" : "are"} left out`}
                . Each small chart has its own dollar scale.
              </p>
              <p>
                Large orders are Tiger’s order-size class, not verified
                institutional trades. Tiger returns them for the latest session
                only, so there is no history before the first saved session
                {flow.large.firstDay ? ` (${flow.large.firstDay})` : ""}; one
                session is added each trading day from then on.
                {flow.large.outsideNet !== 0 &&
                  ` ${usd(flow.large.outsideNet)} of the saved large-order net closed outside the option price range.`}
                {flowSession &&
                  !flowSession.day &&
                  " The latest figures could not be matched to a session date and were not saved."}
              </p>
            </>
          )}
          {stockResult.warnings?.length > 0 && (
            <details>
              <summary>
                Stock history coverage notes ({stockResult.warnings.length})
              </summary>
              {stockResult.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </details>
          )}
        </div>
      )}
      {data && (
        <p className="subtle distribution-coverage">
          {data.sample ? "Sample data" : data.source} ·{" "}
          {data.complete === false ? "Partial coverage" : "Returned chain"} ·{" "}
          {data.asOf?.slice(0, 16).replace("T", " ")} UTC.{" "}
          {metric === "openInterest"
            ? "OI is the latest reported outstanding contract count, not IV."
            : "Volume is the provider’s reported session total."}{" "}
          Percentages use returned contracts only.
        </p>
      )}
      {data?.warnings?.length > 0 && (
        <details className="subtle">
          <summary>Coverage notes ({data.warnings.length})</summary>
          {data.warnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </details>
      )}
    </div>
  );
}
