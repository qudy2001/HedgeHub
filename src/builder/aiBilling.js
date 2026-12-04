// AI provider billing rows for the sidebar, from /api/builder/agents/billing (TradingAgents' billing summary).
const money = (amount, currency, locale) => {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
};

// status: "active" | "expired" (prepaid credit used up) | "error" (the provider lookup failed)
export function describeAiBilling(providers, locale) {
  return (Array.isArray(providers) ? providers : [])
    .filter((p) => p && p.provider)
    .map((p) => {
      const base = { name: p.provider, label: p.label || p.provider, currency: p.currency ?? null };
      if (p.status !== "ok" || !Number.isFinite(p.amount))
        return { ...base, status: "error", text: p.kind === "credit" ? "Could not read credit" : "Could not read spend" };
      const amount = money(p.amount, p.currency || "USD", locale);
      return p.kind === "credit"
        ? { ...base, status: p.amount > 0 ? "active" : "expired", text: `${amount} credit left` }
        : { ...base, status: "active", text: `${amount} spent this month` };
    });
}
