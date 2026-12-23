import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { SCAN_GROUPS, SCAN_TAGS, SCAN_THRESHOLDS, activityScore, dueScanSlot, historyStats, marketClock, normalizeScanRow, scanSummary, scanTags } from "../../shared/marketScan.js";
import { FILTER_BACKFILL_BARS } from "../../shared/scanFilters.js";
import { FILTER_HISTORY_DAYS, createOptionCollector, registerScanFilterRoutes } from "./scanFilters.js";

// Market-wide scan. Once an hour of the regular US session the whole market over the size floors (about 2,350
// names) is read from Tiger's screener in 12 calls, each row is given its volume and price patterns and an activity
// score (shared/marketScan.js), and the result is kept in its own SQLite file. The closing scan also fixes each
// stock's bar for the day; the multi-day patterns read those bars. Older bars come from the public sources through
// the backfill: Tiger's own history covers 20 symbols on this account.
//
// Splits: public bars are split-adjusted when fetched and the scan's are not, so a stock that splits shows one
// false jump in its history until 25 new bars have passed or the backfill is run again with `refresh`.
//
// The filters of the same page (server/builder/scanFilters.js) read the same file: 35 daily bars per stock for
// "the last 3 sessions against the 30 before them", and option open interest read once a day.

const ROW_RETENTION_DAYS = 45;
const HISTORY_DAYS = 70; // calendar days of bars loaded for the multi-day patterns
const ETF_REFRESH_MS = 7 * 24 * 3600_000;
const MIN_COVERAGE = 0.9; // share of the screener's own count a scan must hold to be kept
const SLOT_ATTEMPTS = 3;

export function createMarketScanStore(
  filename = process.env.MARKET_SCAN_DB_PATH || path.join(process.cwd(), "data/market-scan.db"),
) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename, { timeout: 10_000 });
  db.pragma("journal_mode = WAL");
  db.exec(`CREATE TABLE IF NOT EXISTS scan_runs(
      id INTEGER PRIMARY KEY AUTOINCREMENT, slot_key TEXT, day TEXT NOT NULL, slot INTEGER, final INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL, finished_at INTEGER, status TEXT NOT NULL, row_count INTEGER, total INTEGER,
      error TEXT, summary TEXT);
    CREATE INDEX IF NOT EXISTS scan_runs_day ON scan_runs(day, slot);
    CREATE INDEX IF NOT EXISTS scan_runs_slot_key ON scan_runs(slot_key);
    CREATE TABLE IF NOT EXISTS scan_rows(
      run_id INTEGER NOT NULL, symbol TEXT NOT NULL, etf INTEGER NOT NULL, score INTEGER NOT NULL, tagged INTEGER NOT NULL,
      volume REAL, hour_volume REAL, data TEXT NOT NULL, PRIMARY KEY(run_id, symbol)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS daily_bars(
      symbol TEXT NOT NULL, day TEXT NOT NULL, open REAL, high REAL, low REAL, close REAL NOT NULL, volume REAL,
      source TEXT NOT NULL, PRIMARY KEY(symbol, day)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS scan_etfs(symbol TEXT PRIMARY KEY, updated_at INTEGER NOT NULL) WITHOUT ROWID;`);
  const runOf = (r) =>
    !r ? null : {
      id: r.id,
      slotKey: r.slot_key,
      day: r.day,
      slot: r.slot,
      final: !!r.final,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      status: r.status,
      rows: r.row_count,
      total: r.total,
      error: r.error,
      summary: r.summary ? JSON.parse(r.summary) : null,
    };
  let version = 0; // goes up with every write the filters read, so their joined records are rebuilt
  const insertRow = db.prepare("INSERT OR REPLACE INTO scan_rows(run_id,symbol,etf,score,tagged,volume,hour_volume,data) VALUES (?,?,?,?,?,?,?,?)");
  return {
    filename,
    db,
    version: () => version,
    touch: () => void (version += 1),
    close: () => db.close(),
    startRun({ day, slot = null, slotKey = null, final = false }, at) {
      return db.prepare("INSERT INTO scan_runs(slot_key,day,slot,final,started_at,status) VALUES (?,?,?,?,?,'running')").run(slotKey, day, slot, final ? 1 : 0, at).lastInsertRowid;
    },
    finishRun(id, { rows, total, summary, bars = null }, at) {
      db.transaction(() => {
        for (const row of rows) {
          const { symbol, etf, score, tags, volume, hourVolume, ...rest } = row;
          insertRow.run(id, symbol, etf ? 1 : 0, score, tags.length ? 1 : 0, volume, hourVolume ?? null, JSON.stringify({ ...rest, tags }));
        }
        if (bars) this.saveBars(bars.rows, bars.day, "tiger-scan", { replace: true });
        db.prepare("UPDATE scan_runs SET status='ok', finished_at=?, row_count=?, total=?, summary=? WHERE id=?").run(at, rows.length, total, JSON.stringify(summary), id);
      })();
      version += 1;
    },
    failRun(id, error, at) {
      db.prepare("UPDATE scan_runs SET status='failed', finished_at=?, error=? WHERE id=?").run(at, String(error).slice(0, 300), id);
    },
    // Runs left "running" by a process that stopped mid-scan.
    closeStaleRuns(at) {
      return db.prepare("UPDATE scan_runs SET status='failed', finished_at=?, error='Interrupted' WHERE status='running'").run(at).changes;
    },
    run: (id) => runOf(db.prepare("SELECT * FROM scan_runs WHERE id=?").get(id)),
    latestRun: (status = "ok") => runOf(db.prepare("SELECT * FROM scan_runs WHERE status=? ORDER BY started_at DESC, id DESC LIMIT 1").get(status)),
    lastRunOfAnyKind: () => runOf(db.prepare("SELECT * FROM scan_runs ORDER BY started_at DESC, id DESC LIMIT 1").get()),
    slotState(slotKey) {
      const rows = db.prepare("SELECT status FROM scan_runs WHERE slot_key=?").all(slotKey);
      return { done: rows.some((r) => r.status === "ok"), attempts: rows.length };
    },
    hasOkRunOn: (day) => !!db.prepare("SELECT 1 FROM scan_runs WHERE day=? AND status='ok' AND slot IS NOT NULL LIMIT 1").get(day),
    rowsOf(runId, { kind = "all", taggedOnly = false, limit = 5000 } = {}) {
      const where = ["run_id=?"];
      if (kind === "stocks") where.push("etf=0");
      if (kind === "etfs") where.push("etf=1");
      if (taggedOnly) where.push("tagged=1");
      return db
        .prepare(`SELECT symbol,etf,score,volume,hour_volume,data FROM scan_rows WHERE ${where.join(" AND ")} ORDER BY score DESC, symbol LIMIT ?`)
        .all(runId, limit)
        .map((r) => ({ symbol: r.symbol, etf: !!r.etf, score: r.score, volume: r.volume, hourVolume: r.hour_volume, ...JSON.parse(r.data) }));
    },
    // Each symbol's cumulative volume in the latest finished scan of the same day, with that scan's slot.
    previousVolumes(day) {
      const prev = db.prepare("SELECT id, slot FROM scan_runs WHERE day=? AND status='ok' AND slot IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT 1").get(day);
      if (!prev) return null;
      return { slot: prev.slot, volumes: new Map(db.prepare("SELECT symbol, volume FROM scan_rows WHERE run_id=?").all(prev.id).map((r) => [r.symbol, r.volume])) };
    },
    // Each symbol's usual volume for this hour of the session: the average over up to `days` earlier days.
    hourBaselines(slot, beforeDay, days = 10) {
      const first = db.prepare("SELECT DISTINCT day FROM scan_runs WHERE slot=? AND status='ok' AND day<? ORDER BY day DESC LIMIT ?").all(slot, beforeDay, days).pop()?.day;
      if (!first) return new Map();
      return new Map(
        db
          .prepare(
            `SELECT r.symbol, AVG(r.hour_volume) avg, COUNT(*) n FROM scan_rows r JOIN scan_runs s ON s.id=r.run_id
             WHERE s.slot=? AND s.status='ok' AND s.day>=? AND s.day<? AND r.hour_volume > 0 GROUP BY r.symbol`,
          )
          .all(slot, first, beforeDay)
          .map((r) => [r.symbol, { average: r.avg, days: r.n }]),
      );
    },
    saveBars(rows, day, source, { replace = false } = {}) {
      const put = db.prepare(`INSERT OR ${replace ? "REPLACE" : "IGNORE"} INTO daily_bars(symbol,day,open,high,low,close,volume,source) VALUES (?,?,?,?,?,?,?,?)`);
      let saved = 0;
      db.transaction(() => {
        for (const r of rows) {
          const close = r.close ?? r.price;
          if (!(close > 0)) continue;
          saved += put.run(r.symbol, r.day ?? day, r.open ?? null, r.high ?? null, r.low ?? null, close, r.volume ?? null, source).changes;
        }
      })();
      version += 1;
      return saved;
    },
    // Completed bars per symbol, oldest first, for days before `beforeDay`.
    barsBefore(beforeDay, sinceDay) {
      const out = new Map();
      for (const r of db.prepare("SELECT symbol,day,high,low,close,volume FROM daily_bars WHERE day>=? AND day<? ORDER BY symbol, day").iterate(sinceDay, beforeDay)) {
        let list = out.get(r.symbol);
        if (!list) out.set(r.symbol, (list = []));
        list.push(r);
      }
      return out;
    },
    barCounts(beforeDay, sinceDay) {
      return new Map(db.prepare("SELECT symbol, COUNT(*) n FROM daily_bars WHERE day>=? AND day<? GROUP BY symbol").all(sinceDay, beforeDay).map((r) => [r.symbol, r.n]));
    },
    barCoverage(beforeDay, sinceDay, minBars = SCAN_THRESHOLDS.minBars) {
      const counts = [...this.barCounts(beforeDay, sinceDay).values()];
      return { symbols: counts.filter((n) => n >= minBars).length, lastDay: db.prepare("SELECT MAX(day) d FROM daily_bars").get().d ?? null };
    },
    deleteBars(symbol) {
      version += 1;
      return db.prepare("DELETE FROM daily_bars WHERE symbol=?").run(symbol).changes;
    },
    etfs() {
      const rows = db.prepare("SELECT symbol, updated_at FROM scan_etfs").all();
      return { symbols: new Set(rows.map((r) => r.symbol)), updatedAt: rows.length ? Math.max(...rows.map((r) => r.updated_at)) : 0 };
    },
    saveEtfs(symbols, at) {
      db.transaction(() => {
        db.prepare("DELETE FROM scan_etfs").run();
        const put = db.prepare("INSERT OR REPLACE INTO scan_etfs VALUES (?,?)");
        for (const s of symbols) put.run(s, at);
      })();
    },
    prune(at) {
      const cutoff = at - ROW_RETENTION_DAYS * 86400_000;
      return db.prepare("DELETE FROM scan_rows WHERE run_id IN (SELECT id FROM scan_runs WHERE started_at < ?)").run(cutoff).changes;
    },
  };
}

const daysBefore = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);

// The scan itself. `fetchPage({ set, page })` returns one screener page ({ totalPage, totalCount, items }),
// `marketStatus()` Tiger's name for the session's state, `fetchHistory({ symbol, lookbackPoints })` public daily bars.
// `options` turns the option pulls on ({ fetchChain, chainNames }, see createOptionCollector): with it the first
// scan of a day also reads the day's open interest, and the chains of the largest names follow in the background.
export function createMarketScanner({
  store,
  fetchPage,
  marketStatus = async () => null,
  fetchHistory = null,
  options = null,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pageDelayMs = 6800, // nine pages a minute at most: Tiger's limit is ten
  historyDelayMs = 350,
  log = () => {},
} = {}) {
  let running = null;
  const skipped = new Set();
  const backfill = { running: false, done: 0, total: 0, failed: 0, saved: 0, startedAt: null, finishedAt: null, lastError: null };

  // Screener calls are spaced out whichever list they belong to.
  let lastPageAt = -Infinity;
  async function pacedPage(set, page, cursor) {
    const wait = lastPageAt + pageDelayMs - now();
    if (wait > 0) await sleep(wait);
    lastPageAt = now();
    return fetchPage({ set, page, ...(cursor ? { cursor } : {}) });
  }

  async function fetchAll(set) {
    const items = [];
    let total = null;
    // The cursor a page answers with goes back with the next one, so the walk stays on one ordering of the list.
    for (let page = 0, pages = 1, cursor = null; page < pages; page += 1) {
      const result = await pacedPage(set, page, cursor);
      pages = Math.min(Number(result?.totalPage) || 0, 60);
      total = Number(result?.totalCount) || 0;
      cursor = result?.cursor || cursor;
      items.push(...(result?.items ?? []));
    }
    return { items, total };
  }

  const collector = options ? createOptionCollector({ store, fetchAll, now, sleep, log, ...options }) : null;

  async function etfSet(at) {
    const known = store.etfs();
    if (known.symbols.size && at - known.updatedAt < ETF_REFRESH_MS) return known.symbols;
    try {
      const { items } = await fetchAll("etf");
      const symbols = items.map((i) => String(i.symbol ?? "").toUpperCase()).filter(Boolean);
      if (symbols.length) {
        store.saveEtfs(symbols, at);
        return new Set(symbols);
      }
    } catch (error) {
      log(`ETF list not refreshed: ${error.message}`);
    }
    return known.symbols; // an old list beats none
  }

  // One scan. `slot` is dueScanSlot()'s result; a manual scan passes none: it is kept apart from the hourly series
  // (no hour volume, no daily bar) so it cannot distort either.
  async function scan(slot = null) {
    const startedAt = now();
    const day = slot?.day ?? marketClock(startedAt).day;
    const id = store.startRun({ day, slot: slot?.slot ?? null, slotKey: slot?.key ?? null, final: !!slot?.final }, startedAt);
    try {
      const etfs = await etfSet(startedAt);
      const { items, total } = await fetchAll("core");
      const seen = new Set();
      const rows = items.map((item) => normalizeScanRow(item, { etfs })).filter((r) => r && !seen.has(r.symbol) && seen.add(r.symbol));
      if (!rows.length) throw new Error("The screener returned no rows");
      // A walk that lost pages or repeated them is not a picture of the market: leave it out and let the slot retry.
      if (total && rows.length < Math.floor(total * MIN_COVERAGE)) throw new Error(`The screener returned ${rows.length} of ${total} names`);
      const marketChange = rows.find((r) => r.symbol === "SPY")?.change ?? null;
      const previous = slot ? store.previousVolumes(day) : null;
      const baselines = slot ? store.hourBaselines(slot.slot, day) : new Map();
      const bars = store.barsBefore(day, daysBefore(day, HISTORY_DAYS));
      // The hour's own volume is known when the scan before it was the hour before (the 10:00 scan counts from the open).
      const hourKnown = slot && (slot.slot === 10 ? !previous : previous?.slot === slot.slot - 1);
      for (const row of rows) {
        const before = slot?.slot === 10 ? 0 : previous?.volumes.get(row.symbol);
        row.hourVolume = hourKnown && row.volume != null && before != null && row.volume >= before ? row.volume - before : null;
        const usual = baselines.get(row.symbol);
        const history = historyStats(bars.get(row.symbol));
        row.history = history && { bars: history.bars, change5: history.close5 > 0 ? row.price / history.close5 - 1 : null, change20: history.close20 > 0 ? row.price / history.close20 - 1 : null };
        row.tags = scanTags(row, history, { marketChange, hourVolume: row.hourVolume, hourBaseline: usual?.average, hourBaselineDays: usual?.days });
        row.score = activityScore(row, row.tags);
      }
      const summary = { ...scanSummary(rows), marketChange, withHistory: rows.filter((r) => r.history).length };
      store.finishRun(id, { rows, total, summary, bars: slot?.final ? { day, rows } : null }, now());
      store.prune(now());
      log(`Market scan ${slot?.key ?? "manual"}: ${rows.length} rows in ${Math.round((now() - startedAt) / 1000)}s`);
      // The scan is kept whatever happens to the option pull that follows it.
      if (collector) {
        try {
          if (await collector.collectDay(day)) if (options.fetchChain) collector.startChains(day);
        } catch (error) {
          log(`Option open interest ${day} not read: ${error.message}`);
        }
      }
      return store.run(id);
    } catch (error) {
      store.failRun(id, error.message, now());
      throw error;
    }
  }

  const start = (slot) => {
    if (running) return running;
    running = scan(slot).finally(() => {
      running = null;
    });
    return running;
  };

  // Called every minute. Starts the scan that is due unless it was done, failed three times, or the market is not
  // in the state the slot needs (a holiday or an early close).
  async function tick() {
    const slot = dueScanSlot(now());
    if (!slot || running || skipped.has(slot.key)) return null;
    const state = store.slotState(slot.key);
    if (state.done || state.attempts >= SLOT_ATTEMPTS) return null;
    let status;
    try {
      status = await marketStatus();
    } catch {
      return null; // ask again on the next tick
    }
    const allowed = slot.final ? store.hasOkRunOn(slot.day) || ["POST_HOUR_TRADING", "CLOSING", "EARLY_CLOSED"].includes(status) : status === "TRADING";
    if (!allowed) {
      skipped.add(slot.key);
      log(`Market scan ${slot.key} skipped: session is ${status ?? "unknown"}`);
      return null;
    }
    return start(slot).catch((error) => {
      log(`Market scan ${slot.key} failed: ${error.message}`);
      return null;
    });
  }

  // Fills daily bars from the public sources for the latest scan's symbols that lack them. One request per symbol,
  // paced; bars of today and later are left to the closing scan. `refresh` replaces what is stored.
  async function runBackfill({ refresh = false, lookbackPoints = 70 } = {}) {
    if (backfill.running) return backfill;
    if (!fetchHistory) throw new Error("No history source is configured");
    const run = store.latestRun();
    if (!run) throw new Error("Run a scan first: the backfill covers the symbols of the latest scan");
    const today = marketClock(now()).day;
    // The filters need 35 bars (5 sessions against the 30 before them); the patterns need 25 of them.
    const counts = store.barCounts(today, daysBefore(today, FILTER_HISTORY_DAYS));
    const symbols = store.rowsOf(run.id).map((r) => r.symbol).filter((s) => refresh || (counts.get(s) ?? 0) < FILTER_BACKFILL_BARS);
    Object.assign(backfill, { running: true, done: 0, total: symbols.length, failed: 0, saved: 0, startedAt: now(), finishedAt: null, lastError: null });
    (async () => {
      for (const symbol of symbols) {
        try {
          const result = await fetchHistory({ symbol, lookbackPoints });
          const points = (result?.points ?? []).filter((p) => p.date < today).map((p) => ({ symbol, day: p.date, open: p.open, high: p.high, low: p.low, close: p.close, volume: p.volume }));
          if (refresh && points.length) store.deleteBars(symbol);
          backfill.saved += store.saveBars(points, null, result?.source ?? "public");
        } catch (error) {
          backfill.failed += 1;
          backfill.lastError = `${symbol}: ${error.message}`.slice(0, 200);
        }
        backfill.done += 1;
        await sleep(historyDelayMs);
      }
    })()
      .catch((error) => {
        backfill.lastError = error.message;
      })
      .finally(() => {
        Object.assign(backfill, { running: false, finishedAt: now() });
        log(`Market scan history backfill: ${backfill.done - backfill.failed}/${backfill.total} symbols, ${backfill.saved} bars`);
      });
    return backfill;
  }

  return {
    scan: start,
    tick,
    runBackfill,
    isRunning: () => !!running,
    backfillState: () => ({ ...backfill }),
    startChains: collector ? (day) => collector.startChains(day) : null,
    chainState: collector ? collector.chainState : null,
    // Starts the minute timer. Returns a function that stops it.
    schedule(intervalMs = 60_000) {
      store.closeStaleRuns(now());
      const timer = setInterval(() => tick().catch(() => {}), intervalMs);
      timer.unref?.();
      return () => clearInterval(timer);
    },
  };
}

export const MARKET_SCAN_PATH = "/api/builder/market-scan";

// Routes for the Market scan page. `scanner` is null where no live market data is configured: the page then shows
// whatever is stored and says scanning is off.
export function registerMarketScanRoutes(app, { store = createMarketScanStore(), scanner = null, schedule = false, now = Date.now } = {}) {
  const route = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  };
  const admin = (req) => {
    if (req.user?.role !== "admin") throw Object.assign(new Error("Only an admin can do this"), { status: 403 });
    if (!scanner) throw Object.assign(new Error("Market scanning is off on this server"), { status: 409 });
  };
  const state = () => {
    const today = marketClock(now()).day;
    return {
      enabled: !!scanner,
      scheduled: !!(scanner && schedule),
      running: scanner?.isRunning() ?? false,
      lastAttempt: store.lastRunOfAnyKind(),
      history: store.barCoverage(today, daysBefore(today, HISTORY_DAYS)),
      backfill: scanner?.backfillState() ?? null,
    };
  };
  app.get(MARKET_SCAN_PATH, route((req, res) => {
    const run = store.latestRun();
    const kind = ["stocks", "etfs", "all"].includes(req.query.kind) ? req.query.kind : "stocks";
    const rows = run ? store.rowsOf(run.id, { kind, taggedOnly: req.query.all !== "1", limit: Math.min(Math.max(Number(req.query.limit) || 400, 1), 5000) }) : [];
    res.json({ run, rows, tags: SCAN_TAGS, groups: SCAN_GROUPS, state: state() });
  }));
  app.get(`${MARKET_SCAN_PATH}/state`, route((req, res) => res.json(state())));
  app.post(`${MARKET_SCAN_PATH}/run`, route((req, res) => {
    admin(req);
    if (scanner.isRunning()) return res.status(409).json({ error: "A scan is already running" });
    scanner.scan(null).catch(() => {});
    res.status(202).json(state());
  }));
  app.post(`${MARKET_SCAN_PATH}/backfill`, route(async (req, res) => {
    admin(req);
    await scanner.runBackfill({ refresh: req.body?.refresh === true });
    res.status(202).json(state());
  }));
  registerScanFilterRoutes(app, { base: MARKET_SCAN_PATH, store, scanner, now });
  const stop = scanner && schedule ? scanner.schedule() : null;
  return { store, scanner, stop };
}
