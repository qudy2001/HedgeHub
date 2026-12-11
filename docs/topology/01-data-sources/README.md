# 1 · Data sources

**English** · [中文](../../zh/topology/01-data-sources/README.md) · [Back to README](../../../README.md) · Next: [AI research](../02-ai-research/README.md)

The left column of the topology. Everything HedgeHub knows about the outside world enters here. Six groups of sources feed the runtime, each over its own labelled arrow on the map.

<img src="../../images/en/topology/section-data-sources.png" alt="Data sources" width="100%">

| Source group | What arrives | Status |
|---|---|---|
| [Market data](#market-data) | Quotes, option chains, price bars, IV history, capital flow | Built |
| [Prediction markets](#prediction-markets) | Polymarket event odds | Built |
| [Strategies and calendars](#strategies-and-calendars) | TradingView strategy finder, economic and earnings calendars | Built |
| [Macro](#macro) | Global M2 money supply | Built for every region. Rest of World is a partial sum of 19 economies: [roadmap](ROADMAP.md) |
| [Social](#social) | X and Reddit discussion | Built, off by default |
| [Manual](#manual-input) | Watchlist, catalysts, evidence review | Built |

## Market data

<img src="../../images/en/topology/source-market.png" alt="Topology card: market data sources" width="640">

- **Sources.** US stocks and options come from the Tiger Brokers open platform. Crypto, FX and indices come from open sources. With nothing configured, Yahoo Finance and Stooq are the default.
- **Tiger bridge.** A Python sidecar on port 8788 using Tiger's official SDK. It reads quotes only and places no trades. It is an optional Compose profile.
- **What arrives.** Bid and ask with sizes, implied volatility, open interest, volume, IV history, OHLC bars from one minute to daily, order-size capital flow, fundamentals and earnings dates.
- **Data quality.** Quotes are time-sensitive. A timestamp within 90 seconds is the best quality tier, and the interface shows when data is older.

In the product, this is what fills the stock technicals and options analytics panels:

<img src="../../images/product/main-technicals-options.png" alt="Stock technicals and options analytics panels" width="100%">

## Prediction markets

<img src="../../images/en/topology/source-polymarket.png" alt="Topology card: Polymarket event odds" width="640">

- Markets come from Polymarket's public Gamma API and are matched to a stock's price thresholds by the resolver.
- Matches are cached for 10 minutes, misses for 2 minutes and scans for 60 seconds.
- They feed the **Polymarket Hedge** and **Probability Mismatch** hedge choices. Calendar rows keep each leg's own expiry.

Matching markets can be sparse, depending on what is live on Polymarket.

## Strategies and calendars

<img src="../../images/en/topology/source-tradingview.png" alt="Topology card: TradingView strategy finder and calendars" width="640">

- Options strategy finder rows (average payoff, maximum loss) feed the TradingView Finder scanner.
- The economic calendar covers all countries and importance levels. The earnings calendar is the fallback when Tiger has no date.
- Calendars refresh every hour and are cached. Chart and ticker widgets embed directly in the pages.

## Macro

<img src="../../images/en/topology/source-macro.png" alt="Topology card: global M2 money supply sources and conversion" width="640">

Global M2 is rebuilt from official sources and converted to US dollars:

| Region | Source | Unit and conversion |
|---|---|---|
| US | FRED `M2SL` | USD billions |
| Euro area | ECB BSI via DBnomics | EUR millions × USD/EUR |
| Japan | Bank of Japan | ¥100M ÷ JPY/USD |
| China | PBoC via NBS | ¥100M ÷ CNY/USD |
| UK | Bank of England `LPMVWYH` (M2 on the euro-area definition) | GBP millions × USD/GBP |
| India | IMF broad money, compiled from Reserve Bank of India returns | INR ÷ INR/USD |
| Other Asia | Hong Kong (HKMA M2), Taiwan (CBC M2), Korea (Bank of Korea M2), Singapore (MAS M2 via SingStat), Thailand, Malaysia and Indonesia (IMF broad money) | Each converted at its own FX, summed over months all seven have reported |
| Rest of World | Canada (Bank of Canada M2 gross) and IMF broad money for Brazil, Australia, Switzerland, Mexico, UAE, Israel, Norway, Egypt, New Zealand, Chile, Colombia, Qatar, Algeria, Morocco, Argentina, Pakistan, Kuwait and Kazakhstan | Priced at the IMF month-end rate; a partial sum, so it understates the true figure |
| FX | FRED daily H.10; ECB for the rupiah; IMF month-end rates for Rest of World | |

Sources are checked hourly and refreshed daily. The UK publishes M4 and India M3 as their headline measures; the series above are the closest official figures to M2. The IMF publishes Indonesia a few months late, so its latest level is held for up to three months and the tile's tooltip says which month it is from; its rupiah rate is the ECB reference rate crossed with the euro-dollar rate, because FRED has none. Korea is read with the Bank of Korea's public sample key unless `BOK_ECOS_API_KEY` is set. Rest of World leaves out economies whose IMF series is missing or more than three months old, such as Russia, Saudi Arabia, Turkey, Sweden, Poland and South Africa; its tile is labelled with how many economies it covers. Members report at different speeds, so each is held for up to three months and the total stops at the latest month at least half have reported. Any tile whose source cannot be reached falls back to a static estimate marked `est.`. See the [roadmap](ROADMAP.md).

## Social

<img src="../../images/en/topology/source-social.png" alt="Topology card: social discussion data" width="640">

Social feeds are built but off by default, because they only run with matching paid API access.

- **X:** one request, at most 100 posts from the last 7 days, cached for 1 hour.
- **Reddit:** at most 100 submissions, no comments.

## Manual input

<img src="../../images/en/topology/source-manual.png" alt="Topology card: human input" width="640">

- Monitored stocks, saved strategies and hedge choices.
- A supplemental catalyst calendar kept by an admin, with a source and a review date. Reviews older than 7 days are flagged.
- Evidence review on the tracker: nothing an AI writes counts until a person verifies it.

The monitored stocks appear as the rail on the left of every interface:

<img src="../../images/product/flex-overview.png" alt="Flex overview with the monitored stock rail" width="100%">
