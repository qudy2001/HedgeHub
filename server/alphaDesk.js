// Alpha books, server side of shared/alphaDesk.js: reads what HedgeHub holds on the stocks of the books, and keeps
// the AI risk assessment list in step with what an admin picks.
//
// Everything read here lives in Postgres (AI topics, snapshots, Seeking Alpha, risk assessments). Without Postgres
// the readers throw, the page gets no signals and the books are scored on price and fundamentals alone.
import {
  addRiskAssessmentStocks,
  listMarketTopics,
  listRecentMarketTopicSnapshots,
  listRiskAssessmentStocks,
  listSeekingAlphaBriefs,
  listSeekingAlphaRatingChanges,
  listSeekingAlphaRatings,
  listStockRiskAssessments,
  removeRiskAssessmentStock,
} from "./db.js";
import { LANES, LANE_IDS, TRACKED_BY, portfolioRotation, regimeFromTopics, stockSignals } from "../shared/alphaDesk.js";
import { MAX_AGE_DAYS, ROTATION } from "../shared/riskAssessment.js";
import { CHANGE_MAX_AGE, SNAPSHOT_MAX_AGE } from "../shared/signalView.js";

// What an AI sent cannot be answered as it is; the message says which field to fix.
export class AlphaDeskError extends Error {}

const readers = {
  topics: () => listMarketTopics(),
  snapshots: () => listRecentMarketTopicSnapshots(SNAPSHOT_MAX_AGE + 1),
  ratingRows: () => listSeekingAlphaRatings(),
  ratingChanges: () => listSeekingAlphaRatingChanges({ since: new Date(Date.now() - (CHANGE_MAX_AGE + 1) * 86_400_000) }),
  briefs: () => listSeekingAlphaBriefs(14),
  risks: () => listStockRiskAssessments({ days: MAX_AGE_DAYS + 1, limit: 1000 }),
  riskList: () => listRiskAssessmentStocks(),
  addToRiskList: (symbols, by) => addRiskAssessmentStocks(symbols, by),
  removeFromRiskList: (symbol) => removeRiskAssessmentStock(symbol),
};

export function createAlphaDesk({ read = readers, ttlMs = 60_000, now = Date.now } = {}) {
  // Each read is one round trip to Postgres, so the market-wide lists are read once a minute at most.
  let cached = null;
  const quiet = (fn, fallback) => {
    try {
      return fn() ?? fallback;
    } catch {
      return fallback;
    }
  };
  function inputs() {
    if (cached && now() - cached.at < ttlMs) return cached;
    const topics = quiet(read.topics, null);
    cached = {
      at: now(),
      available: topics != null, // no topics table: no Postgres
      topics: topics ?? [],
      snapshots: quiet(read.snapshots, []),
      ratingRows: quiet(read.ratingRows, []),
      ratingChanges: quiet(read.ratingChanges, []),
      briefs: quiet(read.briefs, []),
      risks: quiet(read.risks, []),
    };
    return cached;
  }
  const riskListSymbols = () => new Map(quiet(read.riskList, []).map((s) => [s.symbol, s]));

  return {
    forget: () => {
      cached = null;
    },
    // { available, signals: { SYMBOL: … }, regime, riskList: [symbols] } for the page.
    signals(symbols = []) {
      const data = inputs();
      return {
        available: data.available,
        signals: stockSignals(symbols, data, now()),
        regime: regimeFromTopics(data.topics),
        riskList: [...riskListSymbols().keys()],
      };
    },
    // The stocks the desk already researches: they join the growth candidates when they are liquid enough.
    followed() {
      const data = inputs();
      const researched = data.topics.filter((t) => (t.status ?? "active") === "active" && t.category === "ticker").flatMap((t) => t.symbols ?? []);
      return [...new Set([...riskListSymbols().keys(), ...researched])];
    },
    // Puts newly picked stocks on the AI risk assessment list. Returns what happened, for the page to say.
    track(symbols = []) {
      const list = [...new Set(symbols.map((s) => String(s).toUpperCase()))];
      if (!list.length) return { added: [], already: [], error: null };
      try {
        const existing = riskListSymbols();
        const missing = list.filter((s) => !existing.has(s));
        const room = Math.max(0, ROTATION.listMax - existing.size);
        const added = missing.length ? read.addToRiskList(missing.slice(0, room), TRACKED_BY).map((row) => row.symbol) : [];
        return { added, already: list.filter((s) => existing.has(s)), error: missing.length > room ? `The risk assessment list holds at most ${ROTATION.listMax} stocks` : null };
      } catch (error) {
        return { added: [], already: [], error: error.message };
      }
    },
    // Takes stocks nobody holds any more off the risk list, but only the ones this feature put there.
    untrack(symbols = []) {
      const removed = [];
      try {
        const existing = riskListSymbols();
        for (const symbol of new Set(symbols.map((s) => String(s).toUpperCase())))
          if (existing.get(symbol)?.addedBy === TRACKED_BY && read.removeFromRiskList(symbol)) removed.push(symbol);
      } catch {
        /* the list stays as it is */
      }
      return removed;
    },
    // The list an AI lane works through (list_portfolio_stocks). tracked: store.tracked() rows.
    portfolioForAi(tracked, { lane = "research", batch = null, details = {} } = {}) {
      if (!LANE_IDS.includes(lane)) throw new AlphaDeskError(`lane must be one of: ${LANE_IDS.join(", ")}`);
      const data = inputs();
      return portfolioRotation(tracked, data, { lane, batch: batch ?? LANES[lane].batch, details, now: now() });
    },
  };
}
