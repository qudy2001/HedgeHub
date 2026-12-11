import { useState } from "react";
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
// Calendar months from one YYYY-MM-DD date to another, as YYYY-MM.
function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  const [ty, tm] = to.slice(0, 7).split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

// The day's move a z-score stands for, from a shape's average day and standard deviation.
const moveAt = (sh, z) => pctOf(Math.expm1(sh.dailyMean + z * sh.dailyVol));
const rangeText = (sh, b, k, last) =>
  k === 0
    ? `below ${moveAt(sh, b.hi)}`
    : k === last
      ? `above ${moveAt(sh, b.lo)}`
      : `${moveAt(sh, b.lo)} to ${moveAt(sh, b.hi)}`;
const sigmaText = (b, k, last) => {
  const f = (v) =>
    v === 0 ? "0" : `${v > 0 ? "+" : "−"}${num(Math.abs(v), 1)}σ`;
  return k === 0
    ? `below ${f(b.hi)}`
    : k === last
      ? `above ${f(b.lo)}`
      : `${f(b.lo)} to ${f(b.hi)}`;
};

// Hover card for one bin: total days and days per month, for the stock and the benchmark side by side.
function BinCard({ k, shape, bench, label, benchmarkLabel, left, tone }) {
  const b = shape.bins[k],
    bb = bench?.bins[k],
    last = shape.bins.length - 1,
    months = monthsBetween(
      bench && bench.from < shape.from ? bench.from : shape.from,
      shape.to,
    ),
    peak = Math.max(
      1,
      ...months.map((m) => Math.max(b.months?.[m] ?? 0, bb?.months?.[m] ?? 0)),
    );
  return (
    <div
      className="tail-card"
      style={{ left: `${left}%`, transform: `translateX(-${left}%)` }}
      role="tooltip"
    >
      <div className="tail-card-head">
        {sigmaText(b, k, last)}
        <span>
          {" "}
          · normal curve {num(b.normal, 1)} days · 正态预期 {num(b.normal, 1)}{" "}
          天
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th />
            <th>{label}</th>
            {bb && <th className="bench">{benchmarkLabel}</th>}
          </tr>
        </thead>
        <tbody>
          <tr className="tail-card-total">
            <td>Days 总天数</td>
            <td>{b.count}</td>
            {bb && <td className="bench">{bb.count}</td>}
          </tr>
          <tr>
            <td>Move 当日涨跌</td>
            <td>{rangeText(shape, b, k, last)}</td>
            {bb && <td className="bench">{rangeText(bench, bb, k, last)}</td>}
          </tr>
          {(b.count || bb?.count ? months : []).map((m) => {
            const a = b.months?.[m] ?? 0,
              c = bb?.months?.[m] ?? 0;
            return (
              <tr key={m} className={a || c ? "" : "empty"}>
                <td>{m}</td>
                <td>
                  <i
                    className={`tail-card-bar ${tone} ${a ? "" : "zero"}`}
                    style={{ width: `${(a / peak) * 40}px` }}
                  />
                  {a || "·"}
                </td>
                {bb && (
                  <td className="bench">
                    <i
                      className={`tail-card-bar bench ${c ? "" : "zero"}`}
                      style={{ width: `${(c / peak) * 40}px` }}
                    />
                    {c || "·"}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!(b.count || bb?.count) && (
        <div className="tail-card-foot">
          No days in this bin · 这一格没有交易日
        </div>
      )}
      <div className="tail-card-foot">
        Days per month in this bin; {benchmarkLabel} in its own σ, actual days.
        每月落在这一格的天数；{benchmarkLabel} 按它自己的 σ，实际天数。
      </div>
    </div>
  );
}

export function TailHistogram({
  shape,
  benchmark,
  benchmarkLabel,
  label = "Stock",
}) {
  const [hover, setHover] = useState(null);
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
    <div className="tail-hist-wrap" onMouseLeave={() => setHover(null)}>
      <svg
        className="tail-hist"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Daily moves in standard deviations: ${shape.downTailDays} days below −${TAIL_Z}σ and ${shape.upTailDays} above +${TAIL_Z}σ, against ${num(shape.expectedTailDays, 1)} each for a normal curve`}
      >
        {bins.map((b, i) => {
          // With the benchmark, each bin holds two bars side by side: the stock's, then the benchmark's (purple).
          const gap = 1,
            w = bench ? (bw - 2 * gap) / 2 : bw - 2 * gap;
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
                ></rect>
              ) : null}
              {bench && bench.bins[i].count ? (
                <rect
                  className="tail-bin bench"
                  x={x(i) + gap + w}
                  y={y(benchCount(i))}
                  width={w}
                  height={H - pad.b - y(benchCount(i))}
                  rx="1.5"
                ></rect>
              ) : null}
            </g>
          );
        })}
        <path className="tail-normal" d={curve} />
        {bins.map((b, i) => (
          <rect
            key={`hit-${i}`}
            className={`tail-hit ${hover === i ? "on" : ""}`}
            x={x(i)}
            y={pad.t}
            width={bw}
            height={H - pad.b - pad.t}
            onMouseEnter={() => setHover(i)}
          />
        ))}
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
      {hover != null && (
        <BinCard
          k={hover}
          shape={shape}
          bench={bench}
          label={label}
          benchmarkLabel={benchmarkLabel}
          left={((hover + 0.5) / bins.length) * 100}
          tone={tone(bins[hover])}
        />
      )}
    </div>
  );
}

export default function TailRiskView({
  shape,
  label,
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
          "",
          "每日 1σ",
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
          "",
          "年化波动",
        ],
        [
          "Skew",
          signed(s.skew),
          s.skew <= -0.5 ? "negative" : s.skew >= 0.5 ? "positive" : "",
          "偏度",
        ],
        [
          "Kurtosis",
          num(s.kurtosis, 1),
          s.kurtosis >= 6 ? "negative" : "",
          "峰度",
        ],
        [
          "Tail days",
          `${s.downTailDays} down · ${s.upTailDays} up`,
          s.downTailDays > Math.max(s.upTailDays, 2 * s.expectedTailDays)
            ? "negative"
            : "",
          "尾部日",
        ],
        ["Worst day", pctOf(Math.expm1(s.worstDay.r)), "negative", "最差单日"],
        [
          "Put skew",
          implied ? `${signed(implied.skew * 100, 1)} pts` : "—",
          "",
          "看跌偏斜",
        ],
      ])}
      <div className="tail-body">
        <div>
          <TailHistogram
            shape={s}
            benchmark={benchmark}
            benchmarkLabel={benchmarkLabel}
            label={label}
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
              <i className="line" /> Normal curve 正态曲线
            </span>
            {benchmark?.available && (
              <span>
                <i className="swatch bench" /> {benchmarkLabel} 同期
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
          <p className={`tail-verdict tail-zh ${v.kind}`}>
            <strong>{v.labelZh}。</strong>
            {v.textZh}
            {s.downTailDays + s.upTailDays > 0 || s.expectedTailDays > 0.1
              ? `有 ${s.downTailDays} 天跌幅、${s.upTailDays} 天涨幅超过 ${TAIL_Z}σ；正态分布每边只预期约 ${num(s.expectedTailDays, 1)} 天。`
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
          {benchmark?.available && (
            <p className="tail-verdict tail-zh bench">
              <strong>对比 {benchmarkLabel}。</strong>同一段时间{" "}
              {benchmarkLabel} 的偏度 {signed(benchmark.skew)}，峰度{" "}
              {num(benchmark.kurtosis, 1)}
              ，尾部日跌 {benchmark.downTailDays} 天、涨 {benchmark.upTailDays}{" "}
              天。
              {s.skew < benchmark.skew - 0.25
                ? "这只股票的下跌比大盘更偏。"
                : s.skew > benchmark.skew + 0.25
                  ? "这只股票向下的偏斜比大盘轻。"
                  : "偏斜程度和大盘接近。"}
              {s.kurtosis > benchmark.kurtosis * 1.25
                ? "尾部比大盘更厚，大幅波动有它自己的来源，需要对冲股票本身。"
                : s.kurtosis < benchmark.kurtosis / 1.25
                  ? "尾部比大盘更薄，大幅波动多半跟着大盘来。"
                  : "尾部和大盘差不多厚，大幅波动多半跟着大盘来，指数对冲能覆盖这部分。"}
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
          {implied ? (
            <p className={`tail-verdict tail-zh ${pricing?.kind ?? "fair"}`}>
              <strong>{pricing?.labelZh ?? "看跌期权定价"}。</strong>
              {pricing?.textZh}行权价 ${num(implied.otmStrike, 2)} 的看跌期权（
              {implied.expiry}，{implied.days} 天到期）IV 为{" "}
              {num(implied.otmIv * 100, 1)}%，平值为{" "}
              {num(implied.atmIv * 100, 1)}
              %，相差 {signed(implied.skew * 100, 1)} 个波动率点。
            </p>
          ) : (
            <p className="subtle tail-zh">
              看跌偏斜需要先加载期权链，且有约现价 90%、7 到 120
              天到期的看跌期权（Open interest distribution 面板会加载）。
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
        <span className="tail-zh-note">
          偏度 = z³ 的平均，峰度 = z⁴ 的平均，基于 {s.from} 至 {s.to} 的{" "}
          {s.observations} 个日对数收益；正态分布分别为 0 和 3（单纯偶然的误差约
          ± {num(s.skewSE, 2)} 和 ± {num(s.kurtosisSE, 2)}）。最差单日{" "}
          {s.worstDay.date}，最好 {pctOf(Math.expm1(s.bestDay.r))}（
          {s.bestDay.date}
          ）。便宜/偏贵的界线只是粗略参考。柱高用平方根刻度，这样只有一两天的尾部柱子也看得见。
        </span>
      </small>
    </>
  );
}
