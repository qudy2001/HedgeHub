# 4 · Logic

**English** · [中文](../../zh/topology/04-logic/README.md) · [Back to README](../../../README.md) · Previous: [Runtime and storage](../03-runtime-storage/README.md) · Next: [Outputs](../05-outputs/README.md)

The third column of the topology: how raw data becomes ranked hedge candidates. Seven cards, each one a method, and the filters of the Market scan page, which are not on the map yet.

<img src="../../images/en/topology/section-logic.png" alt="Logic" width="100%">

| Card | Used by | Status |
|---|---|---|
| [Builder scan and score](#builder-scan-and-score) | Main, Flex | Built |
| [Covered income score](#covered-income-score) | Legacy scanner | Built |
| [Scanner intelligence layer](#scanner-intelligence-layer) | All scanners | Built |
| [IV rank and implied volatility](#iv-rank-and-implied-volatility) | Everywhere | Built |
| [Hedge choices](#hedge-choices) | Main, Flex | Six built, two planned: [roadmap](ROADMAP.md) |
| [Distributions](#distributions) | Main, Flex | Built |
| [Pricing maths](#pricing-maths) | Everywhere | Built, with stated limits |
| [Market scan filters](#market-scan-filters) | Main → Market scan | Built. The Tiger option fields have not been checked against live data yet |

## Builder scan and score

<img src="../../images/en/topology/logic-builder.png" alt="Topology card: Builder scan and score formula" width="780">

```
Hourly auto-scan or manual queue → Live chain: buy at ask, sell at bid → Build 7 templates → Score → Snapshot
```

The score is the sum of four parts, 0 to 100:

```
N = spot × lots × 100        worst = lowest payoff at −10%, −20%, −30%

protection = 35 × clamp(1 + worst ÷ 0.30N)
cost       = 25 × clamp(1 − (net debit + fees) ÷ 0.05N)
upside     = 20 × clamp(payoff at +10% ÷ 0.10N)
liquidity  = 20 × clamp(1 − widest spread % ÷ 20%)

+ support/resistance fit of short legs   −10 to +8 (ATR14 cushion)
+ tracked catalysts                      ±5 each, total capped at ±15
```

- **Templates:** collar, protective put, covered call, cash-secured put, put credit spread, put debit spread, stock only.
- **No silent fallback.** No genuine bid/ask and IV means no candidate.
- **Honest about gaps.** Missing liquidity shows as a 20-point score range and is left out of exact ranking.

The score is a heuristic for ranking, not a probability of profit.

<img src="../../images/product/main-results.png" alt="Scanned option results table with strategy, legs and score" width="100%">

More: [scoring-system.md](../../scoring-system.md), [strategy-studio.md](../../strategy-studio.md).

## Covered income score

<img src="../../images/en/topology/logic-covered-income.png" alt="Topology card: covered income score weights" width="780">

```
score = 0.25 × annualised yield
      + 0.20 × support and resistance
      + 0.20 × expected-move safety
      + 0.15 × IV richness
      + 0.10 × liquidity
      + 0.10 × valuation
      − penalties                    clamped 0 to 100
```

Used by the Covered Income scanner in the Legacy interface.

## Scanner intelligence layer

<img src="../../images/en/topology/logic-scanner-intelligence.png" alt="Topology card: scanner intelligence pipeline" width="780">

Common to all scanners:

```
Normalise config → Discover and price → Enrich → Persist run and rank history → Lean grid → Detail drawer
```

- **Volatility:** `iv30`, `ivRank52w`, `hv20/60/252`, `ivHvSpread`, `termStructureSlope`, `putCallSkew`.
- **Ranking:** expected value per buying power, liquidity, regime fit, portfolio overlap, explicit risk flags.
- **Regime banner:** High IV or Low IV, Backwardation or Contango, Trend or Mean Reversion.

More: [scanner-architecture.md](../../scanner-architecture.md), [volatility-regime.md](../../volatility-regime.md).

## IV rank and implied volatility

<img src="../../images/en/topology/logic-iv.png" alt="Topology card: implied volatility, IV rank, IV percentile and expected move formulas" width="780">

- **Implied volatility** is the σ that makes the model price equal the market price. HedgeHub solves it by bisection between 1% and 500%, and returns nothing when the price breaks no-arbitrage bounds.
- **IV rank** places today's 30-day IV inside its 52-week range. 0 is the cheapest options have been all year, 100 the dearest. Example: IV 45%, year low 30%, year high 70% gives a rank of 37.5.
- **IV percentile** counts days instead. One spike stretches the range and holds rank low for months; percentile is not distorted that way, so both are shown.
- **IV minus HV** compares what options charge with how the stock has actually moved. A positive gap means premium is rich.
- **Expected move** is the one-standard-deviation price range the options imply by expiry.

**How it is used.** A high rank favours selling premium: IV richness is 15% of the Covered Income score and sets regime fit in TradingView Finder. A low rank makes protective puts and collars cheaper to buy.

**Where it comes from.** Tiger's 30-day IV history, refreshed in the background into `tiger_iv_history` and `iv_rank_daily`. A flat range gives 50. With no IV history, rank falls back to a rough proxy built from HV20, HV60 and HV252.

## Hedge choices

<img src="../../images/en/topology/logic-hedge-choices.png" alt="Topology card: hedge choices list" width="780">

| Choice | What it does | Status |
|---|---|---|
| Vanilla | Standard listed calls and puts. Adds rows to the results table | Built |
| Polymarket Hedge | Threshold hedge: binary market plus options | Built |
| Probability Mismatch | Execution-ranked edges between option-implied and market odds | Built |
| Volume Crash | Volatility crush into earnings | Built |
| Delta Hedge | Straddle liquidity and gamma | Built |
| Cash-Covered Put | Covered income scanner. Adds rows to the results table | Built |
| Macro Breakout | | Planned, shown disabled |
| Calendar Spread | | Planned, shown disabled |

<img src="../../images/product/main-payoff-hedges.png" alt="Polymarket Hedge payoff heatmap, hedge choices panel with Macro Breakout and Calendar Spread marked Planned, and scanned results, on live data" width="100%">

**The percentage in each cell** is the chance that the stock price touches that row's price at some point between today and that column's date.

- The row at today's price always reads 100%, because the price is already there.
- The further a row is from today's price, the smaller the number.
- Reading a row left to right, the number only goes up: more days give the price more time to get there.

Example: the cell showing `US$1,427 35%` under 23 Dec means that if the stock is at US$690.35 on 23 Dec, the modelled profit is US$1,427, and there is about a 35% chance the price touches US$690.35 by then. The percentages come from simulated price paths based on implied volatility, so they are estimates.

The two planned choices are described in the [roadmap](ROADMAP.md).

## Distributions

<img src="../../images/en/topology/logic-distributions.png" alt="Topology card: open interest, volume and capital flow rules" width="780">

A contract is marked as unusual volume when all three hold:

```
volume ≥ 500 contracts
volume ≥ 1.25 × open interest
volume × last price × multiplier ≥ $100K
```

- **Size, never direction.** The chain reports totals, so bought and sold cannot be told apart.
- **Stock volume layer** puts each bar's whole volume in the strike range that holds its close.
- **Capital flow lanes** split net flow by order size under the Volume panel.

<img src="../../images/product/main-distributions.png" alt="Open interest and volume distribution panels with the stock volume layer and capital flow lanes, on live data" width="100%">

**Left: open interest distribution.** Each bar is one strike range.

| Colour | Meaning |
|---|---|
| 🟩 Green, above the zero line | Call open interest |
| 🟥 Red, below the zero line | Put open interest |
| 🟪 Purple dots and segments | Unusual volume: far more trading than normal in that contract, usually a sign of institutions or whales. |

**Right: volume distribution.** The same strike ranges, showing the session's traded volume.

| Colour | Meaning |
|---|---|
| 🟩 Green, above the zero line | Call volume |
| 🟥 Red, below the zero line | Put volume |
| 🟪 Purple dots and segments | Unusual volume, as on the left |
| Pale violet bars (right-hand scale) | Stock volume: how many shares changed hands around that price |
| 🟦 Blue, in the two lanes underneath | Net capital inflow |
| 🟧 Orange, in the two lanes underneath | Net capital outflow |

The upper lane is net capital flow for all order sizes; the lower lane is large orders only, bought minus sold.

## Pricing maths

<img src="../../images/en/topology/logic-pricing.png" alt="Topology card: Black-Scholes pricing, Greeks, scenario P&L and expected value" width="780">

- **Black-Scholes** closed-form prices for European calls and puts, with a continuous dividend yield q. Defaults: r = 4.25%, q = 0 unless supplied.
- **Greeks** measure sensitivity. See the [Greeks reference](../05-outputs/README.md#greeks-reference).
- **Scenario P&L** uses the Greek expansion: a price move, a volatility move and the passing of time.
- **Expected value per buying power** averages the payoff over a lognormal price at expiry, using the legs' IV, or realised volatility when IV is missing.
- **Monte Carlo** scenarios run in a browser worker.
- **Backtests** decide on the previous close and fill at the next open, with fees and slippage, independent capital per symbol and synthetic options.

Modelled prices are estimates and never stand in for market quotes. Early exercise and discrete dividends are not modelled; see the [roadmap](ROADMAP.md#known-limits).

## Market scan filters

<img src="../../images/product/market-scan-filters.png" alt="Market scan, Filters view: the Heavy volume, flat price set with its two conditions and the matching stocks" width="100%">

The Market scan page has two views. **Patterns** lists the thirteen fixed patterns of the hourly scan. **Filters** runs conditions the user sets. A condition is a field, "at least" or "at most", and a threshold X; a filter set is a named list of conditions that match on every condition or on any of them. Each condition can be switched off without removing it.

A filter says that trading or positioning is unusual. It does not say which way the price goes next.

```
Latest scan row + completed daily bars + the day's open interest + option chains (largest names) → one record per stock → conditions → matches
```

### Where each number comes from

| Group | Source | Covers | Changes |
|---|---|---|---|
| Share volume and price, completed sessions | Daily bars in `data/market-scan.db`: the closing scan fixes each day's bar, older bars are filled from Yahoo, then Stooq | Every name with 33 bars | Once a day, after the close |
| Today | The latest hourly scan row | Every name in the scan | Each hour of the session |
| Open interest, all strikes | One more walk of Tiger's screener (`set=options`, about 12 calls) with the first scan of each day: `totalOI` and `putCallOiRatio` per stock | Every optionable name in the scan | Once a day |
| Open interest by moneyness | Tiger option chains, one call per expiry, the nearest 24 expiries | Only the 120 names with the most open interest (`MARKET_SCAN_CHAIN_NAMES`, 0 turns it off) | Once a day; a pull takes one to two hours at 20 calls a minute |

- **3-day volume against the 30-day average** is the average volume of the last 3 completed sessions divided by the average of the 30 sessions before them. Today's half-traded session is never in it. Tiger's screener has no such field (it has today's volume ratio and a flag for five times the yearly average), and Tiger's bar history covers 20 symbols on this account, so the number is computed here.
- **Call and put open interest** are Tiger's total split by its put/call ratio. Once ten option chains have been read, they are used to check which way round that ratio is; the page says whether the check has been made.
- **In and out of the money** counts each contract of a chain by its strike against the scan's price. A strike equal to the price counts as out of the money. Because only the largest names have a chain, the page shows the smallest total open interest inside that list: a threshold below it can miss stocks outside the list.
- **Against its own average** divides today's count by the average of the earlier stored days (up to 20, at least 5). Nothing is stored before the first pull, so these conditions match nothing for the first five trading days; the page says so next to the condition.
- A value that is not known fails its condition. Option data older than five calendar days is not shown as current.

### Built-in sets

Built-in sets cannot be changed or deleted. Changing a number on the page tries it at once; "Save as mine" keeps the changed version under the user's name (50 sets per user).

| Set | Conditions | Does not say |
|---|---|---|
| Three-day volume surge | 3-day volume ≥ 2× the 30-day average | Who traded or why |
| Heavy volume, flat price | The same surge, and the close within 2% of where it was before the 3 days. A 3-day high-to-low band ≤ 8% is there, switched off | Whether the buyer or the seller was in a hurry |
| Call open interest building | Out-of-the-money call open interest ≥ 100,000 contracts and ≥ 1.25× its own average. All-strike call open interest ≥ 1.25× its average is there, switched off: it covers every optionable name | Whether the calls were bought or sold |
| Put open interest building | The same for puts | Whether the puts were bought or sold; most are protection |
| Options larger than the stock | Total open interest × 100 shares ≥ 10× the average daily share volume, and ≥ 20,000 contracts | Open interest is a stock of positions, volume a daily flow |
| In the money against out of the money | Any of the four corners (calls or puts, in or out of the money) ≥ 200,000 contracts; switch corners off to ask for one | In-the-money open interest also grows when the price moves through old strikes |

<img src="../../images/product/market-scan-filters-options.png" alt="Market scan, Filters view: Call open interest building, with the note on which stocks have a chain" width="100%">

Where the defaults come from:

- **2× and 2%** were measured on two years of daily bars for 493 large US stocks and ETFs (120,750 stock-days, to 21 December 2026). The 3-day ratio was 2× or more on 2.8% of stock-days (1.5×: 9.0%, 2.5×: 1.1%, 3×: 0.5%). The middle 3-day move among those surges was 6.7%; 17% of them stayed within 2%. That sample leans to large companies; the scan's 2,350 names include smaller ones.
- **The option thresholds are not measured.** No option data could be read where this was built, so 100,000 and 200,000 contracts, 1.25× and 10× are starting points from typical sizes. Under each condition the page shows the middle, top-tenth and top-hundredth value in the market now and how many stocks pass it alone, so they can be set from real numbers on the first day.

### Not checked against live data

The screener's option fields (`totalOI`, `putCallOiRatio`) are named in Tiger's SDK 3.8.0, and the code is tested against that naming. No Tiger account was available when this was built, so three things are still to be confirmed on the first live scan: that the option walk returns rows for US stocks, that `totalOI` is in contracts, and how many chain calls a minute Tiger accepts. If the walk fails, the stock scan is kept and the walk is tried again with the next scan.

### Code

- `shared/scanFilters.js`: fields, `volumeStats`, `scanMetrics`, `runFilterSet`, the built-in sets.
- `server/builder/scanFilters.js`: tables `option_daily`, `option_chains` and `filter_sets`, the two option pulls, the routes under `/api/builder/market-scan/filters`.
- `src/builder/ScanFilters.jsx`: the view. `/builder?demo=1` shows it on sample data.
- Tests: `tests/scanFilters.test.js`, `tests/scanFiltersServer.test.js`, `tiger-bridge/test_bridge.py`.
