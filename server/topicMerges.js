// Possible duplicate topics and the decisions taken on them (db/init/017, shared/topicSimilarity.js). Used by the
// AI-facing snapshot routes in index.js and by the Topic Radar page routes in builder/service.js.
import { listMarketTopics, listRecentMarketTopicSnapshots, listTopicMergeDecisions, recordTopicMergeDecision } from "./db.js";
import { RADAR_FETCH_DAYS, radarPayload } from "../shared/topicRadar.js";
import { mergedAway, pairKey, scoreTopicPairs, suggestTopicMerges } from "../shared/topicSimilarity.js";

// Everything the merge logic reads, loaded once per request. `radar` (the topics with their snapshots) is only
// fetched when a score is needed.
export function loadMergeState({ topics = null } = {}) {
  const allTopics = topics ?? listMarketTopics();
  const decisions = listTopicMergeDecisions();
  let radar = null;
  return {
    topics: allTopics,
    byId: new Map(allTopics.map((topic) => [topic.id, topic])),
    decisions,
    away: mergedAway(decisions),
    radar: () => (radar ??= radarPayload(allTopics, listRecentMarketTopicSnapshots(RADAR_FETCH_DAYS)))
  };
}

const titleOf = (state, id) => state.byId.get(id)?.title ?? `topic ${id}`;

// Where a topic went, when it was folded into another one: { topicId, title, decidedAt, decidedBy }, else null.
export function mergedInto(state, topicId) {
  const decision = state.away.get(topicId);
  if (!decision) return null;
  return { topicId: decision.intoTopicId, title: titleOf(state, decision.intoTopicId), decidedAt: decision.decidedAt, decidedBy: decision.decidedBy };
}

// The pairs currently offered for a decision, highest score first.
export const mergeSuggestions = (state) => suggestTopicMerges(state.radar(), { decisions: state.decisions });

// The suggestions that involve one topic, seen from that topic: who the other one is and what the two share.
export function duplicatesOf(state, topicId) {
  return mergeSuggestions(state)
    .filter((pair) => pair.a.id === topicId || pair.b.id === topicId)
    .map((pair) => {
      const other = pair.a.id === topicId ? pair.b : pair.a;
      return { title: other.title, referenceName: other.referenceName, score: pair.score, textSimilarity: pair.text, shared: pair.shared };
    });
}

// Why `fromId` cannot be folded into `intoId`, or null when it can.
export function mergeBlockedReason(state, intoId, fromId) {
  if (intoId === fromId) return "A topic cannot be merged into itself.";
  if (!state.byId.has(intoId) || !state.byId.has(fromId)) return "Both topics must exist in HedgeHub.";
  const gone = state.away.get(fromId);
  if (gone) {
    return gone.intoTopicId === intoId
      ? `"${titleOf(state, fromId)}" is already merged into "${titleOf(state, intoId)}".`
      : `"${titleOf(state, fromId)}" was already merged into "${titleOf(state, gone.intoTopicId)}".`;
  }
  const target = state.away.get(intoId);
  if (target) return `"${titleOf(state, intoId)}" was itself merged into "${titleOf(state, target.intoTopicId)}"; merge into that topic instead.`;
  return null;
}

// Stores decisions on pairs that all involve `topicId`: { otherTopicId, decision: "merged" | "separate", reason }.
// For "merged", `topicId` is the topic that carries on. The similarity score of each pair at this moment is stored
// with it. Returns the rows written (a pair merged before is left as it is).
export function recordMergeDecisions(state, topicId, items, { decidedBy, decider }) {
  if (!items.length) return [];
  const scores = new Map(scoreTopicPairs(state.radar()).map((pair) => [pair.key, pair.score]));
  return items
    .map((item) =>
      recordTopicMergeDecision({
        topicId,
        otherTopicId: item.otherTopicId,
        decision: item.decision,
        decidedBy,
        decider,
        score: scores.get(pairKey(topicId, item.otherTopicId)) ?? null,
        reason: item.reason ?? null
      })
    )
    .filter(Boolean);
}
