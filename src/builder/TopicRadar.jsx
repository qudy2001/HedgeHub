// Topic Radar (shown to users as "Social & News"; the code, the address /builder/radar and the template id keep the
// first name): the page behind the "Social & News" link in Main. It draws the analysis snapshots an AI files through
// the connector (submit_topic_analysis) as four views - attention stream, sentiment and momentum quadrant, relation
// network and lifecycle timeline - plus the detail of the selected topic. Since 2026-12-13 the quadrant and the network
// are no longer on the page (they stay exported for saved page snapshots): the six views in TopicRadarViews.jsx read
// the same data, three open by default and three folded away for digging deeper. All arithmetic lives in
// shared/topicRadar.js; this file only draws. Nothing on the page feeds position scoring.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AI_OUTLOOK_WEIGHT,
  RADAR_HORIZON_RUNS,
  RADAR_MOMENTUM_DAYS,
  RADAR_WINDOWS,
  layoutNetwork,
  networkAt,
  networkSteps,
  prepareRadar,
  quadrantModel,
  streamModel,
  timelineModel,
  topicMentionsTicker,
  sentimentTone
} from "../../shared/topicRadar.js";
import { sampleTopicRadar } from "../../shared/topicRadarSample.js";
import { SnapshotSlot, useSnapshotChart } from "./snapshots/capture.js";
import { FocusNetwork, LinkFlow, MoversTable, PALETTES, SentimentLadder, SplitScatter, TickerMatrix, TopicTrajectory } from "./TopicRadarViews.jsx";
import "./topicRadar.css";

const DAY = 86_400_000;
const PREFIX = /^(social|news|event|thesis|research|社交|新闻|事件|专题|研究)\s*[:：]\s*/i;
const shortTitle = (title, max = 30) => {
  const text = String(title ?? "").replace(PREFIX, "");
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};
const signed = (value, digits = 0) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(digits)}`;
const dayLabel = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const stamp = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const title = (word) => (word ? word[0].toUpperCase() + word.slice(1) : "");
const PLATFORM = { grok: "Grok", chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", other: "Other AI" };
const SOURCE = { social: "Social media", news: "News" };
const strengthWord = (value) => (Math.abs(value) >= 0.7 ? "Strong" : Math.abs(value) >= 0.4 ? "Moderate" : "Weak");

// Catmull-Rom spline through the points, as cubic Bezier segments: every line on the page is a curve.
const seg = (points, i) => {
  const p0 = points[Math.max(i - 1, 0)];
  const p1 = points[i];
  const p2 = points[i + 1];
  const p3 = points[Math.min(i + 2, points.length - 1)];
  const f = (n) => n.toFixed(1);
  return `C${f(p1[0] + (p2[0] - p0[0]) / 6)},${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)},${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])},${f(p2[1])}`;
};
const curve = (points) => points.slice(0, -1).map((_, i) => seg(points, i)).join("");
const at = (point) => `${point[0].toFixed(1)},${point[1].toFixed(1)}`;

// A tooltip that follows the pointer inside its wrapper and flips so it stays in view.
function useTip() {
  const wrap = useRef(null);
  const [tip, setTip] = useState(null);
  const place = (event) => {
    const box = wrap.current.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    return {
      ...(x + 340 > box.width ? { right: Math.max(4, box.width - x + 14) } : { left: x + 16 }),
      ...(y > box.height * 0.55 ? { bottom: box.height - y + 14 } : { top: y + 16 })
    };
  };
  const show = (event, content, key, style) => setTip({ key, content, style: style ?? place(event) });
  return { wrap, tip, show, hide: () => setTip(null) };
}
const Tip = ({ tip }) => (tip ? <div className="tr-tip" style={tip.style}>{tip.content}</div> : null);
const Fact = ({ label, children }) => (
  <div>
    <span>{label}</span>
    <b>{children}</b>
  </div>
);

// ---- A. attention stream -------------------------------------------------------------------------------------
// The most a card may take while it follows the pointer, and once pinned (when it can be scrolled); the styles cap
// it at the same heights.
const STREAM_CARD_HEIGHT = 460;
const STREAM_PINNED_HEIGHT = 560;
const OUTLOOK_WORD = { rising: "rising", steady: "steady", fading: "fading", improving: "turning more bullish", worsening: "turning more bearish" };
const Link = ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;

// The card of one band. `i` is the day under the pointer. Hovering shows it; clicking the band pins it, and only a
// pinned card can be reached with the pointer, so its links and buttons work there. A stream replayed from a page
// snapshot taken before the card existed has no `info`, and the card falls back to the band's two numbers.
function StreamCard({ band, model, i, pinned, onClose, onSelect }) {
  const info = band.info;
  const last = model.days.length - 1;
  const earlier = i < last;
  const when = earlier ? `on ${dayLabel(model.days[i])}` : "today";
  const head = (
    <div className="tr-tip-title">
      <span>{shortTitle(band.title, 64)}</span>
      {pinned ? <button type="button" className="tr-tip-close" onClick={onClose} aria-label="Close this card">×</button> : null}
    </div>
  );
  if (band.id === "other") {
    const members = band.members ?? [];
    const shown = members.slice(0, 10);
    return (
      <>
        {head}
        <div className="tr-tip-item muted">Topics below the bands drawn, by attention today.{pinned && shown.length ? " Select one to open its detail." : ""}</div>
        {shown.map((member) => (
          <div key={member.id} className="tr-tip-row">
            {pinned ? (
              <button type="button" className="tr-link" onClick={() => onSelect(member.id)}>{shortTitle(member.title, 40)}</button>
            ) : (
              <span>{shortTitle(member.title, 40)}</span>
            )}
            <b className={`tr-ink-${member.tone}`}>{member.attention}</b>
          </div>
        ))}
        {members.length > shown.length ? <div className="tr-tip-item muted">and {members.length - shown.length} more</div> : null}
        {!pinned && shown.length ? <div className="tr-tip-foot">Click to pin this list and select a topic.</div> : null}
      </>
    );
  }
  if (!info) {
    return (
      <>
        {head}
        <div className="tr-tip-item">Attention {band.values.at(-1)} today, peak {Math.max(...band.values)}.</div>
      </>
    );
  }
  const estimated = info.attentionBasis === "estimated" ? " (est.)" : "";
  const sentiment = band.sentiment?.[i];
  const counts = [
    info.evidenceCount.confirmed ? `${info.evidenceCount.confirmed} confirmed` : null,
    info.evidenceCount.unconfirmed ? `${info.evidenceCount.unconfirmed} unconfirmed` : null
  ].filter(Boolean);
  return (
    <>
      {head}
      <div className="tr-tip-item muted">
        {SOURCE[info.sourceType]} · {PLATFORM[info.platform]} · as of {stamp(info.recordedAt)} · {info.runs} run{info.runs === 1 ? "" : "s"}
      </div>
      {pinned ? null : <div className="tr-tip-item muted">Click the band to pin this card and open its links.</div>}
      <div className="tr-tip-facts">
        <Fact label={`Attention ${when}${earlier ? "" : estimated}`}>{band.values[i] ? band.values[i] : "No reading"}</Fact>
        <Fact label={`Net sentiment ${when}`}>{sentiment == null ? "No reading" : <span className={`tr-ink-${sentimentTone(sentiment)}`}>{signed(sentiment)}</span>}</Fact>
        {earlier ? <Fact label={`Latest attention${estimated}`}>{info.attention}</Fact> : null}
        {earlier ? <Fact label="Latest net sentiment"><span className={`tr-ink-${band.tone}`}>{signed(info.netSentiment)}</span></Fact> : null}
        <Fact label={`${RADAR_MOMENTUM_DAYS}-day change`}>{info.change == null ? "n/a" : signed(info.change)}</Fact>
        <Fact label="Peak in this view">{band.peak}</Fact>
        <Fact label="Stage">{title(info.stage)} · v{info.version}</Fact>
        <Fact label="Manipulation risk"><span className={info.manipulationRisk === "high" ? "tr-ink-risk" : ""}>{title(info.manipulationRisk)}</span></Fact>
      </div>
      {info.outlook ? (
        <div className="tr-tip-item">
          {PLATFORM[info.platform]} outlook, next 5 trading days: attention {OUTLOOK_WORD[info.outlook.attention]}, sentiment {OUTLOOK_WORD[info.outlook.sentiment]}; conviction {info.outlook.conviction}.
        </div>
      ) : null}
      {info.excerpt ? <p className="tr-tip-excerpt">{info.excerpt}</p> : null}
      {info.evidence.length ? (
        <>
          <div className="tr-tip-head">Evidence{counts.length ? ` · ${counts.join(", ")}` : ""}</div>
          {info.evidence.map((item, n) => (
            <div key={n} className="tr-tip-item">
              {item.text}
              <span className="tr-tip-meta">
                {[item.confirmed ? null : "Unconfirmed", item.source, item.date].filter(Boolean).join(" · ")}
                {item.url ? <> · <Link href={item.url}>source ↗</Link></> : null}
              </span>
            </div>
          ))}
        </>
      ) : null}
      {info.sources.length ? (
        <>
          <div className="tr-tip-head">Key sources{info.sourceCount > info.sources.length ? ` · ${info.sources.length} of ${info.sourceCount}` : ""}</div>
          <div className="tr-tip-item">
            {info.sources.map((source, n) => (
              <span key={source.name}>
                {n ? " · " : ""}
                {source.url ? <Link href={source.url}>{source.name} ↗</Link> : source.name}
              </span>
            ))}
          </div>
        </>
      ) : null}
      {pinned ? (
        <div className="tr-tip-foot">
          <button type="button" className="tr-link" onClick={() => document.querySelector(".tr-drawer")?.scrollIntoView({ behavior: "smooth", block: "nearest" })}>
            Full detail ↓
          </button>
        </div>
      ) : null}
    </>
  );
}

export function StreamChart({ model, selectedId, onSelect }) {
  const { wrap, tip, show, hide } = useTip();
  // The pinned card: which band, the day that was under the pointer and where the card sits.
  const [pin, setPin] = useState(null);
  useEffect(() => {
    if (!pin) return undefined;
    const onKey = (event) => event.key === "Escape" && setPin(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pin]);
  const count = model.days.length;
  const X0 = 20;
  const X1 = 1080;
  const MID = 178;
  const x = (i) => X0 + ((X1 - X0) * i) / Math.max(count - 1, 1);
  // Runs arrive as steps; a light three-day smoothing turns the steps into the ramps a stream is read by.
  const smooth = (values) => values.map((value, i) => (i === 0 || i === values.length - 1 ? value : 0.25 * values[i - 1] + 0.5 * value + 0.25 * values[i + 1]));
  const bands = model.bands.map((band) => ({ ...band, drawn: smooth(band.values) }));
  const totals = model.days.map((_, i) => bands.reduce((sum, band) => sum + band.drawn[i], 0));
  const k = 230 / Math.max(1, ...totals);
  let base = totals.map((total) => MID - (total * k) / 2);
  const shapes = bands.map((band) => {
    const top = base.map((b, i) => [x(i), b]);
    const bottom = base.map((b, i) => [x(i), b + band.drawn[i] * k]);
    let peak = 0;
    band.drawn.forEach((value, i) => {
      if (i > 0 && i < count - 2 && value > band.drawn[peak]) peak = i;
    });
    const shape = {
      band,
      d: `M${at(top[0])}${curve(top)}L${at(bottom[count - 1])}${curve([...bottom].reverse())}Z`,
      labelX: Math.min(Math.max(x(peak), 110), 990),
      labelY: base[peak] + (band.drawn[peak] * k) / 2 + 4,
      thick: band.drawn[peak] * k
    };
    base = bottom.map((point) => point[1]);
    return shape;
  });
  const tick = Math.max(1, Math.round(count / 6));
  const first = model.days[0];
  const dayAt = (event) => {
    const box = event.currentTarget.ownerSVGElement.getBoundingClientRect();
    const sx = ((event.clientX - box.left) / box.width) * 1100;
    return Math.min(count - 1, Math.max(0, Math.round(((sx - X0) / (X1 - X0)) * (count - 1))));
  };
  // The card is taller than the usual tooltip, so it is placed beside the pointer and kept inside both the chart's
  // top edge and the window, instead of flipping above the pointer.
  const placeCard = (event, height = STREAM_CARD_HEIGHT) => {
    const box = wrap.current.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const top = Math.max(0, 72 - box.top, Math.min(y - 60, window.innerHeight - 12 - box.top - height));
    return { ...(x + 372 > box.width ? { right: Math.max(4, box.width - x + 14) } : { left: x + 16 }), top };
  };
  const pinned = pin ? model.bands.find((band) => band.id === pin.id) : null;
  const card = (band, i, isPinned) => (
    <StreamCard
      band={band}
      model={model}
      i={Math.min(i, count - 1)}
      pinned={isPinned}
      onClose={() => setPin(null)}
      onSelect={(id) => {
        setPin(null);
        onSelect(id);
      }}
    />
  );
  return (
    <div className="tr-stream" ref={wrap}>
      {pinned ? <div className="tr-tip pinned" style={pin.style}>{card(pinned, pin.i, true)}</div> : <Tip tip={tip} />}
    <svg viewBox="0 0 1100 330" role="img" aria-label="Attention by topic over time">
      <rect x="0" y="0" width="1100" height="330" fill="transparent" onClick={() => setPin(null)} />
      {model.days.map((day, i) =>
        i % tick === 0 ? (
          <g key={day}>
            <line className="tr-grid" x1={x(i)} y1="40" x2={x(i)} y2="300" />
            <text className="tr-axis" x={x(i)} y="320" textAnchor="middle">{dayLabel(day)}</text>
          </g>
        ) : null
      )}
      {shapes.map(({ band, d }) => (
        <path
          key={band.id}
          d={d}
          className={`tr-band tr-fill-${band.id === "other" ? "other" : band.tone} ${band.id === selectedId ? "selected" : ""}`}
          aria-label={`${band.title}: attention ${band.values.at(-1)} today, peak ${Math.max(...band.values)}`}
          onMouseMove={(event) => {
            if (pinned) return;
            const i = dayAt(event);
            show(event, card(band, i, false), `${band.id}:${i}`, placeCard(event));
          }}
          onMouseLeave={hide}
          onClick={(event) => {
            hide();
            setPin({ id: band.id, i: dayAt(event), style: placeCard(event, STREAM_PINNED_HEIGHT) });
            if (band.id !== "other") onSelect(band.id);
          }}
          style={{ cursor: "pointer" }}
        />
      ))}
      {shapes.map(({ band, labelX, labelY, thick }) =>
        thick > 18 ? (
          <text key={band.id} className={`tr-band-label ${band.id === "other" ? "other" : ""}`} x={labelX} y={labelY} textAnchor="middle">{shortTitle(band.title, 28)}</text>
        ) : null
      )}
      {model.events.map((event, i) => {
        const ex = X0 + ((X1 - X0) * (event.t - first)) / Math.max((count - 1) * DAY, 1);
        const right = ex > 880;
        return (
          <g key={`${event.date}${event.label}`}>
            <line className="tr-event-line" x1={ex} y1={i % 2 ? 16 : 28} x2={ex} y2="300" />
            <text className="tr-event-label" x={ex + (right ? -5 : 5)} y={i % 2 ? 12 : 24} textAnchor={right ? "end" : "start"}>
              {shortTitle(event.label, 34)}
              <title>{`${event.date} · ${event.label} (${event.topic})`}</title>
            </text>
          </g>
        );
      })}
    </svg>
    </div>
  );
}

// ---- B. sentiment and momentum quadrant ------------------------------------------------------------------------
export function QuadrantChart({ model, selectedId, onSelect }) {
  const [hover, setHover] = useState(null);
  const L = 70;
  const R = 1070;
  const T = 24;
  const B = 440;
  const points = model.topics.flatMap((topic) => [topic, ...topic.trail, topic.model?.end, topic.ai, topic.blend].filter(Boolean));
  const round = (value, floor) => Math.max(floor, Math.ceil((value + 4) / 10) * 10);
  const xr = Math.min(100, round(Math.max(0, ...points.map((p) => p.x)), 30));
  const xl = Math.min(100, round(Math.max(0, ...points.map((p) => -p.x)), 20));
  const unit = (R - L) / (xl + xr);
  const cx = L + xl * unit;
  const cy = (T + B) / 2;
  const yMax = model.yMax;
  const unitY = (cy - T) / yMax;
  const X = (v) => cx + Math.max(-xl, Math.min(xr, v)) * unit;
  const Y = (v) => cy - Math.max(-yMax, Math.min(yMax, v)) * unitY;
  const yTick = Math.round((yMax * 2) / 3 / 10) * 10;
  const xTicks = [-xl, 0, Math.round(xr / 2 / 10) * 10, xr].filter((value, i, list) => list.indexOf(value) === i);
  // Name each bubble where the name is clear of the other bubbles and of names already placed: below it if
  // possible, otherwise above or to a side. The largest topics choose first.
  const discs = model.topics.map((topic) => ({ id: topic.id, x: X(topic.x), y: Y(topic.y), r: 8 + topic.attention * 0.42 + (topic.manipulationRisk === "high" ? 6 : 0) }));
  const labels = new Map();
  const taken = [];
  [...model.topics]
    .sort((a, b) => b.attention - a.attention)
    .forEach((topic) => {
      const disc = discs.find((item) => item.id === topic.id);
      const text = shortTitle(topic.title, 28);
      const w = text.length * 6.4 + 8;
      const h = 15;
      const options = [
        { x: disc.x, y: disc.y + disc.r + 15, anchor: "middle" },
        { x: disc.x, y: disc.y - disc.r - 7, anchor: "middle" },
        { x: disc.x + disc.r + 6, y: disc.y + 4, anchor: "start" },
        { x: disc.x - disc.r - 6, y: disc.y + 4, anchor: "end" },
        { x: disc.x + disc.r * 0.75 + 4, y: disc.y + disc.r * 0.75 + 12, anchor: "start" },
        { x: disc.x - disc.r * 0.75 - 4, y: disc.y + disc.r * 0.75 + 12, anchor: "end" },
        { x: disc.x + disc.r * 0.75 + 4, y: disc.y - disc.r * 0.75 - 4, anchor: "start" },
        { x: disc.x - disc.r * 0.75 - 4, y: disc.y - disc.r * 0.75 - 4, anchor: "end" }
      ].map((option) => {
        const x0 = option.anchor === "middle" ? option.x - w / 2 : option.anchor === "start" ? option.x : option.x - w;
        const box = { x0, x1: x0 + w, y0: option.y - h + 3, y1: option.y + 3 };
        let cost = box.x0 < L + 2 || box.x1 > R - 2 || box.y0 < T + 2 || box.y1 > B - 2 ? 4000 : 0;
        for (const other of taken) {
          const ox = Math.min(box.x1, other.x1) - Math.max(box.x0, other.x0);
          const oy = Math.min(box.y1, other.y1) - Math.max(box.y0, other.y0);
          if (ox > 0 && oy > 0) cost += 40 + ox * oy;
        }
        for (const other of discs) {
          if (other.id === topic.id) continue;
          const nx = Math.max(box.x0, Math.min(other.x, box.x1));
          const ny = Math.max(box.y0, Math.min(other.y, box.y1));
          const inside = other.r - Math.hypot(other.x - nx, other.y - ny);
          if (inside > 0) cost += 20 + inside * 12;
        }
        return { ...option, box, cost };
      });
      const best = options.reduce((a, b) => (b.cost < a.cost ? b : a));
      taken.push(best.box);
      labels.set(topic.id, { ...best, text });
    });

  return (
    <svg viewBox="0 0 1100 490" role="img" aria-label="Topics by attention momentum and net sentiment">
      <defs>
        <marker id="tr-ai-arrow" markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="12" refX="5" refY="5" orient="auto">
          <path className="tr-ai-head" d="M1,1L9,5L1,9Q3.5,5 1,1Z" />
        </marker>
      </defs>
      <rect className="tr-quad-bull" x={cx} y={T} width={R - cx} height={cy - T} />
      <rect className="tr-quad-bear" x={cx} y={cy} width={R - cx} height={B - cy} />
      <rect className="tr-frame" x={L} y={T} width={R - L} height={B - T} rx="8" />
      <line className="tr-frame" x1={cx} y1={T} x2={cx} y2={B} />
      <line className="tr-frame" x1={L} y1={cy} x2={R} y2={cy} />
      <text className="tr-quad-note tr-ink-bullish" x={R - 12} y={T + 20} textAnchor="end">Gaining attention · bullish</text>
      <text className="tr-quad-note tr-ink-bearish" x={R - 12} y={B - 12} textAnchor="end">Gaining attention · bearish</text>
      <text className="tr-quad-note" x={L + 12} y={T + 20}>Losing attention</text>
      {xTicks.map((value) => (
        <text key={value} className="tr-axis" x={X(value)} y={B + 18} textAnchor="middle">{signed(value)}</text>
      ))}
      {[-yTick, 0, yTick].map((value) => (
        <text key={value} className="tr-axis" x={L - 10} y={Y(value) + 4} textAnchor="end">{signed(value)}</text>
      ))}
      <text className="tr-axis-title" x={(L + R) / 2} y={B + 38} textAnchor="middle">
        Attention momentum ({RADAR_MOMENTUM_DAYS}-day change in the attention index, points)
      </text>
      <text className="tr-axis-title" x="18" y={cy} textAnchor="middle" transform={`rotate(-90 18 ${cy})`}>Net sentiment</text>

      {model.topics.map((topic) => {
        const c = [X(topic.x), Y(topic.y)];
        const r = 8 + topic.attention * 0.42;
        const risky = topic.manipulationRisk === "high";
        const on = hover === topic.id;
        const H = topic.trail.map((point) => [X(point.x), Y(point.y)]);
        const n = H.length;
        const end = topic.blend ? [X(topic.blend.x), Y(topic.blend.y)] : null;
        const M = topic.model ? [[X(topic.model.mid.x), Y(topic.model.mid.y)], [X(topic.model.end.x), Y(topic.model.end.y)]] : null;
        const G = topic.ai ? [X(topic.ai.x), Y(topic.ai.y)] : null;
        const norm = (p, q) => {
          const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
          return [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
        };
        // Model range: 80% outside, 50% inside, from the spread of the model's own errors.
        let cone = null;
        if (M) {
          const wd = Math.max(12, Math.min(52, (1.2816 * Math.hypot(topic.model.sigmaX * unit, topic.model.sigmaY * unitY)) / Math.SQRT2));
          if (Math.hypot(M[1][0] - c[0], M[1][1] - c[1]) < 10) {
            cone = { wd, round: true, labelAt: [c[0], c[1] - r - wd - 4] };
          } else {
            const t0 = norm(c, M[1]);
            const t1 = norm(M[0], M[1]);
            const path = (w) => {
              const up = [c, [M[0][0] - t0[1] * w * 0.5, M[0][1] + t0[0] * w * 0.5], [M[1][0] - t1[1] * w, M[1][1] + t1[0] * w]];
              const lo = [[M[1][0] + t1[1] * w, M[1][1] - t1[0] * w], [M[0][0] + t0[1] * w * 0.5, M[0][1] - t0[0] * w * 0.5], c];
              const cap = (point) => at([point[0] + t1[0] * w * 1.3, point[1] + t1[1] * w * 1.3]);
              return `M${at(c)}${seg(up, 0)}${seg(up, 1)}C${cap(up[2])} ${cap(lo[0])} ${at(lo[0])}${seg(lo, 0)}${seg(lo, 1)}Z`;
            };
            const side = G && t0[0] * (G[1] - c[1]) - t0[1] * (G[0] - c[0]) > 0 ? 1 : -1;
            cone = { wd, path, labelAt: [M[1][0] + side * t1[1] * (wd + 12), M[1][1] - side * t1[0] * (wd + 12)] };
          }
        }
        // The blended path leaves the bubble along the model's curve and ends at the blend point.
        const future = end
          ? [M ? [(M[0][0] + (c[0] + end[0]) / 2) / 2, (M[0][1] + (c[1] + end[1]) / 2) / 2] : [(c[0] + end[0]) / 2, (c[1] + end[1]) / 2], end]
          : [];
        const whole = [...H, ...future];
        const gu = G && Math.hypot(G[0] - c[0], G[1] - c[1]) > 6 ? norm(c, G) : null;
        const r0 = r + (risky ? 12 : 6);
        const r1 = r0 + 46;
        const bend = gu && M ? (norm(c, M[1])[0] * gu[1] - norm(c, M[1])[1] * gu[0] > 0 ? 1 : -1) : 1;
        const blendWord = topic.blend?.basis === "blend" ? "Blend" : topic.blend?.basis === "model" ? "Model" : "AI call";
        return (
          <g
            key={topic.id}
            className="tr-topic"
            opacity={hover && !on ? 0.12 : 1}
            onMouseEnter={() => setHover(topic.id)}
            onMouseLeave={() => setHover(null)}
            onClick={() => onSelect(topic.id)}
          >
            {cone?.round ? (
              <>
                <circle className={`tr-fill-${topic.tone}`} cx={c[0]} cy={c[1]} r={r + cone.wd} opacity="0.08" />
                <circle className={`tr-fill-${topic.tone}`} cx={c[0]} cy={c[1]} r={r + cone.wd * 0.45} opacity="0.12" />
              </>
            ) : cone ? (
              <>
                <path className={`tr-fill-${topic.tone}`} d={cone.path(cone.wd)} opacity="0.08">
                  <title>{`${topic.title} · model projection, next ${RADAR_HORIZON_RUNS} runs · outer band 80%, inner band 50%`}</title>
                </path>
                <path className={`tr-fill-${topic.tone}`} d={cone.path(cone.wd * 0.45)} opacity="0.12" pointerEvents="none" />
              </>
            ) : null}
            {on ? (
              <>
                {H.slice(0, -1).map((point, i) => (
                  <path
                    key={i}
                    className={`tr-stroke-${topic.tone}`}
                    d={`M${at(point)}${seg(whole, i)}`}
                    fill="none"
                    strokeLinecap="round"
                    strokeWidth={(1 + (1.8 * i) / n).toFixed(2)}
                    opacity={(0.14 + (0.6 * i) / n).toFixed(2)}
                  />
                ))}
                {gu ? (
                  <path
                    className="tr-ai-line"
                    d={`M${at([c[0] + gu[0] * r0, c[1] + gu[1] * r0])}Q${at([c[0] + gu[0] * ((r0 + r1) / 2) - gu[1] * bend * 10, c[1] + gu[1] * ((r0 + r1) / 2) + gu[0] * bend * 10])} ${at([c[0] + gu[0] * r1, c[1] + gu[1] * r1])}`}
                    markerEnd="url(#tr-ai-arrow)"
                  />
                ) : G ? (
                  <circle className="tr-ai-line" cx={c[0]} cy={c[1]} r={r0 + 4} strokeDasharray="2 5" />
                ) : null}
                {end ? (
                  <>
                    <path
                      className={`tr-stroke-${topic.tone}`}
                      d={`M${at(c)}${future.map((_, i) => seg(whole, n - 1 + i)).join("")}`}
                      fill="none"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeDasharray="0.1 7"
                    />
                    <circle className={`tr-hollow tr-stroke-${topic.tone}`} cx={end[0]} cy={end[1]} r="5" />
                    <text className="tr-float" x={end[0] + (end[0] < c[0] ? -9 : 9)} y={end[1] + 4} textAnchor={end[0] < c[0] ? "end" : "start"}>{blendWord}</text>
                  </>
                ) : null}
                {cone ? <text className="tr-float" x={cone.labelAt[0]} y={cone.labelAt[1] + 4} textAnchor="middle">80% range</text> : null}
                {G ? (
                  <text
                    className="tr-float tr-ink-ai"
                    x={gu ? c[0] + gu[0] * (r1 + 16) : c[0]}
                    y={(gu ? c[1] + gu[1] * (r1 + 16) : c[1] - r0 - 12) + 4}
                    textAnchor={gu ? (gu[0] > 0.3 ? "start" : gu[0] < -0.3 ? "end" : "middle") : "middle"}
                  >
                    {topic.agreement ? `${PLATFORM[topic.platform]}: ${topic.agreement}` : gu ? `${PLATFORM[topic.platform]} call` : `${PLATFORM[topic.platform]}: no change`}
                  </text>
                ) : null}
                {H.slice(0, -1).map((point, i) => (
                  <circle
                    key={i}
                    className={i === 0 ? `tr-hollow tr-stroke-${topic.tone}` : `tr-fill-${topic.tone}`}
                    cx={point[0]}
                    cy={point[1]}
                    r={i === 0 ? 3.5 : (1.8 + (1.9 * i) / n).toFixed(1)}
                    opacity={i === 0 ? 0.6 : (0.3 + (0.6 * i) / n).toFixed(2)}
                  >
                    <title>{`${topic.title} · run ${i + 1} of ${n} · ${stamp(topic.trail[i].recordedAt)} · momentum ${signed(topic.trail[i].x)} · net sentiment ${signed(topic.trail[i].y)}`}</title>
                  </circle>
                ))}
              </>
            ) : null}
            {risky ? <circle className="tr-risk-ring" cx={c[0]} cy={c[1]} r={r + 6} /> : null}
            <circle className={`tr-bubble tr-fill-${topic.tone} ${topic.id === selectedId ? "selected" : ""}`} cx={c[0]} cy={c[1]} r={r}>
              <title>{`${topic.title} · ${SOURCE[topic.sourceType]} · ${PLATFORM[topic.platform]} · attention ${topic.attention}${topic.attentionBasis === "estimated" ? " (est.)" : ""} · momentum ${signed(topic.x)} · net sentiment ${signed(topic.y)} · ${topic.runs} run${topic.runs === 1 ? "" : "s"}`}</title>
            </circle>
            <text className="tr-bubble-value" x={c[0]} y={c[1] + 4} textAnchor="middle">{topic.attention}</text>
          </g>
        );
      })}
      {model.topics.map((topic) => {
        const label = labels.get(topic.id);
        return (
          <text key={topic.id} className="tr-bubble-label" x={label.x} y={label.y} textAnchor={label.anchor} opacity={hover && hover !== topic.id ? 0.12 : 1}>
            {label.text}
          </text>
        );
      })}
    </svg>
  );
}

// ---- C. relation network ---------------------------------------------------------------------------------------
const NET_W = 760;
const NET_H = 440;

// `frozenLayout` ({ positions: [[id, point]], frame }): a page snapshot's copy, the laid-out graph of the date that was
// shown, so a snapshot keeps the drawn network and not the topic history it was built from.
export function NetworkChart({ prepared, topicIndex, steps, step, selectedId, onSelect, palette, dark, similar = [], frozenLayout = null }) {
  const [hover, setHover] = useState(null);
  const { wrap, tip, show, hide } = useTip();
  // One layout for every stop of the replay, so a node keeps its place while the slider moves.
  const positions = useMemo(() => {
    if (frozenLayout) return new Map(frozenLayout.positions);
    const nodes = new Map();
    const edges = new Map();
    for (const day of steps) {
      const frame = networkAt(prepared, topicIndex, day);
      frame.nodes.forEach((node) => nodes.set(node.id, node));
      frame.edges.forEach((edge) => edges.set(edge.id, edge));
    }
    const degree = new Map();
    edges.forEach((edge) => [edge.source, edge.target].forEach((id) => degree.set(id, (degree.get(id) ?? 0) + 1)));
    return layoutNetwork([...nodes.values()].map((node) => ({ ...node, degree: degree.get(node.id) ?? 0 })), [...edges.values()], { width: NET_W, height: NET_H });
  }, [prepared, topicIndex, steps, frozenLayout]);
  const frame = useMemo(
    () => frozenLayout?.frame ?? networkAt(prepared, topicIndex, steps[step] ?? Date.now()),
    [prepared, topicIndex, steps, step, frozenLayout]
  );
  const snapRef = useSnapshotChart("tr-network", () => ({
    frozenLayout: { positions: [...positions].filter(([id]) => frame.nodes.some((node) => node.id === id)), frame },
    selectedId,
    palette,
    dark,
    similar
  }));
  const rootRef = useCallback(
    (el) => {
      wrap.current = el;
      snapRef(el);
    },
    [wrap, snapRef]
  );
  const byId = new Map(frame.nodes.map((node) => [node.id, node]));
  const mid = dark ? [70, 92, 100] : [196, 208, 214];
  const colour = (value) => {
    const edge = value < 0 ? PALETTES[palette].neg : PALETTES[palette].pos;
    const t = Math.min(1, Math.abs(value) * 1.15);
    return `rgb(${mid.map((m, i) => Math.round(m + (edge[i] - m) * t)).join(",")})`;
  };
  const near = hover ? new Set([hover, ...frame.edges.filter((edge) => edge.source === hover || edge.target === hover).flatMap((edge) => [edge.source, edge.target])]) : null;

  const edgeTip = (edge) => {
    const a = byId.get(edge.source);
    const b = byId.get(edge.target);
    return (
      <>
        <div className="tr-tip-title">
          {shortTitle(a.label, 26)} <i>↔</i> {shortTitle(b.label, 26)}
          <span className="tr-tip-value" style={{ background: colour(edge.value) }}>{signed(edge.value, 2)}</span>
        </div>
        <p className="tr-tip-why">{edge.reason}</p>
        <div className="tr-tip-facts">
          <Fact label="Direction">{edge.direction === "supports" ? "Supports (moves with)" : "Opposes (moves against)"}</Fact>
          <Fact label="Strength">{strengthWord(edge.value)} · {edge.strength} of 100</Fact>
          <Fact label="Basis">AI assessment</Fact>
          <Fact label="Reported by">{PLATFORM[edge.platform]} · {shortTitle(edge.reportedBy, 22)}</Fact>
          <Fact label="First observed">{stamp(edge.firstSeen)}</Fact>
          <Fact label="As of">{stamp(edge.asOf)}</Fact>
        </div>
        <div className="tr-tip-head">Supporting sources</div>
        {edge.sources.length ? edge.sources.map((source) => <div key={source} className="tr-tip-item">{source}</div>) : <div className="tr-tip-item muted">None filed with this link.</div>}
        {edge.alsoReported ? (
          <div className="tr-tip-item muted">
            Also reported from {shortTitle(edge.alsoReported.reportedBy, 24)} at {signed(edge.alsoReported.value, 2)}: {edge.alsoReported.reason}
          </div>
        ) : null}
        {b.kind === "unresearched" || a.kind === "unresearched" ? <div className="tr-tip-item muted">The grey node is a theme HedgeHub holds no topic for yet.</div> : null}
      </>
    );
  };

  const similarTip = (pair) => (
    <>
      <div className="tr-tip-title">
        {shortTitle(pair.a.title, 26)} <i>≈</i> {shortTitle(pair.b.title, 26)}
        <span className="tr-tip-value tr-bg-similar">{pair.score.toFixed(2)}</span>
      </div>
      <p className="tr-tip-why">These two topics may tell the same story. The score only flags the pair; the AI decides on its next run, or an admin can decide below.</p>
      <div className="tr-tip-facts">
        <Fact label="Text similarity">{pair.text.toFixed(2)}</Fact>
        <Fact label="Shared signals">+{pair.bonus.toFixed(2)}</Fact>
        <Fact label="Basis">HedgeHub calculation</Fact>
      </div>
      <div className="tr-tip-head">What they share</div>
      <div className="tr-tip-item">{sharedText(pair)}</div>
    </>
  );

  return (
    <div className="tr-net" ref={rootRef} data-dark={dark ? "1" : "0"}>
      <Tip tip={tip} />
      <svg viewBox={`0 0 ${NET_W} ${NET_H}`} role="img" aria-label="Links between topics and tickers">
        <rect className="tr-net-bg" x="0" y="0" width={NET_W} height={NET_H} rx="12" />
        {frame.edges.length === 0 ? (
          <text className="tr-axis-title" x={NET_W / 2} y={NET_H - 18} textAnchor="middle">No links were filed with the snapshots on this date.</text>
        ) : null}
        <g fill="none" strokeLinecap="round">
          {frame.edges.map((edge, i) => {
            const a = positions.get(edge.source);
            const b = positions.get(edge.target);
            if (!a || !b) return null;
            const k = (i % 2 ? 1 : -1) * (0.14 + (i % 5) * 0.03);
            const d = `M${a.x.toFixed(1)},${a.y.toFixed(1)}Q${((a.x + b.x) / 2 - (b.y - a.y) * k).toFixed(1)},${((a.y + b.y) / 2 + (b.x - a.x) * k).toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
            const lit = tip?.key === edge.id || (hover && (edge.source === hover || edge.target === hover));
            const dim = (tip && tip.key !== edge.id) || (hover && !lit);
            return (
              <g key={edge.id}>
                <path d={d} stroke={colour(edge.value)} strokeWidth={(1 + Math.abs(edge.value) * 4.2).toFixed(1)} opacity={dim ? 0.08 : lit ? 1 : 0.9} />
                <path className="tr-hit" d={d} onMouseMove={(event) => show(event, edgeTip(edge), edge.id)} onMouseLeave={hide} />
              </g>
            );
          })}
        </g>
        {similar.map((pair) => {
          const a = byId.has(`t:${pair.a.id}`) ? positions.get(`t:${pair.a.id}`) : null;
          const b = byId.has(`t:${pair.b.id}`) ? positions.get(`t:${pair.b.id}`) : null;
          if (!a || !b) return null;
          const d = `M${a.x.toFixed(1)},${a.y.toFixed(1)}L${b.x.toFixed(1)},${b.y.toFixed(1)}`;
          return (
            <g key={`similar-${pair.key}`} opacity={tip && tip.key !== pair.key ? 0.25 : 1}>
              <path className="tr-similar" d={d} />
              <text className="tr-similar-label" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 6} textAnchor="middle">Merge?</text>
              <path className="tr-hit" d={d} onMouseMove={(event) => show(event, similarTip(pair), pair.key)} onMouseLeave={hide} />
            </g>
          );
        })}
        {frame.nodes.map((node) => {
          const p = positions.get(node.id);
          if (!p) return null;
          const focal = node.topicId != null && node.topicId === selectedId && (node.kind === "social" || node.kind === "news");
          const r = node.kind === "ticker" ? 20 : node.kind === "social" || node.kind === "news" ? 12 + (node.attention ?? 0) * 0.07 : 11;
          const clickable = node.kind === "social" || node.kind === "news";
          return (
            <g
              key={node.id}
              className="tr-node"
              opacity={near && !near.has(node.id) ? 0.2 : 1}
              style={{ cursor: clickable ? "pointer" : "default" }}
              onMouseEnter={() => setHover(node.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => clickable && onSelect(node.topicId)}
            >
              {focal ? (
                <rect className="tr-ring tr-ring-focal" x={p.x - 15} y={p.y - 15} width="30" height="30" rx="3" transform={`rotate(45 ${p.x} ${p.y})`} />
              ) : (
                <circle className={`tr-ring tr-ring-${node.kind}`} cx={p.x} cy={p.y} r={r} />
              )}
              <text
                className={`tr-node-label ${node.kind === "ticker" ? "inside" : ""} ${focal ? "focal" : ""}`}
                x={p.x}
                y={node.kind === "ticker" ? p.y + 4 : p.y + r + (focal ? 24 : 16)}
                textAnchor="middle"
              >
                {node.kind === "ticker" ? node.label : shortTitle(node.label, 24)}
              </text>
              <title>
                {node.kind === "unresearched"
                  ? `${node.label} · named in a link, no topic in HedgeHub yet`
                  : node.kind === "unanalysed"
                    ? `${node.label} · a HedgeHub topic with no analysis snapshot in this view`
                    : node.kind === "ticker"
                      ? `${node.label} · ticker`
                      : `${node.label} · attention ${node.attention}`}
              </title>
            </g>
          );
        })}
      </svg>
      <div className="tr-legend">
        <span className="tr-scale">
          <i style={{ background: `linear-gradient(90deg, ${[-1, -0.5, 0, 0.5, 1].map(colour).join(",")})` }} />
          −1 opposes · +1 supports · line weight = strength
        </span>
        <span><i className="tr-key tr-key-focal" />Selected topic</span>
        <span><i className="tr-key tr-key-social" />Social topic</span>
        <span><i className="tr-key tr-key-news" />News topic</span>
        <span><i className="tr-key tr-key-ticker" />Ticker</span>
        <span><i className="tr-key tr-key-unresearched" />Not yet researched</span>
        {similar.length ? <span><i className="tr-key tr-key-similar" />Possible duplicate</span> : null}
      </div>
    </div>
  );
}

// What a possible-duplicate pair has in common besides its wording, as one line.
function sharedText(pair) {
  const parts = [];
  if (pair.shared.tickers.length) parts.push(`${pair.shared.tickers.length > 1 ? "tickers" : "ticker"} ${pair.shared.tickers.join(", ")}`);
  if (pair.shared.eventDates.length) parts.push(`${pair.shared.eventDates.length > 1 ? "dated events on" : "a dated event on"} ${pair.shared.eventDates.join(", ")}`);
  if (pair.shared.links.length) parts.push(`${pair.shared.links.length} evidence ${pair.shared.links.length > 1 ? "links" : "link"}`);
  return parts.length ? `Both name ${parts.join("; ")}.` : "Wording only: no ticker, dated event or evidence link in common.";
}

// Possible duplicates waiting for a decision, and the decisions taken so far. The AI leads: it is shown the same
// pairs on its next run. An admin can also decide here; a merge cannot be undone, so it asks for confirmation.
function Duplicates({ similar, decisions, topicIndex, canDecide, sample, onDecide, onSelect }) {
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const titleOf = (id) => topicIndex.find((topic) => topic.id === id)?.title ?? `Topic ${id}`;
  const send = async (topicId, otherTopicId, decision) => {
    setBusy(true);
    setFailure("");
    try {
      await onDecide(topicId, otherTopicId, decision);
      setConfirm(null);
    } catch (error) {
      setFailure(error.message);
    } finally {
      setBusy(false);
    }
  };
  const recent = [...decisions].sort((a, b) => Date.parse(b.decidedAt) - Date.parse(a.decidedAt)).slice(0, 6);
  if (!similar.length && !recent.length) return null;

  return (
    <div className="tr-dupes">
      <div className="tr-dupes-head">
        <h3>Possible duplicates</h3>
        <p>
          Topics whose text and signals overlap enough to be the same story (score 0.35 or more, at most five pairs). The AI is shown these pairs on its
          next run and decides; {canDecide ? "you can also decide here." : sample ? "an admin can also decide on the live page." : "an admin can also decide here."} A merge cannot be undone.
        </p>
      </div>
      {failure ? <div className="notice">{failure}</div> : null}
      {similar.length ? (
        <ul className="tr-dupe-list">
          {similar.map((pair) => {
            const asking = confirm?.key === pair.key ? confirm : null;
            return (
              <li key={pair.key}>
                <div className="tr-dupe-pair">
                  <span className="tr-dupe-score" title="Similarity score, 0 to 1">{pair.score.toFixed(2)}</span>
                  <div>
                    <div className="tr-dupe-titles">
                      <button type="button" className="tr-link" onClick={() => onSelect(pair.a.id)}>{pair.a.title}</button>
                      <i>≈</i>
                      <button type="button" className="tr-link" onClick={() => onSelect(pair.b.id)}>{pair.b.title}</button>
                    </div>
                    <div className="tr-dupe-why">
                      Text similarity {pair.text.toFixed(2)}, shared signals +{pair.bonus.toFixed(2)}. {sharedText(pair)}
                    </div>
                  </div>
                </div>
                {canDecide ? (
                  asking ? (
                    <div className="tr-dupe-actions confirm">
                      <span>
                        Fold <b>{shortTitle(asking.from.title, 34)}</b> into <b>{shortTitle(asking.into.title, 34)}</b>? This cannot be undone, and the folded topic takes no more snapshots.
                      </span>
                      <button type="button" className="primary" disabled={busy} onClick={() => send(asking.into.id, asking.from.id, "merged")}>Confirm merge</button>
                      <button type="button" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
                    </div>
                  ) : (
                    <div className="tr-dupe-actions">
                      <button type="button" disabled={busy} onClick={() => setConfirm({ key: pair.key, into: pair.a, from: pair.b })}>Merge into “{shortTitle(pair.a.title, 22)}”</button>
                      <button type="button" disabled={busy} onClick={() => setConfirm({ key: pair.key, into: pair.b, from: pair.a })}>Merge into “{shortTitle(pair.b.title, 22)}”</button>
                      <button type="button" disabled={busy} onClick={() => send(pair.a.id, pair.b.id, "separate")}>Keep separate</button>
                    </div>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="tr-none">No pair is waiting for a decision.</p>
      )}
      {recent.length ? (
        <div className="tr-dupe-log">
          <div className="tr-tip-head">Decisions so far</div>
          {recent.map((decision) => {
            const intoId = decision.intoTopicId;
            const fromId = intoId === decision.topicAId ? decision.topicBId : decision.topicAId;
            const who = decision.decidedBy === "ai" ? PLATFORM[decision.decider] ?? "AI" : decision.decider ?? "Admin";
            return (
              <div key={decision.id} className="tr-dupe-row">
                <span className={`tr-dupe-tag ${decision.decision}`}>{decision.decision === "merged" ? "Merged" : "Kept separate"}</span>
                <span>
                  {decision.decision === "merged"
                    ? <>{titleOf(fromId)} <i>→</i> {titleOf(intoId)}</>
                    : <>{titleOf(decision.topicAId)} <i>≠</i> {titleOf(decision.topicBId)}</>}
                </span>
                <em>
                  {who} · {stamp(decision.decidedAt)}{decision.score != null ? ` · score ${Number(decision.score).toFixed(2)}` : ""}
                </em>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

// ---- D. lifecycle timeline -------------------------------------------------------------------------------------
export function TimelineChart({ model, selectedId, onSelect }) {
  const { wrap, tip, show, hide } = useTip();
  const L = 230;
  const R = 1080;
  const LANE = 64;
  const TOP = 34;
  const earliest = Math.min(...model.lanes.map((lane) => lane.versions[0].from));
  const from = Math.min(Math.max(model.from, earliest - 2 * DAY), model.to - 14 * DAY);
  const x = (t) => L + ((R - L) * (Math.max(from, Math.min(model.to, t)) - from)) / (model.to - from);
  const height = TOP + model.lanes.length * LANE + 30;
  const laneY = new Map(model.lanes.map((lane, i) => [lane.id, TOP + i * LANE]));
  const spanDays = (model.to - from) / DAY;
  const tickDays = Math.max(1, Math.round(spanDays / 7));
  const ticks = [];
  for (let t = Math.ceil(from / DAY) * DAY; t <= model.to; t += tickDays * DAY) ticks.push(t);
  const ribbons = model.lanes.flatMap((lane) =>
    lane.lineage
      .filter((item) => item.shown)
      .map((item) => {
        const source = model.lanes.find((other) => other.id === item.topicId);
        const x2 = x(item.at);
        const x1 = Math.max(L, Math.min(item.relation === "merged" ? x(source.versions.at(-1).lastT) : x2, x2 - 44));
        return { key: `${lane.id}-${item.topicId}`, x1, x2, y1: laneY.get(source.id) + 19, y2: laneY.get(lane.id) + 19, label: title(item.relation), from: source.title, to: lane.title };
      })
  );

  return (
    <div className="tr-lanes" ref={wrap}>
      <Tip tip={tip} />
      <svg viewBox={`0 0 1100 ${height}`} role="img" aria-label="Topic versions and lineage over time">
        {ticks.map((t) => (
          <g key={t}>
            <line className="tr-grid" x1={x(t)} y1="14" x2={x(t)} y2={height - 26} />
            <text className="tr-axis" x={x(t)} y={height - 8} textAnchor="middle">{dayLabel(t)}</text>
          </g>
        ))}
        <line className="tr-today" x1={R} y1="8" x2={R} y2={height - 26} />
        <text className="tr-today-label" x={R - 6} y="22" textAnchor="end">Today</text>
        {ribbons.map((ribbon) => {
          const m = (ribbon.x1 + ribbon.x2) / 2;
          const h = 8;
          return (
            <g key={ribbon.key}>
              <path
                className="tr-ribbon"
                d={`M${ribbon.x1},${ribbon.y1 - h}C${m},${ribbon.y1 - h} ${m},${ribbon.y2 - h} ${ribbon.x2},${ribbon.y2 - h}L${ribbon.x2},${ribbon.y2 + h}C${m},${ribbon.y2 + h} ${m},${ribbon.y1 + h} ${ribbon.x1},${ribbon.y1 + h}Z`}
              >
                <title>{`${ribbon.label}: ${ribbon.from} → ${ribbon.to}`}</title>
              </path>
            </g>
          );
        })}
        {model.lanes.map((lane) => {
          const y = laneY.get(lane.id);
          const current = lane.versions.at(-1).version;
          const gone = lane.lineage.filter((item) => !item.shown);
          return (
            <g key={lane.id}>
              <line className="tr-grid" x1="14" y1={y - 8} x2={R} y2={y - 8} />
              <text className={`tr-lane-title ${lane.id === selectedId ? "selected" : ""}`} x="14" y={y + 15} onClick={() => onSelect(lane.id)}>
                {shortTitle(lane.title, 30)}
                <title>{lane.title}</title>
              </text>
              <text className="tr-axis" x="14" y={y + 31}>
                {lane.mergedInto ? `Merged into ${shortTitle(lane.mergedInto.title, 24)}` : `${SOURCE[lane.sourceType]} · ${lane.live ? `current v${current}` : `last analysed at v${current}`}`}
              </text>
              {gone.length ? (
                <text className="tr-ribbon-label plain" x="14" y={y + 45}>
                  {title(gone[0].relation)} from: {shortTitle(gone[0].title, 24)}
                  <title>{gone.map((item) => `${title(item.relation)} from ${item.title}`).join(" · ")}</title>
                </text>
              ) : null}
              {lane.versions.map((version) => {
                const x1 = x(version.from);
                const width = Math.max(7, x(version.to) - x1 - 3);
                return (
                  <g key={version.version}>
                    <rect
                      className={`tr-version tr-stage-${version.stage} ${version.open ? "open" : ""}`}
                      x={x1 + 1.5}
                      y={y + 8}
                      width={width}
                      height="22"
                      rx="5"
                      onMouseMove={(event) =>
                        show(
                          event,
                          <>
                            <div className="tr-tip-title">
                              {shortTitle(lane.title, 30)}
                              <span className={`tr-tip-value tr-stage-${version.stage}`}>v{version.version} of {current}</span>
                            </div>
                            <p className="tr-tip-why"><b>{version.title}</b></p>
                            <div className="tr-tip-facts">
                              <Fact label="Period">{dayLabel(version.from)} to {version.open ? "present" : dayLabel(version.to)}</Fact>
                              <Fact label="Stage">{title(version.stage)}</Fact>
                              <Fact label="Filed by">{version.platforms.map((platform) => PLATFORM[platform]).join(", ")}</Fact>
                              <Fact label="Runs in version">{version.runs}</Fact>
                            </div>
                            <div className="tr-tip-head">Reason for this version</div>
                            <div className="tr-tip-item">{version.reason ?? "Not recorded."}</div>
                          </>,
                          `${lane.id}-${version.version}`
                        )
                      }
                      onMouseLeave={hide}
                      onClick={() => onSelect(lane.id)}
                    />
                    {width > 24 ? <text className="tr-version-no" x={x1 + 9} y={y + 23}>v{version.version}</text> : null}
                    {width > 64 ? <text className="tr-version-title" x={x1 + 4} y={y + 44}>{shortTitle(version.title, Math.floor(width / 6.2))}</text> : null}
                  </g>
                );
              })}
              {lane.events.map((event) => (
                <path key={`${event.date}${event.label}`} className="tr-event-mark" d="M0,-5L4,0L0,5L-4,0Z" transform={`translate(${x(event.t)},${y + 2})`}>
                  <title>{`${event.date} · ${event.label}`}</title>
                </path>
              ))}
            </g>
          );
        })}
        {ribbons.map((ribbon) => (
          <text key={ribbon.key} className="tr-ribbon-label" x={(ribbon.x1 + ribbon.x2) / 2 + 9} y={(ribbon.y1 + ribbon.y2) / 2 + 12}>{ribbon.label}</text>
        ))}
      </svg>
    </div>
  );
}

// ---- the selected topic ----------------------------------------------------------------------------------------
function Evidence({ heading, items, empty }) {
  return (
    <div className="tr-block">
      <h4>{heading}</h4>
      {items?.length ? (
        items.map((item, i) => (
          <p key={i}>
            {item.text}
            <span>
              {[item.source, item.date].filter(Boolean).join(" · ")}
              {item.url ? <> · <a href={item.url} target="_blank" rel="noopener noreferrer">source ↗</a></> : null}
            </span>
          </p>
        ))
      ) : (
        <p className="muted">{empty}</p>
      )}
    </div>
  );
}

function TopicDetail({ topic, quadrant }) {
  const run = topic.latest;
  const point = quadrant.topics.find((item) => item.id === topic.id);
  const detail = run.detail ?? {};
  const versions = [];
  topic.runs.forEach((item) => {
    if (versions.at(-1)?.version !== item.version) versions.push({ version: item.version, title: item.versionTitle, reason: item.versionReason, at: item.t });
  });
  const outlookWord = { rising: "rising", steady: "steady", fading: "fading", improving: "turning more bullish", worsening: "turning more bearish" };
  return (
    <aside className="tr-drawer">
      <h3>{topic.title}</h3>
      <div className="tr-meta">
        {SOURCE[topic.sourceType]} · {PLATFORM[run.platform]} · as of {stamp(run.recordedAt)} · {topic.runs.length} run{topic.runs.length === 1 ? "" : "s"}
      </div>
      <div className="tr-kpis">
        <div><span>Attention index{run.attentionBasis === "estimated" ? " (est.)" : ""}</span><b>{run.attention}</b></div>
        <div><span>{RADAR_MOMENTUM_DAYS}-day change</span><b>{point ? signed(point.x) : "n/a"}</b></div>
        <div><span>Net sentiment</span><b className={`tr-ink-${point?.tone ?? "neutral"}`}>{signed(run.netSentiment)}</b></div>
        <div><span>Manipulation risk</span><b className={run.manipulationRisk === "high" ? "tr-ink-risk" : ""}>{title(run.manipulationRisk)}</b></div>
      </div>
      <div className="tr-chips">
        <span className={`tr-chip tr-stage-${run.stage}`}>{title(run.stage)}</span>
        <span className="tr-chip">v{run.version}{run.versionTitle ? ` · ${run.versionTitle}` : ""}</span>
      </div>
      {run.attentionOutlook ? (
        <div className="tr-block">
          <h4>{PLATFORM[run.platform]} outlook, next 5 trading days</h4>
          <p>
            Attention {outlookWord[run.attentionOutlook]}, sentiment {outlookWord[run.sentimentOutlook]}; conviction {run.outlookConviction}.
            {run.outlookReason ? ` ${run.outlookReason}` : ""}
          </p>
          {point?.blend ? (
            <p className="muted">
              Projected position: momentum {signed(point.blend.x)}, net sentiment {signed(point.blend.y)}
              {point.blend.basis === "blend"
                ? ` (trend model blended with the AI call at ${Math.round(AI_OUTLOOK_WEIGHT[point.ai.conviction] * 100)}% weight; the two ${point.agreement === "consistent" ? "agree" : "diverge"}).`
                : point.blend.basis === "ai"
                  ? " (AI call only; the trend model needs three runs)."
                  : " (trend model only)."}
            </p>
          ) : null}
        </div>
      ) : point?.blend ? (
        <div className="tr-block">
          <h4>Projection</h4>
          <p className="muted">Momentum {signed(point.blend.x)}, net sentiment {signed(point.blend.y)} (trend model only; no AI outlook was filed).</p>
        </div>
      ) : null}
      <div className="tr-block">
        <h4>Analysis</h4>
        <p className="tr-analysis">{run.analysis ?? "No analysis text was filed with the latest snapshot."}</p>
      </div>
      <Evidence heading="Confirmed" items={detail.confirmed} empty="Nothing filed as confirmed." />
      <Evidence heading="Unconfirmed" items={detail.unconfirmed} empty="Nothing filed as unconfirmed." />
      <div className="tr-block">
        <h4>Key sources</h4>
        {detail.voices?.length ? (
          detail.voices.map((voice) => (
            <p key={voice.name}>
              {voice.url ? <a href={voice.url} target="_blank" rel="noopener noreferrer">{voice.name}</a> : <b>{voice.name}</b>}
              <span>{[title(voice.kind), voice.note].filter(Boolean).join(" · ")}</span>
            </p>
          ))
        ) : (
          <p className="muted">None filed.</p>
        )}
      </div>
      {detail.events?.length ? (
        <div className="tr-block">
          <h4>Dated events</h4>
          {detail.events.map((event) => (
            <p key={`${event.date}${event.label}`}>{event.label}<span>{event.date}</span></p>
          ))}
        </div>
      ) : null}
      <div className="tr-block">
        <h4>Versions</h4>
        {versions.map((version) => (
          <p key={version.version}>
            <b>v{version.version}</b> {version.title ?? ""}
            <span>{[dayLabel(version.at), version.reason].filter(Boolean).join(" · ")}</span>
          </p>
        ))}
      </div>
    </aside>
  );
}

// ---- page ------------------------------------------------------------------------------------------------------
const Toggle = ({ label, value, options, onChange }) => (
  <span className="tr-toggle">
    <em>{label}</em>
    {options.map(([key, text]) => (
      <button key={key} type="button" className={key === value ? "on" : ""} onClick={() => onChange(key)}>{text}</button>
    ))}
  </span>
);

// The page's sections fold open and shut; which are open is remembered in the browser. The ladder, the movers and
// the matrix are for a quick look and start open; the map, the flow and the focused network are for digging deeper.
const FOLDS_KEY = "hh-social-news-open";
const FOLDS_DEFAULT = { ladder: true, movers: true, scatter: false, matrix: true, flow: false, focus: false };
function useFolds() {
  const [open, setOpen] = useState(() => {
    try {
      return { ...FOLDS_DEFAULT, ...JSON.parse(localStorage.getItem(FOLDS_KEY) ?? "{}") };
    } catch {
      return FOLDS_DEFAULT;
    }
  });
  const set = useCallback((id, value) => {
    setOpen((current) => {
      if (current[id] === value) return current;
      const next = { ...current, [id]: value };
      try {
        localStorage.setItem(FOLDS_KEY, JSON.stringify(next));
      } catch {
        // private mode: the choice lasts for this visit only
      }
      return next;
    });
  }, []);
  return [open, set];
}
const Fold = ({ id, title: heading, hint, open, onToggle, foldRef, children }) => (
  <details className="panel tr-panel tr-fold" open={open} ref={foldRef} onToggle={(event) => onToggle(id, event.currentTarget.open)}>
    <summary>
      <h2>{heading}</h2>
      {hint ? <span className="tr-fold-hint">{hint}</span> : null}
    </summary>
    {open ? children : null}
  </details>
);

export default function TopicRadar({ demo = false, theme = "light", isAdmin = false, symbol = "" }) {
  const [live, setLive] = useState(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [days, setDays] = useState(RADAR_WINDOWS[0]);
  const [source, setSource] = useState("all");
  const [picked, setPicked] = useState(null);
  const [palette, setPalette] = useState("blue");
  const [step, setStep] = useState(null);
  const [reloads, setReloads] = useState(0);
  const [folds, setFold] = useFolds();
  const [focus, setFocus] = useState(null);
  const [focusTrail, setFocusTrail] = useState([]);
  const focusRef = useRef(null);
  const timer = useRef(null);

  useEffect(() => {
    if (demo) return undefined;
    let current = true;
    fetch("/api/builder/topic-radar", { credentials: "same-origin" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
        return body;
      })
      .then((body) => current && (setLive(body), setError("")))
      .catch((failure) => current && setError(failure.message));
    return () => {
      current = false;
    };
  }, [demo, reloads]);
  useEffect(() => () => clearInterval(timer.current), []);

  const sample = demo || preview;
  const data = useMemo(() => (sample ? sampleTopicRadar() : live), [sample, live]);
  const now = useMemo(() => (data ? Date.parse(data.generatedAt) : Date.now()), [data]);
  const topics = useMemo(
    () => (symbol ? (data?.topics ?? []).filter((topic) => topicMentionsTicker(topic, symbol)) : data?.topics),
    [data, symbol]
  );
  const prepared = useMemo(() => prepareRadar(topics, { now, days, source }), [topics, now, days, source]);
  const stream = useMemo(() => streamModel(prepared, { now, days }), [prepared, now, days]);
  const quadrant = useMemo(() => quadrantModel(prepared, { now }), [prepared, now]);
  const timeline = useMemo(
    () => timelineModel(prepared, { now, days, decisions: data?.mergeDecisions ?? [], topicIndex: data?.topicIndex ?? [] }),
    [prepared, now, days, data]
  );
  const steps = useMemo(() => networkSteps(prepared), [prepared]);
  const shownStep = step == null || step >= steps.length ? steps.length - 1 : step;
  const selected = prepared.find((topic) => topic.id === picked) ?? [...prepared].sort((a, b) => b.latest.attention - a.latest.attention)[0] ?? null;
  // The links as they stood on the date the replay slider shows: one frame for the matrix, the flow and the focus.
  const frame = useMemo(() => networkAt(prepared, data?.topicIndex ?? [], steps[shownStep] ?? now), [prepared, data, steps, shownStep, now]);
  const duplicateIds = useMemo(() => [...new Set((data?.similar ?? []).flatMap((pair) => [pair.a.id, pair.b.id]))], [data]);
  const categoryOf = useMemo(() => new Map(prepared.map((topic) => [topic.id, topic.category]).filter(([, category]) => category)), [prepared]);
  const focusId = focus && frame.nodes.some((node) => node.id === focus)
    ? focus
    : selected && frame.nodes.some((node) => node.id === `t:${selected.id}`)
      ? `t:${selected.id}`
      : frame.nodes.find((node) => node.kind === "ticker")?.id ?? null;
  const moveFocus = (id) => {
    if (id === focusId) return;
    setFocusTrail((trail) => (focusId ? [...trail.slice(-19), focusId] : trail));
    setFocus(id);
  };
  // From the matrix or the flow: open the focused network on that node and bring it into view.
  const openFocus = (id) => {
    moveFocus(id);
    setFold("focus", true);
    requestAnimationFrame(() => focusRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const focusBack = focusTrail.length
    ? () => {
        setFocus(focusTrail.at(-1));
        setFocusTrail((trail) => trail.slice(0, -1));
      }
    : null;

  // An admin's decision on a pair of possible duplicates; the page is reloaded so every chart reflects it.
  const decide = async (topicId, otherTopicId, decision) => {
    const response = await fetch("/api/builder/topic-radar/merge-decision", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topicId, otherTopicId, decision })
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
    setReloads((count) => count + 1);
  };

  const play = () => {
    clearInterval(timer.current);
    let at = 0;
    setStep(0);
    timer.current = setInterval(() => {
      at += 1;
      setStep(at);
      if (at >= steps.length - 1) clearInterval(timer.current);
    }, 900);
  };

  const head = (
    <div className="page-title tr-title">
      <div>
        <span className="eyebrow">ANALYSIS</span>
        <h1>Social &amp; News</h1>
        <p>
          Social-media and news topics as analysed by your AI runs: how much attention each holds, which way sentiment leans, how topics link to one
          another and to tickers, and how each has changed over time. Readings are AI assessments and do not feed position scoring.
        </p>
      </div>
    </div>
  );

  if (!data && !error) return <div className="tr-page">{head}<div className="studio-loading">Loading Social &amp; News…</div></div>;
  if (!data) return <div className="tr-page">{head}<div className="notice">{error}</div></div>;

  const total = data.topics.length;
  const controls = (
    <div className="tr-controls">
      <Toggle label="Source" value={source} onChange={setSource} options={[["all", "All"], ["social", "Social media"], ["news", "News"]]} />
      <Toggle label="Window" value={days} onChange={setDays} options={RADAR_WINDOWS.map((value) => [value, `${value} days`])} />
      <span className="tr-spacer" />
      {sample ? <span className="tr-sample">Sample data</span> : null}
      {preview ? <button type="button" onClick={() => setPreview(false)}>Back to live data</button> : null}
      {!sample ? <button type="button" onClick={() => setReloads((count) => count + 1)}>Refresh</button> : null}
    </div>
  );

  if (!total) {
    return (
      <div className="tr-page">
        {head}
        <section className="panel tr-empty">
          <h2>No analysis has been filed yet</h2>
          {data.available === false ? (
            <p>Social &amp; News needs the Postgres database; it is not available on the SQLite backend.</p>
          ) : (
            <>
              <p>
                This page fills in once an AI run files analysis snapshots through the HedgeHub connector. Paste the <b>Social &amp; News</b> prompt
                {isAdmin ? <> from <a href="/admin/analysis-tasks">Admin → Analysis tasks</a></> : " (Admin → Analysis tasks)"} into Grok or another AI and run it; each
                run adds one snapshot per topic, and the history charts build up run by run.
              </p>
              <button type="button" className="primary" onClick={() => setPreview(true)}>Preview with sample data</button>
            </>
          )}
        </section>
      </div>
    );
  }

  const runs = prepared.reduce((sum, topic) => sum + topic.windowRuns.length, 0);
  const newest = prepared.reduce((best, topic) => (!best || topic.latest.t > best.t ? topic.latest : best), null);
  const rising = quadrant.topics.filter((topic) => topic.x >= 10).length;
  const risky = quadrant.topics.filter((topic) => topic.manipulationRisk === "high").length;

  return (
    <div className="tr-page">
      {head}
      {controls}
      {sample ? (
        <div className="notice tr-sample-note">
          Sample data: every topic, account and figure on this page is invented, to show how the page reads{demo ? " in demo mode" : " before your first analysis run"}.
        </div>
      ) : null}
      {error && !sample ? <div className="notice">{error}</div> : null}
      {!prepared.length ? (
        <section className="panel tr-empty">
          <h2>Nothing in this view</h2>
          {symbol && !topics.length ? (
            <p>No topic names {symbol}. Show all stocks to see every topic.</p>
          ) : (
            <p>
              No {source === "all" ? "" : `${SOURCE[source].toLowerCase()} `}topic{symbol ? ` naming ${symbol}` : ""} was analysed in the last {days} days. Try
              another source or a longer window.
            </p>
          )}
        </section>
      ) : (
        <>
          <div className="tr-stats">
            <div><span>Topics analysed</span><b>{prepared.length}</b></div>
            <div><span>Runs in the last {days} days</span><b>{runs}</b></div>
            <div><span>Latest run</span><b>{stamp(newest.recordedAt)}</b><em>{PLATFORM[newest.platform]}</em></div>
            <div><span>Gaining attention (+10 or more)</span><b>{rising}</b></div>
            <div><span>High manipulation risk</span><b className={risky ? "tr-ink-risk" : ""}>{risky}</b></div>
          </div>

          <section className="panel tr-panel tr-panel-stream">
            <div className="tr-head">
              <h2>Attention stream</h2>
              <p>
                Band width is each topic's attention index; colour is the direction of its latest sentiment. Dashed lines mark dated events. Point at a
                band for that day's readings, the latest analysis and its sources; click to pin the card and open the links.
              </p>
            </div>
            <SnapshotSlot name="tr-stream" props={{ model: stream, selectedId: selected?.id }}>
              <StreamChart model={stream} selectedId={selected?.id} onSelect={setPicked} />
            </SnapshotSlot>
            <div className="tr-legend">
              <span><i className="tr-swatch tr-bg-bullish" />Bullish</span>
              <span><i className="tr-swatch tr-bg-bearish" />Bearish</span>
              <span><i className="tr-swatch tr-bg-neutral" />Neutral</span>
              <span>Attention index is an AI estimate unless a run counted posts or articles.</span>
            </div>
          </section>

          <Fold id="ladder" title="Sentiment ladder" hint="every topic, most bullish to most bearish" open={folds.ladder} onToggle={setFold}>
            <p className="tr-fold-note">
              Bar length is the latest net sentiment; a faint bar means little attention. The right-hand column is the {RADAR_MOMENTUM_DAYS}-day change in
              attention. Click a topic to select it.
            </p>
            {quadrant.topics.length ? (
              <SnapshotSlot name="tr-ladder" props={{ model: quadrant, selectedId: selected?.id, duplicateIds }}>
                <SentimentLadder model={quadrant} selectedId={selected?.id} onSelect={setPicked} duplicateIds={duplicateIds} />
              </SnapshotSlot>
            ) : (
              <p className="tr-none">No topic in this view has been analysed in the last eight days.</p>
            )}
            <div className="tr-legend">
              <span><i className="tr-swatch tr-bg-bullish" />Bullish</span>
              <span><i className="tr-swatch tr-bg-bearish" />Bearish</span>
              <span><i className="tr-swatch tr-bg-neutral" />Neutral</span>
              <span><i className="tr-dot tr-src-social" />Social</span>
              <span><i className="tr-dot tr-src-news" />News</span>
              <span>⚠ high manipulation risk · ≈ possible duplicate</span>
            </div>
          </Fold>

          <Fold id="movers" title="Movers" hint="biggest changes, with the selected topic's detail" open={folds.movers} onToggle={setFold}>
            <p className="tr-fold-note">
              Click a column to sort. Click a topic for its last 30 runs, the trend model's range for the next {RADAR_HORIZON_RUNS} runs (80% outer, 50%
              inner; needs three runs), the AI's direction call and the full analysis.
            </p>
            {quadrant.topics.length ? (
              <div className="tr-split">
                <MoversTable model={quadrant} selectedId={selected?.id} onSelect={setPicked} duplicateIds={duplicateIds} categoryOf={categoryOf} />
                {selected ? (
                  <div>
                    <TopicTrajectory key={selected.id} topic={selected} point={quadrant.topics.find((item) => item.id === selected.id)} />
                    <TopicDetail topic={selected} quadrant={quadrant} />
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="tr-none">No topic in this view has been analysed in the last eight days.</p>
            )}
          </Fold>

          <Fold id="scatter" title="Sentiment and momentum map" hint="Social and News side by side" open={folds.scatter} onToggle={setFold}>
            <p className="tr-fold-note">
              Each panel numbers its six largest topics (named in the key underneath); the rest are grey dots. Point at any topic for its 30-day path, the
              trend model's range (shaded), the AI's direction call (arrow) and the blended projection (dotted). Projected, not observed.
            </p>
            {quadrant.topics.length ? (
              <SnapshotSlot name="tr-scatter" props={{ model: quadrant, selectedId: selected?.id }}>
                <SplitScatter model={quadrant} selectedId={selected?.id} onSelect={setPicked} />
              </SnapshotSlot>
            ) : (
              <p className="tr-none">No topic in this view has been analysed in the last eight days.</p>
            )}
          </Fold>

          <div className="panel tr-linkbar">
            <b>Links</b>
            <span className="muted">The three link views below show the links filed as of the date on the slider.</span>
            <span className="tr-spacer" />
            <Toggle label="Link colours" value={palette} onChange={setPalette} options={Object.entries(PALETTES).map(([key, item]) => [key, item.label])} />
            {steps.length > 1 ? (
              <span className="tr-replay">
                <button type="button" onClick={play}>Replay</button>
                <input
                  type="range"
                  min="0"
                  max={steps.length - 1}
                  value={shownStep}
                  aria-label="Links date"
                  onChange={(event) => {
                    clearInterval(timer.current);
                    setStep(Number(event.target.value));
                  }}
                />
                <b>{dayLabel(steps[shownStep])}</b>
              </span>
            ) : (
              <span className="tr-replay"><b>{steps.length ? dayLabel(steps[0]) : ""}</b></span>
            )}
          </div>

          <Fold id="matrix" title="Ticker × topic links" hint="every link at once" open={folds.matrix} onToggle={setFold}>
            <p className="tr-fold-note">
              Rows are tickers (most links first); columns are topics, grouped Social, News and other themes. Colour runs from opposing to supporting and
              deepens with strength. Net sums each ticker's links. Click a cell for the rationale and sources; click a ticker or topic name to focus on it.
            </p>
            <SnapshotSlot name="tr-matrix" props={{ frame, palette, dark: theme === "dark", duplicateIds }}>
              <TickerMatrix frame={frame} palette={palette} dark={theme === "dark"} duplicateIds={duplicateIds} onFocus={openFocus} onSelectTopic={setPicked} />
            </SnapshotSlot>
            <Duplicates
              similar={data.similar ?? []}
              decisions={data.mergeDecisions ?? []}
              topicIndex={data.topicIndex ?? []}
              canDecide={isAdmin && !sample}
              sample={sample}
              onDecide={decide}
              onSelect={setPicked}
            />
          </Fold>

          <Fold id="flow" title="Strongest links" hint="top 20, topic to ticker" open={folds.flow} onToggle={setFold}>
            <p className="tr-fold-note">
              Line width is link strength and colour its direction. Point at a topic or ticker to show only its links; click it to focus on it.
            </p>
            <SnapshotSlot name="tr-flow" props={{ frame, palette, dark: theme === "dark" }}>
              <LinkFlow frame={frame} palette={palette} dark={theme === "dark"} onFocus={openFocus} />
            </SnapshotSlot>
          </Fold>

          <Fold id="focus" title="Focused network" hint="one topic or ticker and its neighbours" open={folds.focus} onToggle={setFold} foldRef={focusRef}>
            <p className="tr-fold-note">
              The chosen topic or ticker in the centre with only its own links. It follows the selected topic until you click a node here, a matrix name
              or a flow node.
            </p>
            {focusId ? (
              <SnapshotSlot name="tr-focus" props={{ frame, focusId, palette, dark: theme === "dark" }}>
                <FocusNetwork key={focusId} frame={frame} focusId={focusId} palette={palette} dark={theme === "dark"} onFocus={moveFocus} onBack={focusBack} onSelectTopic={setPicked} />
              </SnapshotSlot>
            ) : (
              <p className="tr-none">No links were filed with the snapshots on this date.</p>
            )}
            <div className="tr-legend">
              <span><i className="tr-key tr-key-social" />Social topic</span>
              <span><i className="tr-key tr-key-news" />News topic</span>
              <span><i className="tr-key tr-key-ticker" />Ticker</span>
              <span><i className="tr-key tr-key-unresearched" />Not yet researched</span>
              <span>Dashed grey line = indirect (shares a ticker or topic)</span>
            </div>
          </Fold>

          <section className="panel tr-panel">
            <div className="tr-head">
              <h2>Lifecycle timeline</h2>
              <p>
                One lane per topic. A new version starts when the AI judges the topic's core claim has changed; purple ribbons show topics merged into or
                split from one another. Point at a version for the reason it was opened.
              </p>
            </div>
            <SnapshotSlot name="tr-timeline" props={{ model: timeline, selectedId: selected?.id }}>
              <TimelineChart model={timeline} selectedId={selected?.id} onSelect={setPicked} />
            </SnapshotSlot>
            <div className="tr-legend">
              {["new", "developing", "active", "fading", "resolved", "standing"].map((stage) => (
                <span key={stage}><i className={`tr-swatch tr-stage-${stage}`} />{title(stage)}</span>
              ))}
              <span><i className="tr-swatch tr-bg-ribbon" />Merged / split</span>
              <span><i className="tr-key tr-key-event" />Dated event</span>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
