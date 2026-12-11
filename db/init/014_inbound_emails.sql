-- Alert emails pushed in by the Cloudflare Email Worker (deploy/cloudflare/), for now only Seeking Alpha's.
-- Each row keeps the email's HTML as it arrived, plus the few fields read out of it (headline, author, tickers,
-- the link to the article) so the app can list the emails and send the reader on to the source.
-- message_id makes a second delivery of the same email a no-op. Rows are deleted 6 months after they arrive
-- (purgeExpiredInboundEmails in server/db-postgres.js, run hourly by the analysis task scheduler).
CREATE TABLE IF NOT EXISTS inbound_emails (
    id BIGSERIAL PRIMARY KEY,
    source TEXT NOT NULL,
    message_id TEXT NOT NULL UNIQUE,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_at TIMESTAMPTZ,
    sender TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'other',
    title TEXT NOT NULL DEFAULT '',
    author TEXT,
    symbols JSONB NOT NULL DEFAULT '[]'::jsonb,
    article_url TEXT,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    html TEXT NOT NULL DEFAULT '',
    text_body TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_inbound_emails_received ON inbound_emails (received_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbound_emails_symbols ON inbound_emails USING GIN (symbols);
