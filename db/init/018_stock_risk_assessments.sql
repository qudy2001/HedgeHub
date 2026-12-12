-- AI risk assessments of single stocks for the Builder score (studio-v2). An AI files them through the MCP tool
-- submit_risk_assessment: a tail-risk grade 1-5 with its conviction and reason, and the dated events before the
-- coming expiries (direction, size, conviction, reason, sources) in `detail`. Every assessment is kept, so the
-- series can be read back and checked against outcomes; shared/riskAssessment.js turns the newest fresh one of
-- each platform into the tail-tolerance line and the calendar-risk points. HedgeHub never calls a model itself.
CREATE TABLE IF NOT EXISTS stock_risk_assessments (
    id BIGSERIAL PRIMARY KEY,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    platform TEXT NOT NULL DEFAULT 'other'
        CHECK (platform IN ('grok', 'chatgpt', 'claude', 'gemini', 'other')),
    language TEXT NOT NULL DEFAULT 'en',
    symbol TEXT NOT NULL,
    tail_risk INTEGER NOT NULL CHECK (tail_risk BETWEEN 1 AND 5),
    conviction TEXT NOT NULL CHECK (conviction IN ('low', 'medium', 'high')),
    reason TEXT NOT NULL,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_stock_risk_assessments_symbol ON stock_risk_assessments (symbol, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_risk_assessments_recorded ON stock_risk_assessments (recorded_at DESC);
