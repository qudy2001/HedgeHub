-- The Seeking Alpha brief: an AI reads the alert emails through the MCP connector (list_seeking_alpha_emails) and
-- files a short read of them (submit_seeking_alpha_brief) - the market mood, the themes, what happened to the
-- tickers, the headlines that are easy to miss - plus a few tags for every email it read.
-- A brief is the AI's own writing, so it is kept when the emails it was written from are deleted after 6 months.
-- from_email_id .. to_email_id is the range of inbound_emails it covers; the next brief starts after to_email_id.
CREATE TABLE IF NOT EXISTS seeking_alpha_briefs (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    platform TEXT NOT NULL DEFAULT 'other'
        CHECK (platform IN ('grok', 'chatgpt', 'claude', 'gemini', 'other')),
    session TEXT NOT NULL DEFAULT 'other' CHECK (session IN ('premarket', 'close', 'other')),
    language TEXT NOT NULL DEFAULT 'en',
    mood INTEGER NOT NULL CHECK (mood BETWEEN -100 AND 100),
    mood_label TEXT NOT NULL,
    from_email_id BIGINT NOT NULL DEFAULT 0,
    to_email_id BIGINT NOT NULL DEFAULT 0,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_seeking_alpha_briefs_created ON seeking_alpha_briefs (created_at DESC);

-- What the AI made of one email: { stance, themes, importance, briefId }. Kept apart from `detail`, which is
-- rewritten whenever the email reader learns a new layout.
ALTER TABLE inbound_emails ADD COLUMN IF NOT EXISTS tags JSONB;
