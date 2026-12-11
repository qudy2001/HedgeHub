import { TAIL_Z } from "../../shared/quantStats.js";
import { num } from "./format.js";

// Quant engine item 4: how lopsided and fat-tailed the stock's daily returns were, against a normal curve.
// Fixed decimals and a true minus sign; anything that rounds to zero shows as plain 0.00.
const signed = (v, d = 2) => {
  if (v == null || !Number.isFinite(v)) return "—";
  const text = Math.abs(v).toFixed(d);
  return Number(text) === 0 ? text : `${v > 0 ? "+" : "−"}${text}`;
};
const pctOf = (v, d = 1) =>
  v == null || !Number.isFinite(v) ? "—" : `${signed(v * 100, d)}%`;

// Histogram of daily moves in standard deviations, with what a normal curve would give drawn as a line, and
// the benchmark's own histogram (in its own standard deviations, scaled to the stock's number of days) as a
// purple bar beside each of the stock's. Heights use a square-root scale so a handful of tail days still shows next to the crowded middle.
export function TailHistogram({ shape, benchmark, benchmarkLabel }) {
  const W = 600,
    H = 166,
    pad = { l: 8, r: 8, t: 10, b: 38 },
    bins = shape.bins,
    bw = (W - pad.l - pad.r) / bins.length,
    bench =
      benchmark?.available && benchmark.bins?.length === bins.length
        ? benchmark
        : null,
    scale = bench ? shape.observations / bench.observations : 1,
    benchCount = (i) => bench.bins[i].count * scale,
    top = Math.sqrt(
      Math.max(
        ...bins.map((b, i) =>
          Math.max(b.count, b.normal, bench ? benchCount(i) : 0),
        ),
        1,
      ),
    ),
    y = (v) =>
      H - pad.b - (Math.sqrt(Math.max(v, 0)) / top) * (H - pad.t - pad.b),
    x = (i) => pad.l + i * bw,
    // Coloured by how far the day moved, one shade per σ: down days yellow, orange, red, deep red;
    // up days light green to deep green (the payoff heatmap's palette). The last shade holds everything past 3σ.
    tone = (b) => {
      const c = (b.lo + b.hi) / 2,
        band = Math.min(Math.ceil(Math.abs(c) - 1e-9), 4);
      return `${c < 0 ? "d" : "u"}${Math.max(band, 1)}`;
    };
  const curve = bins
    .map(
      (b, i) =>
        `${i ? "L" : "M"}${(x(i) + bw / 2).toFixed(1)},${y(b.normal).toFixed(1)}`,
    )
    .join(" ");
  const ticks = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
  return (
    <svg
      className="tail-hist"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Daily moves in standard deviations: ${shape.downTailDays} days below −${TAIL_Z}σ and ${shape.upTailDays} above +${TAIL_Z}σ, against ${num(shape.expectedTailDays, 1)} each for a normal curve`}
    >
      {bins.map((b, i) => {
        // With the benchmark, each bin holds two bars side by side: the stock's, then the benchmark's (purple).
        const gap = 1,
          w = bench ? (bw - 2 * gap) / 2 : bw - 2 * gap,
          tip = `${num(b.lo, 1)}σ to ${num(b.hi, 1)}σ: ${b.count} day${b.count === 1 ? "" : "s"} (normal curve ${num(b.normal, 1)}${bench ? `, ${benchmarkLabel} ${num(benchCount(i), 1)}` : ""})`;
        return (
          <g key={i}>
            {b.count ? (
              <rect
                className={`tail-bin ${tone(b)}`}
                x={x(i) + gap}
                y={y(b.count)}
                width={w}
                height={H - pad.b - y(b.count)}
                rx="1.5"
              >
                <title>{tip}</title>
              </rect>
            ) : null}
            {bench && bench.bins[i].count ? (
              <rect
                className="tail-bin bench"
                x={x(i) + gap + w}
                y={y(benchCount(i))}
                width={w}
                height={H - pad.b - y(benchCount(i))}
                rx="1.5"
              >
                <title>{tip}</title>
              </rect>
            ) : null}
          </g>
        );
      })}
      <path className="tail-normal" d={curve} />
      <line
        className="tail-axis"
        x1={pad.l}
        x2={W - pad.r}
        y1={H - pad.b}
        y2={H - pad.b}
      />
      {ticks.map((t) => {
        const tx =
          pad.l +
          ((t - bins[0].lo) / (bins.at(-1).hi - bins[0].lo)) *
            (W - pad.l - pad.r);
        return (
          <text
            key={t}
            className={`tail-tick ${Math.abs(t) >= TAIL_Z ? "edge" : ""}`}
            x={tx}
            y={H - 22}
            textAnchor="middle"
          >
            {t === 0 ? "0" : `${t > 0 ? "+" : "−"}${Math.abs(t)}σ`}
            {/* The day's move that many standard deviations from the average day. */}
            <tspan className="tail-tick-pct" x={tx} dy="15">
              {pctOf(Math.expm1((shape.dailyMean ?? 0) + t * shape.dailyVol))}
            </tspan>
          </text>
        );
      })}
    </svg>
  );
}

export default function TailRiskView({
  shape,
  benchmark,
  benchmarkLabel = "SPY",
  implied,
  pricing,
  metrics,
}) {
  if (!shape?.available)
    return <p className="subtle">{shape?.reason ?? "Not enough history."}</p>;
  const s = shape,
    v = s.verdict;
  return (
    <>
      {metrics([
        // One standard deviation of a day's move, and the same annualised (× √252), with the benchmark's beside it.
        [
          "1σ a day",
          <>
            {num(s.dailyVol * 100, 2)}%
            {benchmark?.available && (
              <small className="metric-sub">
                {benchmarkLabel} {num(benchmark.dailyVol * 100, 2)}%
              </small>
            )}
          </>,
        ],
        [
          "Annual vol",
          <>
            {num(s.annualVol * 100, 1)}%
            {benchmark?.available && (
              <small className="metric-sub">
                {benchmarkLabel} {num(benchmark.annualVol * 100, 1)}%
              </small>
            )}
          </>,
        ],
        [
          "Skew",
          signed(s.skew),
          s.skew <= -0.5 ? "negative" : s.skew >= 0.5 ? "positive" : "",
        ],
        ["Kurtosis", num(s.kurtosis, 1), s.kurtosis >= 6 ? "negative" : ""],
        [
          "Tail days",
          `${s.downTailDays} down · ${s.upTailDays} up`,
          s.downTailDays > Math.max(s.upTailDays, 2 * s.expectedTailDays)
            ? "negative"
            : "",
        ],
        ["Worst day", pctOf(Math.expm1(s.worstDay.r)), "negative"],
        ["Put skew", implied ? `${signed(implied.skew * 100, 1)} pts` : "—"],
      ])}
      <div className="tail-body">
        <div>
          <TailHistogram
            shape={s}
            benchmark={benchmark}
            benchmarkLabel={benchmarkLabel}
          />
          <div className="tail-legend">
            <span>
              −{TAIL_Z}σ
              {["d4", "d3", "d2", "d1"].map((k) => (
                <i key={k} className={`swatch step ${k}`} />
              ))}
              <span className="swatch-gap" />
              {["u1", "u2", "u3", "u4"].map((k) => (
                <i key={k} className={`swatch step ${k}`} />
              ))}
              +{TAIL_Z}σ
            </span>
            <span>
              <i className="line" /> Normal curve
            </span>
            {benchmark?.available && (
              <span>
                <i className="swatch bench" /> {benchmarkLabel}
              </span>
            )}
          </div>
        </div>
        <div>
          <p className={`tail-verdict ${v.kind}`}>
            <strong>{v.label}.</strong> {v.text}{" "}
            {s.downTailDays + s.upTailDays > 0 || s.expectedTailDays > 0.1
              ? `${s.downTailDays} down and ${s.upTailDays} up days moved more than ${TAIL_Z}σ; a normal curve expects about ${num(s.expectedTailDays, 1)} each.`
              : ""}
          </p>
          {benchmark?.available && (
            <p className="tail-verdict bench">
              <strong>Against {benchmarkLabel}.</strong> Over the same days{" "}
              {benchmarkLabel} had skew {signed(benchmark.skew)}, kurtosis{" "}
              {num(benchmark.kurtosis, 1)} and {benchmark.downTailDays} down ·{" "}
              {benchmark.upTailDays} up tail days.{" "}
              {s.skew < benchmark.skew - 0.25
                ? "This stock's drops are more lopsided than the market's."
                : s.skew > benchmark.skew + 0.25
                  ? "This stock is less lopsided to the downside than the market."
                  : "Its lopsidedness is close to the market's."}{" "}
              {s.kurtosis > benchmark.kurtosis * 1.25
                ? "Its tails are fatter than the market's."
                : s.kurtosis < benchmark.kurtosis / 1.25
                  ? "Its tails are thinner than the market's."
                  : "Its tails are about as fat as the market's."}
            </p>
          )}
          {implied ? (
            <p className={`tail-verdict ${pricing?.kind ?? "fair"}`}>
              <strong>{pricing?.label ?? "Put pricing"}.</strong>{" "}
              {pricing?.text} The ${num(implied.otmStrike, 2)} put (
              {implied.expiry}, {implied.days} days) trades at{" "}
              {num(implied.otmIv * 100, 1)}% IV against{" "}
              {num(implied.atmIv * 100, 1)}% at the money:{" "}
              {signed(implied.skew * 100, 1)} vol points.
            </p>
          ) : (
            <p className="subtle">
              Put skew needs the option chain with a put near 90% of spot, 7 to
              120 days out.
            </p>
          )}
        </div>
      </div>
      <small className="subtle">
        Skew = mean(z³), kurtosis = mean(z⁴) of {s.observations} daily log
        returns {s.from} to {s.to}; a normal curve gives 0 and 3 (±{" "}
        {num(s.skewSE, 2)} and ± {num(s.kurtosisSE, 2)} by chance alone). Worst
        day {s.worstDay.date}, best {pctOf(Math.expm1(s.bestDay.r))} on{" "}
        {s.bestDay.date}. Put skew = IV of the put nearest 90% of spot minus
        at-the-money IV, at the expiry nearest 30 days; the cheap and expensive
        marks are a rough guide. Bar heights use a square-root scale so single
        tail days stay visible.
      </small>
    </>
  );
}
