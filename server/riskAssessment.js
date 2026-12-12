// AI risk assessments, server side: what an AI is shown before it writes them (list_risk_assessments) and what
// happens to the ones it sends back (submit_risk_assessment). Their shape, checks and scoring are in
// shared/riskAssessment.js; HedgeHub does not call a model itself. Postgres only.
import { createStockRiskAssessments, listMonitoredStocks, listStockRiskAssessments } from "./db.js";
import { sanitizeRiskInput, riskView, FRESH_DAYS, MAX_AGE_DAYS } from "../shared/riskAssessment.js";

// What the AI sent cannot be filed as it is; the message says which field to fix.
export class RiskInputError extends Error {}

const symbolList = (value) =>
  [...new Set(String(value ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 40);

// The stocks to assess (the caller's watchlist unless symbols are named) and the assessments of the last 14 days,
// newest first, so the AI can see what it said before and what is still counted.
export function assessmentsForAi({ symbols = null, userId, now = Date.now() } = {}) {
  const watchlist = listMonitoredStocks(userId).map((stock) => stock.symbol);
  const wanted = symbols ? symbolList(symbols) : watchlist;
  const recent = wanted.length ? listStockRiskAssessments({ symbols: wanted, days: 14, limit: 200 }) : [];
  return {
    watchlist,
    symbols: wanted,
    counted: Object.fromEntries(
      wanted.map((symbol) => {
        const view = riskView(recent, { symbol, now });
        return [symbol, { tolerancePoints: view.tolerancePoints, platforms: view.used.map((u) => u.platform), expiresAt: view.used.map((u) => u.expiresAt).sort()[0] ?? null }];
      })
    ),
    rules: `An assessment counts in full for ${FRESH_DAYS} days, at half weight until day ${MAX_AGE_DAYS}, then not at all. Only the newest assessment per platform and stock counts.`,
    recent: recent.map((a) => ({ id: a.id, recordedAt: a.recordedAt, platform: a.platform, symbol: a.symbol, tailRisk: a.tailRisk, conviction: a.conviction, reason: a.reason, events: a.detail?.events ?? [] }))
  };
}

// Checks and stores one submission (one row per stock). Returns the receipt the AI is shown: what was stored and the
// tail-tolerance line each stock now gets.
export function fileRiskAssessments(body, { now = Date.now() } = {}) {
  let input;
  try {
    input = sanitizeRiskInput(body ?? {}, { today: new Date(now).toISOString().slice(0, 10) });
  } catch (error) {
    throw new RiskInputError(error.message);
  }
  const stored = createStockRiskAssessments(input);
  const symbols = stored.map((a) => a.symbol);
  const recent = listStockRiskAssessments({ symbols, days: MAX_AGE_DAYS + 1, limit: 400 });
  return {
    platform: input.platform,
    stored: stored.map((a) => {
      const view = riskView(recent, { symbol: a.symbol, now });
      return { id: a.id, symbol: a.symbol, recordedAt: a.recordedAt, tailRisk: a.tailRisk, events: (a.detail?.events ?? []).length, tolerancePointsNow: view.tolerancePoints };
    })
  };
}
