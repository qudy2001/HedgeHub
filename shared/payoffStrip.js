import { optionPrice } from "./optionMath.js";

// P&L of one paper order across a range of prices of its stock, at the first expiry of its open option legs
// (or today, for stock only). Options that expire later are valued by Black-Scholes at that date. Used to draw
// a colour bar: lower prices on the left, higher on the right, with today's price marked.
const isOpen = (l) => String(l?.status ?? "open").toLowerCase() !== "closed";
const day = (v) => (v ? String(v).slice(0, 10) : "");
const years = (from, to) => Math.max((Date.parse(to) - Date.parse(from)) / (365 * 86400000), 0);

export function payoffStrip(order, spot, { asOf = new Date().toISOString().slice(0, 10), points = 61, iv } = {}) {
  if (!(spot > 0)) return null;
  const open = (order?.legs ?? []).filter(isOpen);
  const binaryLegs = open.filter((l) => l.kind === "binary").length;
  const legs = open.filter(
    (l) => (l.kind === "stock" || (l.kind === "option" && day(l.expiry) >= asOf)) && Number(l.quantity) > 0,
  );
  if (!legs.length) return null;
  const options = legs.filter((l) => l.kind === "option");
  const horizon = options.length ? options.map((l) => day(l.expiry)).sort()[0] : null;
  const fallbackIv = Number(iv ?? order?.marketContext?.impliedVolatility) || 0.3;

  const pnlAt = (price) =>
    legs.reduce((total, l) => {
      const dir = l.action === "SHORT" ? -1 : 1,
        qty = Number(l.quantity),
        entry = Number(l.entryPrice) || 0;
      if (l.kind === "stock") return total + dir * (price - entry) * qty;
      const type = String(l.optionType).toLowerCase() === "put" ? "put" : "call",
        strike = Number(l.strike),
        mult = Number(l.contractMultiplier) > 0 ? Number(l.contractMultiplier) : 100,
        t = years(horizon, day(l.expiry));
      const value =
        t > 0
          ? optionPrice({ type, spot: price, strike, timeYears: t, volatility: Number(l.impliedVolatility) || fallbackIv })
          : Math.max(type === "call" ? price - strike : strike - price, 0);
      return total + dir * (value - entry) * qty * mult;
    }, 0);

  const strikes = options.map((l) => Number(l.strike)).filter((k) => k > 0);
  const lo = Math.max(Math.min(spot * 0.8, ...strikes.map((k) => k * 0.95)), 0.01),
    hi = Math.max(spot * 1.2, ...strikes.map((k) => k * 1.05));
  const curve = Array.from({ length: points }, (_, i) => {
    const price = lo + ((hi - lo) * i) / (points - 1);
    return { price, pnl: pnlAt(price) };
  });
  const breakevens = [];
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1],
      b = curve[i];
    if ((a.pnl < 0 && b.pnl >= 0) || (a.pnl > 0 && b.pnl <= 0)) {
      // Bisect: a strike between two samples puts a kink in the line, so straight interpolation can miss.
      let x0 = a.price,
        x1 = b.price;
      for (let k = 0; k < 40; k++) {
        const mid = (x0 + x1) / 2;
        if (Math.sign(pnlAt(mid)) === Math.sign(a.pnl)) x0 = mid;
        else x1 = mid;
      }
      breakevens.push((x0 + x1) / 2);
    }
  }
  return {
    lo,
    hi,
    spot,
    horizon,
    curve,
    pnlAtSpot: pnlAt(spot),
    maxAbs: Math.max(...curve.map((p) => Math.abs(p.pnl)), 1e-9),
    breakevens,
    binaryLegs,
  };
}

// Colour for a P&L on the payoff heatmap's palette (getScenarioHeatmapCellStyle in src/theme.js), blended between
// its steps so the bar reads as a smooth gradient: losses run yellow, orange, red and gains pale green to green as
// the amount grows against the largest move on the bar, as in the heatmap.
const LOSS_STOPS = [
  [0, "#facc15"],
  [0.3, "#fb923c"],
  [0.55, "#ef4444"],
  [1, "#dc2626"],
];
// The heatmap's palest near-zero green reads as white on a thin bar, so gains start at its light green instead.
const gainStops = () => [
  [0, "#86efac"],
  [0.55, "#22c55e"],
  [1, "#16a34a"],
];
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
function blend(stops, t) {
  const j = Math.max(stops.findIndex(([at]) => at >= t), 1),
    [a0, c0] = stops[j - 1],
    [a1, c1] = stops[j],
    k = a1 > a0 ? (t - a0) / (a1 - a0) : 1,
    [x, y] = [hex(c0), hex(c1)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(", ")})`;
}

export function pnlColor(pnl, maxAbs, theme = "dark") {
  const t = Math.min(Math.abs(pnl) / (maxAbs || 1), 1);
  return blend(pnl >= 0 ? gainStops(theme) : LOSS_STOPS, t);
}
