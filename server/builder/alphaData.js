import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { BOOK_IDS } from "../../shared/alphaBooks.js";
import { HISTORY_SYMBOLS, SCAN_LIMITS, UNIVERSE_COLUMNS, buildDataset, buildScans, universeRow } from "../../shared/alphaScan.js";
import { marketClock } from "../../shared/marketScan.js";

// Alpha books: where the data comes from and where it is kept.
//
// Once a day after the US close the whole market is read from the public stock screener in one request (price,
// size, sector, growth, margins, analyst targets, listing date), the three scans of shared/alphaScan.js pick their
// candidates, and five years of dividend-adjusted daily closes are fetched for each candidate (one request per
// stock, paced). The result is one data set the page scores from, kept in its own SQLite file next to each user's
// picks. The hourly market scan (marketScan.js) is a different thing: it watches today's trading, on Tiger.
//
// Both sources are public and need no account. Without a network the refresh fails, the last data set stays, and
// the page says how old it is.

const SCREENER_URL = "https://scanner.tradingview.com/america/scan";
const YAHOO_CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart";
const REFRESH_AT = { hour: 17, minute: 30 }; // New York, after the closing scan
const DAY_ATTEMPTS = 3;
const MIN_UNIVERSE = 300; // fewer names than this is not the market: the screener answered something else
const MIN_HISTORY_SHARE = 0.8; // share of candidates that must have their history for a data set to be kept

async function fetchJson(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal, headers: { accept: "application/json, text/plain, */*", "user-agent": "HedgeHub/0.1", ...(options.headers ?? {}) } });
    if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

// Every US-listed common stock over the size floor, one universe row each (shared/alphaScan.js universeRow).
export async function fetchUniverse({ minCap = SCAN_LIMITS.minCap } = {}) {
  const payload = await fetchJson(SCREENER_URL, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://www.tradingview.com", referer: "https://www.tradingview.com/" },
    body: JSON.stringify({
      columns: UNIVERSE_COLUMNS.map(([column]) => column),
      filter: [
        { left: "market_cap_basic", operation: "egreater", right: minCap },
        { left: "type", operation: "equal", right: "stock" },
        { left: "is_primary", operation: "equal", right: true },
        { left: "exchange", operation: "in_range", right: ["NASDAQ", "NYSE", "AMEX"] },
      ],
      sort: { sortBy: "market_cap_basic", sortOrder: "desc" },
      range: [0, 5000],
    }),
  });
  return (payload?.data ?? []).map((item) => universeRow(item?.d)).filter(Boolean);
}

// Five years of daily closes adjusted for splits and dividends, oldest first. Yahoo first; when it fails,
// `fallback({ symbol, lookbackPoints })` (the app's public history: two years, unadjusted for dividends) rather
// than nothing.
export async function fetchAdjustedBars({ symbol } = {}, { fallback = null } = {}) {
  try {
    const payload = await fetchJson(`${YAHOO_CHART_URL}/${encodeURIComponent(String(symbol).replace(/\./g, "-"))}?range=5y&interval=1d&events=div%2Csplit`);
    const result = payload?.chart?.result?.[0];
    const stamps = result?.timestamp ?? [],
      closes = result?.indicators?.adjclose?.[0]?.adjclose ?? result?.indicators?.quote?.[0]?.close ?? [];
    const bars = stamps.map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), close: closes[i] })).filter((b) => b.close > 0);
    if (bars.length >= 2) return bars;
  } catch {
    /* fall through to the app's own public history */
  }
  if (!fallback) throw new Error("No price history");
  const other = await fallback({ symbol, lookbackPoints: 1300 });
  return (other?.points ?? []).filter((p) => p.close > 0).map((p) => ({ date: p.date, close: p.close }));
}

export function createAlphaStore(filename = process.env.ALPHA_BOOKS_DB_PATH || path.join(process.cwd(), "data/alpha-books.db")) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename, { timeout: 10_000 });
  db.pragma("journal_mode = WAL");
  db.exec(`CREATE TABLE IF NOT EXISTS alpha_dataset(
      id INTEGER PRIMARY KEY CHECK (id = 1), built_at INTEGER NOT NULL, slot TEXT, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS alpha_picks(
      user_id TEXT NOT NULL, book TEXT NOT NULL, symbol TEXT NOT NULL, added_at INTEGER NOT NULL, tracked INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(user_id, book, symbol)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS alpha_settings(user_id TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID;`);
  let parsed = null; // the data set is half a megabyte of JSON: parse it once per build
  const clean = (symbols) => [...new Set((symbols ?? []).map((s) => String(s ?? "").trim().toUpperCase()).filter((s) => /^[A-Z0-9][A-Z0-9.\-]{0,11}$/.test(s)))];
  return {
    filename,
    close: () => db.close(),
    saveDataset(dataset, at, slot = null) {
      db.prepare("INSERT INTO alpha_dataset(id,built_at,slot,data) VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET built_at=excluded.built_at, slot=excluded.slot, data=excluded.data").run(at, slot, JSON.stringify(dataset));
      parsed = { builtAt: at, slot, dataset };
    },
    dataset() {
      if (parsed) return parsed;
      const row = db.prepare("SELECT built_at, slot, data FROM alpha_dataset WHERE id=1").get();
      parsed = row ? { builtAt: row.built_at, slot: row.slot, dataset: JSON.parse(row.data) } : null;
      return parsed;
    },
    // { growth: [symbols], bear: [...], short: [...] } of one user, in the order they were picked.
    picks(userId) {
      const out = Object.fromEntries(BOOK_IDS.map((id) => [id, []]));
      for (const r of db.prepare("SELECT book, symbol FROM alpha_picks WHERE user_id=? ORDER BY added_at, symbol").all(String(userId))) out[r.book]?.push(r.symbol);
      return out;
    },
    // Replaces one book's picks. `tracked` marks the new ones as followed by the AI lanes. Returns what changed.
    setPicks(userId, book, symbols, { at = Date.now(), tracked = false } = {}) {
      if (!BOOK_IDS.includes(book)) throw new Error(`book must be one of: ${BOOK_IDS.join(", ")}`);
      const next = clean(symbols).slice(0, 60),
        user = String(userId);
      const before = db.prepare("SELECT symbol FROM alpha_picks WHERE user_id=? AND book=?").all(user, book).map((r) => r.symbol);
      const added = next.filter((s) => !before.includes(s)),
        removed = before.filter((s) => !next.includes(s));
      db.transaction(() => {
        const drop = db.prepare("DELETE FROM alpha_picks WHERE user_id=? AND book=? AND symbol=?");
        for (const s of removed) drop.run(user, book, s);
        const put = db.prepare("INSERT OR IGNORE INTO alpha_picks(user_id,book,symbol,added_at,tracked) VALUES (?,?,?,?,?)");
        added.forEach((s, i) => put.run(user, book, s, at + i, tracked ? 1 : 0));
      })();
      return { added, removed };
    },
    settings(userId) {
      const row = db.prepare("SELECT data FROM alpha_settings WHERE user_id=?").get(String(userId));
      return row ? JSON.parse(row.data) : {};
    },
    saveSettings(userId, settings) {
      db.prepare("INSERT INTO alpha_settings(user_id,data) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data").run(String(userId), JSON.stringify(settings));
    },
    // Every pick the AI lanes follow: one row per stock and book, with the earliest time anyone picked it.
    tracked: () => db.prepare("SELECT symbol, book, MIN(added_at) AS pickedAt FROM alpha_picks WHERE tracked=1 GROUP BY symbol, book ORDER BY pickedAt, symbol").all(),
    // Whether one user's picks are followed, and since when: { SYMBOL: ms }.
    trackedSince(userId) {
      return Object.fromEntries(db.prepare("SELECT symbol, MIN(added_at) AS at FROM alpha_picks WHERE user_id=? AND tracked=1 GROUP BY symbol").all(String(userId)).map((r) => [r.symbol, r.at]));
    },
    // Every user's picks by book, so a refresh keeps what people hold as candidates.
    heldByBook() {
      const out = Object.fromEntries(BOOK_IDS.map((id) => [id, []]));
      for (const r of db.prepare("SELECT DISTINCT book, symbol FROM alpha_picks").all()) out[r.book]?.push(r.symbol);
      return out;
    },
    isHeld: (symbol) => Boolean(db.prepare("SELECT 1 FROM alpha_picks WHERE symbol=? AND tracked=1 LIMIT 1").get(symbol)),
  };
}

// Builds the data set and keeps it. `fetchUniverse()` returns universe rows, `fetchBars({ symbol })` daily closes,
// `follow()` the stocks the desk already researches (they join the growth candidates when liquid).
export function createAlphaRefresher({
  store,
  fetchUniverse: loadUniverse = fetchUniverse,
  fetchBars = fetchAdjustedBars,
  follow = () => [],
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  paceMs = 300,
  log = () => {},
} = {}) {
  let running = null;
  const attempts = new Map(); // New York day -> failed attempts
  const state = { running: false, phase: null, done: 0, total: 0, failed: 0, startedAt: null, finishedAt: null, lastError: null };

  // The refresh that is due: the first one ever, or today's once the clock has passed REFRESH_AT on a weekday.
  function dueSlot(at = now()) {
    const { day, hour, minute, weekend } = marketClock(at);
    const current = store.dataset();
    if (!current) return { key: `first-${day}`, day };
    if (weekend || hour < REFRESH_AT.hour || (hour === REFRESH_AT.hour && minute < REFRESH_AT.minute)) return null;
    return current.slot === day ? null : { key: day, day };
  }

  async function build(slot) {
    Object.assign(state, { running: true, phase: "Reading the market", done: 0, total: 0, failed: 0, startedAt: now(), finishedAt: null, lastError: null });
    const rows = await loadUniverse();
    if (rows.length < MIN_UNIVERSE) throw new Error(`The screener returned ${rows.length} stocks`);
    const scans = buildScans(rows, { now: now(), keep: store.heldByBook(), follow: await follow() });
    const symbols = [...HISTORY_SYMBOLS, ...scans.rows.map((r) => r.symbol)];
    Object.assign(state, { phase: "Fetching price history", total: symbols.length });
    const bars = {};
    for (const symbol of symbols) {
      try {
        bars[symbol] = await fetchBars({ symbol });
      } catch (error) {
        state.failed += 1;
        state.lastError = `${symbol}: ${error.message}`.slice(0, 200);
      }
      state.done += 1;
      await sleep(paceMs);
    }
    state.phase = "Scoring";
    const dataset = buildDataset({ scans, bars });
    if (dataset.stocks.length < scans.rows.length * MIN_HISTORY_SHARE) throw new Error(`Price history arrived for ${dataset.stocks.length} of ${scans.rows.length} candidates`);
    store.saveDataset(dataset, now(), slot?.key?.startsWith("first-") ? null : slot?.day ?? null);
    log(`Alpha books: ${dataset.stocks.length} candidates of ${scans.counts.universe} stocks in ${Math.round((now() - state.startedAt) / 1000)}s`);
    return dataset;
  }

  const refresh = (slot = null) => {
    if (running) return running;
    running = build(slot)
      .catch((error) => {
        state.lastError = error.message;
        log(`Alpha books refresh failed: ${error.message}`);
        throw error;
      })
      .finally(() => {
        Object.assign(state, { running: false, phase: null, finishedAt: now() });
        running = null;
      });
    return running;
  };

  // Called every minute.
  function tick() {
    const slot = dueSlot();
    if (!slot || running || (attempts.get(slot.key) ?? 0) >= DAY_ATTEMPTS) return null;
    return refresh(slot).catch(() => {
      attempts.set(slot.key, (attempts.get(slot.key) ?? 0) + 1);
      return null;
    });
  }

  return {
    refresh,
    tick,
    dueSlot,
    isRunning: () => Boolean(running),
    state: () => ({ ...state }),
    // Starts the minute timer. Returns a function that stops it.
    schedule(intervalMs = 60_000) {
      const timer = setInterval(() => tick()?.catch?.(() => {}), intervalMs);
      timer.unref?.();
      return () => clearInterval(timer);
    },
  };
}
