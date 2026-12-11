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

// Histogram of daily moves in standard deviations, with what a normal curve would give drawn as a line.
// Heights use a square-root scale so a handful of tail days still shows next to the crowded middle.
export function TailHistogram({ shape }) {
  const W = 600,
    H = 150,
    pad = { l: 8, r: 8, t: 10, b: 22 },
    bins = shape.bins,
    bw = (W - pad.l - pad.r) / bins.length,
    top = Math.sqrt(
      Math.max(...bins.map((b) => Math.max(b.count, b.normal)), 1),
    ),
    y = (v) =>
      H - pad.b - (Math.sqrt(Math.max(v, 0)) / top) * (H - pad.t - pad.b),
    x = (i) => pad.l + i * bw,
    tone = (b) =>
      b.hi <= -TAIL_Z + 1e-9 ? "down" : b.lo >= TAIL_Z - 1e-9 ? "up" : "mid";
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
      {bins.map((b, i) =>
        b.count ? (
          <rect
            key={i}
            className={`tail-bin ${tone(b)}`}
            x={x(i) + 1}
            y={y(b.count)}
            width={bw - 2}
            height={H - pad.b - y(b.count)}
            rx="2"
          >
            <title>
              {`${num(b.lo, 1)}σ to ${num(b.hi, 1)}σ: ${b.count} day${b.count === 1 ? "" : "s"} (normal curve ${num(b.normal, 1)})`}
            </title>
          </rect>
        ) : null,
      )}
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
            y={H - 6}
            textAnchor="middle"
          >
            {t === 0 ? "0" : `${t > 0 ? "+" : "−"}${Math.abs(t)}σ`}
          </text>
        );
      })}
    </svg>
  );
}

export default function TailRiskView({ shape, implied, pricing, metrics }) {
  if (!shape?.available)
    return <p className="subtle">{shape?.reason ?? "Not enough history."}</p>;
  const s = shape,
    v = s.verdict;
  return (
    <>
      {metrics([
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
          <TailHistogram shape={s} />
          <div className="tail-legend">
            <span>
              <i className="swatch mid" /> Days
            </span>
            <span>
              <i className="swatch down" /> Below −{TAIL_Z}σ
            </span>
            <span>
              <i className="swatch up" /> Above +{TAIL_Z}σ
            </span>
            <span>
              <i className="line" /> Normal curve
            </span>
          </div>
        </div>
        <div>
          <p className={`tail-verdict ${v.kind}`}>
            <strong>{v.label}.</strong> {v.text}{" "}
            {s.downTailDays + s.upTailDays > 0 || s.expectedTailDays > 0.1
              ? `${s.downTailDays} down and ${s.upTailDays} up days moved more than ${TAIL_Z}σ; a normal curve expects about ${num(s.expectedTailDays, 1)} each.`
              : ""}
          </p>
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
