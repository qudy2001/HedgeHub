-- Seeking Alpha's three ratings per stock (Quant, SA Analysts, Wall Street), each a score from 1 (Strong Sell) to
-- 5 (Strong Buy). No alert email carries the scores, so they come in by hand: an admin drops the portfolio export
-- (or pastes the portfolio table) into the Seeking Alpha page, which reads the columns in the browser and sends the
-- rows here. Every import is kept, one row per stock, so a rating's date is always known and the change since the
-- import before can be shown. A score may be missing (Seeking Alpha rates some stocks from one or two sources only);
-- a label without a score is kept as it was given.
CREATE TABLE IF NOT EXISTS seeking_alpha_rating_imports (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    user_id TEXT,
    filename TEXT NOT NULL DEFAULT '',
    symbols INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS seeking_alpha_ratings (
    id BIGSERIAL PRIMARY KEY,
    import_id BIGINT NOT NULL REFERENCES seeking_alpha_rating_imports(id) ON DELETE CASCADE,
    symbol TEXT NOT NULL,
    as_of TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    quant NUMERIC(3, 2) CHECK (quant BETWEEN 1 AND 5),
    sa_analysts NUMERIC(3, 2) CHECK (sa_analysts BETWEEN 1 AND 5),
    wall_street NUMERIC(3, 2) CHECK (wall_street BETWEEN 1 AND 5),
    quant_label TEXT,
    sa_analysts_label TEXT,
    wall_street_label TEXT,
    UNIQUE (import_id, symbol)
);
CREATE INDEX IF NOT EXISTS idx_seeking_alpha_ratings_symbol ON seeking_alpha_ratings (symbol, id DESC);
