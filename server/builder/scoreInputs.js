import {
  listMarketTopics,
  listRecentMarketTopicSnapshots,
  listSeekingAlphaRatings,
  listSeekingAlphaRatingChanges,
  listSeekingAlphaBriefs,
  listStockRiskAssessments,
} from "../db.js";
import { riskView, MAX_AGE_DAYS } from "../../shared/riskAssessment.js";
import { ratingCard, ratingChangeList } from "../../shared/seekingAlphaRatings.js";
import { signalView, SNAPSHOT_MAX_AGE, CHANGE_MAX_AGE, FLOW_SESSIONS } from "../../shared/signalView.js";
import { supportZone } from "../../shared/supportZone.js";
import { marketBetaSplit, returnShape } from "../../shared/quantStats.js";
import { dateOnly, addDays } from "../../shared/builderEngine.js";

// What score v2 (shared/scoreV2.js) needs beside the scan itself, gathered per stock: the signal view (topic
// snapshots, Seeking Alpha, capital flow, market topics), the support zone, the shape of the last year's
// returns and the AI risk view (fresh AI risk assessments, shared/riskAssessment.js). Everything here is best-effort context: a source that cannot be read (no Postgres, no Tiger flow, no
// benchmark) is simply left out, which leaves the lean nearer 0 and never fails the scan.
const SUPPORT_FLOW_DAYS = 45;
const readers = {
  topics: () => listMarketTopics(),
  snapshots: () => listRecentMarketTopicSnapshots(SNAPSHOT_MAX_AGE + 1),
  ratings: (symbol) => listSeekingAlphaRatings({ symbol }),
  ratingChanges: () => listSeekingAlphaRatingChanges({ since: new Date(Date.now() - (CHANGE_MAX_AGE + 1) * 86_400_000) }),
  briefs: () => listSeekingAlphaBriefs(14),
  risks: (symbol) => listStockRiskAssessments({ symbols: [symbol], days: MAX_AGE_DAYS + 1, limit: 50 }),
};

export function createScoreInputs({ flow = () => null, loadBenchmark = null, read = readers, ttlMs = 5 * 60_000, now = Date.now } = {}) {
  const quiet = (fn, fallback) => {
    try {
      return fn() ?? fallback;
    } catch {
      return fallback;
    }
  };
  // The market-wide lists are the same for every stock of a scan round, so they are read once in a while.
  let shared = null;
  const marketWide = () => {
    if (!shared || now() - shared.at > ttlMs)
      shared = {
        at: now(),
        topics: quiet(read.topics, []),
        snapshots: quiet(read.snapshots, []),
        ratingChanges: ratingChangeList(quiet(read.ratingChanges, [])),
        briefs: quiet(read.briefs, []),
      };
    return shared;
  };
  return async function scoreInputs(symbol, snapshot, { zones = null } = {}) {
    const at = now(),
      wide = marketWide();
    const rows = quiet(() => read.ratings(symbol), []);
    const newest = rows.find((r) => r.position === 1) ?? null;
    const ratings = newest ? ratingCard(newest, rows.find((r) => r.position === 2) ?? null, at, wide.ratingChanges) : null;
    const today = dateOnly(at);
    const sessions = quiet(() => flow()?.sessions?.(symbol, addDays(today, -SUPPORT_FLOW_DAYS), today), []);
    let market = null;
    try {
      const split = loadBenchmark ? marketBetaSplit(snapshot?.bars ?? [], (await loadBenchmark())?.bars ?? []) : null;
      if (split?.available) market = { beta: split.beta, marketShare: split.marketShare };
    } catch {
      /* no benchmark: the market topics are left out */
    }
    const shape = quiet(() => returnShape(snapshot?.bars ?? []), null);
    return {
      signal: signalView({ symbol, topics: wide.topics, snapshots: wide.snapshots, ratings, ratingChanges: wide.ratingChanges, briefs: wide.briefs, flow: sessions.slice(-FLOW_SESSIONS), market }, at),
      support: quiet(() => supportZone({ spot: snapshot?.spot, zones, bars: snapshot?.bars, chain: snapshot?.chain, flowSessions: sessions }), null),
      shapeKind: shape?.verdict?.kind ?? null,
      risk: riskView(quiet(() => read.risks?.(symbol), []), { symbol, now: at }),
    };
  };
}
