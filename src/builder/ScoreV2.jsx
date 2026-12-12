import { useEffect, useState } from "react";
import { money, num } from "./format.js";
import { isV2, rowReasons, TOLERANCE, CLOSING_LIQUIDITY_CAP, SIGNAL_CAP } from "../../shared/scoreV2.js";
import { againstZone } from "../../shared/supportZone.js";
import { NO_AI_TEXT, CALENDAR_DOWN, CALENDAR_UP } from "../../shared/riskAssessment.js";
import "./scoreV2.css";

// Display of score v2 (shared/scoreV2.js): the loss numbers beside the theoretical max loss, the signal view,
// the support zone, the tail tolerance and the three reasons. Interface text is English.

const signed = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${num(Math.abs(v), 0)}`;
const tone = (v) => (v > 0 ? "positive" : v < 0 ? "negative" : "neutral");
const percent = (v, digits = 0) => `${(v * 100).toFixed(digits)}%`;

// A share of cases. A count of 0 in the sample is shown as "<0.1%": a company going to zero is not in any
// price history, so 0 would claim more than the data can.
export function chanceText(chance) {
  if (chance == null) return "—";
  if (chance < 0.001) return "<0.1%";
  return chance < 0.1 ? percent(chance, 1) : percent(chance);
}
export const lossMoney = (value) => (value == null ? "—" : money(value));
export const QUOTE_BASIS_LABEL = { closing: "Closing quotes", unverified: "Unverified quotes" };

// The loss numbers of a row for the payoff panel: [label, value, tone] entries.
export function lossMetrics(row) {
  if (!isV2(row)) return [];
  return [
    ["Bad case (1 in 20)", lossMoney(row.loss.badCase), row.loss.badCase < 0 ? "negative" : ""],
    ["Extreme case (1 in 100)", lossMoney(row.loss.extremeCase), row.loss.extremeCase < 0 ? "negative" : ""],
    ["Chance of max loss", chanceText(row.loss.chanceOfMaxLoss), ""],
  ];
}
export const LOSS_METRIC_LABELS = ["Bad case (1 in 20)", "Extreme case (1 in 100)", "Chance of max loss"];

// Slider for the tail tolerance. `value` null means "use the suggestion". `onChange` fires while dragging (the
// page rescores at once); `onCommit` once on release (the page saves the preference).
export function ToleranceControl({ value, suggested, notes = [], rulesOnly = null, ai = null, risk = null, onChange, onCommit, disabled = false }) {
  const shown = value ?? suggested ?? TOLERANCE.default;
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => onCommit?.(draft);
  return (
    <div className="sv2-tolerance">
      <label>
        <span>
          Tail tolerance <b>{draft}%</b> of the position&apos;s value
          {value == null ? <em> · suggested</em> : <em> · your setting</em>}
        </span>
        <input
          type="range"
          min={TOLERANCE.min}
          max={TOLERANCE.max}
          step="1"
          value={draft}
          disabled={disabled}
          aria-label="Tail tolerance, percent of the position's value"
          onChange={(e) => {
            const next = Number(e.target.value);
            setDraft(next);
            onChange?.(next);
          }}
          onMouseUp={commit}
          onTouchEnd={commit}
          onKeyUp={commit}
        />
        <span className="sv2-tolerance-ends">
          <small>Thin tail ({TOLERANCE.min}%)</small>
          <small>Fat tail ({TOLERANCE.max}%)</small>
        </span>
      </label>
      <p className="subtle">
        The average loss in the worst 5% of cases is measured against this. Lower it if you want the tail cut harder:
        hedged structures then score higher. Suggested for this row: <b>{suggested}%</b>
        {notes.length ? ` (30% ${notes.map((n) => `${n.points} ${n.label.toLowerCase()}`).join(", ")})` : " (no risk flags)"}.
        {ai ? (
          <>
            {" "}
            Rules alone would suggest <b>{rulesOnly ?? suggested}%</b>; the AI risk assessment adds <b>{signed(ai.points)}</b>.
          </>
        ) : (
          <> {NO_AI_TEXT}</>
        )}
      </p>
      <AiRiskList risk={risk} />
      {value != null && (
        <button
          type="button"
          className="text-button"
          disabled={disabled}
          onClick={() => {
            onChange?.(null);
            onCommit?.(null);
          }}
        >
          Use the suggested value
        </button>
      )}
    </div>
  );
}

const shortTime = (iso) => (iso ? new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "—");

// The AI risk assessments counted for the stock (newest per platform), with their reasons and when they lapse.
export function AiRiskList({ risk }) {
  if (!risk?.used?.length) return null;
  return (
    <div className="sv2-ai-risk">
      <strong>
        AI risk assessment <small>· tail risk {num(risk.tailRisk, 1)} of 5 · tolerance {signed(risk.tolerancePoints)}</small>
      </strong>
      <ul>
        {risk.used.map((u) => (
          <li key={u.id}>
            <span>
              {u.platform} · grade {u.tailRisk} · {u.conviction} conviction{u.freshness < 1 ? " · half weight" : ""}
            </span>{" "}
            {u.reason}
            <small>
              {" "}
              Filed {shortTime(u.recordedAt)}; full weight until {shortTime(u.halfFrom)}, unused after {shortTime(u.expiresAt)}.
            </small>
          </li>
        ))}
      </ul>
      <p className="subtle">
        Grade 3, 4 and 5 tighten the tolerance by 3, 6 and 10 points, times conviction (low 0.5, medium 0.75, high 1) and
        freshness. Grades 1 and 2 never loosen it.
      </p>
    </div>
  );
}

// The calendar-risk slot of a row's risk adjustment, as the rating dialog shows it.
export function CalendarAiLines({ cal }) {
  if (!cal) return null;
  if (cal.source !== "ai")
    return <p>{NO_AI_TEXT} The slot scores 0; events below are shown but do not change the score.</p>;
  return (
    <>
      <p>
        Scored from the AI risk assessment: events before expiry add up to {num(cal.sum, 2)}, times this row&apos;s share exposure{" "}
        {num(cal.exposure, 2)} = {num(cal.net, 2)}; harm counts {CALENDAR_DOWN} points per unit (down to −{CALENDAR_DOWN}), help {CALENDAR_UP}{" "}
        (up to +{CALENDAR_UP}). Macro events are scaled by the volatility sensitivity; two-sided events count 0.
      </p>
      {cal.events?.length ? (
        <ul className="sv2-ai-events">
          {cal.events.map((e, i) => (
            <li key={i}>
              {e.date} · {e.kind} · <b className={tone(e.value)}>{e.direction}</b> ({e.size}, {e.conviction}) {e.title}
              <small> · {e.platform}: {e.reason}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p>No dated AI event falls before this expiry.</p>
      )}
    </>
  );
}

function SupportZone({ zone, badPrice }) {
  if (!zone) return <p className="subtle">Support zone: no level found below the price.</p>;
  const place = againstZone(zone, badPrice);
  const line = (s) => {
    if (s.key === "technical") return `${money(s.low, 2)}${s.confidence != null ? ` (confidence ${num(s.confidence, 0)})` : ""}`;
    if (s.key === "optionWall") return s.strikes.map((k) => `${money(k.strike, 0)} (${percent(k.share, 1)} of loaded put open interest)`).join(", ");
    if (s.key === "volume") return `${money(s.low, 2)} – ${money(s.high, 2)} (${percent(s.share, 1)} of ${s.sessions}-session volume)`;
    return `${money(s.low, 2)} – ${money(s.high, 2)} (net buying on ${s.buyingSessions} of ${s.sessions} sessions, average close ${money(s.average, 2)})`;
  };
  return (
    <div className="sv2-zone">
      <strong>
        Support zone {money(zone.low, 2)} – {money(zone.high, 2)}
        <small>
          {" "}
          · holds {zone.sources.filter((s) => s.inZone !== false).length} of the {zone.sources.length} kinds of evidence found
          {zone.missing.length > 0 && ` (${zone.missing.length} had no level)`}
        </small>
      </strong>
      <ul>
        {zone.sources.map((s) => (
          <li key={s.key}>
            <span>{s.label}</span> {line(s)}
            {s.inZone === false && <em> · outside the zone</em>}
          </li>
        ))}
      </ul>
      <p className="subtle">
        {place && badPrice > 0 ? `The bad-case price ${money(badPrice, 2)} is ${place} the zone. ` : ""}
        The zone is the narrowest range that holds a level from most kinds of evidence. Evidence only: it does not shrink the loss numbers. A bad case is a case in which support did not hold.
      </p>
    </div>
  );
}

function SignalTable({ signal, row }) {
  const s = row.signals;
  return (
    <div className="sv2-signals">
      <strong>
        Signals <span className={tone(s.points)}>{signed(s.points)}</span>
        <small>
          {" "}
          · {s.direction} · lean {s.lean.toFixed(2)} · confidence {percent(s.confidence)}
        </small>
      </strong>
      {signal?.groups?.length ? (
        <table>
          <thead>
            <tr>
              <th>Source</th>
              <th>Direction</th>
              <th>Weight</th>
              <th>Reading</th>
            </tr>
          </thead>
          <tbody>
            {signal.groups.map((g) => (
              <tr key={g.key}>
                <td>{g.label}</td>
                <td className={tone(g.direction)}>{g.direction.toFixed(2)}</td>
                <td>{g.weight.toFixed(2)}</td>
                <td>{g.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="subtle">{s.reason}</p>
      )}
      {signal?.attentionNote && <p className="subtle">{signal.attentionNote}</p>}
      <p className="subtle">
        Points = 36 × lean × this row&apos;s share exposure ({s.exposure.toFixed(2)}), at most ±{SIGNAL_CAP}. A stock with no fresh
        signal gets 0, never a penalty. Signals do not change the loss numbers.
      </p>
    </div>
  );
}

// The top of the rating dialog for a v2 row. `context` is the scan's { signal, support } for the stock.
export function ScoreV2Details({ row: r, context = null, tolerance = null, onTolerance, onToleranceCommit, readOnly = false }) {
  const { loss } = r,
    basis = loss.basis;
  const reasons = rowReasons(r, { zone: context?.support });
  const risk = r.riskAdjustment?.total ?? 0;
  return (
    <>
      <h3>
        {r.symbol} · {r.name}
      </h3>
      <p>Version {r.version}. A strategy-quality score, not a probability of profit.</p>
      <ol className="sv2-reasons">
        {reasons.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ol>
      <div className="sv2-loss">
        <div>
          <span>Bad case (1 in 20)</span>
          <strong className={loss.badCase < 0 ? "negative" : ""}>{lossMoney(loss.badCase)}</strong>
        </div>
        <div>
          <span>Extreme case (1 in 100)</span>
          <strong className={loss.extremeCase < 0 ? "negative" : ""}>{lossMoney(loss.extremeCase)}</strong>
        </div>
        <div>
          <span>Chance of max loss</span>
          <strong>{chanceText(loss.chanceOfMaxLoss)}</strong>
        </div>
        <div>
          <span>Max loss (theoretical)</span>
          <strong className="negative">{r.maxLoss == null ? "Unlimited" : money(r.maxLoss)}</strong>
        </div>
      </div>
      <p className="subtle">
        {basis.shape === "history"
          ? `From ${num(basis.windows, 0)} past ${basis.days}-day windows of ${r.symbol}${basis.barsFrom ? ` since ${basis.barsFrom}` : ""}`
          : `Short price history: a generic fat-tailed curve over ${basis.days} trading days`}
        , sized to {percent(basis.volatility, 1)} volatility (
        {basis.volatilitySource === "implied" ? "implied, at the money" : basis.volatilitySource === "realised" ? "last year's realised" : "model"})
        {basis.leftScale > 1 ? `, fall side widened ${percent(basis.leftScale - 1, 1)} for option skew` : ""}. Prices at expiry: 1 in 20 below{" "}
        {money(basis.badPrice, 2)}, 1 in 100 below {money(basis.extremePrice, 2)}
        {basis.worstWindow != null ? `; worst window in the sample ${percent(basis.worstWindow, 1)}` : ""}. The 1-in-100 figure rests on one or two
        past episodes. Fat tails remain, an earnings gap can reach the bad case overnight, and a company going to zero is not in any price history.
      </p>
      <SupportZone zone={context?.support ?? null} badPrice={basis.badPrice} />
      <dl>
        {[
          ["Protection", r.parts.protection, 35],
          ["Cost", r.parts.cost, 25],
          ["Upside", r.parts.upside, 20],
          ["Liquidity", r.parts.liquidity, 20],
        ].map(([label, value, max]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value == null ? "Unknown" : num(value, 1)} <small>/ {max}</small>
            </dd>
          </div>
        ))}
      </dl>
      {QUOTE_BASIS_LABEL[r.quoteBasis] && (
        <p className="subtle">
          {QUOTE_BASIS_LABEL[r.quoteBasis]}: quotes are real but not live, so liquidity is capped at {CLOSING_LIQUIDITY_CAP} of 20.
        </p>
      )}
      <p>
        Base {r.baseScore ?? r.scoreRange.join("–")} + signals {signed(r.signals.points)} + catalysts {signed(r.catalystImpact)}
        {r.riskAdjustment && <> + risk {signed(risk)}</>} = <strong>{r.overall ?? r.adjustedRange.join("–")}</strong>
      </p>
      {r.v1 && (
        <p className="subtle">
          Old score (studio-v1): <b>{r.v1.overall ?? r.v1.adjustedRange?.join("–") ?? "—"}</b> = base {r.v1.baseScore ?? r.v1.scoreRange?.join("–")} +
          catalysts {signed(r.v1.catalystImpact ?? 0)}
          {r.riskAdjustment && <> + risk {signed(risk)}</>}. Kept beside the new score until both can be checked against real outcomes.
        </p>
      )}
      <ToleranceControl
        value={tolerance}
        suggested={r.tolerance.suggested}
        notes={r.tolerance.notes}
        rulesOnly={r.tolerance.rulesOnly}
        ai={r.tolerance.ai}
        risk={context?.risk ?? null}
        onChange={onTolerance}
        onCommit={onToleranceCommit}
        disabled={readOnly || !onTolerance}
      />
      <SignalTable signal={context?.signal ?? null} row={r} />
    </>
  );
}

// One line for the score strip under the chart.
export function ScoreV2Strip({ row }) {
  if (!isV2(row)) return null;
  return (
    <>
      <span title={`${row.signals.direction} · confidence ${percent(row.signals.confidence)}. ${row.signals.reason}`}>
        Signals <b className={tone(row.signals.points)}>{signed(row.signals.points)}</b>
      </span>
      <span title="The average loss in the worst 5% of cases is measured against this share of the position's value">
        Tail tolerance <b>{row.tolerance.pct}%</b>
      </span>
      {row.v1 && (
        <span className="subtle" title="The previous formula (studio-v1), kept for comparison">
          Old score <b>{row.v1.overall ?? row.v1.adjustedRange?.join("–") ?? "—"}</b>
        </span>
      )}
    </>
  );
}
