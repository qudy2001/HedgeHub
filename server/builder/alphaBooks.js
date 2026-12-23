import { BOOKS, BOOK_IDS } from "../../shared/alphaBooks.js";

// Routes of the Alpha books page (Main → Alpha books). The page scores in the browser with shared/alphaBooks.js;
// the server keeps the data set (alphaData.js), each user's picks, and what the desk knows about every candidate
// (server/alphaDesk.js). Picking a stock is also what starts its tracking: an admin's new pick goes on the AI risk
// assessment list and into the list the AI lanes read through list_portfolio_stocks.

export const ALPHA_BOOKS_PATH = "/api/builder/alpha-books";
export const TARGET_RANGE = [10, 30];
const SIZE_FLOORS = [0, 10, 50, 200]; // $ billions

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

export function cleanSettings(body = {}, previous = {}) {
  const target = { ...Object.fromEntries(BOOK_IDS.map((id) => [id, BOOKS[id].target])), ...(previous.target ?? {}) };
  for (const id of BOOK_IDS) {
    const value = Math.round(Number(body.target?.[id]));
    if (Number.isFinite(value)) target[id] = Math.min(TARGET_RANGE[1], Math.max(TARGET_RANGE[0], value));
  }
  const mode = ["equal", "risk"].includes(body.mode) ? body.mode : previous.mode ?? "equal";
  const minCap = SIZE_FLOORS.includes(Number(body.minCap)) ? Number(body.minCap) : previous.minCap ?? 0;
  return { target, mode, minCap };
}

// What list_portfolio_stocks answers: the next stocks due for one AI lane.
export function portfolioStocksForAi({ store, desk, lane, batch }) {
  const data = store.dataset()?.dataset;
  const details = Object.fromEntries((data?.stocks ?? []).map((s) => [s.s, { name: s.n, sector: s.g }]));
  return desk.portfolioForAi(store.tracked(), { lane: lane || "research", batch: batch ? Number(batch) : null, details });
}

export function registerAlphaBookRoutes(app, { store, refresher = null, desk = null, schedule = false } = {}) {
  const route = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  };
  const fail = (status, message) => Object.assign(new Error(message), { status });
  const isAdmin = (req) => req.user?.role === "admin";
  const state = () => {
    const current = store.dataset();
    return { enabled: Boolean(refresher), scheduled: Boolean(refresher && schedule), builtAt: iso(current?.builtAt), ...(refresher?.state() ?? { running: false }) };
  };
  // Signals and tracking for the page: every candidate's desk view, and for this user's picks since when they are
  // followed and whether they are on the AI risk list.
  function deskView(req) {
    const symbols = (store.dataset()?.dataset.stocks ?? []).map((s) => s.s);
    const view = desk ? desk.signals(symbols) : { available: false, signals: {}, regime: null, riskList: [] };
    const since = store.trackedSince(req.user.id),
      onRiskList = new Set(view.riskList);
    return {
      available: view.available,
      signals: view.signals,
      regime: view.regime,
      canTrack: isAdmin(req),
      tracking: Object.fromEntries(Object.entries(since).map(([symbol, at]) => [symbol, { since: iso(at), riskList: onRiskList.has(symbol) }])),
    };
  }

  app.get(ALPHA_BOOKS_PATH, route((req, res) => {
    const current = store.dataset();
    res.json({ data: current?.dataset ?? null, picks: store.picks(req.user.id), settings: cleanSettings({}, store.settings(req.user.id)), desk: deskView(req), state: state() });
  }));
  // Polled by the page: new signals move the scores without loading the data set again.
  app.get(`${ALPHA_BOOKS_PATH}/desk`, route((req, res) => res.json({ desk: deskView(req), state: state() })));

  app.put(`${ALPHA_BOOKS_PATH}/picks`, route((req, res) => {
    const book = String(req.body?.book ?? "");
    if (!BOOK_IDS.includes(book)) throw fail(400, `book must be one of: ${BOOK_IDS.join(", ")}`);
    if (!Array.isArray(req.body?.symbols)) throw fail(400, "symbols must be a list of tickers");
    const data = store.dataset()?.dataset;
    if (!data) throw fail(409, "There is no scan data yet");
    const candidates = new Set(data.stocks.filter((s) => s.books.includes(BOOKS[book].flag)).map((s) => s.s)),
      held = new Set(store.picks(req.user.id)[book]);
    const wanted = req.body.symbols.map((s) => String(s ?? "").trim().toUpperCase()),
      unknown = wanted.filter((s) => !candidates.has(s) && !held.has(s));
    if (unknown.length) throw fail(400, `Not a candidate of the ${BOOKS[book].label}: ${unknown.slice(0, 5).join(", ")}`);
    const tracked = isAdmin(req);
    const changed = store.setPicks(req.user.id, book, wanted, { tracked });
    // Tracking follows an admin's books only: the AI lanes cost the owner's time and money.
    const risk = tracked && desk ? desk.track(changed.added) : { added: [], already: [], error: null };
    const released = desk ? desk.untrack(changed.removed.filter((s) => !store.isHeld(s))) : [];
    res.json({ picks: store.picks(req.user.id), changed, tracking: { tracked, riskAdded: risk.added, riskError: risk.error, riskRemoved: released }, desk: deskView(req) });
  }));

  app.put(`${ALPHA_BOOKS_PATH}/settings`, route((req, res) => {
    const settings = cleanSettings(req.body ?? {}, store.settings(req.user.id));
    store.saveSettings(req.user.id, settings);
    res.json({ settings });
  }));

  app.post(`${ALPHA_BOOKS_PATH}/refresh`, route((req, res) => {
    if (!isAdmin(req)) throw fail(403, "Only an admin can do this");
    if (!refresher) throw fail(409, "The alpha books scan is off on this server");
    if (refresher.isRunning()) throw fail(409, "A refresh is already running");
    refresher.refresh().catch(() => {});
    res.status(202).json({ state: state() });
  }));

  const stop = refresher && schedule ? refresher.schedule() : null;
  return { store, refresher, desk, stop };
}
