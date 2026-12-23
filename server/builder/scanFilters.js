import { tigerRequest, withRateLimitWaiting } from "../providers/tiger.js";
import { marketClock } from "../../shared/marketScan.js";
import {
  BUILT_IN_SETS,
  FILTER_FIELDS,
  FILTER_GROUPS,
  FILTER_LIMITS,
  chainMoneyness,
  fieldDistribution,
  optionCoverage,
  ratioReading,
  runFilterSet,
  sanitizeFilterSet,
  scanMetrics,
} from "../../shared/scanFilters.js";

// The server side of the Market scan filters (shared/scanFilters.js): what is stored for them, the two option data
// pulls and the routes. Everything lives in the market scan's own SQLite file.
//
// Option open interest comes from two places:
//  - once a day, with the first scan of the day, one more walk through Tiger's screener ("options" set, about 12
//    calls) reads each optionable stock's total open interest and put/call ratio. That covers the whole scan.
//  - after it, the option chains of the stocks with the most open interest (120 by default) are read one expiry at
//    a time and counted into in-the-money and out-of-the-money calls and puts. That is the only source of the
//    moneyness split, and it covers those stocks only.
// One row is kept per stock per day for both, so "against its own average" has something to compare with; the
// average starts to exist five stored days after the first pull.

export const FILTER_HISTORY_DAYS = 100; // calendar days of bars the filters read: about 68 sessions
const OPTION_HISTORY_DAYS = 45; // calendar days of option rows loaded: the latest day and its baseline
const OPTION_RETENTION_DAYS = 120;

const daysBefore = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);
const stores = new WeakMap();

// The filter tables on a market scan store. One instance per store.
export function scanFilterStore(store) {
  if (stores.has(store)) return stores.get(store);
  const db = store.db;
  db.exec(`CREATE TABLE IF NOT EXISTS option_daily(
      symbol TEXT NOT NULL, day TEXT NOT NULL, total_oi REAL NOT NULL, pc_ratio REAL, PRIMARY KEY(symbol, day)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS option_daily_day ON option_daily(day);
    CREATE TABLE IF NOT EXISTS option_chains(
      symbol TEXT NOT NULL, day TEXT NOT NULL, spot REAL NOT NULL, otm_call REAL NOT NULL, itm_call REAL NOT NULL,
      otm_put REAL NOT NULL, itm_put REAL NOT NULL, expiries INTEGER, complete INTEGER NOT NULL, fetched_at INTEGER NOT NULL,
      PRIMARY KEY(symbol, day)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS filter_sets(
      id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, name TEXT NOT NULL, definition TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS filter_sets_owner ON filter_sets(owner, name);`);
  const grouped = (rows, shape) => {
    const out = new Map();
    for (const r of rows) {
      let list = out.get(r.symbol);
      if (!list) out.set(r.symbol, (list = []));
      list.push(shape(r));
    }
    return out;
  };
  const setOf = (r) => (!r ? null : { id: r.id, ...JSON.parse(r.definition), name: r.name, createdAt: r.created_at, updatedAt: r.updated_at });
  const api = {
    // `rows` are { symbol, totalOI, pcRatio }. A day is written once and replaced whole if it is read again.
    saveOptionDay(day, rows) {
      const put = db.prepare("INSERT OR REPLACE INTO option_daily(symbol,day,total_oi,pc_ratio) VALUES (?,?,?,?)");
      let saved = 0;
      db.transaction(() => {
        for (const r of rows) if (r?.symbol && r.totalOI != null && r.totalOI >= 0) saved += put.run(r.symbol, day, r.totalOI, r.pcRatio ?? null).changes;
        db.prepare("DELETE FROM option_daily WHERE day < ?").run(daysBefore(day, OPTION_RETENTION_DAYS));
        db.prepare("DELETE FROM option_chains WHERE day < ?").run(daysBefore(day, OPTION_RETENTION_DAYS));
      })();
      store.touch();
      return saved;
    },
    optionDayCount: (day) => db.prepare("SELECT COUNT(*) n FROM option_daily WHERE day=?").get(day).n,
    latestOptionDay: () => db.prepare("SELECT MAX(day) d FROM option_daily").get().d ?? null,
    // Each symbol's option rows by day, oldest first.
    optionHistory(sinceDay, throughDay) {
      return grouped(db.prepare("SELECT symbol,day,total_oi,pc_ratio FROM option_daily WHERE day>=? AND day<=? ORDER BY symbol, day").all(sinceDay, throughDay), (r) => ({ day: r.day, totalOI: r.total_oi, pcRatio: r.pc_ratio }));
    },
    // The stocks with the most open interest on a day, largest first.
    topOptionNames: (day, limit) => db.prepare("SELECT symbol, total_oi FROM option_daily WHERE day=? ORDER BY total_oi DESC, symbol LIMIT ?").all(day, limit).map((r) => ({ symbol: r.symbol, totalOI: r.total_oi })),
    saveChain(symbol, day, row, at) {
      db.prepare("INSERT OR REPLACE INTO option_chains(symbol,day,spot,otm_call,itm_call,otm_put,itm_put,expiries,complete,fetched_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(symbol, day, row.spot, row.otmCall, row.itmCall, row.otmPut, row.itmPut, row.expiries ?? null, row.complete === false ? 0 : 1, at);
      store.touch();
    },
    chainSymbols: (day) => new Set(db.prepare("SELECT symbol FROM option_chains WHERE day=?").all(day).map((r) => r.symbol)),
    chainHistory(sinceDay, throughDay) {
      return grouped(db.prepare("SELECT * FROM option_chains WHERE day>=? AND day<=? ORDER BY symbol, day").all(sinceDay, throughDay), (r) => ({ day: r.day, spot: r.spot, otmCall: r.otm_call, itmCall: r.itm_call, otmPut: r.otm_put, itmPut: r.itm_put, expiries: r.expiries, complete: !!r.complete, fetchedAt: r.fetched_at }));
    },
    sets: (owner) => db.prepare("SELECT * FROM filter_sets WHERE owner=? ORDER BY name COLLATE NOCASE, id").all(String(owner)).map(setOf),
    set: (owner, id) => setOf(db.prepare("SELECT * FROM filter_sets WHERE owner=? AND id=?").get(String(owner), Number(id) || 0)),
    createSet(owner, definition, at) {
      if (db.prepare("SELECT COUNT(*) n FROM filter_sets WHERE owner=?").get(String(owner)).n >= FILTER_LIMITS.setsPerUser) throw new Error(`You can keep ${FILTER_LIMITS.setsPerUser} filter sets at most. Delete one first.`);
      const { name, ...rest } = definition;
      return this.set(owner, db.prepare("INSERT INTO filter_sets(owner,name,definition,created_at,updated_at) VALUES (?,?,?,?,?)").run(String(owner), name, JSON.stringify(rest), at, at).lastInsertRowid);
    },
    updateSet(owner, id, definition, at) {
      const { name, ...rest } = definition;
      const done = db.prepare("UPDATE filter_sets SET name=?, definition=?, updated_at=? WHERE owner=? AND id=?").run(name, JSON.stringify(rest), at, String(owner), Number(id) || 0).changes;
      return done ? this.set(owner, id) : null;
    },
    deleteSet: (owner, id) => db.prepare("DELETE FROM filter_sets WHERE owner=? AND id=?").run(String(owner), Number(id) || 0).changes > 0,
  };
  stores.set(store, api);
  return api;
}

// One screener item of the "options" set as an option row, or null.
export function normalizeOptionRow(raw) {
  const symbol = String(raw?.symbol ?? "").trim().toUpperCase();
  const totalOI = raw?.totalOI == null ? NaN : Number(raw.totalOI);
  if (!symbol || !Number.isFinite(totalOI) || totalOI < 0) return null;
  const pcRatio = Number(raw?.putCallOiRatio);
  return { symbol, totalOI, pcRatio: raw?.putCallOiRatio != null && Number.isFinite(pcRatio) && pcRatio >= 0 ? pcRatio : null };
}

// Every listed expiry of one stock's option chain from Tiger, nearest first, as { optionType, strike, openInterest }
// rows. `pause` is awaited before each chain call so the caller sets the pace. Throws when no expiry could be read.
// The chains are not kept in the provider's cache: a pull reads some 2,000 of them, each once.
export async function tigerChainOpenInterest({ symbol, maxExpiries = 24, pause = async () => {}, read = tigerRequest, now = Date.now }) {
  const today = marketClock(now()).day;
  const listed = await withRateLimitWaiting(() => read("/options/expirations", { symbol }, 6 * 3600_000));
  const all = [...new Set((listed.data ?? []).map((e) => e.date).filter((d) => d && d >= today))].sort();
  if (!all.length) throw new Error("No option expiries listed");
  const contracts = [];
  let read_ = 0,
    lastError = null;
  for (const expiry of all.slice(0, maxExpiries)) {
    await pause();
    try {
      const chain = await withRateLimitWaiting(() => read("/options/chain", { symbol, expiry }, -1));
      const rows = (chain.data ?? []).map((c) => ({ optionType: String(c.put_call).toLowerCase(), strike: Number(c.strike), openInterest: c.open_interest == null ? null : Number(c.open_interest) }));
      if (!rows.length) continue;
      contracts.push(...rows);
      read_ += 1;
    } catch (error) {
      lastError = error;
    }
  }
  if (!read_) throw lastError ?? new Error("Tiger returned no contracts");
  return { contracts, expiries: read_, available: all.length, complete: read_ === all.length };
}

// The two option pulls, driven by the scanner (server/builder/marketScan.js). `fetchAll(set)` walks one screener
// list; `fetchChain({ symbol, maxExpiries, pause })` reads one stock's chain, or is null where chains are not read.
export function createOptionCollector({ store, fetchAll, fetchChain = null, chainNames = 120, maxExpiries = 24, chainDelayMs = 3000, now = Date.now, sleep, log = () => {} }) {
  const filters = scanFilterStore(store);
  const chain = { running: false, day: null, done: 0, total: 0, failed: 0, startedAt: null, finishedAt: null, lastError: null };

  // Reads the day's open interest for every optionable stock in the scan, once a day.
  async function collectDay(day) {
    if (filters.optionDayCount(day)) return 0;
    const { items } = await fetchAll("options");
    const seen = new Set();
    const rows = items.map(normalizeOptionRow).filter((r) => r && !seen.has(r.symbol) && seen.add(r.symbol));
    if (!rows.length) throw new Error("The screener returned no option rows");
    const saved = filters.saveOptionDay(day, rows);
    log(`Option open interest ${day}: ${saved} stocks`);
    return saved;
  }

  // Reads the chains of the day's largest names that have no chain row yet. Runs on after the call returns.
  function startChains(day = filters.latestOptionDay()) {
    if (chain.running) return chain;
    if (!fetchChain) throw new Error("Option chains are not read on this server");
    const run = store.latestRun();
    if (!day || !run) throw new Error("Read the day's open interest first: the chains follow the stocks with the most of it");
    const prices = new Map(store.rowsOf(run.id).map((r) => [r.symbol, r.price]));
    const have = filters.chainSymbols(day);
    const names = filters.topOptionNames(day, chainNames).filter((n) => prices.get(n.symbol) > 0 && !have.has(n.symbol));
    Object.assign(chain, { running: true, day, done: 0, total: names.length, failed: 0, startedAt: now(), finishedAt: null, lastError: null });
    (async () => {
      for (const { symbol } of names) {
        try {
          const result = await fetchChain({ symbol, maxExpiries, pause: () => sleep(chainDelayMs) });
          const counts = chainMoneyness(result?.contracts, prices.get(symbol));
          if (!counts) throw new Error("No open interest in the chain");
          filters.saveChain(symbol, day, { ...counts, spot: prices.get(symbol), expiries: result.expiries ?? null, complete: result.complete !== false }, now());
        } catch (error) {
          chain.failed += 1;
          chain.lastError = `${symbol}: ${error.message}`.slice(0, 200);
        }
        chain.done += 1;
      }
    })()
      .catch((error) => {
        chain.lastError = error.message;
      })
      .finally(() => {
        Object.assign(chain, { running: false, finishedAt: now() });
        log(`Option chains ${day}: ${chain.done - chain.failed}/${chain.total} stocks`);
      });
    return chain;
  }

  return { collectDay, startChains, chainState: () => ({ ...chain, names: chainNames, maxExpiries, enabled: !!fetchChain }) };
}

// What server/index.js hands the scanner so it reads option data: Tiger's chains, sized by MARKET_SCAN_CHAIN_NAMES
// (0 reads no chains; the screener's totals are still read).
export function marketScanOptionSource(env = process.env) {
  const names = env.MARKET_SCAN_CHAIN_NAMES == null || env.MARKET_SCAN_CHAIN_NAMES === "" ? 120 : Math.min(Math.max(Math.round(Number(env.MARKET_SCAN_CHAIN_NAMES)) || 0, 0), 500);
  return { fetchChain: names > 0 ? tigerChainOpenInterest : null, chainNames: names };
}

// The records the filters run over: one per row of the latest scan, with its bars and option rows joined on. Built
// once per scan and per change of the stored data.
function universeOf(store) {
  const filters = scanFilterStore(store);
  let cached = null;
  return function universe() {
    const run = store.latestRun();
    if (!run) return { run: null, records: [], reading: { reading: "put/call", checked: 0 } };
    const key = `${run.id}|${store.version()}`;
    if (cached?.key === key) return cached.value;
    // After the closing scan the day's own bar is complete; before it, the bars stop at the day before.
    const barsEnd = run.final ? daysBefore(run.day, -1) : run.day;
    const bars = store.barsBefore(barsEnd, daysBefore(run.day, FILTER_HISTORY_DAYS));
    const since = daysBefore(run.day, OPTION_HISTORY_DAYS);
    const options = filters.optionHistory(since, run.day);
    const chains = filters.chainHistory(since, run.day);
    // Tiger names its ratio put/call. The chains are a second count of the same thing: they settle which way round
    // it is, and until ten of them are in the name is taken at its word.
    const pairs = [];
    for (const [symbol, list] of chains) {
      const last = list[list.length - 1];
      const same = options.get(symbol)?.find((o) => o.day === last.day);
      if (same?.pcRatio > 0) pairs.push({ ratio: same.pcRatio, callOI: last.otmCall + last.itmCall, putOI: last.otmPut + last.itmPut });
    }
    const reading = ratioReading(pairs) ?? { reading: "put/call", checked: 0 };
    const records = store.rowsOf(run.id).map((row) => scanMetrics({ row, bars: bars.get(row.symbol), options: options.get(row.symbol), chains: chains.get(row.symbol), asOfDay: run.day, reading: reading.reading }));
    const barsDay = records.map((m) => m.lastDay).filter(Boolean).sort().pop() ?? null;
    cached = { key, value: { run, records, reading, barsDay, withBars: records.filter((m) => m.volume3v30 != null).length } };
    return cached.value;
  };
}

// Routes under /api/builder/market-scan/filters. `scanner` is null where scanning is off: the filters then run over
// whatever is stored.
export function registerScanFilterRoutes(app, { base, store, scanner = null, now = Date.now }) {
  const filters = scanFilterStore(store);
  const universe = universeOf(store);
  const route = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  };
  const owner = (req) => {
    if (req.user?.id == null) throw Object.assign(new Error("Sign in to use filter sets"), { status: 401 });
    return req.user.id;
  };
  const kindOf = (value) => (["stocks", "etfs", "all"].includes(value) ? value : "stocks");
  const counted = (set, records, kind) => ({ ...set, matched: runFilterSet(records, set, { kind, limit: 0 }).matched });

  app.get(`${base}/filters`, route((req, res) => {
    const user = owner(req);
    const kind = kindOf(req.query.kind);
    const { run, records, reading, barsDay, withBars } = universe();
    res.json({
      run: run && { id: run.id, day: run.day, slot: run.slot, final: run.final, finishedAt: run.finishedAt, rows: run.rows },
      fields: FILTER_FIELDS,
      groups: FILTER_GROUPS,
      limits: FILTER_LIMITS,
      builtIn: BUILT_IN_SETS.map((set) => counted(set, records, kind)),
      sets: filters.sets(user).map((set) => counted(set, records, kind)),
      distribution: fieldDistribution(records, { kind }),
      coverage: { ...optionCoverage(records), bars: { names: withBars ?? 0, day: barsDay ?? null }, ratio: reading },
      chains: scanner?.chainState?.() ?? null,
    });
  }));
  app.post(`${base}/filters/run`, route((req, res) => {
    owner(req);
    const set = sanitizeFilterSet({ name: "Unsaved", ...req.body?.set });
    const { run, records } = universe();
    res.json({ runId: run?.id ?? null, set, ...runFilterSet(records, set, { kind: kindOf(req.body?.kind), limit: Math.min(Math.max(Number(req.body?.limit) || 500, 1), 2000) }) });
  }));
  app.post(`${base}/filters/sets`, route((req, res) => {
    res.status(201).json(filters.createSet(owner(req), sanitizeFilterSet(req.body), now()));
  }));
  app.put(`${base}/filters/sets/:id`, route((req, res) => {
    const saved = filters.updateSet(owner(req), req.params.id, sanitizeFilterSet(req.body), now());
    if (!saved) return res.status(404).json({ error: "No such filter set" });
    res.json(saved);
  }));
  app.delete(`${base}/filters/sets/:id`, route((req, res) => {
    if (!filters.deleteSet(owner(req), req.params.id)) return res.status(404).json({ error: "No such filter set" });
    res.json({ deleted: true });
  }));
  app.post(`${base}/filters/chains`, route((req, res) => {
    if (req.user?.role !== "admin") throw Object.assign(new Error("Only an admin can do this"), { status: 403 });
    if (!scanner?.startChains) throw Object.assign(new Error("Option chains are not read on this server"), { status: 409 });
    res.status(202).json(scanner.startChains());
  }));
  return { filters, universe };
}
