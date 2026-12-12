import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { outcomeEntry, resolveOutcome, outcomeLabels, calibrationBins, fitLogistic, CALIBRATION_MIN_RESOLVED, OUTCOME_LABELS } from "../../shared/scoreOutcomes.js";
import { marketDay } from "./snapshotStore.js";

// Outcome ledger for quant engine item 5 (shared/scoreOutcomes.js). One entry per scored Builder row per market
// day, kept with no retention in its own SQLite file: snapshots go after 30 days, these entries are the data the
// score's calibration is fitted on. Once a row's expiry has passed, the resolver adds the stock's close on that day
// and the row's real P&L.
// Which scan of a day is kept: one taken during the regular session, where quotes are live. Rows recorded while
// the market was closed stand only until that day's first in-session scan of the stock replaces them, and once a
// stock has in-session rows for a day, closed-market scans add nothing. Weekend days are not recorded: they would
// repeat Friday's close.
export function createOutcomeLedger(
  filename = process.env.BUILDER_OUTCOME_DB_PATH || path.join(process.cwd(), "data/builder-outcomes.db"),
  { now = Date.now } = {},
) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
  db.exec(`CREATE TABLE IF NOT EXISTS builder_outcomes(
      owner TEXT NOT NULL, row_key TEXT NOT NULL, day TEXT NOT NULL, captured_at INTEGER NOT NULL,
      symbol TEXT NOT NULL, template TEXT, expiry TEXT NOT NULL, score REAL NOT NULL,
      features TEXT NOT NULL, position TEXT NOT NULL,
      resolved_at INTEGER, outcome TEXT,
      PRIMARY KEY(owner, row_key, day));
    CREATE INDEX IF NOT EXISTS builder_outcomes_open ON builder_outcomes(resolved_at, expiry, symbol);
    CREATE TABLE IF NOT EXISTS builder_outcome_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  const insert = db.prepare(
    "INSERT OR IGNORE INTO builder_outcomes(owner,row_key,day,captured_at,symbol,template,expiry,score,features,position) VALUES (?,?,?,?,?,?,?,?,?,?)",
  );
  const parse = (r) => ({
    owner: r.owner,
    rowKey: r.row_key,
    day: r.day,
    capturedAt: r.captured_at,
    symbol: r.symbol,
    template: r.template,
    expiry: r.expiry,
    score: r.score,
    features: JSON.parse(r.features),
    position: JSON.parse(r.position),
    resolvedAt: r.resolved_at,
    outcome: r.outcome ? JSON.parse(r.outcome) : null,
  });
  const liveToday = db.prepare(
    "SELECT 1 FROM builder_outcomes WHERE owner=? AND symbol=? AND day=? AND json_extract(features,'$.live')=1 LIMIT 1",
  );
  const dropClosed = db.prepare(
    "DELETE FROM builder_outcomes WHERE owner=? AND symbol=? AND day=? AND resolved_at IS NULL AND json_extract(features,'$.live')=0",
  );
  // Records a scan's scored rows. `live`: the scan ran in the regular session with live quotes (null when not
  // known, as for rows copied from old snapshots). Returns how many were new.
  function record(owner, rows = [], at = now(), { live = null } = {}) {
    const day = marketDay(at);
    if ([0, 6].includes(new Date(day).getUTCDay())) return 0;
    let added = 0;
    db.transaction(() => {
      const symbols = [...new Set(rows.map((r) => r?.symbol).filter(Boolean))];
      const settled = new Set(live === false ? symbols.filter((s) => liveToday.get(String(owner), s, day)) : []);
      if (live === true) for (const s of symbols) dropClosed.run(String(owner), s, day);
      for (const row of rows) {
        if (settled.has(row?.symbol)) continue;
        const e = outcomeEntry(row, { owner, day, capturedAt: at, live });
        if (!e) continue;
        added += insert.run(e.owner, e.rowKey, e.day, e.capturedAt, e.symbol, e.template, e.expiry, e.score, JSON.stringify(e.features), JSON.stringify(e.position)).changes;
      }
    })();
    return added;
  }
  return {
    filename,
    record,
    // Copies the scored rows of every snapshot still kept, once (the meta flag stops a second pass). Safe to rerun
    // with force: entries already there are left alone.
    backfill(snapshotDb, { force = false } = {}) {
      if (!force && db.prepare("SELECT 1 FROM builder_outcome_meta WHERE key='backfilled_at'").get()) return null;
      const src = new Database(snapshotDb, { readonly: true, fileMustExist: true });
      let snapshots = 0,
        added = 0;
      try {
        const it = src
          .prepare(
            "SELECT s.owner,s.captured_at,p.data FROM builder_snapshots s JOIN builder_snapshot_parts p ON p.snapshot_id=s.id AND p.part='scan' ORDER BY s.captured_at",
          )
          .iterate();
        for (const r of it) {
          snapshots += 1;
          try {
            added += record(r.owner, JSON.parse(inflateSync(r.data).toString()).rows ?? [], r.captured_at);
          } catch {
            // One unreadable snapshot must not stop the rest.
          }
        }
      } finally {
        src.close();
      }
      db.prepare("INSERT OR REPLACE INTO builder_outcome_meta VALUES ('backfilled_at', ?)").run(new Date(now()).toISOString());
      return { snapshots, added };
    },
    // Symbols with entries whose expiry is before today (New York) and no outcome yet.
    dueSymbols(at = now()) {
      return db
        .prepare("SELECT DISTINCT symbol FROM builder_outcomes WHERE resolved_at IS NULL AND expiry < ? ORDER BY symbol")
        .all(marketDay(at))
        .map((r) => r.symbol);
    },
    // Fills in the outcome of a symbol's due entries from its daily bars. Entries whose expiry close is not in the
    // bars yet stay open for the next pass.
    resolve(symbol, bars, at = now()) {
      const rows = db
        .prepare("SELECT * FROM builder_outcomes WHERE resolved_at IS NULL AND symbol=? AND expiry < ?")
        .all(symbol, marketDay(at));
      const update = db.prepare("UPDATE builder_outcomes SET resolved_at=?, outcome=? WHERE owner=? AND row_key=? AND day=?");
      let resolved = 0;
      db.transaction(() => {
        for (const r of rows) {
          const e = parse(r),
            outcome = resolveOutcome(e, bars);
          if (!outcome) continue;
          update.run(at, JSON.stringify(outcome), e.owner, e.rowKey, e.day);
          resolved += 1;
        }
      })();
      return resolved;
    },
    entries(owner, { resolvedOnly = false } = {}) {
      return db
        .prepare(`SELECT * FROM builder_outcomes WHERE owner=?${resolvedOnly ? " AND resolved_at IS NOT NULL" : ""} ORDER BY captured_at`)
        .all(String(owner))
        .map(parse);
    },
    // Counts, the next expiry still to come, and for each label the score bands and a logistic fit once there
    // are enough resolved entries. Stock-only rows are recorded but left out of the fit: their outcome only says
    // whether the stock rose, not whether a hedge worked.
    summary(owner, at = now()) {
      const o = String(owner),
        today = marketDay(at);
      const counts = db
        .prepare(
          `SELECT COUNT(*) recorded, SUM(resolved_at IS NOT NULL) resolved, SUM(resolved_at IS NULL AND expiry < ?) due,
             MIN(CASE WHEN resolved_at IS NULL AND expiry >= ? THEN expiry END) nextExpiry, MIN(day) firstDay, COUNT(DISTINCT symbol) symbols
           FROM builder_outcomes WHERE owner=?`,
        )
        .get(today, today, o);
      const all = this.entries(o),
        resolved = all.filter((e) => e.outcome && e.template !== "stock");
      const labels = Object.fromEntries(
        OUTCOME_LABELS.map((name) => {
          const points = resolved
            .map((e) => ({ score: e.score, label: outcomeLabels(e, e.outcome)?.[name] }))
            .filter((p) => p.label === 0 || p.label === 1);
          const fit =
            points.length >= CALIBRATION_MIN_RESOLVED
              ? fitLogistic(
                  points.map((p) => p.score),
                  points.map((p) => p.label),
                )
              : null;
          return [
            name,
            {
              count: points.length,
              bins: calibrationBins(points),
              fit: fit && { n: fit.n, slope: fit.slope, intercept: fit.intercept, baseRate: fit.baseRate, crossEntropy: fit.crossEntropy, baseCrossEntropy: fit.baseCrossEntropy, brier: fit.brier },
            },
          ];
        }),
      );
      return {
        recorded: counts.recorded ?? 0,
        resolved: counts.resolved ?? 0,
        due: counts.due ?? 0,
        nextExpiry: counts.nextExpiry ?? null,
        firstDay: counts.firstDay ?? null,
        symbols: counts.symbols ?? 0,
        hedgeRows: all.filter((e) => e.template !== "stock").length,
        rangeOnly: all.filter((e) => e.template !== "stock" && e.features?.scored === false).length,
        minResolved: CALIBRATION_MIN_RESOLVED,
        labels,
      };
    },
    close: () => db.close(),
  };
}
