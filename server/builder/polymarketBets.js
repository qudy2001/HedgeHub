// Polymarket bets for one stock, for the Polymarket panel and page in Main (shared/polymarketBets.js draws them).
//
// Which events count as "about this stock":
//   1. every open event Polymarket files under the ticker's own tag (nvda, tsla, ...);
//   2. events filed under the company's name (nvidia, tesla, ...) that name the company or the ticker in their own
//      words. The company's name is read from the titles of the events found in step 1.
// An answer is kept for a minute, and the last good answer is served, marked stale, when Polymarket cannot be
// reached. Nothing is stored here; each Builder scan saves the answer of its moment with the scan (service.js).
import { fetchPolymarketEventsByTag } from "../providers/polymarket.js";
import { fetchQuotes } from "../providers/marketData.js";
import { betCards, betCounts, cleanBetSymbol, companyName, mentions, priceOutlook, tickerTag } from "../../shared/polymarketBets.js";

export const POLYMARKET_BETS_PATH = "/api/builder/polymarket/bets";
const TTL_MS = 60_000;

async function liveSpot(symbol) {
  const quotes = await fetchQuotes([{ symbol, sourceSymbol: `${symbol.toLowerCase()}.us`, provider: "stooq" }]);
  const price = Number(quotes?.find((quote) => quote.symbol === symbol)?.regularMarketPrice ?? quotes?.[0]?.regularMarketPrice);
  return price > 0 ? price : null;
}

export function createPolymarketBetsLoader({ fetchEvents = fetchPolymarketEventsByTag, spotFn = liveSpot, ttlMs = TTL_MS, now = () => Date.now() } = {}) {
  const cached = new Map(),
    pending = new Map();

  async function build(symbol) {
    const notes = [];
    const tag = tickerTag(symbol);
    const [tagged, spot] = await Promise.all([
      fetchEvents(tag),
      spotFn(symbol).catch((error) => {
        notes.push(`No current ${symbol} price (${error.message}); odds are shown without it.`);
        return null;
      }),
    ]);
    const name = companyName(tagged.map((event) => event.title), symbol);
    const nameTag = tickerTag(name);
    let named = [];
    if (nameTag && nameTag !== tag) {
      try {
        named = (await fetchEvents(nameTag)).filter((event) => mentions(event, { symbol, company: name }));
      } catch (error) {
        notes.push(`Events filed under "${name}" could not be loaded (${error.message}); showing the ${symbol} ones.`);
      }
    }
    const at = now();
    const events = betCards([...tagged, ...named], { now: at });
    if (!events.length) notes.push(`Polymarket has no open bets filed under ${symbol} right now.`);
    return {
      symbol,
      company: name ? { name, tag: nameTag } : null,
      asOf: new Date(at).toISOString(),
      spot,
      events,
      counts: betCounts(events),
      outlook: priceOutlook(events, { spot }),
      notes,
    };
  }

  return async function loadPolymarketBets(rawSymbol, { force = false } = {}) {
    const symbol = cleanBetSymbol(rawSymbol);
    if (!symbol) throw Object.assign(new Error("Enter a valid ticker symbol."), { status: 400 });
    const hit = cached.get(symbol);
    if (!force && hit && now() - hit.at < ttlMs) return hit.data;
    if (!pending.has(symbol))
      pending.set(
        symbol,
        (async () => {
          try {
            const data = await build(symbol);
            cached.set(symbol, { at: now(), data });
            return data;
          } catch (error) {
            // Polymarket being down must not blank a page that had an answer a moment ago.
            if (hit) return { ...hit.data, stale: true, notes: [...hit.data.notes, `Polymarket could not be reached (${error.message}); showing the answer from ${hit.data.asOf}.`] };
            throw Object.assign(new Error(`Polymarket could not be reached: ${error.message}`), { status: 502 });
          } finally {
            pending.delete(symbol);
          }
        })(),
      );
    return pending.get(symbol);
  };
}

export function registerPolymarketBetsRoutes(app, { load = createPolymarketBetsLoader() } = {}) {
  app.get(POLYMARKET_BETS_PATH, async (req, res) => {
    try {
      res.json(await load(req.query.symbol, { force: req.query.refresh === "1" }));
    } catch (error) {
      res.status(error.status ?? 500).json({ error: error.message });
    }
  });
  return { load };
}
