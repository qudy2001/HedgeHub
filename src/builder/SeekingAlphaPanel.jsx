// Seeking Alpha in Main: what both the Seeking Alpha page and a stock's Seeking Alpha panel are built from. The
// emails arrive through the email webhook and are read out by server/inboundEmail.js; this file only loads the
// fields the server hands over (shared/seekingAlpha.js) and draws them. Stored HTML never comes here, except the
// cleaned copy an admin can open. Ratings come from the portfolio table an admin imported
// (shared/seekingAlphaRatings.js).
import { useEffect, useMemo, useState } from "react";
import { SA_KIND_LABEL, alertReason, filterCards, sampleSeekingAlpha } from "../../shared/seekingAlpha.js";
import { sampleRatings } from "../../shared/seekingAlphaRatings.js";
import "./seekingAlpha.css";

export const stamp = (iso) =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
export const dayStamp = (iso) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

export async function load(path, options) {
  const response = await fetch(path, { credentials: "same-origin", ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
  return body;
}

// Emails matching the filters, newest first, with "load more". `watch` keeps the emails naming one of the viewer's
// own stocks, `followed` the ones sent because the reader follows the author. In demo mode they come from the
// built-in sample.
export function useSeekingAlphaEmails({ demo, symbol = "", kind = "", search = "", limit = 50, watch = false, followed = false }) {
  const [state, setState] = useState({ loading: true, error: "", data: null, more: false });
  const query = useMemo(() => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (symbol) params.set("symbol", symbol);
    if (kind) params.set("kind", kind);
    if (search) params.set("search", search);
    if (watch) params.set("watch", "1");
    if (followed) params.set("followed", "1");
    return params.toString();
  }, [symbol, kind, search, limit, watch, followed]);

  useEffect(() => {
    if (demo) {
      const sample = sampleSeekingAlpha();
      const all = filterCards(sample.emails, { symbol, anySymbols: watch ? sample.watchlist : null, followed });
      const byKind = {};
      for (const card of all) byKind[card.kind] = (byKind[card.kind] ?? 0) + 1;
      setState({
        loading: false,
        error: "",
        more: false,
        data: {
          ...sample,
          emails: filterCards(all, { kind, search }).slice(0, limit),
          counts: { total: all.length, lastReceivedAt: all[0]?.receivedAt ?? null, byKind }
        }
      });
      return undefined;
    }
    let current = true;
    setState((old) => ({ ...old, loading: true, error: "" }));
    load(`/api/builder/seeking-alpha/emails?${query}`)
      .then((data) => current && setState({ loading: false, error: "", data, more: data.emails.length >= limit }))
      .catch((failure) => current && setState({ loading: false, error: failure.message, data: null, more: false }));
    return () => {
      current = false;
    };
  }, [demo, query, symbol, kind, search, limit, watch, followed]);

  const loadMore = () => {
    const last = state.data?.emails.at(-1);
    if (demo || !last) return;
    load(`/api/builder/seeking-alpha/emails?${query}&before=${last.id}`)
      .then((next) =>
        setState((old) => ({
          ...old,
          more: next.emails.length >= limit,
          data: { ...old.data, emails: [...old.data.emails, ...next.emails] }
        }))
      )
      .catch((failure) => setState((old) => ({ ...old, error: failure.message })));
  };
  return { ...state, loadMore };
}

// The imported ratings: every stock's, or one stock's. `version` reloads them after an import.
export function useSeekingAlphaRatings({ demo, symbol = "", version = 0 }) {
  const [state, setState] = useState({ loading: true, error: "", data: null });
  useEffect(() => {
    if (demo) {
      const sample = sampleRatings();
      setState({ loading: false, error: "", data: symbol ? { ...sample, ratings: sample.ratings.filter((card) => card.symbol === symbol) } : sample });
      return undefined;
    }
    let current = true;
    setState((old) => ({ ...old, loading: true, error: "" }));
    load(`/api/builder/seeking-alpha/ratings${symbol ? `?symbol=${encodeURIComponent(symbol)}` : ""}`)
      .then((data) => current && setState({ loading: false, error: "", data }))
      .catch((failure) => current && setState({ loading: false, error: failure.message, data: null }));
    return () => {
      current = false;
    };
  }, [demo, symbol, version]);
  return state;
}

export function KindTag({ kind }) {
  return <span className={`sa-kind sa-kind-${kind}`}>{SA_KIND_LABEL[kind] ?? "Other"}</span>;
}

// A dot and a word, so the lean never rests on colour alone. Nothing until an AI has tagged the email.
const STANCES = { bullish: ["bull", "Bullish"], bearish: ["bear", "Bearish"], neutral: ["neutral", "Neutral"], mixed: ["mixed", "Mixed"] };
export function Stance({ value, title }) {
  if (!STANCES[value]) return null;
  const [kind, label] = STANCES[value];
  return (
    <span className={`sa-stance sa-stance-${kind}`} title={title} aria-label={label}>
      <i />
      <span>{label}</span>
    </span>
  );
}

// A rating as Seeking Alpha shows it: the 1-5 score on a badge coloured by which way it leans. A source that gave
// a label and no score shows the label.
export function RatingBadge({ source }) {
  if (source.score === null && !source.label) return <span className="sa-score sa-score-none">–</span>;
  return (
    <span className={`sa-score sa-score-${source.tone}`} title={`${source.name}: ${source.label ?? ""}`}>
      {source.score !== null ? source.score.toFixed(2) : source.label}
    </span>
  );
}
export const ratingAsOf = (card) => (card?.asOf ? `as of ${dayStamp(card.asOf)}${card.stale ? " · over a week old" : ""}` : "");

// A rating that an email has reported as changed since the import: the word "Outdated", and what it changed to.
export function Outdated({ source, short = false }) {
  if (!source?.outdated) return null;
  const { from, to, at } = source.outdated;
  return (
    <span className="sa-outdated" title={`${source.name} changed ${from} → ${to} on ${dayStamp(at)}, after this import. Import the portfolio ratings again for the new score.`}>
      Outdated{short ? "" : ` · now ${to}`}
    </span>
  );
}
// In words, for a stock: "Quant changed to Hold on Dec 11".
export const outdatedNote = (card) =>
  (card?.sources ?? [])
    .filter((source) => source.outdated)
    .map((source) => `${source.name} changed to ${source.outdated.to} on ${dayStamp(source.outdated.at)}`)
    .join(" · ");

// The three ratings as tiles: score, label and where the score sits between 1 (Strong Sell) and 5 (Strong Buy).
function RatingTiles({ card, onUpdate }) {
  return (
    <div className="sa-ratings">
      <div className="sa-rating-tiles">
        {card.sources.map((source) => (
          <div key={source.key} className="sa-rating-tile">
            <span>{source.name}</span>
            <div>
              <RatingBadge source={source} />
              <b>{source.score !== null ? source.label : source.label ? "" : "Not rated"}</b>
              <Outdated source={source} />
              {source.change ? (
                <small title="Change since the import before">
                  {source.change > 0 ? "+" : "−"}
                  {Math.abs(source.change).toFixed(2)}
                </small>
              ) : null}
            </div>
            <div className="sa-rating-bar" aria-hidden="true">
              {source.score !== null && <i style={{ left: `${((source.score - 1) / 4) * 100}%` }} />}
            </div>
          </div>
        ))}
      </div>
      <p className={card.stale ? "sa-rating-asof stale" : "sa-rating-asof"}>
        {card.asOf ? `As of ${new Date(card.asOf).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} (portfolio import)` : ""}
        {card.stale ? " · over a week old, import again for current scores" : ""}
      </p>
      {card.outdated && (
        <p className="sa-outdated-note" role="status">
          <b>Outdated.</b> {outdatedNote(card)}, after this import.{" "}
          <button className="text-button" onClick={onUpdate}>
            Import the ratings again →
          </button>
        </p>
      )}
    </div>
  );
}

// What the email says about the article: its own summary bullets, or the one-line teaser of a news alert.
export function EmailSummary({ card, max = 10 }) {
  if (card.bullets.length) {
    return (
      <ul className="sa-bullets">
        {card.bullets.slice(0, max).map((bullet) => (
          <li key={bullet}>{bullet}</li>
        ))}
      </ul>
    );
  }
  return card.teaser ? <p className="sa-teaser">{card.teaser}</p> : null;
}

export function ArticleLink({ card, children }) {
  return card.articleUrl ? (
    <a href={card.articleUrl} target="_blank" rel="noopener noreferrer">
      {children ?? card.title} ↗
    </a>
  ) : (
    <span>{children ?? card.title}</span>
  );
}

// One line under a stock's name: its three ratings, their date, and how many articles there are. Draws nothing for
// a stock with neither.
export function SeekingAlphaStrip({ demo, symbol, onViewAll, onUpdate }) {
  const ratings = useSeekingAlphaRatings({ demo, symbol });
  const emails = useSeekingAlphaEmails({ demo, symbol, limit: 1 });
  const card = ratings.data?.ratings?.[0] ?? null;
  const total = emails.data?.counts?.total ?? 0;
  if (!symbol || (!card && !total)) return null;
  return (
    <div className="sa-strip">
      <strong>Seeking Alpha</strong>
      {card ? (
        <>
          {card.sources.map((source) => (
            <span key={source.key} className="sa-strip-source">
              {source.name} <RatingBadge source={source} />
              <Outdated source={source} />
            </span>
          ))}
          <span className={card.stale ? "sa-strip-asof stale" : "sa-strip-asof"}>{ratingAsOf(card)}</span>
          {card.outdated && (
            <button className="text-button sa-update" onClick={onUpdate} title={`${outdatedNote(card)}, after this import`}>
              Update ratings →
            </button>
          )}
        </>
      ) : (
        <span className="sa-strip-asof">No ratings imported</span>
      )}
      {total > 0 && (
        <button className="text-button" onClick={() => onViewAll?.(symbol)}>
          {total} {total === 1 ? "article" : "articles"} →
        </button>
      )}
    </div>
  );
}

// The Seeking Alpha panel on a stock's page: its ratings, then the newest articles naming that stock.
export default function SeekingAlphaPanel({ demo, symbol, onViewAll, onUpdate }) {
  const { loading, error, data } = useSeekingAlphaEmails({ demo, symbol, limit: 3 });
  const ratings = useSeekingAlphaRatings({ demo, symbol });
  if (!symbol) return null;
  if (error) return <p className="subtle">Seeking Alpha emails could not be loaded: {error}</p>;
  if (loading && !data) return <p className="subtle">Loading…</p>;
  if (!data?.available) return <p className="subtle">Seeking Alpha emails need the Postgres database.</p>;
  const total = data.counts.total;
  const card = ratings.data?.ratings?.[0] ?? null;
  return (
    <div className="sa-panel">
      {card ? (
        <RatingTiles card={card} onUpdate={onUpdate} />
      ) : (
        <p className="subtle sa-rating-none">No Seeking Alpha ratings imported for {symbol} yet (Seeking Alpha page → Ratings).</p>
      )}
      {data.emails.length ? (
        <>
          <div className="sa-articles">
            {data.emails.map((email) => (
              <article key={email.id} className="sa-article">
                <div className="sa-article-meta">
                  <KindTag kind={email.kind} />
                  <span>
                    {email.author ? `${email.author} · ` : ""}
                    {stamp(email.receivedAt)}
                  </span>
                  <Stance value={email.stance} />
                </div>
                <h3>
                  <ArticleLink card={email} />
                </h3>
                <EmailSummary card={email} max={3} />
              </article>
            ))}
          </div>
          <button className="text-button sa-all" onClick={() => onViewAll?.(symbol)}>
            View all {total} {symbol} {total === 1 ? "article" : "articles"} in Seeking Alpha →
          </button>
        </>
      ) : (
        <p className="subtle">No Seeking Alpha email has mentioned {symbol} yet.</p>
      )}
    </div>
  );
}

export { alertReason };
