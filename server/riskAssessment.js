// AI risk assessments, server side: what an AI is shown before it writes them (list_risk_assessments) and what
// happens to the ones it sends back (submit_risk_assessment). Their shape, checks and scoring are in
// shared/riskAssessment.js; HedgeHub does not call a model itself. Postgres only.
import {
  addRiskAssessmentStocks,
  createStockRiskAssessments,
  listMonitoredSymbolCounts,
  listRiskAssessmentStocks,
  listStockRiskAssessments,
  removeRiskAssessmentStock
} from "./db.js";
import { sanitizeRiskInput, riskView, rotationOrder, cleanTickers, FRESH_DAYS, MAX_AGE_DAYS, RISK_PLATFORMS, ROTATION } from "../shared/riskAssessment.js";

// What the AI sent cannot be filed as it is; the message says which field to fix.
export class RiskInputError extends Error {}

const symbolList = (value) =>
  [...new Set(String(value ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 40);

// The stocks to assess and the assessments of the last 14 days, newest first, so the AI can see what it said before
// and what is still counted. With symbols named, those stocks. Without, the next `batch` stocks due for `platform`
// on the admin's list (rotationOrder): the scheduled task works through the list in turn.
// `candidates(symbols)` gives the Polymarket markets on record for those stocks (titles and links, no prices), for
// the optional probability fields.
export function assessmentsForAi({ symbols = null, platform = "other", batch = ROTATION.batch, now = Date.now(), candidates = null } = {}) {
  if (!RISK_PLATFORMS.includes(platform)) throw new RiskInputError(`platform must be one of: ${RISK_PLATFORMS.join(", ")}`);
  let wanted;
  let rotation = null;
  if (symbols) wanted = symbolList(symbols);
  else {
    const stocks = listRiskAssessmentStocks();
    const history = stocks.length ? listStockRiskAssessments({ symbols: stocks.map((s) => s.symbol), days: 60, limit: 1000 }) : [];
    rotation = rotationOrder(stocks, history, { platform, batch, now });
    wanted = rotation.due.map((d) => d.symbol);
  }
  const recent = wanted.length ? listStockRiskAssessments({ symbols: wanted, days: 14, limit: 200 }) : [];
  return {
    rotation,
    symbols: wanted,
    counted: Object.fromEntries(
      wanted.map((symbol) => {
        const view = riskView(recent, { symbol, now });
        return [symbol, { tolerancePoints: view.tolerancePoints, platforms: view.used.map((u) => u.platform), expiresAt: view.used.map((u) => u.expiresAt).sort()[0] ?? null }];
      })
    ),
    rules: `An assessment counts in full for ${FRESH_DAYS} days, at half weight until day ${MAX_AGE_DAYS}, then not at all. Only the newest assessment per platform and stock counts.`,
    polymarket: polymarketFor(candidates, wanted),
    recent: recent.map((a) => ({ id: a.id, recordedAt: a.recordedAt, platform: a.platform, symbol: a.symbol, tailRisk: a.tailRisk, conviction: a.conviction, reason: a.reason, upProbability: a.detail?.upProbability ?? null, events: a.detail?.events ?? [] }))
  };
}

// Polymarket markets on record for the stocks, by ticker. A failure to read them never fails the listing.
function polymarketFor(candidates, symbols) {
  let markets = {};
  try {
    markets = (symbols.length && candidates?.(symbols)) || {};
  } catch {
    markets = {};
  }
  return {
    note: 'Optional. When an event you file is the same question as one of these markets, put that market\'s "market" value in the event\'s market field. Prices are left out on purpose: give your own probability first and do not look the price up.',
    markets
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

// ---- Admin: the list the scheduled task rotates through ---------------------------------------------------------
// Each stock with its newest assessment (any platform), what is counted now, and the platforms' turns, plus the
// tickers users monitor that are not on the list yet (with how many users monitor each), as suggestions.
export function riskListForAdmin({ now = Date.now() } = {}) {
  const stocks = listRiskAssessmentStocks();
  const history = stocks.length ? listStockRiskAssessments({ symbols: stocks.map((s) => s.symbol), days: 60, limit: 2000 }) : [];
  const platforms = [...new Set(history.map((a) => a.platform))];
  const onList = new Set(stocks.map((s) => s.symbol));
  const monitored = listMonitoredSymbolCounts().map((m) => ({ symbol: String(m.symbol).toUpperCase(), users: m.users }));
  const next = Object.fromEntries(platforms.map((p) => [p, rotationOrder(stocks, history, { platform: p, batch: ROTATION.batch, now }).due.map((d) => d.symbol)]));
  return {
    stocks: stocks.map((s) => {
      const own = history.filter((a) => a.symbol === s.symbol);
      const latest = own[0] ?? null;
      const view = riskView(own, { symbol: s.symbol, now });
      return {
        ...s,
        latest: latest && { id: latest.id, recordedAt: latest.recordedAt, platform: latest.platform, tailRisk: latest.tailRisk, conviction: latest.conviction, reason: latest.reason },
        tolerancePoints: view.tolerancePoints,
        countedPlatforms: view.used.map((u) => u.platform)
      };
    }),
    nextByPlatform: next,
    monitored: monitored.map((m) => ({ ...m, onList: onList.has(m.symbol) })),
    rules: { batch: ROTATION.batch, cooldownHours: ROTATION.cooldownHours, freshDays: FRESH_DAYS, maxAgeDays: MAX_AGE_DAYS }
  };
}

// Adds typed tickers, or with fromMonitored every ticker any user monitors that is not on the list yet (most watched
// first). Returns the symbols added.
export function addToRiskList({ symbols, fromMonitored = false, username = null } = {}) {
  let list;
  const existing = new Set(listRiskAssessmentStocks().map((s) => s.symbol));
  try {
    list = fromMonitored ? listMonitoredSymbolCounts().map((m) => String(m.symbol).toUpperCase()) : cleanTickers(symbols);
  } catch (error) {
    throw new RiskInputError(error.message);
  }
  if (!list.length) throw new RiskInputError(fromMonitored ? "No user monitors any ticker yet" : "Type at least one ticker");
  list = list.filter((symbol) => !existing.has(symbol));
  if (!list.length) return [];
  if (existing.size + list.length > ROTATION.listMax) throw new RiskInputError(`The list holds at most ${ROTATION.listMax} stocks`);
  return addRiskAssessmentStocks(list, username).map((row) => row.symbol);
}

export function removeFromRiskList(symbol) {
  let clean;
  try {
    [clean] = cleanTickers(symbol);
  } catch (error) {
    throw new RiskInputError(error.message);
  }
  return removeRiskAssessmentStock(clean);
}
