// Turns a Builder scan row into a paper trading order (the payload POST /api/paper-orders takes), so a trade
// chosen in the Builder becomes a holding that the portfolio risk measures (quant engine item 3) count.
const TODAY = () => new Date().toISOString().slice(0, 10);

export function paperOrderFromRow(row, { today = TODAY() } = {}) {
  if (!row?.symbol || !(row.spot > 0)) throw new Error("This row has no symbol or price to trade.");
  const symbol = String(row.symbol).toUpperCase(),
    legs = [];
  if (Number(row.shares)) {
    legs.push({
      kind: "stock",
      label: `${symbol} shares`,
      action: row.shares > 0 ? "LONG" : "SHORT",
      quantity: Math.abs(Math.round(row.shares)),
      entryPrice: row.spot,
      rootSymbol: symbol,
      quoteSource: "Builder",
    });
  }
  for (const l of row.legs ?? []) {
    if (!(l.strike > 0) || !Number(l.quantity)) continue;
    const expiry = String(l.expiry ?? row.expiry ?? "").slice(0, 10);
    legs.push({
      kind: "option",
      label: `${l.quantity > 0 ? "Long" : "Short"} ${symbol} ${l.strike} ${l.type}`,
      action: l.quantity > 0 ? "LONG" : "SHORT",
      quantity: Math.abs(Math.round(l.quantity)),
      entryPrice: Math.max(Number(l.price) || 0, 0),
      contractMultiplier: 100,
      optionType: l.type === "put" ? "put" : "call",
      expiry,
      strike: l.strike,
      contractSymbol: l.contract && !String(l.contract).startsWith("MODEL:") ? l.contract : "",
      rootSymbol: symbol,
      bid: l.bid ?? null,
      ask: l.ask ?? null,
      volume: l.volume ?? null,
      openInterest: l.oi ?? null,
      impliedVolatility: l.iv > 0 ? l.iv : row.iv ?? undefined,
      quoteSource: row.modeled ? "Builder model" : "Builder",
    });
  }
  if (row.binary?.quantity > 0) {
    legs.push({
      kind: "binary",
      label: `PM ${row.binary.outcome ?? "YES"}`,
      action: "LONG",
      outcome: row.binary.outcome === "NO" ? "NO" : "YES",
      quantity: Math.round(row.binary.quantity),
      entryPrice: row.binary.entryPrice ?? 0,
      quoteSource: "Polymarket",
    });
  }
  if (!legs.length) throw new Error("This row has no legs to trade.");
  const expiries = legs.map((l) => l.expiry).filter(Boolean).sort();
  return {
    strategyId: "builder",
    strategyName: `Builder · ${row.name ?? row.template ?? "Trade"}`,
    strategySource: "Builder",
    combinationId: `builder-${symbol}-${Date.now()}`,
    combinationLabel: `${symbol} · ${row.name ?? row.template ?? "Trade"}${expiries.length ? ` · ${expiries[0]}` : ""}`,
    assetLabel: symbol,
    strategyType: row.template ?? "",
    maxProfit: Number.isFinite(row.maxProfit) ? row.maxProfit : null,
    maxLoss: Number.isFinite(row.maxLoss) ? row.maxLoss : null,
    maxProfitUnbounded: row.maxProfit == null,
    maxLossUnbounded: row.maxLoss == null,
    purchaseDate: today,
    strategyCloseDate: expiries.at(-1) ?? "",
    polymarketResolutionDate: row.binary?.resolution ? String(row.binary.resolution).slice(0, 10) : "",
    marketReferenceYesPrice: row.binary?.yesNow ?? 0.5,
    marketContext: {
      proxySymbol: symbol,
      underlyingSymbol: symbol,
      currentProxySpot: row.spot,
      currentUnderlyingSpot: row.spot,
      conversionRatio: 1,
      targetUnderlyingValue: row.binary?.target ?? 0,
      polymarketDirection: row.binary?.direction === "down" ? "down" : "up",
      impliedVolatility: row.iv > 0 ? row.iv : row.hv > 0 ? row.hv : 0.24,
      riskFreeRate: 0.0425,
    },
    legs,
  };
}
