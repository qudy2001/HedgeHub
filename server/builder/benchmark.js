import { fetchStockDailyOhlcHistory } from "../stockOhlcHistory.js";
import { BENCHMARK_SYMBOL } from "../../shared/quantStats.js";

// Daily closes per symbol for the quant measures (beta split, covariance). Each symbol is fetched once and kept
// for a few hours; concurrent requests share one fetch, and a failed fetch is not kept. `saved` ({ get, put }) keeps
// them across restarts. A caller can ask for closes younger than usual with `maxAgeMs` (the hourly round does, so a
// page never meets an expired copy).
export function createDailyBarsLoader({
  fetchHistory = fetchStockDailyOhlcHistory,
  ttlMs = 6 * 60 * 60 * 1000,
  now = () => Date.now(),
  saved = null,
} = {}) {
  const cached = new Map(),
    pending = new Map();
  return async function loadDailyBars(symbol, { maxAgeMs = ttlMs } = {}) {
    if (!cached.has(symbol)) {
      const kept = saved?.get(symbol);
      if (kept) cached.set(symbol, { at: kept.at, data: kept.data });
    }
    const hit = cached.get(symbol);
    if (hit && now() - hit.at < Math.min(ttlMs, maxAgeMs)) return hit.data;
    if (!pending.has(symbol))
      pending.set(
        symbol,
        (async () => {
          try {
            const history = await fetchHistory({ symbol, lookbackPoints: 1500 });
            const bars = (history?.points ?? [])
              .filter((b) => b?.date && b.close > 0)
              .map((b) => ({ date: String(b.date).slice(0, 10), close: b.close }));
            if (bars.length < 2) throw new Error(`No ${symbol} daily bars available`);
            const data = { symbol, bars, source: history?.source ?? null, asOf: new Date(now()).toISOString() };
            cached.set(symbol, { at: now(), data });
            saved?.put(symbol, data);
            return data;
          } finally {
            pending.delete(symbol);
          }
        })(),
      );
    return pending.get(symbol);
  };
}

// Daily closes of the market benchmark (SPY) for the beta / specific-return split.
export function createBenchmarkLoader(options = {}) {
  const load = options.loadDailyBars ?? createDailyBarsLoader(options);
  return () => load(BENCHMARK_SYMBOL);
}
