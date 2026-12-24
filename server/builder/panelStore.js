import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { marketDay } from "./snapshotStore.js";

// The latest prebuilt data of each workspace panel, so a page opens from here instead of waiting for the provider.
// It holds market data only, shared by all users, and survives a restart. The hourly round fills it.
const RETENTION_MS = 7 * 86400000;
// Older than this and the page asks for fresh data while showing the saved copy: an hourly round plus its queue.
export const PANEL_STALE_MS = 90 * 60000;
// A copy saved up to this long before the scan on screen still belongs to it.
const SCAN_SLACK_MS = 10 * 60000;

export function createPanelStore(
  filename = process.env.BUILDER_PANELS_DB_PATH || path.join(process.cwd(), "data/builder-panels.db"),
  { now = Date.now } = {},
) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename, { timeout: 10_000 });
  db.pragma("journal_mode = WAL");
  db.exec(
    "CREATE TABLE IF NOT EXISTS panels(key TEXT PRIMARY KEY,at INTEGER NOT NULL,complete INTEGER NOT NULL,data BLOB NOT NULL)",
  );
  let prunedAt = 0;
  return {
    // { at, complete, data } or null.
    get(key) {
      const r = db.prepare("SELECT at,complete,data FROM panels WHERE key=? AND at>=?").get(key, now() - RETENTION_MS);
      return r ? { at: r.at, complete: Boolean(r.complete), data: JSON.parse(inflateSync(r.data).toString()) } : null;
    },
    // Saves a panel's data. Returns false, saving nothing, when `data` is partial and a complete copy from the same
    // market day is already held.
    put(key, data, { at = now(), complete = true } = {}) {
      const old = db.prepare("SELECT at,complete FROM panels WHERE key=?").get(key);
      if (old?.complete && !complete && marketDay(old.at) === marketDay(at)) return false;
      db.prepare("INSERT OR REPLACE INTO panels VALUES (?,?,?,?)").run(
        key,
        at,
        complete ? 1 : 0,
        deflateSync(Buffer.from(JSON.stringify(data))),
      );
      if (now() - prunedAt > 3600000) {
        prunedAt = now();
        db.prepare("DELETE FROM panels WHERE at<?").run(now() - RETENTION_MS);
      }
      return true;
    },
    // True when the page should fetch fresh data behind this copy. `newerThan`: when the scan on screen was made (ms).
    stale(at, newerThan = null) {
      return now() - at > PANEL_STALE_MS || (Number.isFinite(newerThan) && at < newerThan - SCAN_SLACK_MS);
    },
    close() {
      db.close();
    },
  };
}
