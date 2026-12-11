// The Brief tab of the Seeking Alpha page: the read an AI filed of the alert emails (shared/seekingAlphaBrief.js) -
// the mood, a few paragraphs, the key themes, what happened to the tickers and headlines that are easy to miss.
// HedgeHub does not write it: the "Seeking Alpha brief" task in Admin -> Analysis tasks does, through the connector.
import { useEffect, useState } from "react";
import { sampleBrief } from "../../shared/seekingAlphaBrief.js";
import { Stance, stamp } from "./SeekingAlphaPanel.jsx";

const SESSIONS = { premarket: "Pre-market brief", close: "After-close brief", other: "Brief" };
const PLATFORMS = { claude: "Claude", chatgpt: "ChatGPT", grok: "Grok", gemini: "Gemini" };
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

// The newest brief, or the one with this id, plus a line per recent brief. In demo mode an invented one.
export function useSeekingAlphaBrief({ demo, id = null }) {
  const [state, setState] = useState({ loading: true, error: "", data: null });
  useEffect(() => {
    if (demo) {
      setState({ loading: false, error: "", data: sampleBrief() });
      return undefined;
    }
    let current = true;
    setState((old) => ({ ...old, loading: true, error: "" }));
    fetch(`/api/builder/seeking-alpha/brief${id ? `?id=${id}` : ""}`, { credentials: "same-origin" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
        return body;
      })
      .then((data) => current && setState({ loading: false, error: "", data }))
      .catch((failure) => current && setState({ loading: false, error: failure.message, data: null }));
    return () => {
      current = false;
    };
  }, [demo, id]);
  return state;
}

const Cites = ({ count, words = false }) =>
  count ? (
    <span className="sa-cites" title={`Rests on ${plural(count, "email")}`}>
      {words ? plural(count, "email") : count}
    </span>
  ) : null;

export default function SeekingAlphaBrief({ state, onPick, onSymbol }) {
  const { loading, error, data } = state;
  if (error) return <p className="sa-error">{error}</p>;
  if (!data) return <p className="sa-empty">{loading ? "Loading…" : ""}</p>;
  if (!data.available) return <p className="subtle">The Seeking Alpha brief needs the Postgres database.</p>;
  const brief = data.brief;
  if (!brief) {
    return (
      <p className="sa-empty">
        No brief has been written yet. Open Admin → Analysis tasks, pick “Seeking Alpha brief” and schedule it on your AI
        platform: it reads these emails through the HedgeHub connector and files the brief here.
      </p>
    );
  }

  const { stats, watch } = brief;
  const tickers = [...brief.tickers].sort((a, b) => Number(b.watched) - Number(a.watched));
  return (
    <div className="sa-brief">
      <div className="sa-brief-meta">
        <span>
          {SESSIONS[brief.session] ?? SESSIONS.other} · written {stamp(brief.createdAt)}
          {PLATFORMS[brief.platform] ? ` by ${PLATFORMS[brief.platform]}` : ""} from {plural(stats.emails, "email")}
        </span>
        {data.history.length > 3 && (
          <select value={brief.id} onChange={(event) => onPick(Number(event.target.value))} aria-label="Earlier briefs">
            {data.history.map((line) => (
              <option key={line.id} value={line.id}>
                {stamp(line.createdAt)} · {line.moodLabel}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="sa-kpis">
        <div className="sa-kpi">
          <span>Market feel</span>
          <div className="sa-mood">
            <b>{brief.moodLabel}</b>
            <div>
              <div
                className="sa-mood-bar"
                role="img"
                aria-label={`Mood ${brief.mood} on a scale from -100 (bearish) to 100 (bullish)`}
                title={`Mood ${brief.mood > 0 ? "+" : ""}${brief.mood} (−100 bearish … +100 bullish)`}
              >
                <i style={{ left: `${(brief.mood + 100) / 2}%` }} />
              </div>
              <div className="sa-mood-ends">
                <span>Bearish</span>
                <span>Neutral</span>
                <span>Bullish</span>
              </div>
            </div>
          </div>
        </div>
        <div className="sa-kpi">
          <span>Emails</span>
          <b>{stats.emails}</b>
          {stats.hours != null && <small>{stats.hours} h</small>}
        </div>
        <div className="sa-kpi">
          <span>Analysis</span>
          <b>{stats.byKind.analysis ?? 0}</b>
          <small>
            {stats.analysis.bullish} bull · {stats.analysis.bearish} bear
          </small>
        </div>
        <div className="sa-kpi">
          <span>News</span>
          <b>{stats.byKind.news ?? 0}</b>
        </div>
        <div className="sa-kpi">
          <span>Your tickers hit</span>
          <b>{watch.hit}</b>
          <small>of {watch.total}</small>
        </div>
      </div>

      <div className="sa-two">
        <div>
          <section className="sa-card sa-feel">
            <h4>Market feel</h4>
            <p className="sa-cap">Written from the summary lines and headlines of the emails, not the full articles</p>
            {brief.paragraphs.map((paragraph, index) => (
              <p key={index}>
                {paragraph.text} <Cites count={paragraph.emails} words />
              </p>
            ))}
          </section>
          <section className="sa-card">
            <h4>Key themes</h4>
            <p className="sa-cap">The lean is the AI’s read of the emails on that theme</p>
            {brief.themes.map((theme) => (
              <div className="sa-theme" key={theme.name}>
                <b>{theme.name}</b>
                <Stance value={theme.stance} />
                <span>
                  {theme.text} <Cites count={theme.emails} />
                </span>
              </div>
            ))}
          </section>
        </div>
        <div>
          <section className="sa-card">
            <h4>Your tickers</h4>
            <p className="sa-cap">Bold = in your Workspace · click a row for that stock’s emails</p>
            {tickers.length ? (
              <table className="sa-tickers">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>What happened</th>
                    <th>Lean</th>
                  </tr>
                </thead>
                <tbody>
                  {tickers.map((entry) => (
                    <tr key={entry.symbol} onClick={() => onSymbol?.(entry.symbol)} title={`Show ${entry.symbol} emails`}>
                      <td className={entry.watched ? "sa-sym" : "sa-sym other"}>{entry.symbol}</td>
                      <td>{entry.text}</td>
                      <td>
                        <Stance value={entry.stance} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="subtle">No single stock stood out in these emails.</p>
            )}
          </section>
          <section className="sa-card">
            <h4>You may have missed</h4>
            <p className="sa-cap">Headlines that only appeared under “You may also like”</p>
            {brief.missed.length ? (
              <ul className="sa-missed">
                {brief.missed.map((item) => (
                  <li key={item.title}>
                    {item.url ? (
                      <a href={item.url} target="_blank" rel="noopener noreferrer">
                        {item.title} ↗
                      </a>
                    ) : (
                      item.title
                    )}
                    <span>{[item.note, item.emails ? `listed in ${plural(item.emails, "email")}` : ""].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="subtle">Nothing beyond what the emails covered.</p>
            )}
          </section>
        </div>
      </div>
      <p className="sa-note">
        An AI’s summary of email text, not checked against the articles and not investment advice.
        {data.sample ? " Sample data." : ""}
      </p>
    </div>
  );
}
