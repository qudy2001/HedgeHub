// The Seeking Alpha page behind the "Seeking Alpha" link in Main, in four tabs. Brief: the read an AI filed of the
// alert emails (SeekingAlphaBrief.jsx). Charts: counts from the tags that read put on each email
// (SeekingAlphaCharts.jsx). Inbox: every alert email as one row per article, with filters by kind, by the viewer's
// own stocks and by followed authors, a search, and the selected email's summary beside the list. Ratings: the
// imported Quant / SA Analysts / Wall Street scores (SeekingAlphaRatings.jsx). The link to the article opens
// seekingalpha.com; an admin can also open the email as it arrived.
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { SA_KINDS } from "../../shared/seekingAlpha.js";
import { EmailSummary, KindTag, Stance, alertReason, stamp, useSeekingAlphaEmails } from "./SeekingAlphaPanel.jsx";
import SeekingAlphaBrief, { useSeekingAlphaBrief } from "./SeekingAlphaBrief.jsx";

const SeekingAlphaCharts = lazy(() => import("./SeekingAlphaCharts.jsx"));
const SeekingAlphaRatings = lazy(() => import("./SeekingAlphaRatings.jsx"));

const SESSION_NAMES = { premarket: "Pre-market", close: "After close", other: "Brief" };
const briefName = (line) =>
  `${new Date(line.createdAt).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} · ${SESSION_NAMES[line.session] ?? SESSION_NAMES.other}`;
const HEADLINES = {
  brief: "A read of your Seeking Alpha alert emails, written by your AI task before the open and after the close.",
  charts: "Counts from the stance and themes the AI brief gave each email, and from your imported ratings.",
  inbox: "Alert emails from your Seeking Alpha subscription, one row per article. Emails are kept for six months.",
  ratings: "Seeking Alpha's Quant, SA Analysts and Wall Street ratings, imported from your portfolio."
};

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

export default function SeekingAlpha({ demo, isAdmin, symbol = "", open = null, onSymbol, onOpenTicker }) {
  const [kind, setKind] = useState("");
  const [watch, setWatch] = useState(false);
  const [followed, setFollowed] = useState(false);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [original, setOriginal] = useState(null);
  const closeOriginal = useCallback(() => setOriginal(null), []);
  // The tab the reader chose; until they choose, the Brief when one exists, and the Inbox when the page was opened
  // for one stock ("View all" in a stock's panel).
  const [tab, setTab] = useState(null);
  const [briefId, setBriefId] = useState(null);
  const brief = useSeekingAlphaBrief({ demo, id: briefId });
  useEffect(() => {
    if (symbol) setTab("inbox");
  }, [symbol]);
  // `open` ({ tab }, a new object each time): a link elsewhere asked for one tab, e.g. "Update ratings" on a stock's page.
  useEffect(() => {
    if (open?.tab) setTab(open.tab);
  }, [open]);
  const shown = tab ?? (symbol ? "inbox" : brief.loading && !brief.data ? null : brief.data?.brief ? "brief" : "inbox");
  // The list follows the search box half a second after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 400);
    return () => clearTimeout(timer);
  }, [typed]);

  const { loading, error, data, more, loadMore } = useSeekingAlphaEmails({ demo, symbol, kind, search, watch, followed });
  const emails = data?.emails ?? [];
  const selected = emails.find((card) => card.id === selectedId) ?? emails[0] ?? null;
  const counts = data?.counts ?? { total: 0, byKind: {}, lastReceivedAt: null };
  const watchlist = data?.watchlist ?? [];
  // The stock of the selected email that has a page in the Workspace, if any.
  const ownSymbol = selected?.symbols.find((name) => watchlist.includes(name)) ?? null;
  const toInbox = (ticker) => {
    onSymbol?.(ticker);
    setTab("inbox");
  };
  // The two or three newest briefs sit in the header, oldest first, as in a calendar.
  const recent = (brief.data?.history ?? []).slice(0, 3).reverse();
  const tabs = [
    ["brief", "Brief"],
    ["charts", "Charts"],
    ["inbox", "Inbox", counts.total],
    ["ratings", "Ratings"]
  ];

  return (
    <div className="sa-page">
      <header className="sa-head">
        <div>
          <h2>Seeking Alpha</h2>
          <p className="subtle">{HEADLINES[shown] ?? HEADLINES.inbox}</p>
        </div>
        {shown === "brief" && recent.length > 1 && (
          <div className="sa-switch" role="group" aria-label="Which brief">
            {recent.map((line) => (
              <button key={line.id} className={line.id === brief.data?.brief?.id ? "on" : ""} onClick={() => setBriefId(line.id)}>
                {briefName(line)}
              </button>
            ))}
          </div>
        )}
        <span className="sa-last">
          {data?.sample ? "Sample data" : counts.lastReceivedAt ? `Last email ${stamp(counts.lastReceivedAt)}` : ""}
        </span>
      </header>

      <div className="sa-tabs" role="tablist">
        {tabs.map(([id, label, count]) => (
          <button key={id} role="tab" aria-selected={shown === id} className={shown === id ? "on" : ""} onClick={() => setTab(id)}>
            {label}
            {count !== undefined ? <span> {count}</span> : null}
          </button>
        ))}
      </div>

      {shown === "brief" && <SeekingAlphaBrief state={brief} onPick={setBriefId} onSymbol={toInbox} />}

      <Suspense fallback={<p className="sa-empty">Loading…</p>}>
        {shown === "charts" && <SeekingAlphaCharts demo={demo} onSymbol={toInbox} onOpenRatings={() => setTab("ratings")} />}
        {shown === "ratings" && <SeekingAlphaRatings demo={demo} isAdmin={isAdmin} onSymbol={toInbox} />}
      </Suspense>

      {shown === "inbox" && (
        <>
          <div className="sa-filters">
            <button className={kind === "" ? "sa-chip on" : "sa-chip"} onClick={() => setKind("")}>
              All <b>{counts.total}</b>
            </button>
            {SA_KINDS.filter(([id]) => counts.byKind[id]).map(([id, label]) => (
              <button key={id} className={kind === id ? "sa-chip on" : "sa-chip"} onClick={() => setKind(id)}>
                {label} <b>{counts.byKind[id]}</b>
              </button>
            ))}
            <span className="sa-filter-gap" />
            <button
              className={watch ? "sa-chip on" : "sa-chip"}
              aria-pressed={watch}
              onClick={() => setWatch(!watch)}
              title="Only emails naming a stock in your Workspace"
            >
              My Workspace
            </button>
            <button
              className={followed ? "sa-chip on" : "sa-chip"}
              aria-pressed={followed}
              onClick={() => setFollowed(!followed)}
              title="Only emails sent because you follow the author"
            >
              Followed authors
            </button>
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
                : counts.total || watch || followed || symbol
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
                    <span className="sa-row-stance">
                      <Stance value={card.stance} />
                    </span>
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
                  <div className="sa-detail-tags">
                    <KindTag kind={selected.kind} />
                    <Stance value={selected.stance} title="The stance the AI brief gave this email" />
                  </div>
                  <h3>{selected.title}</h3>
                  <p className="sa-detail-meta">
                    {[selected.author, selected.symbols.join(", "), stamp(selected.receivedAt)].filter(Boolean).join(" · ")}
                    <br />
                    {alertReason(selected)}
                    {selected.themes.length > 0 && (
                      <>
                        <br />
                        Theme: {selected.themes.join(", ")}
                      </>
                    )}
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
                    {ownSymbol && onOpenTicker && <button onClick={() => onOpenTicker(ownSymbol)}>Open {ownSymbol} page</button>}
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
        </>
      )}
      {original != null && <OriginalEmail id={original} onClose={closeOriginal} />}
    </div>
  );
}
