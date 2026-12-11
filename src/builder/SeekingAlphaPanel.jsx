// Seeking Alpha in Main: what both the Seeking Alpha page and a stock's Seeking Alpha panel are built from. The
// emails arrive through the email webhook and are read out by server/inboundEmail.js; this file only loads the
// fields the server hands over (shared/seekingAlpha.js) and draws them. Stored HTML never comes here, except the
// cleaned copy an admin can open.
import { useEffect, useMemo, useState } from "react";
import { SA_KIND_LABEL, alertReason, filterCards, sampleSeekingAlpha } from "../../shared/seekingAlpha.js";
import "./seekingAlpha.css";

export const stamp = (iso) =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

async function load(path) {
  const response = await fetch(path, { credentials: "same-origin" });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
  return body;
}

// Emails matching the filters, newest first, with "load more". In demo mode they come from the built-in sample.
export function useSeekingAlphaEmails({ demo, symbol = "", kind = "", search = "", limit = 50 }) {
  const [state, setState] = useState({ loading: true, error: "", data: null, more: false });
  const query = useMemo(() => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (symbol) params.set("symbol", symbol);
    if (kind) params.set("kind", kind);
    if (search) params.set("search", search);
    return params.toString();
  }, [symbol, kind, search, limit]);

  useEffect(() => {
    if (demo) {
      const sample = sampleSeekingAlpha();
      const all = filterCards(sample.emails, { symbol });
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
  }, [demo, query, symbol, kind, search, limit]);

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

export function KindTag({ kind }) {
  return <span className={`sa-kind sa-kind-${kind}`}>{SA_KIND_LABEL[kind] ?? "Other"}</span>;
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

// The Seeking Alpha panel on a stock's page: the newest articles naming that stock.
export default function SeekingAlphaPanel({ demo, symbol, onViewAll }) {
  const { loading, error, data } = useSeekingAlphaEmails({ demo, symbol, limit: 3 });
  if (!symbol) return null;
  if (error) return <p className="subtle">Seeking Alpha emails could not be loaded: {error}</p>;
  if (loading && !data) return <p className="subtle">Loading…</p>;
  if (!data?.available) return <p className="subtle">Seeking Alpha emails need the Postgres database.</p>;
  const total = data.counts.total;
  if (!data.emails.length) return <p className="subtle">No Seeking Alpha email has mentioned {symbol} yet.</p>;
  return (
    <div className="sa-panel">
      <div className="sa-articles">
        {data.emails.map((card) => (
          <article key={card.id} className="sa-article">
            <div className="sa-article-meta">
              <KindTag kind={card.kind} />
              <span>
                {card.author ? `${card.author} · ` : ""}
                {stamp(card.receivedAt)}
              </span>
            </div>
            <h3>
              <ArticleLink card={card} />
            </h3>
            <EmailSummary card={card} max={3} />
          </article>
        ))}
      </div>
      <button className="text-button sa-all" onClick={() => onViewAll?.(symbol)}>
        View all {total} {symbol} {total === 1 ? "article" : "articles"} in Seeking Alpha →
      </button>
    </div>
  );
}

export { alertReason };
