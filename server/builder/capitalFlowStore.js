import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
// Tiger only returns the order-size split for the latest session, so each session is kept here as it is
// seen. Unlike the stock-volume cache this cannot be downloaded again, hence its own file.
export function createCapitalFlowStore(
  filename = process.env.CAPITAL_FLOW_DB_PATH ||
    path.join(process.cwd(), "data/capital-flow.db"),
) {
  if (filename !== ":memory:")
    fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma("journal_mode=WAL");
  db.exec(
    `CREATE TABLE IF NOT EXISTS order_size_sessions(symbol TEXT NOT NULL,day TEXT NOT NULL,fetched_at INTEGER NOT NULL,final INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(symbol,day));`,
  );
  return {
    filename,
    // A finished session is never replaced by a reading taken while it was still open.
    put(symbol, session, fetchedAt = Date.now()) {
      const { day, final, ...data } = session;
      db.prepare(
        "INSERT INTO order_size_sessions VALUES (?,?,?,?,?) ON CONFLICT(symbol,day) DO UPDATE SET fetched_at=excluded.fetched_at,final=excluded.final,data=excluded.data WHERE excluded.final>=order_size_sessions.final",
      ).run(symbol, day, fetchedAt, final ? 1 : 0, JSON.stringify(data));
    },
    range(symbol, from, to) {
      return db
        .prepare(
          "SELECT day,final,data FROM order_size_sessions WHERE symbol=? AND day>=? AND day<=? ORDER BY day",
        )
        .all(symbol, from, to)
        .map((r) => ({ ...JSON.parse(r.data), day: r.day, final: Boolean(r.final) }));
    },
    close() {
      db.close();
    },
  };
}
