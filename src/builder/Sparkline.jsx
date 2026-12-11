import { useState } from "react";
import { num } from "./format.js";
import { CHART_FORMATS } from "./InteractiveChart.jsx";
import { useSnapshotChart } from "./snapshots/capture.js";

// Small two-series line chart with a scrubbing tooltip (backtest equity against buy & hold).
export default function Sparkline({ series, labels = [], dates = [], format, formatKind = "" }) {
  const [hover, setHover] = useState(null);
  // A snapshot keeps the drawn series as they are; a format function cannot be saved, so it is named instead.
  const snapRef = useSnapshotChart("sparkline", () => ({ series, labels, dates, formatKind }));
  const values = series.flatMap((s) => s.filter(Number.isFinite));
  if (values.length < 2)
    return <div className="empty-chart">Historical data unavailable</div>;
  const min = Math.min(...values),
    max = Math.max(...values),
    range = max - min || 1,
    fmt = format ?? CHART_FORMATS[formatKind] ?? ((v) => num(v, 2)),
    colors = ["#087e63", "#9770db"],
    yOf = (v) => 82 - ((v - min) / range) * 72;
  // Scrub: map the pointer's horizontal position to the nearest point of every series.
  function scrub(e) {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    setHover(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)));
  }
  const points =
    hover == null
      ? []
      : series.map((s, k) => {
          const i = Math.round(hover * (s.length - 1)),
            value = s[i];
          return {
            k,
            value,
            date: dates[k]?.[i] ?? dates[0]?.[i],
            x: s.length > 1 ? i / (s.length - 1) : 0,
          };
        }).filter((p) => Number.isFinite(p.value));
  const lead = points[0];
  return (
    <div className="spark" ref={snapRef}>
      <div
        className="spark-plot"
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => setHover(null)}
        onPointerCancel={() => setHover(null)}
      >
        <svg
          viewBox="0 0 480 90"
          role="img"
          aria-label={labels.join(" and ")}
          preserveAspectRatio="none"
        >
          {[15, 45, 75].map((y) => (
            <path key={y} d={`M0 ${y}H480`} className="gridline" />
          ))}
          {series.map((s, k) => (
            <polyline
              key={k}
              fill="none"
              stroke={colors[k] ?? colors[1]}
              strokeWidth="2.2"
              vectorEffect="non-scaling-stroke"
              points={s
                .map((v, i) => `${(i * 480) / (s.length - 1 || 1)},${yOf(v)}`)
                .join(" ")}
            />
          ))}
        </svg>
        {lead && (
          <>
            <span className="spark-cursor" style={{ left: `${lead.x * 100}%` }} />
            {points.map((p) => (
              <span
                key={p.k}
                className="spark-dot"
                style={{
                  left: `${p.x * 100}%`,
                  top: `${(yOf(p.value) / 90) * 100}%`,
                  background: colors[p.k] ?? colors[1],
                }}
              />
            ))}
            <div
              className="spark-tip"
              style={{
                left: `${lead.x * 100}%`,
                transform: `translateX(${lead.x > 0.7 ? "-100%" : lead.x < 0.3 ? "0" : "-50%"})`,
              }}
            >
              {lead.date && <b>{lead.date}</b>}
              {points.map((p) => (
                <span key={p.k} style={{ color: colors[p.k] ?? colors[1] }}>
                  {labels[p.k] ? `${labels[p.k]} ` : ""}
                  {fmt(p.value)}
                  {p.date && p.date !== lead.date ? ` · ${p.date}` : ""}
                </span>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="chart-labels">
        {labels.map((s, i) => (
          <span key={s} style={{ color: colors[i] ?? colors[1] }}>
            — {s}
          </span>
        ))}
      </div>
    </div>
  );
}
