# 4 · Logic

**English** · [中文](../../zh/topology/04-logic/README.md) · [Back to README](../../../README.md) · Previous: [Runtime and storage](../03-runtime-storage/README.md) · Next: [Outputs](../05-outputs/README.md)

The third column of the topology: how raw data becomes ranked hedge candidates. Seven cards, each one a method.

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

## Builder scan and score

<img src="../../images/en/topology/logic-builder.png" alt="Topology card: Builder scan and score formula" width="780">

```
Hourly auto-scan or manual queue → Live chain: buy at ask, sell at bid → Build 7 templates → Score → Snapshot
```

Four base parts, then adjustments, kept between 0 and 100. This is version `studio-v2`:

```
N = spot × lots × 100        tail = average loss in the worst 5% of cases

protection = 35 × clamp(1 − tail ÷ (your tail tolerance × N))
cost       = 25 × clamp(1 − (net debit + fees) ÷ 0.05N)
upside     = 20 × clamp(expected gain ÷ gain of the shares alone)
liquidity  = 20 × clamp(1 − widest spread % ÷ 20%)

+ signals              36 × lean × share exposure, capped at ±30
+ your catalysts       ±5 each, total capped at ±15
+ support/resistance   −10 to +8
+ calendar risk        −15 to +10, from the AI risk assessment's dated events
```

- **Templates:** collar, protective put, covered call, cash-secured put, put credit spread, put debit spread, stock only.
- **No silent fallback.** No genuine bid/ask and IV means no candidate.
- **Loss numbers.** Beside the max loss, a bad case (1 in 20) and an extreme case (1 in 100), from the stock's own price history scaled to today's volatility.
- **Signals.** The lean comes from topic snapshots, Seeking Alpha and capital flow. No evidence leaves it at 0.
- **After hours.** The last real quotes are scored, with liquidity capped at 14 and labelled "Closing quotes".

The score is a heuristic for ranking, not a probability of profit.

<img src="../../images/product/main-results.png" alt="Scanned option results table with strategy, legs and score" width="100%">

More: [builder-score.md](../../builder-score.md), [strategy-studio.md](../../strategy-studio.md).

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
