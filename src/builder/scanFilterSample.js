// Sample records for the Market scan filters in demo mode: made-up stocks whose bars and option rows are run
// through the same functions as a real scan (shared/scanFilters.js), so every number on the demo page is derived
// the way a real one is.
import { scanMetrics } from "../../shared/scanFilters.js";

const DAY = "2026-12-11";
const dayBefore = (n) => new Date(Date.parse(`${DAY}T12:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);

// 40 completed sessions: steady volume with a small wave, then the last 3 at `surge` times it, and the close
// moving `move3` over those 3.
function sampleBars({ price, volume, surge = 1, move3 = 0, band = 0.012 }) {
  const start = price / (1 + move3);
  return Array.from({ length: 40 }, (_, i) => {
    const last = i >= 37;
    const close = last ? start * (1 + (move3 * (i - 36)) / 3) : start * (1 + 0.004 * Math.sin(i));
    return { day: dayBefore(Math.round((39 - i) * 1.45) + 1), close, high: close * (1 + band), low: close * (1 - band), volume: Math.round(volume * (last ? surge : 1 + 0.12 * Math.sin(i * 1.7))) };
  });
}

// Eight stored days of option rows; the last one is `growth` times the level of the seven before it.
const optionDays = (totalOI, pcRatio, growth = 1) => Array.from({ length: 8 }, (_, i) => ({ day: dayBefore((7 - i) * 1.4 + 1), totalOI: Math.round((i === 7 ? totalOI : totalOI / growth) * (1 + 0.01 * Math.sin(i))), pcRatio }));
const chainDays = (now, growth = {}) =>
  Array.from({ length: 8 }, (_, i) => {
    const at = (key) => Math.round((i === 7 ? now[key] : now[key] / (growth[key] ?? 1)) * (1 + 0.01 * Math.cos(i)));
    return { day: dayBefore((7 - i) * 1.4 + 1), otmCall: at("otmCall"), itmCall: at("itmCall"), otmPut: at("otmPut"), itmPut: at("itmPut"), expiries: 18, complete: true };
  });

const SPECS = [
  { symbol: "TEVA", price: 31.42, volume: 9e6, surge: 3.1, move3: 0.004, change: 0.0005, volumeRatio: 9.2, cap: 3.6e10, oi: [1_150_000, 0.42] },
  { symbol: "WCN", price: 178.6, volume: 1.1e6, surge: 2.4, move3: -0.011, change: -0.0061, volumeRatio: 6.4, cap: 4.6e10, oi: [38_000, 0.8] },
  { symbol: "SHOP", price: 162.3, volume: 8e6, surge: 2.7, move3: 0.146, band: 0.03, change: 0.103, volumeRatio: 9.5, cap: 2.1e11, oi: [1_420_000, 0.71, 1.18], chain: [{ otmCall: 610_000, itmCall: 215_000, otmPut: 455_000, itmPut: 92_000 }, { otmCall: 1.42 }] },
  { symbol: "VSAT", price: 22.75, volume: 2.2e6, surge: 2.1, move3: -0.094, band: 0.03, change: -0.051, volumeRatio: 8.8, cap: 2.9e9, oi: [212_000, 1.35, 1.3] },
  { symbol: "NVDA", price: 188.4, volume: 1.9e8, surge: 1.1, move3: 0.021, change: 0.008, volumeRatio: 1.1, cap: 4.6e12, oi: [21_400_000, 0.78], chain: [{ otmCall: 7_900_000, itmCall: 3_650_000, otmPut: 6_400_000, itmPut: 1_150_000 }, {}] },
  { symbol: "TSLA", price: 421.1, volume: 8.8e7, surge: 0.9, move3: -0.034, change: -0.012, volumeRatio: 0.9, cap: 1.4e12, oi: [7_300_000, 0.92], chain: [{ otmCall: 2_450_000, itmCall: 980_000, otmPut: 2_900_000, itmPut: 610_000 }, { otmPut: 1.31 }] },
  { symbol: "PLTR", price: 96.2, volume: 6.2e7, surge: 1.3, move3: 0.052, change: 0.019, volumeRatio: 1.4, cap: 2.2e11, oi: [4_150_000, 0.55, 1.22], chain: [{ otmCall: 1_820_000, itmCall: 860_000, otmPut: 1_240_000, itmPut: 96_000 }, { otmCall: 1.36 }] },
  { symbol: "GME", price: 27.9, volume: 6.5e6, surge: 1.0, move3: 0.006, change: 0.002, volumeRatio: 0.8, cap: 1.2e10, oi: [1_260_000, 0.38], chain: [{ otmCall: 705_000, itmCall: 208_000, otmPut: 262_000, itmPut: 81_000 }, {}] },
  { symbol: "KO", price: 71.3, volume: 1.5e7, surge: 0.8, move3: 0.003, change: 0.002, volumeRatio: 0.44, cap: 3.1e11, oi: [960_000, 0.66] },
  { symbol: "COST", price: 985.2, volume: 2.1e6, surge: 1.2, move3: 0.018, change: 0.012, volumeRatio: 1.1, cap: 4.4e11, oi: [182_000, 1.12] },
  { symbol: "INTC", price: 24.6, volume: 7.4e7, surge: 1.6, move3: -0.041, change: -0.022, volumeRatio: 1.9, cap: 1.1e11, oi: [5_600_000, 0.61], chain: [{ otmCall: 2_750_000, itmCall: 720_000, otmPut: 1_180_000, itmPut: 930_000 }, { itmPut: 1.44 }] },
  { symbol: "NSA", price: 39.8, volume: 9e5, surge: 2.2, move3: 0.012, change: 0.004, volumeRatio: 3.9, cap: 3.1e9 },
  { symbol: "IEUR", price: 68.4, volume: 1.4e6, surge: 2.6, move3: 0.006, change: 0.0014, volumeRatio: 5.7, cap: 5e9, etf: true, oi: [9_500, 1.9] },
  { symbol: "SPY", price: 681.2, volume: 6.1e7, surge: 1.0, move3: -0.009, change: -0.012, volumeRatio: 1.2, cap: 6.4e11, etf: true, oi: [19_800_000, 1.84], chain: [{ otmCall: 3_300_000, itmCall: 3_650_000, otmPut: 10_900_000, itmPut: 1_900_000 }, {}] },
];

export function sampleFilterUniverse() {
  return SPECS.map((s) =>
    scanMetrics({
      row: { symbol: s.symbol, etf: !!s.etf, price: s.price, change: s.change, volumeRatio: s.volumeRatio, amount: s.volume * s.price * 0.6, marketCap: s.cap, largeFlow: s.volume * s.price * 0.6 * (s.change > 0 ? 0.04 : -0.02), score: Math.round(Math.min(100, 12 * s.volumeRatio + 300 * Math.abs(s.change))) },
      bars: sampleBars(s),
      options: s.oi ? optionDays(...s.oi) : null,
      chains: s.chain ? chainDays(...s.chain) : null,
      asOfDay: DAY,
    }),
  );
}
export const SAMPLE_FILTER_RUN = { id: 0, day: DAY, slot: 14, final: false, finishedAt: Date.parse("2026-12-11T19:01:45Z"), rows: 2348 };
