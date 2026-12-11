import { fetchStockDailyOhlcHistory } from "../stockOhlcHistory.js";
import { BENCHMARK_SYMBOL } from "../../shared/quantStats.js";

// Daily closes of the market benchmark (SPY) for the beta / specific-return split. Every stock page needs the
// same series, so it is fetched once and kept for a few hours; concurrent requests share one fetch, and a
// failed fetch is not kept.
export function createBenchmarkLoader({
  fetchHistory = fetchStockDailyOhlcHistory,
  ttlMs = 6 * 60 * 60 * 1000,
  now = () => Date.now(),
} = {}) {
  let cached = null,
    pending = null;
  return async function loadBenchmark() {
    if (cached && now() - cached.at < ttlMs) return cached.data;
    pending ??= (async () => {
      try {
        const history = await fetchHistory({ symbol: BENCHMARK_SYMBOL, lookbackPoints: 1500 });
        const bars = (history?.points ?? [])
          .filter((b) => b?.date && b.close > 0)
          .map((b) => ({ date: String(b.date).slice(0, 10), close: b.close }));
        if (bars.length < 2) throw new Error(`No ${BENCHMARK_SYMBOL} daily bars available`);
        const data = {
          symbol: BENCHMARK_SYMBOL,
          bars,
          source: history?.source ?? null,
          asOf: new Date(now()).toISOString(),
        };
        cached = { at: now(), data };
        return data;
      } finally {
        pending = null;
      }
    })();
    return pending;
  };
}
