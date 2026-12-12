import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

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
