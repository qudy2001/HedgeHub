-- The admin's list of stocks for the AI risk assessment (db/init/018). The "Stock risk assessment" scheduled task asks
-- list_risk_assessments for the next stocks due, and works through this list in turn: each platform takes the stocks
-- it has not assessed yet first, then the ones it assessed longest ago (shared/riskAssessment.js rotationOrder).
CREATE TABLE IF NOT EXISTS risk_assessment_stocks (
    symbol TEXT PRIMARY KEY,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    added_by TEXT
);
