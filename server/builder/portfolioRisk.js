import { computeOrderNetDeltaShares } from "../paperTrading.js";
import { BENCHMARK_SYMBOL, covarianceMatrix, portfolioRisk } from "../../shared/quantStats.js";

const symbolOf = (value) =>
  String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9.\-]/g, "");
const isOpen = (x) => String(x?.status ?? "open").trim().toLowerCase() !== "closed";

// Open paper orders as holdings: each order's open stock and option legs converted to shares of the traded
// symbol (option legs by Black-Scholes delta at the latest close and the order's IV). Polymarket legs have no
// share equivalent here and are only counted.
export function paperHoldings(records = [], spotOf = () => null, asOfDate = new Date().toISOString().slice(0, 10)) {
  const holdings = [];
  for (const record of records) {
    const order = record?.position ?? record;
    if (!order || !isOpen(order)) continue;
    const openLegs = (order.legs ?? []).filter(isOpen);
    if (!openLegs.length) continue;
    // An option past its expiry date has settled: it adds no exposure, but the order should be closed.
    const expired = openLegs.filter((l) => l.kind === "option" && l.expiry && String(l.expiry).slice(0, 10) < asOfDate);
    const legs = openLegs.filter((l) => !expired.includes(l));
    const context = order.marketContext ?? {};
    const symbol = symbolOf(
      context.proxySymbol || legs.find((l) => l.rootSymbol)?.rootSymbol || context.underlyingSymbol,
    );
    const binaryLegs = legs.filter((l) => l.kind === "binary").length;
    const spot = spotOf(symbol) ?? (Number(context.currentProxySpot) > 0 ? Number(context.currentProxySpot) : null);
    const delta =
      symbol && spot > 0
        ? computeOrderNetDeltaShares({
            legs,
            currentSpot: spot,
            impliedVolatility: context.impliedVolatility,
            riskFreeRate: Number(context.riskFreeRate) || 0.0425,
            asOfDate,
          })
        : null;
    holdings.push({
      orderId: Number(record.id ?? order.id) || null,
      label: String(order.combinationLabel || record.combinationLabel || order.strategyName || record.strategyName || "Paper order"),
      symbol,
      spot,
      deltaShares: delta?.netDeltaShares ?? null,
      dollars: delta && spot > 0 ? delta.netDeltaShares * spot : null,
      stockLegs: legs.filter((l) => l.kind === "stock").length,
      optionLegs: legs.filter((l) => l.kind === "option").length,
      binaryLegs,
      expiredLegs: expired.length,
    });
  }
  return holdings;
}

// Portfolio risk of the open paper orders, with the covariance matrix over the held symbols, the benchmark and
// any extra symbols the page wants to test trades on (the Builder's scan symbols).
export async function buildPortfolioRisk({ orders, extraSymbols = [], loadDailyBars, asOf = new Date() }) {
  const open = (orders ?? []).filter((r) => isOpen(r?.position ?? r));
  const firstPass = paperHoldings(open, () => null);
  const symbols = [
    ...new Set([BENCHMARK_SYMBOL, ...firstPass.map((h) => h.symbol), ...extraSymbols.map(symbolOf)].filter(Boolean)),
  ].slice(0, 40);
  const bars = {},
    warnings = [];
  await Promise.all(
    symbols.map(async (s) => {
      try {
        bars[s] = (await loadDailyBars(s)).bars;
      } catch (e) {
        warnings.push(`${s}: ${e.message}`);
      }
    }),
  );
  const spotOf = (s) => bars[s]?.at(-1)?.close ?? null;
  const holdings = paperHoldings(open, spotOf, asOf.toISOString().slice(0, 10));
  const exposures = {};
  for (const h of holdings) if (Number.isFinite(h.dollars)) exposures[h.symbol] = (exposures[h.symbol] ?? 0) + h.dollars;
  const matrix = covarianceMatrix(bars);
  return {
    asOf: asOf.toISOString(),
    holdings,
    exposures,
    spots: Object.fromEntries(Object.keys(bars).map((s) => [s, spotOf(s)])),
    matrix,
    risk: portfolioRisk(exposures, matrix),
    binaryLegs: holdings.reduce((t, h) => t + h.binaryLegs, 0),
    expiredLegs: holdings.reduce((t, h) => t + h.expiredLegs, 0),
    warnings,
  };
}
