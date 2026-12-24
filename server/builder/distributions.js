import {
  tigerEnabled,
  tigerRequest,
  normalizeTigerContract,
} from "../providers/tiger.js";
import { fetchOptionChain } from "../providers/yahooFinance.js";
import { addDays, dateOnly } from "../../shared/builderEngine.js";
export function createDistributionLoader({
  enabled = tigerEnabled,
  readTiger = tigerRequest,
  readChain = fetchOptionChain,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const cache = new Map();
  // `maxAgeMs`: how old a result may be and still be reused. A load still under way is always shared.
  return async function load(symbol, days = 365, { maxAgeMs = 600000 } = {}) {
    const chainTtl = Math.min(600000, maxAgeMs);
    const key = `${enabled()}:${symbol}:${days}`,
      old = cache.get(key);
    if (old && (!old.settled || Date.now() - old.at < Math.min(old.ttl, maxAgeMs))) return old.promise;
    const promise = (async () => {
      const from = dateOnly(Date.now()),
        to = addDays(from, days),
        contracts = [],
        warnings = [];
      let source,
        complete = true;
      if (enabled()) {
        source = "Tiger";
        const response = await readTiger(
          "/options/expirations",
          { symbol },
          6 * 3600000,
        );
        const expiries = [
          ...new Set(
            (response.data ?? [])
              .map((e) => e.date)
              .filter((d) => d >= from && d <= to),
          ),
        ].sort();
        // Distribution needs every strike and expiry, not the scanner's near-spot/depth subset.
        for (const expiry of expiries) {
          try {
            let r;
            try {
              r = await readTiger("/options/chain", { symbol, expiry }, chainTtl);
            } catch (error) {
              if (!/rate limit|frequency|too many|429/i.test(error.message))
                throw error;
              // The bridge shares its rolling quota with the rest of HedgeHub.
              // Retry this expiry after the quota window instead of dropping far dates.
              await wait(61000);
              r = await readTiger("/options/chain", { symbol, expiry }, chainTtl);
            }
            if (!(r.data ?? []).length) {
              complete = false;
              warnings.push(`${expiry}: Tiger returned no contracts`);
              continue;
            }
            contracts.push(
              ...(r.data ?? []).map((c) =>
                normalizeTigerContract(c, {
                  symbol,
                  expiry,
                  currentSpot: 0,
                  fetchedAt: r.fetchedAt,
                }),
              ),
            );
          } catch (e) {
            complete = false;
            warnings.push(`${expiry}: ${e.message}`);
          }
        }
      } else {
        source = "Yahoo";
        const results = await Promise.allSettled(
          ["call", "put"].map((optionType) =>
            readChain({
              symbol,
              expirationFrom: from,
              expirationTo: to,
              optionType,
              limit: 0,
            }),
          ),
        );
        for (const r of results) {
          if (r.status === "rejected") {
            complete = false;
            warnings.push(r.reason.message);
            continue;
          }
          const data = r.value;
          if (data.source === "modeled") {
            complete = false;
            warnings.push(
              data.warning ||
                "Option provider unavailable. No synthetic OI or volume used.",
            );
            continue;
          }
          contracts.push(
            ...(data.contracts ?? []).filter((c) => c.source !== "modeled"),
          );
          if (data.truncated) {
            complete = false;
            warnings.push("Provider response was truncated.");
          }
          if (data.warning) warnings.push(data.warning);
        }
      }
      return {
        symbol,
        contracts,
        source,
        asOf: new Date().toISOString(),
        from,
        to,
        complete,
        warnings,
      };
    })();
    const entry = { at: Date.now(), promise, settled: false, ttl: 600000 };
    cache.set(key, entry);
    if (cache.size > 30) cache.delete(cache.keys().next().value);
    try {
      const data = await promise;
      // A partial chain is soon tried again; the expiries that did load come from the request cache.
      if (!data.complete) entry.ttl = 60000;
      return data;
    } catch (e) {
      if (cache.get(key) === entry) cache.delete(key);
      throw e;
    } finally {
      entry.settled = true;
    }
  };
}
