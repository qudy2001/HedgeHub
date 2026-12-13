// Social & News views that read the radar at a glance or one item at a time, in place of the all-in-one bubble chart
// and the force-directed network:
//   SentimentLadder  - every topic sorted from most bullish to most bearish
//   MoversTable      - sortable table of the biggest movers, with TopicTrajectory for the selected topic
//   SplitScatter     - the momentum / sentiment map, one panel per source, top topics only
//   TickerMatrix     - ticker x topic grid of every link on the chosen date
//   LinkFlow         - the strongest topic -> ticker links as a two-column flow
//   FocusNetwork     - one topic or ticker and its neighbours
// The arithmetic lives in shared/topicRadar.js (quadrantModel, linkTable, focusModel, dampedTrend); this file draws.
import { useMemo, useState } from "react";
import { RADAR_HORIZON_RUNS, RADAR_MOMENTUM_DAYS, dampedTrend, focusModel, linkTable } from "../../shared/topicRadar.js";

const PREFIX = /^(social|news|event|thesis|research|社交|新闻|事件|专题|研究)\s*[:：]\s*/i;
const shortTitle = (text, max = 30) => {
  const clean = String(text ?? "").replace(PREFIX, "");
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};
const signed = (value, digits = 0) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(digits)}`;
const stamp = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const dayLabel = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const PLATFORM = { grok: "Grok", chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", other: "Other AI" };
const KIND = { social: "Social", news: "News", unanalysed: "Not analysed", unresearched: "Not yet researched", ticker: "Ticker" };
const OUTLOOK = { rising: "rising", steady: "steady", fading: "fading", improving: "more bullish", worsening: "more bearish" };
const strengthWord = (value) => (Math.abs(value) >= 0.7 ? "Strong" : Math.abs(value) >= 0.4 ? "Moderate" : "Weak");

export const PALETTES = {
  blue: { label: "Blue / pink", neg: [58, 160, 216], pos: [240, 69, 126] },
  redgreen: { label: "Red / green", neg: [232, 106, 116], pos: [52, 178, 136] }
};
// Link colour from opposing (-1) through grey to supporting (+1), in the chosen palette.
export function linkColour(palette, dark) {
  const mid = dark ? [70, 92, 100] : [196, 208, 214];
  const { neg, pos } = PALETTES[palette] ?? PALETTES.blue;
  return (value) => {
    const edge = value < 0 ? neg : pos;
    const t = Math.min(1, Math.abs(value) * 1.15);
    return `rgb(${mid.map((m, i) => Math.round(m + (edge[i] - m) * t)).join(",")})`;
  };
}

const Fact = ({ label, children }) => (
  <div>
    <span>{label}</span>
    <b>{children}</b>
  </div>
);
const Marks = ({ risk, duplicate }) => (
  <>
    {risk ? <span className="tr-mark-risk" title="High manipulation risk">⚠</span> : null}
    {duplicate ? <span className="tr-mark-dup" title="May be the same story as another topic">≈</span> : null}
  </>
);

// The rationale, readings and sources of one link: the detail panel of the matrix and the focused network.
export function LinkDetail({ edge, nodes, colour }) {
  if (!edge) return null;
  const a = nodes.get(edge.source);
  const b = nodes.get(edge.target);
  const [ticker, topic] = a?.kind === "ticker" ? [a, b] : [b, a];
  return (
    <div className="tr-link-detail">
      <div className="tr-tip-title">
        <span>{ticker?.kind === "ticker" ? `${ticker.label} ← ${shortTitle(topic?.label, 40)}` : `${shortTitle(a?.label, 26)} ↔ ${shortTitle(b?.label, 26)}`}</span>
        <span className="tr-tip-value" style={{ background: colour(edge.value) }}>{signed(edge.value, 2)}</span>
      </div>
      <p className="tr-tip-why">{edge.reason || "No rationale was filed with this link."}</p>
      <div className="tr-tip-facts">
        <Fact label="Direction">{edge.value >= 0 ? "Supports (moves with)" : "Opposes (moves against)"}</Fact>
        <Fact label="Strength">{strengthWord(edge.value)}{edge.strength != null ? ` · ${edge.strength} of 100` : ""}</Fact>
        <Fact label="Reported by">{PLATFORM[edge.platform] ?? "AI"} · {shortTitle(edge.reportedBy, 22)}</Fact>
        <Fact label="As of">{edge.asOf ? stamp(edge.asOf) : "n/a"}</Fact>
        {edge.firstSeen ? <Fact label="First observed">{stamp(edge.firstSeen)}</Fact> : null}
        <Fact label="Basis">AI assessment</Fact>
      </div>
      <div className="tr-tip-head">Supporting sources</div>
      {edge.sources?.length ? edge.sources.map((source) => <div key={source} className="tr-tip-item">{source}</div>) : <div className="tr-tip-item muted">None filed with this link.</div>}
      {edge.alsoReported ? (
        <div className="tr-tip-item muted">
          Also reported from {shortTitle(edge.alsoReported.reportedBy, 24)} at {signed(edge.alsoReported.value, 2)}: {edge.alsoReported.reason}
        </div>
      ) : null}
    </div>
  );
}

// ---- 1. sentiment ladder ---------------------------------------------------------------------------------------
export function SentimentLadder({ model, selectedId, onSelect, duplicateIds = [] }) {
  const dup = new Set(duplicateIds);
  const rows = [...model.topics].sort((a, b) => b.y - a.y || b.attention - a.attention);
  const W = 1100;
  const rh = 22;
  const T = 30;
  const C = 690;
  const half = 290;
  const scale = half / (model.yMax || 100);
  const H = T + rows.length * rh + 8;
  return (
    <svg className="tr-wide" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Topics sorted by net sentiment">
      <text className="tr-axis" x={C - half} y="14" textAnchor="start">← bearish</text>
      <text className="tr-axis" x={C} y="14" textAnchor="middle">0</text>
      <text className="tr-axis" x={C + half} y="14" textAnchor="end">bullish →</text>
      <text className="tr-axis" x="1055" y="14" textAnchor="middle">{RADAR_MOMENTUM_DAYS}-day change</text>
      <line className="tr-frame" x1={C} x2={C} y1={T - 6} y2={H - 4} />
      {rows.map((topic, i) => {
        const y = T + i * rh;
        const w = Math.max(2, Math.abs(topic.y) * scale);
        const on = topic.id === selectedId;
        return (
          <g key={topic.id} className="tr-row" onClick={() => onSelect(topic.id)}>
            <title>{`${topic.title}\nAttention ${topic.attention} · ${RADAR_MOMENTUM_DAYS}-day ${signed(topic.x)} · sentiment ${signed(topic.y)}`}</title>
            <rect className={on ? "tr-row-bg on" : "tr-row-bg"} x="0" y={y} width={W} height={rh} rx="4" />
            <text className={on ? "tr-row-label on" : "tr-row-label"} x="360" y={y + 15} textAnchor="end">
              {shortTitle(topic.title, 52)}
              {topic.manipulationRisk === "high" ? " ⚠" : ""}
              {dup.has(topic.id) ? " ≈" : ""}
            </text>
            <circle className={`tr-src-${topic.sourceType}`} cx="374" cy={y + 11} r="4" />
            <rect
              className={`tr-fill-${topic.tone}`}
              x={topic.y < 0 ? C - w : C}
              y={y + 4}
              width={w}
              height={rh - 8}
              rx="3"
              opacity={(0.25 + 0.75 * Math.min(100, topic.attention) / 100).toFixed(2)}
            />
            <text className="tr-axis" x={topic.y < 0 ? C - w - 6 : C + w + 6} y={y + 15} textAnchor={topic.y < 0 ? "end" : "start"}>{signed(topic.y)}</text>
            <text className={topic.x > 0 ? "tr-row-label" : "tr-axis"} x="1055" y={y + 15} textAnchor="middle">
              {topic.x > 0 ? "▲ " : topic.x < 0 ? "▼ " : "· "}{signed(topic.x)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ---- 2. movers table -------------------------------------------------------------------------------------------
const SORTS = {
  mover: { label: "Biggest movers", get: (t) => Math.abs(t.x) * t.attention },
  title: { get: (t) => t.title, text: true },
  attention: { get: (t) => t.attention },
  momentum: { get: (t) => t.x },
  sentiment: { get: (t) => t.y },
  ai: { get: (t) => (t.ai ? (t.ai.sentiment === "improving" ? 1 : t.ai.sentiment === "worsening" ? -1 : 0) : -2) }
};
function Spark({ values }) {
  if (values.length < 2) return <span className="muted">–</span>;
  const w = 104;
  const h = 22;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (w - 4) + 2, h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6)]);
  return (
    <svg className="tr-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" ")} />
      <circle cx={pts.at(-1)[0]} cy={pts.at(-1)[1]} r="2.4" />
    </svg>
  );
}

export function MoversTable({ model, selectedId, onSelect, duplicateIds = [], categoryOf = new Map(), limit = 15 }) {
  const [sort, setSort] = useState({ key: "mover", desc: true });
  const [all, setAll] = useState(false);
  const dup = new Set(duplicateIds);
  const rows = useMemo(() => {
    const { get, text } = SORTS[sort.key];
    const list = [...model.topics].sort((a, b) => {
      const d = text ? String(get(a)).localeCompare(String(get(b))) : get(a) - get(b);
      return sort.desc ? -d : d;
    });
    return list;
  }, [model, sort]);
  const shown = all ? rows : rows.slice(0, limit);
  const maxMove = Math.max(10, ...model.topics.map((t) => Math.abs(t.x)));
  const head = (key, label) => (
    <th
      className={sort.key === key ? `on ${sort.desc ? "desc" : "asc"}` : ""}
      onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "title" }))}
      title="Click to sort; click again to reverse"
    >
      {label}
    </th>
  );
  return (
    <div className="tr-movers">
      <div className="tr-movers-bar">
        <span className="muted">
          Sorted by {sort.key === "mover" ? `biggest movers (|${RADAR_MOMENTUM_DAYS}-day change| × attention)` : "the marked column"}
        </span>
        {sort.key !== "mover" ? (
          <button type="button" className="tr-link-button" onClick={() => setSort({ key: "mover", desc: true })}>Back to biggest movers</button>
        ) : null}
      </div>
      <table>
        <thead>
          <tr>
            {head("title", "Topic")}
            {head("attention", "Attention")}
            {head("momentum", `${RADAR_MOMENTUM_DAYS}-day change`)}
            {head("sentiment", "Sentiment")}
            <th className="plain">30-day attention</th>
            {head("ai", "AI call (5 days)")}
          </tr>
        </thead>
        <tbody>
          {shown.map((topic) => {
            const w = (Math.abs(topic.x) / maxMove) * 38;
            const category = categoryOf.get(topic.id);
            return (
              <tr key={topic.id} className={topic.id === selectedId ? "on" : ""} onClick={() => onSelect(topic.id)}>
                <td className="tr-movers-topic">
                  <i className={`tr-dot tr-src-${topic.sourceType}`} />
                  <span title={topic.title}>{shortTitle(topic.title, 48)}</span>
                  {category ? <em className="tr-cat">{category}</em> : null}
                  <Marks risk={topic.manipulationRisk === "high"} duplicate={dup.has(topic.id)} />
                </td>
                <td className="num">
                  <i className="tr-att-bar" style={{ width: `${Math.round(topic.attention * 0.5)}px` }} />
                  {topic.attention}
                </td>
                <td className="num">
                  <svg className="tr-move" width="84" height="12" aria-hidden="true">
                    <line x1="42" x2="42" y1="0" y2="12" />
                    <rect className={topic.x >= 0 ? "up" : "down"} x={topic.x < 0 ? 42 - w : 42} y="2" width={Math.max(1, w)} height="8" rx="2" />
                  </svg>
                  {signed(topic.x)}
                </td>
                <td>
                  <span className={`tr-pill tr-pill-${topic.tone}`}>{signed(topic.y)}</span>
                </td>
                <td>
                  <Spark values={topic.trail.map((p) => p.attention)} />
                </td>
                <td
                  className="tr-ai-cell"
                  title={topic.ai ? `Attention ${OUTLOOK[topic.ai.attention]}, sentiment ${OUTLOOK[topic.ai.sentiment]}; ${topic.ai.conviction} conviction. ${topic.ai.reason}` : "No AI outlook was filed."}
                >
                  {topic.ai ? (
                    <>
                      <b className={topic.ai.sentiment === "improving" ? "tr-ink-bullish" : topic.ai.sentiment === "worsening" ? "tr-ink-bearish" : ""}>
                        {topic.ai.sentiment === "improving" ? "↑" : topic.ai.sentiment === "worsening" ? "↓" : "→"} {OUTLOOK[topic.ai.sentiment]}
                      </b>
                    </>
                  ) : (
                    <span className="muted">–</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length > limit ? (
        <button type="button" className="tr-link-button" onClick={() => setAll((v) => !v)}>
          {all ? `Show the top ${limit}` : `Show all ${rows.length} topics`}
        </button>
      ) : null}
    </div>
  );
}

// The selected topic's last 30 runs of attention and sentiment, with the trend model's range for the next runs
// (80% outer, 50% inner) and the AI's direction call on sentiment.
export function TopicTrajectory({ topic, point }) {
  const runs = topic.runs.slice(-30);
  const attention = runs.map((run) => run.attention);
  const sentiment = runs.map((run) => run.netSentiment);
  const H = RADAR_HORIZON_RUNS;
  const aTrend = dampedTrend(attention, H, { min: 0, max: 100, floor: 3 });
  const sTrend = dampedTrend(sentiment, H, { min: -100, max: 100, floor: 4 });
  const W = 420;
  const L = 34;
  const R = W - 10;
  const n = runs.length;
  const slots = Math.max(1, n - 1 + H);
  const X = (i) => L + (i / slots) * (R - L);
  const band = (trend, last, z, lo, hi) =>
    trend
      ? [[0, last, last], ...trend.path.map((v, k) => [k + 1, Math.max(lo, v - z * trend.sigma * Math.sqrt(k + 1)), Math.min(hi, v + z * trend.sigma * Math.sqrt(k + 1))])]
      : [];
  const area = (rows, Y) =>
    rows.length ? `M${rows.map(([k, , up]) => `${X(n - 1 + k).toFixed(1)},${Y(up).toFixed(1)}`).join("L")}L${[...rows].reverse().map(([k, down]) => `${X(n - 1 + k).toFixed(1)},${Y(down).toFixed(1)}`).join("L")}Z` : "";
  const line = (values, Y, from = 0) => values.map((v, i) => `${X(from + i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");

  const aOuter = band(aTrend, attention.at(-1), 1.2816, 0, 100);
  const aAll = [...attention, ...aOuter.flatMap(([, d, u]) => [d, u])];
  const aLo = Math.max(0, Math.floor((Math.min(...aAll) - 3) / 10) * 10);
  const aHi = Math.min(100, Math.ceil((Math.max(...aAll) + 3) / 10) * 10);
  const YA = (v) => 112 - ((v - aLo) / (aHi - aLo || 1)) * 84;
  const YS = (v) => 220 - ((v + 100) / 200) * 76;
  const ai = point?.ai;
  return (
    <div className="tr-trajectory">
      <svg viewBox={`0 0 ${W} 252`} role="img" aria-label="Attention and sentiment history with the projection">
        <text className="tr-axis-title" x={L} y="16">Attention, last {n} run{n === 1 ? "" : "s"} and the next {H}</text>
        <text className="tr-axis" x={L - 6} y={YA(aHi) + 4} textAnchor="end">{aHi}</text>
        <text className="tr-axis" x={L - 6} y={YA(aLo) + 4} textAnchor="end">{aLo}</text>
        <line className="tr-frame" x1={L} x2={R} y1={YA(aLo)} y2={YA(aLo)} />
        {aTrend ? (
          <>
            <path className="tr-cone outer" d={area(aOuter, YA)} />
            <path className="tr-cone inner" d={area(band(aTrend, attention.at(-1), 0.6745, 0, 100), YA)} />
            <polyline className="tr-proj" points={line([attention.at(-1), ...aTrend.path], YA, n - 1)} />
          </>
        ) : null}
        <polyline className="tr-hist" points={line(attention, YA)} />
        <line className="tr-now" x1={X(n - 1)} x2={X(n - 1)} y1="26" y2="224" />
        <text className="tr-axis" x={X(n - 1) + 4} y="34">latest</text>

        <text className="tr-axis-title" x={L} y="136">Net sentiment</text>
        <line className="tr-frame" x1={L} x2={R} y1={YS(0)} y2={YS(0)} />
        <text className="tr-axis" x={L - 6} y={YS(0) + 4} textAnchor="end">0</text>
        <text className="tr-axis" x={L - 6} y={YS(100) + 8} textAnchor="end">+100</text>
        <text className="tr-axis" x={L - 6} y={YS(-100)} textAnchor="end">−100</text>
        {sTrend ? <path className="tr-cone outer" d={area(band(sTrend, sentiment.at(-1), 1.2816, -100, 100), YS)} /> : null}
        {sentiment.slice(1).map((v, i) => (
          <line key={i} className={`tr-stroke-${v + sentiment[i] >= 30 ? "bullish" : v + sentiment[i] <= -30 ? "bearish" : "neutral"} tr-seg`} x1={X(i)} y1={YS(sentiment[i])} x2={X(i + 1)} y2={YS(v)} />
        ))}
        {ai ? (
          <>
            <line className="tr-ai-line" x1={X(n - 1)} y1={YS(sentiment.at(-1))} x2={X(n - 1 + H)} y2={YS(ai.y)} markerEnd="url(#tr-traj-arrow)" />
            <text className="tr-ink-ai tr-axis" x={X(n - 1 + H)} y={YS(ai.y) + (ai.y >= sentiment.at(-1) ? -8 : 16)} textAnchor="end">AI call</text>
          </>
        ) : null}
        <defs>
          <marker id="tr-traj-arrow" markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="12" refX="5" refY="5" orient="auto">
            <path className="tr-ai-head" d="M1,1L9,5L1,9Q3.5,5 1,1Z" />
          </marker>
        </defs>
        {n ? <text className="tr-axis" x={L} y="244">{dayLabel(runs[0].recordedAt)}</text> : null}
        {n ? <text className="tr-axis" x={X(n - 1)} y="244" textAnchor="middle">{dayLabel(runs.at(-1).recordedAt)}</text> : null}
      </svg>
      {!aTrend ? <p className="muted tr-small">The trend range needs three runs; this topic has {n}.</p> : null}
    </div>
  );
}

// ---- 3. split scatter --------------------------------------------------------------------------------------------
function ScatterPanel({ kind, topics, xMax, yMax, selectedId, onSelect, top = 6 }) {
  const [hover, setHover] = useState(null);
  const W = 560;
  const L = 46;
  const R = W - 12;
  const T = 16;
  const B = 330;
  const cx = (L + R) / 2;
  const cy = (T + B) / 2;
  const ux = (R - cx) / xMax;
  const uy = (cy - T) / yMax;
  const X = (v) => cx + Math.max(-xMax, Math.min(xMax, v)) * ux;
  const Y = (v) => cy - Math.max(-yMax, Math.min(yMax, v)) * uy;
  const ranked = [...topics].sort((a, b) => b.attention - a.attention);
  const big = ranked.slice(0, top);
  const small = ranked.slice(top);
  const focus = topics.find((t) => t.id === hover);
  const yTick = Math.round((yMax * 2) / 3 / 10) * 10;
  const xTick = Math.round(xMax / 2 / 10) * 10 || xMax / 2;
  const enter = (id) => () => setHover(id);
  const leave = () => setHover(null);
  return (
    <div className="tr-scatter">
      <h4>{KIND[kind]}</h4>
      <svg viewBox={`0 0 ${W} 372`} role="img" aria-label={`${KIND[kind]} topics by attention momentum and net sentiment`}>
        <defs>
          <marker id={`tr-sc-arrow-${kind}`} markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="12" refX="5" refY="5" orient="auto">
            <path className="tr-ai-head" d="M1,1L9,5L1,9Q3.5,5 1,1Z" />
          </marker>
        </defs>
        <rect className="tr-quad-bull" x={cx} y={T} width={R - cx} height={cy - T} />
        <rect className="tr-quad-bear" x={cx} y={cy} width={R - cx} height={B - cy} />
        <rect className="tr-frame" x={L} y={T} width={R - L} height={B - T} rx="6" />
        <line className="tr-frame" x1={cx} x2={cx} y1={T} y2={B} />
        <line className="tr-frame" x1={L} x2={R} y1={cy} y2={cy} />
        <text className="tr-quad-note" x={L + 8} y={T + 16}>← losing attention</text>
        <text className="tr-quad-note" x={R - 8} y={T + 16} textAnchor="end">gaining attention →</text>
        {[-xMax, -xTick, 0, xTick, xMax].map((v) => (
          <text key={v} className="tr-axis" x={X(v)} y={B + 16} textAnchor="middle">{signed(v)}</text>
        ))}
        {[-yTick, 0, yTick].map((v) => (
          <text key={v} className="tr-axis" x={L - 8} y={Y(v) + 4} textAnchor="end">{signed(v)}</text>
        ))}
        <text className="tr-axis-title" x={cx} y={B + 34} textAnchor="middle">Attention momentum ({RADAR_MOMENTUM_DAYS}-day change)</text>
        <text className="tr-axis-title" x="12" y={cy} textAnchor="middle" transform={`rotate(-90 12 ${cy})`}>Net sentiment</text>
        {small.map((t) => (
          <circle key={t.id} className={t.id === selectedId ? "tr-dot-small on" : "tr-dot-small"} cx={X(t.x)} cy={Y(t.y)} r="4" onMouseEnter={enter(t.id)} onMouseLeave={leave} onClick={() => onSelect(t.id)} />
        ))}
        {[...big].reverse().map((t) => {
          const r = 7 + Math.sqrt(t.attention) * 1.8;
          return (
            <g key={t.id} className="tr-topic" onMouseEnter={enter(t.id)} onMouseLeave={leave} onClick={() => onSelect(t.id)}>
              <circle className={`tr-bubble tr-fill-${t.tone}${t.id === selectedId ? " selected" : ""}`} cx={X(t.x)} cy={Y(t.y)} r={r} />
              {t.manipulationRisk === "high" ? <circle className="tr-risk-ring" cx={X(t.x)} cy={Y(t.y)} r={r + 4} /> : null}
              <text className="tr-bubble-value" x={X(t.x)} y={Y(t.y) + 4} textAnchor="middle">{big.indexOf(t) + 1}</text>
            </g>
          );
        })}
        {focus ? (
          <g className="tr-scatter-focus" pointerEvents="none">
            {focus.model ? (
              <>
                <ellipse className="tr-cone outer" cx={X(focus.model.end.x)} cy={Y(focus.model.end.y)} rx={Math.max(3, 1.2816 * focus.model.sigmaX * ux)} ry={Math.max(3, 1.2816 * focus.model.sigmaY * uy)} />
                <ellipse className="tr-cone inner" cx={X(focus.model.end.x)} cy={Y(focus.model.end.y)} rx={Math.max(2, 0.6745 * focus.model.sigmaX * ux)} ry={Math.max(2, 0.6745 * focus.model.sigmaY * uy)} />
              </>
            ) : null}
            {focus.trail.length > 1 ? <polyline className="tr-hist thin" points={focus.trail.map((p) => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ")} /> : null}
            {focus.trail.map((p) => <circle key={p.id} className="tr-trail-dot" cx={X(p.x)} cy={Y(p.y)} r="2" />)}
            {focus.ai ? <line className="tr-ai-line" x1={X(focus.x)} y1={Y(focus.y)} x2={X(focus.ai.x)} y2={Y(focus.ai.y)} markerEnd={`url(#tr-sc-arrow-${kind})`} /> : null}
            {focus.blend ? <line className="tr-proj" x1={X(focus.x)} y1={Y(focus.y)} x2={X(focus.blend.x)} y2={Y(focus.blend.y)} /> : null}
            {(() => {
              const px = X(focus.x);
              const py = Y(focus.y);
              const bx = px > cx ? px - 252 : px + 12;
              const by = Math.max(T + 2, Math.min(B - 44, py - 48));
              return (
                <g>
                  <rect className="tr-scatter-card" x={bx} y={by} width="240" height="40" rx="5" />
                  <text className="tr-row-label" x={bx + 8} y={by + 16}>{shortTitle(focus.title, 36)}</text>
                  <text className="tr-axis" x={bx + 8} y={by + 31}>
                    attention {focus.attention} · {RADAR_MOMENTUM_DAYS}d {signed(focus.x)} · sentiment {signed(focus.y)}{focus.manipulationRisk === "high" ? " · ⚠" : ""}
                  </text>
                </g>
              );
            })()}
          </g>
        ) : null}
      </svg>
      <ol className="tr-scatter-key">
        {big.map((t, i) => (
          <li key={t.id} className={t.id === selectedId ? "on" : ""} onClick={() => onSelect(t.id)} onMouseEnter={enter(t.id)} onMouseLeave={leave}>
            <b className={`tr-ink-${t.tone}`}>{i + 1}</b> {shortTitle(t.title, 40)}
            <Marks risk={t.manipulationRisk === "high"} />
            <span className="muted"> · {t.attention}</span>
          </li>
        ))}
      </ol>
      {small.length ? <p className="muted tr-small">{small.length} smaller topic{small.length === 1 ? "" : "s"} shown as grey dots; point at one for its name and path.</p> : null}
    </div>
  );
}

export function SplitScatter({ model, selectedId, onSelect }) {
  const xMax = Math.min(100, Math.max(20, Math.ceil((Math.max(0, ...model.topics.map((t) => Math.abs(t.x))) + 4) / 10) * 10));
  const kinds = ["social", "news"].filter((kind) => model.topics.some((t) => t.sourceType === kind));
  return (
    <div className="tr-scatter-pair">
      {kinds.map((kind) => (
        <ScatterPanel key={kind} kind={kind} topics={model.topics.filter((t) => t.sourceType === kind)} xMax={xMax} yMax={model.yMax} selectedId={selectedId} onSelect={onSelect} />
      ))}
    </div>
  );
}

// ---- 4. ticker x topic matrix ----------------------------------------------------------------------------------
const GROUP = { social: "Social", news: "News", unanalysed: "Other topics", unresearched: "Other topics" };
export function TickerMatrix({ frame, palette, dark, duplicateIds = [], onFocus = () => {}, onSelectTopic = () => {} }) {
  const [picked, setPicked] = useState(null);
  const table = useMemo(() => linkTable(frame), [frame]);
  const nodes = useMemo(() => new Map(frame.nodes.map((node) => [node.id, node])), [frame]);
  const colour = linkColour(palette, dark);
  const dup = new Set(duplicateIds);
  if (!table.cells.length) return <p className="tr-none">No topic-to-ticker links were filed with the snapshots on this date.</p>;
  const cell = new Map(table.cells.map((c) => [`${c.tickerId}|${c.topicId}`, c]));
  const chosen = picked ? table.cells.find((c) => c.key === picked) : null;
  const cs = 22;
  const L = 74;
  const T = 176;
  const gap = 14;
  const xs = [];
  let x = L;
  table.topics.forEach((topic, j) => {
    if (j && GROUP[topic.kind] !== GROUP[table.topics[j - 1].kind]) x += gap;
    xs.push(x);
    x += cs;
  });
  const netX = x + 64;
  const maxNet = Math.max(0.5, ...table.tickers.map((t) => Math.abs(t.net)));
  const W = netX + 100;
  const H = T + table.tickers.length * cs + 6;
  const groups = [];
  table.topics.forEach((topic, j) => {
    if (!groups.length || groups.at(-1).label !== GROUP[topic.kind]) groups.push({ label: GROUP[topic.kind], kind: topic.kind, x: xs[j] });
  });
  return (
    <div className="tr-split">
      <div className="tr-matrix">
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Links between tickers and topics">
          {groups.map((g) => (
            <text key={g.label} className={`tr-group tr-ink-src-${g.kind}`} x={g.x} y="12">{g.label.toUpperCase()}</text>
          ))}
          {chosen ? (
            <>
              <rect className="tr-mx-cross" x={L} y={T + table.tickers.findIndex((t) => t.id === chosen.tickerId) * cs} width={x - L} height={cs} />
              <rect className="tr-mx-cross" x={xs[table.topics.findIndex((t) => t.id === chosen.topicId)]} y={T} width={cs} height={table.tickers.length * cs} />
            </>
          ) : null}
          {table.topics.map((topic, j) => {
            const hx = xs[j] + cs / 2 + 3;
            return (
              <text
                key={topic.id}
                className={`tr-mx-col${chosen?.topicId === topic.id ? " on" : ""}${topic.kind === "unresearched" ? " off" : ""}`}
                x={hx}
                y={T - 6}
                transform={`rotate(-55 ${hx} ${T - 6})`}
                onClick={() => {
                  onFocus(topic.id);
                  if (topic.topicId != null && (topic.kind === "social" || topic.kind === "news")) onSelectTopic(topic.topicId);
                }}
              >
                <title>{`${topic.label}\n${KIND[topic.kind]} · ${topic.count} link${topic.count === 1 ? "" : "s"} · click to focus`}</title>
                {shortTitle(topic.label, 30)}
                {dup.has(topic.topicId) ? " ≈" : ""}
              </text>
            );
          })}
          {table.tickers.map((ticker, i) => {
            const y = T + i * cs;
            const w = (Math.abs(ticker.net) / maxNet) * 46;
            return (
              <g key={ticker.id}>
                <text className={`tr-mx-row${chosen?.tickerId === ticker.id ? " on" : ""}`} x={L - 8} y={y + 15} textAnchor="end" onClick={() => onFocus(ticker.id)}>
                  <title>{`${ticker.label}: ${ticker.count} link${ticker.count === 1 ? "" : "s"}, net ${signed(ticker.net, 2)} · click to focus`}</title>
                  {ticker.label}
                </text>
                {table.topics.map((topic, j) => {
                  const c = cell.get(`${ticker.id}|${topic.id}`);
                  if (!c) return <rect key={topic.id} className="tr-mx-empty" x={xs[j] + 1} y={y + 1} width={cs - 2} height={cs - 2} rx="2" />;
                  return (
                    <rect
                      key={topic.id}
                      className={`tr-mx-cell${picked === c.key ? " on" : ""}`}
                      x={xs[j] + 1}
                      y={y + 1}
                      width={cs - 2}
                      height={cs - 2}
                      rx="3"
                      fill={colour(c.value)}
                      onClick={() => setPicked(c.key)}
                    >
                      <title>{`${ticker.label} ← ${topic.label}: ${signed(c.value, 2)}`}</title>
                    </rect>
                  );
                })}
                <rect className="tr-mx-net" x={ticker.net < 0 ? netX - w : netX} y={y + 6} width={Math.max(1, w)} height="10" rx="2" fill={colour(ticker.net < 0 ? -1 : 1)} />
                <text className="tr-axis" x={ticker.net < 0 ? netX - w - 4 : netX + w + 4} y={y + 15} textAnchor={ticker.net < 0 ? "end" : "start"}>{signed(ticker.net, 1)}</text>
              </g>
            );
          })}
          <text className="tr-axis-title" x={netX} y={T - 8} textAnchor="middle">Net</text>
          <line className="tr-frame" x1={netX} x2={netX} y1={T} y2={H - 4} />
        </svg>
      </div>
      <aside className="tr-drawer">
        {chosen ? (
          <LinkDetail edge={chosen.edge} nodes={nodes} colour={colour} />
        ) : (
          <>
            <h3>Link detail</h3>
            <p className="muted">Click a coloured cell for the rationale and sources. Click a ticker or a topic name to open it in the focused network.</p>
          </>
        )}
      </aside>
    </div>
  );
}

// ---- 5. topic -> ticker flow -----------------------------------------------------------------------------------
export function LinkFlow({ frame, palette, dark, limit = 20, onFocus = () => {} }) {
  const [hover, setHover] = useState(null);
  const table = useMemo(() => linkTable(frame), [frame]);
  const colour = linkColour(palette, dark);
  const top = [...table.cells].sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, limit);
  if (!top.length) return <p className="tr-none">No topic-to-ticker links were filed with the snapshots on this date.</p>;
  const topicInfo = new Map(table.topics.map((t, i) => [t.id, { ...t, rank: i }]));
  const tickerLabel = new Map(table.tickers.map((t) => [t.id, t.label]));
  const weight = (ids, key) => new Map(ids.map((id) => [id, top.filter((c) => c[key] === id).reduce((s, c) => s + Math.abs(c.value), 0)]));
  // Topics in table order; tickers by the average place of their topics, which uncrosses most lines.
  const left = [...new Set(top.map((c) => c.topicId))].sort((a, b) => topicInfo.get(a).rank - topicInfo.get(b).rank);
  const place = new Map(left.map((id, i) => [id, i]));
  const right = [...new Set(top.map((c) => c.tickerId))]
    .map((id) => {
      const mine = top.filter((c) => c.tickerId === id);
      return { id, at: mine.reduce((s, c) => s + place.get(c.topicId) * Math.abs(c.value), 0) / mine.reduce((s, c) => s + Math.abs(c.value), 0) };
    })
    .sort((a, b) => a.at - b.at)
    .map((item) => item.id);
  const lw = weight(left, "topicId");
  const rw = weight(right, "tickerId");
  const total = top.reduce((s, c) => s + Math.abs(c.value), 0);
  const pad = 8;
  const H = Math.max(300, Math.max(left.length, right.length) * 30);
  const T = 26;
  const stack = (ids, w) => {
    const avail = H - pad * (ids.length - 1);
    let y = T;
    return new Map(
      ids.map((id) => {
        const h = Math.max(10, (w.get(id) / total) * avail * 0.9);
        const box = { y, h, off: 0 };
        y += h + pad;
        return [id, box];
      })
    );
  };
  const LB = stack(left, lw);
  const RB = stack(right, rw);
  const xL = 470;
  const xR = 760;
  const nw = 12;
  const unit = (H * 0.9 - pad * Math.max(left.length, right.length)) / total;
  const order = [...top].sort((a, b) => right.indexOf(a.tickerId) - right.indexOf(b.tickerId) || left.indexOf(a.topicId) - left.indexOf(b.topicId));
  const bottom = Math.max(...[...LB.values(), ...RB.values()].map((b) => b.y + b.h));
  const lit = (c) => !hover || c.topicId === hover || c.tickerId === hover;
  return (
    <svg className="tr-wide" viewBox={`0 0 1100 ${bottom + 12}`} role="img" aria-label="Strongest links from topics to tickers">
      <text className="tr-axis-title" x={xL + nw} y="14" textAnchor="end">Topics</text>
      <text className="tr-axis-title" x={xR} y="14">Tickers</text>
      <g fill="none">
        {order.map((c) => {
          const a = LB.get(c.topicId);
          const b = RB.get(c.tickerId);
          const w = Math.max(1.5, Math.abs(c.value) * unit);
          const y1 = a.y + a.off + w / 2;
          const y2 = b.y + b.off + w / 2;
          a.off += w;
          b.off += w;
          const m = (xL + nw + xR) / 2;
          return (
            <path key={c.key} d={`M${xL + nw},${y1.toFixed(1)}C${m},${y1.toFixed(1)} ${m},${y2.toFixed(1)} ${xR},${y2.toFixed(1)}`} stroke={colour(c.value)} strokeWidth={w.toFixed(1)} opacity={lit(c) ? 0.85 : 0.08}>
              <title>{`${topicInfo.get(c.topicId).label} → ${tickerLabel.get(c.tickerId)}: ${signed(c.value, 2)}\n${c.edge.reason ?? ""}`}</title>
            </path>
          );
        })}
      </g>
      {left.map((id) => {
        const b = LB.get(id);
        const t = topicInfo.get(id);
        return (
          <g key={id} className="tr-row" onMouseEnter={() => setHover(id)} onMouseLeave={() => setHover(null)} onClick={() => onFocus(id)}>
            <rect className={`tr-flow-node tr-src-${t.kind}`} x={xL} y={b.y} width={nw} height={b.h} rx="2" />
            <text className="tr-row-label" x={xL - 8} y={b.y + b.h / 2 + 4} textAnchor="end">{shortTitle(t.label, 56)}</text>
          </g>
        );
      })}
      {right.map((id) => {
        const b = RB.get(id);
        return (
          <g key={id} className="tr-row" onMouseEnter={() => setHover(id)} onMouseLeave={() => setHover(null)} onClick={() => onFocus(id)}>
            <rect className="tr-flow-node tr-src-ticker" x={xR} y={b.y} width={nw} height={b.h} rx="2" />
            <text className="tr-row-label strong" x={xR + nw + 8} y={b.y + b.h / 2 + 4}>{tickerLabel.get(id)}</text>
          </g>
        );
      })}
    </svg>
  );
}

// ---- 6. focused network ----------------------------------------------------------------------------------------
export function FocusNetwork({ frame, focusId, palette, dark, onFocus = () => {}, onBack = null, onSelectTopic = () => {} }) {
  const [picked, setPicked] = useState(null);
  const model = useMemo(() => focusModel(frame, focusId), [frame, focusId]);
  const nodes = useMemo(() => new Map(frame.nodes.map((node) => [node.id, node])), [frame]);
  const colour = linkColour(palette, dark);
  if (!model) return <p className="tr-none">Pick a topic or ticker: it has no links on this date.</p>;
  const { center, left, right } = model;
  const isTicker = center.kind === "ticker";
  const rows = Math.max(left.length, right.length, 1);
  const H = Math.max(320, rows * 50 + 90);
  const W = 900;
  const cx = 500;
  const cy = H / 2;
  const lx = 270;
  const rx = 720;
  const ys = (count) => Array.from({ length: count }, (_, i) => (count === 1 ? cy : 60 + (i * (H - 110)) / (count - 1)));
  const ly = ys(left.length);
  const ry = ys(right.length);
  const edge = picked ? frame.edges.find((e) => e.id === picked) : null;
  const go = (node) => {
    setPicked(null);
    onFocus(node.id);
    if (node.topicId != null && (node.kind === "social" || node.kind === "news")) onSelectTopic(node.topicId);
  };
  const ring = (node) => (node.kind === "ticker" ? "ticker" : node.kind === "social" || node.kind === "news" ? node.kind : node.kind === "unresearched" ? "unresearched" : "unanalysed");
  const item = (it, x, y, side) => {
    const direct = Boolean(it.edge);
    const m = (cx + x) / 2;
    const d = `M${cx},${cy}C${m},${cy} ${m},${y} ${x},${y}`;
    return (
      <g key={it.node.id}>
        <path
          d={d}
          fill="none"
          className={direct ? "tr-focus-edge" : "tr-focus-indirect"}
          stroke={direct ? colour(it.edge.value) : undefined}
          strokeWidth={direct ? (1.5 + Math.abs(it.edge.value) * 6).toFixed(1) : undefined}
          opacity={edge && edge.id !== it.edge?.id ? 0.35 : 1}
        />
        {direct ? (
          <>
            <path className="tr-hit" d={d} onClick={() => setPicked(it.edge.id)} />
            <text className="tr-axis" x={m + (side === "left" ? -14 : 14)} y={(cy + y) / 2 - 5} textAnchor="middle">{signed(it.edge.value, 2)}</text>
          </>
        ) : null}
        <g className="tr-row" onClick={() => go(it.node)}>
          <title>{`${it.node.label}${it.shared.length ? `\nShares ${it.shared.join(", ")}` : ""}\nClick to focus`}</title>
          <circle className={`tr-ring tr-ring-${ring(it.node)} tr-focus-node`} cx={x} cy={y} r={it.node.kind === "ticker" ? 17 : 9} />
          {it.node.kind === "ticker" ? (
            <text className="tr-node-label inside" x={x} y={y + 4} textAnchor="middle">{it.node.label}</text>
          ) : (
            <text className="tr-row-label" x={side === "left" ? x - 16 : x + 16} y={y + 4} textAnchor={side === "left" ? "end" : "start"}>{shortTitle(it.node.label, side === "left" ? 38 : 22)}</text>
          )}
          {it.shared.length ? (
            <text className="tr-axis" x={side === "left" ? x - 16 : x + (it.node.kind === "ticker" ? 24 : 16)} y={y + (it.node.kind === "ticker" ? 4 : 18)} textAnchor={side === "left" ? "end" : "start"}>
              {it.node.kind === "ticker" ? `${it.shared.length} shared topic${it.shared.length === 1 ? "" : "s"}` : `shares ${it.shared.slice(0, 3).join(", ")}`}
            </text>
          ) : null}
        </g>
      </g>
    );
  };
  return (
    <div className="tr-split">
      <div>
        <div className="tr-focus-bar">
          {onBack ? <button type="button" className="tr-link-button" onClick={onBack}>← Back</button> : null}
          <span className="muted">Click any node to move the focus to it; click a coloured line for its rationale.</span>
        </div>
        <svg className="tr-focus-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Links around ${center.label}`}>
          <text className="tr-axis-title" x={lx} y="22" textAnchor="middle">{isTicker ? `Topics about ${center.label}` : "Linked topics, and topics sharing its tickers"}</text>
          <text className="tr-axis-title" x={rx} y="22" textAnchor="middle">{isTicker ? "Tickers named alongside" : "Tickers it links to"}</text>
          {left.map((it, i) => item(it, lx, ly[i], "left"))}
          {right.map((it, i) => item(it, rx, ry[i], "right"))}
          {!left.length ? <text className="tr-axis" x={lx} y={cy} textAnchor="middle">none</text> : null}
          {!right.length ? <text className="tr-axis" x={rx} y={cy} textAnchor="middle">none</text> : null}
          {model.hiddenLeft ? <text className="tr-axis" x={lx} y={H - 12} textAnchor="middle">+{model.hiddenLeft} more</text> : null}
          {model.hiddenRight ? <text className="tr-axis" x={rx} y={H - 12} textAnchor="middle">+{model.hiddenRight} more</text> : null}
          <circle className={`tr-ring tr-ring-${ring(center)} tr-focus-center`} cx={cx} cy={cy} r={isTicker ? 30 : 22} />
          {isTicker ? (
            <text className="tr-node-label inside focal" x={cx} y={cy + 5} textAnchor="middle">{center.label}</text>
          ) : (
            <>
              <text className="tr-row-label strong" x={cx} y={cy + 42} textAnchor="middle">{shortTitle(center.label, 52)}</text>
              <text className="tr-axis" x={cx} y={cy + 58} textAnchor="middle">{KIND[center.kind]}{center.attention != null ? ` · attention ${center.attention}` : ""}</text>
            </>
          )}
        </svg>
      </div>
      <aside className="tr-drawer">
        {edge ? (
          <LinkDetail edge={edge} nodes={nodes} colour={colour} />
        ) : (
          <>
            <h3>{center.label}</h3>
            <p className="muted">
              {left.filter((i) => i.edge).length + right.filter((i) => i.edge).length} direct link{left.filter((i) => i.edge).length + right.filter((i) => i.edge).length === 1 ? "" : "s"}.
              Solid lines are links the AI filed; dashed grey lines are indirect (they share a ticker or a topic). Click a solid line for its rationale and sources.
            </p>
          </>
        )}
      </aside>
    </div>
  );
}
