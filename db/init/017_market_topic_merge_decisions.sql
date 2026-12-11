-- Decisions on pairs of topics that HedgeHub found to be possible duplicates (shared/topicSimilarity.js), or that
-- the AI merged on its own. One row per pair, the lower topic id first.
--   merged   = one topic was folded into the other (into_topic_id is the one that carries on). Final: there is no
--              undo, and the topic folded in takes no further analysis snapshots.
--   separate = judged to be different stories; the pair is not offered again. It may still be merged later.
-- Decided by the AI through submit_topic_analysis (decider = the platform) or by a person on the Topic Radar page
-- (decider = the username). `score` is the similarity score at that moment, kept to tune the threshold later.
-- Like the snapshots, a decision never changes a topic's own weight, scores or summary.
CREATE TABLE IF NOT EXISTS market_topic_merge_decisions (
    id BIGSERIAL PRIMARY KEY,
    topic_a_id BIGINT NOT NULL REFERENCES market_topics(id) ON DELETE CASCADE,
    topic_b_id BIGINT NOT NULL REFERENCES market_topics(id) ON DELETE CASCADE,
    decision TEXT NOT NULL CHECK (decision IN ('merged', 'separate')),
    into_topic_id BIGINT REFERENCES market_topics(id) ON DELETE CASCADE,
    decided_by TEXT NOT NULL CHECK (decided_by IN ('ai', 'person')),
    decider TEXT,
    score NUMERIC(4, 2) CHECK (score BETWEEN 0 AND 1),
    reason TEXT,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (topic_a_id < topic_b_id),
    CHECK ((decision = 'merged') = (into_topic_id IS NOT NULL)),
    CHECK (into_topic_id IS NULL OR into_topic_id IN (topic_a_id, topic_b_id)),
    UNIQUE (topic_a_id, topic_b_id)
);
