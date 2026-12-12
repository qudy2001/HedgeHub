import { tigerRequest } from "../providers/tiger.js";
import { createCapitalFlowStore } from "./capitalFlowStore.js";
import {
  flowProfile,
  normalizeFlowHistory,
  orderSizeSession,
} from "../../shared/capitalFlowProfile.js";

export const CAPITAL_FLOW_SOURCE =
  "Tiger capital flow · dollars, classified by Tiger as bought or sold";

export function createCapitalFlow({
  store = createCapitalFlowStore(),
  read = tigerRequest,
  now = Date.now,
} = {}) {
  return {
    // Reads Tiger's flow for one stock and keeps the latest session's order-size split.
    async load(symbol) {
      const { data } = await read("/flow", { symbol }, 15 * 60_000),
        history = normalizeFlowHistory(data?.history),
        session = orderSizeSession(data?.distribution, history, now());
      if (!history.length && !session)
        throw new Error("Tiger returned no capital flow for this stock");
      if (session?.day) store.put(symbol, session, now());
      return { history, session };
    },
    profile(settings, closes, { history, session }) {
      return {
        ...flowProfile({
          buckets: settings.buckets,
          closes,
          history,
          session,
          saved: store.range(settings.symbol, settings.from, settings.to),
          from: settings.from,
          to: settings.to,
        }),
        source: CAPITAL_FLOW_SOURCE,
      };
    },
    // The order-size sessions kept for a stock between two dates (YYYY-MM-DD), oldest first.
    sessions(symbol, from, to) {
      return store.range(symbol, from, to);
    },
    close() {
      store.close();
    },
  };
}
