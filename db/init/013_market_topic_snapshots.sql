-- Structured analysis snapshots for the Topic Radar panel. An AI files one per topic per run through the MCP tool
-- submit_topic_analysis; the series is the topic's history (attention, sentiment, stage, version, evidence, links).
-- Snapshots never change a topic's own weight or scores, so they do not feed the Builder's position scoring.
-- A topic's version goes up when the AI says its core claim has changed; the row that opens a version carries the
-- reason. Evidence, voices, dated events, links to other topics or tickers and predecessors live in `detail`.
CREATE TABLE IF NOT EXISTS market_topic_snapshots (
    id BIGSERIAL PRIMARY KEY,
    topic_id BIGINT NOT NULL REFERENCES market_topics(id) ON DELETE CASCADE,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    platform TEXT NOT NULL DEFAULT 'other'
        CHECK (platform IN ('grok', 'chatgpt', 'claude', 'gemini', 'other')),
    source_type TEXT NOT NULL CHECK (source_type IN ('social', 'news')),
    attention INTEGER NOT NULL CHECK (attention BETWEEN 0 AND 100),
    attention_basis TEXT NOT NULL DEFAULT 'estimated' CHECK (attention_basis IN ('observed', 'estimated')),
    net_sentiment INTEGER NOT NULL CHECK (net_sentiment BETWEEN -100 AND 100),
    manipulation_risk TEXT NOT NULL DEFAULT 'low' CHECK (manipulation_risk IN ('low', 'medium', 'high')),
    stage TEXT NOT NULL CHECK (stage IN ('standing', 'new', 'developing', 'active', 'fading', 'resolved')),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    version_title TEXT,
    version_reason TEXT,
    attention_outlook TEXT CHECK (attention_outlook IN ('rising', 'steady', 'fading')),
    sentiment_outlook TEXT CHECK (sentiment_outlook IN ('improving', 'steady', 'worsening')),
    outlook_conviction TEXT CHECK (outlook_conviction IN ('low', 'medium', 'high')),
    outlook_reason TEXT,
    analysis TEXT NOT NULL,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_market_topic_snapshots_topic ON market_topic_snapshots (topic_id, recorded_at DESC);
