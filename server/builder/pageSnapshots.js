import Database from "better-sqlite3";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import { PAGE_SNAPSHOT_BODY_LIMIT, normalizeSnapshotSymbol, sanitizePageSnapshotInput } from "../../shared/pageSnapshots.js";

// Page snapshots saved by hand (see shared/pageSnapshots.js). Kept in their own SQLite file next to the automatic
// scan snapshots, but unlike those they have no retention: a row goes only when its owner deletes it.
const pack = (value) => deflateSync(Buffer.from(JSON.stringify(value)));
const unpack = (blob) => JSON.parse(inflateSync(blob).toString());

export function createPageSnapshotStore(
  filename = process.env.PAGE_SNAPSHOT_DB_PATH || path.join(process.cwd(), "data/page-snapshots.db"),
  { now = Date.now } = {},
) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
  db.exec(`CREATE TABLE IF NOT EXISTS page_snapshots(
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      title TEXT NOT NULL,
      module TEXT NOT NULL,
      module_label TEXT NOT NULL,
      view TEXT NOT NULL DEFAULT '',
      symbol TEXT,
      charts INTEGER NOT NULL DEFAULT 0,
      bytes INTEGER NOT NULL,
      meta TEXT NOT NULL,
      data BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS page_snapshots_owner ON page_snapshots(owner, created_at DESC);`);
  const summary = (r) => ({
    id: r.id,
    createdAt: new Date(r.created_at).toISOString(),
    title: r.title,
    module: r.module,
    moduleLabel: r.module_label,
    view: r.view,
    symbol: r.symbol,
    charts: r.charts,
    bytes: r.bytes,
    meta: JSON.parse(r.meta),
  });
  const COLUMNS = "id,created_at,title,module,module_label,view,symbol,charts,bytes,meta";
  return {
    filename,
    create(owner, input) {
      const clean = sanitizePageSnapshotInput(input);
      const id = crypto.randomUUID(),
        at = now(),
        blob = pack({ html: clean.html, charts: clean.charts });
      db.prepare(`INSERT INTO page_snapshots (id,owner,created_at,title,module,module_label,view,symbol,charts,bytes,meta,data)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        id,
        String(owner),
        at,
        clean.title,
        clean.module,
        clean.moduleLabel,
        clean.view,
        clean.symbol,
        clean.charts.length,
        blob.length,
        JSON.stringify(clean.meta),
        blob,
      );
      return this.summary(owner, id);
    },
    summary(owner, id) {
      const r = db.prepare(`SELECT ${COLUMNS} FROM page_snapshots WHERE owner=? AND id=?`).get(String(owner), String(id));
      return r ? summary(r) : null;
    },
    // Newest first, without the saved content. Narrowed by module and/or symbol when given.
    list(owner, { module = "", symbol = "" } = {}) {
      const where = ["owner=?"],
        args = [String(owner)];
      if (module) where.push("module=?"), args.push(String(module));
      const sym = normalizeSnapshotSymbol(symbol);
      if (symbol && sym) where.push("symbol=?"), args.push(sym);
      return db
        .prepare(`SELECT ${COLUMNS} FROM page_snapshots WHERE ${where.join(" AND ")} ORDER BY created_at DESC, rowid DESC`)
        .all(...args)
        .map(summary);
    },
    get(owner, id) {
      const r = db.prepare(`SELECT ${COLUMNS},data FROM page_snapshots WHERE owner=? AND id=?`).get(String(owner), String(id));
      return r ? { ...summary(r), ...unpack(r.data) } : null;
    },
    rename(owner, id, title) {
      const clean = String(title ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
      if (!clean) throw Object.assign(new Error("A snapshot needs a title."), { status: 400 });
      db.prepare("UPDATE page_snapshots SET title=? WHERE owner=? AND id=?").run(clean, String(owner), String(id));
      return this.summary(owner, id);
    },
    remove(owner, id) {
      return db.prepare("DELETE FROM page_snapshots WHERE owner=? AND id=?").run(String(owner), String(id)).changes > 0;
    },
  };
}

// The JSON body parser for the save route: a page with its charts is far over express.json()'s default 100kb, so
// index.js leaves these paths to this parser, which runs after the sign-in check.
export const PAGE_SNAPSHOT_PATH = "/api/builder/page-snapshots";

export function registerPageSnapshotRoutes(app, { store = createPageSnapshotStore() } = {}) {
  const route = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  };
  const big = express.json({ limit: PAGE_SNAPSHOT_BODY_LIMIT });
  const small = express.json();
  app.get(PAGE_SNAPSHOT_PATH, route((req, res) => {
    res.json({ snapshots: store.list(req.user.id, { module: req.query.module ?? "", symbol: req.query.symbol ?? "" }) });
  }));
  app.post(PAGE_SNAPSHOT_PATH, big, route((req, res) => {
    res.status(201).json(store.create(req.user.id, req.body));
  }));
  app.get(`${PAGE_SNAPSHOT_PATH}/:id`, route((req, res) => {
    const snapshot = store.get(req.user.id, req.params.id);
    if (!snapshot) return res.status(404).json({ error: "Snapshot not found" });
    res.json(snapshot);
  }));
  app.patch(`${PAGE_SNAPSHOT_PATH}/:id`, small, route((req, res) => {
    const snapshot = store.rename(req.user.id, req.params.id, req.body?.title);
    if (!snapshot) return res.status(404).json({ error: "Snapshot not found" });
    res.json(snapshot);
  }));
  app.delete(`${PAGE_SNAPSHOT_PATH}/:id`, route((req, res) => {
    if (!store.remove(req.user.id, req.params.id)) return res.status(404).json({ error: "Snapshot not found" });
    res.json({ ok: true });
  }));
  return store;
}
