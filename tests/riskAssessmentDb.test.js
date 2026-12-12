import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";

// Integration test against a throwaway Postgres database (see tests/analysisTaskClaim.test.js for the setup).
// Skipped unless HEDGEHUB_TEST_DATABASE_URL is set and psql is installed.
const testUrl = process.env.HEDGEHUB_TEST_DATABASE_URL;
const hasPsql = spawnSync("psql", ["--version"]).status === 0;
const skip = !testUrl || !hasPsql ? "set HEDGEHUB_TEST_DATABASE_URL (database name must contain 'test') and install psql" : false;

test("AI risk assessments are stored one row per stock, read back newest first and counted by the risk view", { skip }, async () => {
  assert.match(new URL(testUrl).pathname, /test/i, "refusing to run against a database whose name does not contain 'test'");
  process.env.DATABASE_URL = testUrl;
  const db = await import("../server/db-postgres.js");
  const { sanitizeRiskInput, riskView, calendarFromRisk } = await import("../shared/riskAssessment.js");
  const psql = (sql) => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", testUrl, "-c", sql], { encoding: "utf8" });
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const event = { date: soon, kind: "macro", title: "CPI", direction: "bearish", size: "medium", conviction: "high", reason: "Hot print risk", sources: [{ url: "https://example.com/cpi" }] };
  try {
    const input = sanitizeRiskInput(
      {
        platform: "claude",
        assessments: [
          { symbol: "zztesta", tailRisk: 4, conviction: "high", reason: "Funding risk; the CEO's 'guidance' is stale", events: [event] },
          { symbol: "ZZTESTB", tailRisk: 2, conviction: "low", reason: "Quiet" },
        ],
      },
      { today },
    );
    const stored = db.createStockRiskAssessments(input);
    assert.deepEqual(stored.map((a) => a.symbol), ["ZZTESTA", "ZZTESTB"]);
    assert.equal(stored[0].reason, "Funding risk; the CEO's 'guidance' is stale");
    assert.deepEqual(stored[0].detail.events[0].sources, [{ url: "https://example.com/cpi", title: null }]);
    db.createStockRiskAssessments({ platform: "grok", language: "zh", assessments: [{ symbol: "ZZTESTA", tailRisk: 5, conviction: "medium", reason: "融资风险", events: [], sources: [] }] });

    const rows = db.listStockRiskAssessments({ symbols: ["zztesta"], days: 8 });
    assert.deepEqual(rows.map((r) => [r.platform, r.language]), [["grok", "zh"], ["claude", "en"]]);
    assert.equal(db.listStockRiskAssessments({ symbols: [], days: 8 }).length, 0);
    assert.equal(db.listStockRiskAssessments({ symbols: ["x'); DROP TABLE stock_risk_assessments; --"], days: 8 }).length, 0);

    const view = riskView(rows, { symbol: "ZZTESTA" });
    // claude −6 × 1 at weight 1, grok −10 × 0.75 at weight 0.75 → (−6 − 5.625) / 1.75 = −6.6
    assert.equal(view.tolerancePoints, -7);
    const cal = calendarFromRisk(view, { expiry: soon, exposure: 1, volSensitivity: 1.2 });
    assert.equal(cal.events.length, 1);
    assert.ok(cal.points < 0);
    assert.match(psql("SELECT count(*) FROM stock_risk_assessments WHERE symbol LIKE 'ZZTEST%'").stdout, /^3/);
  } finally {
    psql("DELETE FROM stock_risk_assessments WHERE symbol LIKE 'ZZTEST%'");
  }
});

test("the admin list feeds the AI read in turn, per platform", { skip: skip || (process.env.DB_TYPE !== "postgres" && "needs DB_TYPE=postgres for server/db.js") }, async () => {
  process.env.DATABASE_URL = testUrl;
  const db = await import("../server/db-postgres.js");
  const { assessmentsForAi, addToRiskList, removeFromRiskList, riskListForAdmin, fileRiskAssessments, RiskInputError } = await import("../server/riskAssessment.js");
  const psql = (sql) => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", testUrl, "-c", sql], { encoding: "utf8" });
  try {
    psql("DELETE FROM risk_assessment_stocks");
    assert.deepEqual(addToRiskList({ symbols: "zzrota, ZZROTB zzrotc", username: "admin" }), ["ZZROTA", "ZZROTB", "ZZROTC"]);
    assert.deepEqual(addToRiskList({ symbols: "ZZROTA" }), [], "already on the list");
    assert.throws(() => addToRiskList({ symbols: "" }), RiskInputError);
    assert.throws(() => addToRiskList({ symbols: "ok, !!" }), RiskInputError);

    const first = assessmentsForAi({ platform: "claude", batch: 2 });
    assert.deepEqual(first.symbols, ["ZZROTA", "ZZROTB"]);
    assert.deepEqual([first.rotation.waiting, first.rotation.listSize], [1, 3]);
    fileRiskAssessments({ platform: "claude", assessments: [{ symbol: "ZZROTA", tailRisk: 3, conviction: "high", reason: "x" }, { symbol: "ZZROTB", tailRisk: 1, conviction: "low", reason: "y" }] });
    // Claude moves on to C; A and B wait out their cool-down. Grok starts from the top.
    assert.deepEqual(assessmentsForAi({ platform: "claude", batch: 2 }).symbols, ["ZZROTC"]);
    assert.deepEqual(assessmentsForAi({ platform: "grok", batch: 2 }).symbols, ["ZZROTA", "ZZROTB"]);
    assert.deepEqual(assessmentsForAi({ symbols: "ZZROTB" }).symbols, ["ZZROTB"]);
    assert.throws(() => assessmentsForAi({ platform: "bard" }), RiskInputError);

    const admin = riskListForAdmin();
    assert.deepEqual(admin.stocks.map((s) => s.symbol), ["ZZROTA", "ZZROTB", "ZZROTC"]);
    assert.equal(admin.stocks[0].latest.tailRisk, 3);
    assert.equal(admin.stocks[0].tolerancePoints, -3);
    assert.equal(admin.stocks[2].latest, null);
    assert.deepEqual(admin.nextByPlatform.claude, ["ZZROTC"]);

    // Tickers users monitor that are not on the list are suggested, most watched first, and can be added in one go.
    const users = ["zzrot-user-1", "zzrot-user-2"].map((name) => db.createUser({ id: crypto.randomUUID(), username: name, passwordHash: "x" }));
    db.insertMonitoredStock(users[0].id, "ZZROTD");
    db.insertMonitoredStock(users[1].id, "ZZROTD");
    db.insertMonitoredStock(users[0].id, "ZZROTA");
    const suggested = riskListForAdmin().monitored.filter((m) => m.symbol.startsWith("ZZROT"));
    assert.deepEqual(suggested, [
      { symbol: "ZZROTD", users: 2, onList: false },
      { symbol: "ZZROTA", users: 1, onList: true },
    ]);
    assert.ok(addToRiskList({ fromMonitored: true }).includes("ZZROTD"));
    assert.deepEqual(addToRiskList({ fromMonitored: true }), [], "nothing left to add");
    assert.equal(removeFromRiskList("zzrotd"), true);

    assert.equal(removeFromRiskList("zzrotc"), true);
    assert.equal(removeFromRiskList("ZZROTC"), false);
    assert.equal(db.listRiskAssessmentStocks().length, 2);
  } finally {
    psql("DELETE FROM risk_assessment_stocks WHERE symbol LIKE 'ZZROT%'");
    psql("DELETE FROM stock_risk_assessments WHERE symbol LIKE 'ZZROT%'");
    psql("DELETE FROM users WHERE username LIKE 'zzrot-user-%'");
  }
});
