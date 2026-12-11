// The Seeking Alpha page behind the "Seeking Alpha" link in Main: every alert email as one row per article, with
// filters by kind and a search by ticker or author, and the selected email's summary beside the list. The link to
// the article opens seekingalpha.com; an admin can also open the email as it arrived.
import { useCallback, useEffect, useState } from "react";
import { SA_KINDS } from "../../shared/seekingAlpha.js";
import { ArticleLink, EmailSummary, KindTag, alertReason, stamp, useSeekingAlphaEmails } from "./SeekingAlphaPanel.jsx";

// The email as it arrived, in a frame that cannot run scripts. The server has already removed its account links.
function OriginalEmail({ id, onClose }) {
  const [state, setState] = useState({ html: null, error: "" });
  useEffect(() => {
    let current = true;
    fetch(`/api/builder/seeking-alpha/emails/${id}/original`, { credentials: "same-origin" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
        return body;
      })
      .then((body) => current && setState({ html: body.html, error: "" }))
      .catch((failure) => current && setState({ html: null, error: failure.message }));
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      current = false;
      window.removeEventListener("keydown", onKey);
    };
  }, [id, onClose]);
  return (
    <div className="sa-original" role="dialog" aria-modal="true" aria-label="Original email" onClick={onClose}>
      <div className="sa-original-box" onClick={(event) => event.stopPropagation()}>
        <header>
          <strong>Original email</strong>
          <span className="subtle">Account links removed · article links open seekingalpha.com</span>
          <button onClick={onClose}>Close</button>
        </header>
        {state.error ? (
          <p className="sa-error">{state.error}</p>
        ) : state.html == null ? (
          <p className="subtle">Loading…</p>
        ) : (
          <iframe title="Original email" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={state.html} />
        )}
      </div>
    </div>
  );
}

export default function SeekingAlpha({ demo, isAdmin, symbol = "", onSymbol }) {
  const [kind, setKind] = useState("");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [original, setOriginal] = useState(null);
  const closeOriginal = useCallback(() => setOriginal(null), []);
  // The list follows the search box half a second after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 400);
    return () => clearTimeout(timer);
  }, [typed]);

  const { loading, error, data, more, loadMore } = useSeekingAlphaEmails({ demo, symbol, kind, search });
  const emails = data?.emails ?? [];
  const selected = emails.find((card) => card.id === selectedId) ?? emails[0] ?? null;
  const counts = data?.counts ?? { total: 0, byKind: {}, lastReceivedAt: null };

  return (
    <div className="sa-page">
      <header className="sa-head">
        <div>
          <h2>Seeking Alpha</h2>
          <p className="subtle">
            Alert emails from your Seeking Alpha subscription, one row per article. Emails are kept for six months.
          </p>
        </div>
        <span className="sa-last">
          {data?.sample ? "Sample data" : counts.lastReceivedAt ? `Last email ${stamp(counts.lastReceivedAt)}` : ""}
        </span>
      </header>

      <div className="sa-filters">
        <button className={kind === "" ? "sa-chip on" : "sa-chip"} onClick={() => setKind("")}>
          All <b>{counts.total}</b>
        </button>
        {SA_KINDS.filter(([id]) => counts.byKind[id]).map(([id, label]) => (
          <button key={id} className={kind === id ? "sa-chip on" : "sa-chip"} onClick={() => setKind(id)}>
            {label} <b>{counts.byKind[id]}</b>
          </button>
        ))}
        {symbol && (
          <button className="sa-chip on sa-chip-symbol" onClick={() => onSymbol?.("")} title="Show every stock">
            {symbol} ✕
          </button>
        )}
        <input
          className="sa-search"
          type="search"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          placeholder="Ticker, author or headline…"
          aria-label="Search emails"
        />
      </div>

      {error && <p className="sa-error">{error}</p>}
      {data && !data.available ? (
        <p className="subtle">Seeking Alpha emails need the Postgres database.</p>
      ) : !emails.length ? (
        <p className="sa-empty">
          {loading
            ? "Loading…"
            : counts.total
              ? "No email matches these filters."
              : "No email has arrived yet. They appear here within a minute of Seeking Alpha sending them."}
        </p>
      ) : (
        <div className="sa-inbox">
          <div className="sa-rows">
            {emails.map((card) => (
              <button
                key={card.id}
                className={card.id === selected?.id ? "sa-row on" : "sa-row"}
                onClick={() => setSelectedId(card.id)}
              >
                <span className="sa-time">{stamp(card.receivedAt)}</span>
                <KindTag kind={card.kind} />
                <b className="sa-symbol">{card.symbols[0] ?? ""}</b>
                <span className="sa-title">{card.title}</span>
                <span className="sa-author">{card.author ?? ""}</span>
              </button>
            ))}
            {more && (
              <button className="sa-more" onClick={loadMore}>
                Load more
              </button>
            )}
          </div>
          {selected && (
            <aside className="sa-detail">
              <KindTag kind={selected.kind} />
              <h3>{selected.title}</h3>
              <p className="sa-detail-meta">
                {[selected.author, selected.symbols.join(", "), stamp(selected.receivedAt)].filter(Boolean).join(" · ")}
                <br />
                {alertReason(selected)}
              </p>
              <EmailSummary card={selected} />
              {!selected.bullets.length && !selected.teaser && <p className="subtle">This email carries no summary.</p>}
              <div className="sa-actions">
                {selected.articleUrl && (
                  <a className="sa-button primary" href={selected.articleUrl} target="_blank" rel="noopener noreferrer">
                    Open article ↗
                  </a>
                )}
                {isAdmin && !demo && <button onClick={() => setOriginal(selected.id)}>View original email</button>}
              </div>
              {selected.related.length > 0 && (
                <div className="sa-related">
                  <strong>You may also like</strong>
                  {selected.related.map((item) =>
                    item.url ? (
                      <a key={item.title} href={item.url} target="_blank" rel="noopener noreferrer">
                        {item.title}
                      </a>
                    ) : (
                      <span key={item.title}>{item.title}</span>
                    )
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      )}
      {original != null && <OriginalEmail id={original} onClose={closeOriginal} />}
    </div>
  );
}
