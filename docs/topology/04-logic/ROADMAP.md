# Logic · roadmap

**English** · [中文](../../zh/topology/04-logic/ROADMAP.md) · [Back to Logic](README.md)

What the topology shows for this section that is not finished. Nothing here has a committed date.

## 1. Macro Breakout hedge choice

**Today.** Listed in the Hedge choices panel as "Planned" and disabled.

**Idea.** A hedge triggered by a macro condition instead of a single stock's price: for example a rates, dollar or liquidity regime change picked up from the macro data and the AI desk's standing "US market risk regime" topic.

**To decide before building.**

- Which macro signals count as a breakout, and at what thresholds.
- Whether the hedge is on the stock itself or on an index.
- How it shows in the results: rows in the table (like Vanilla) or a summary in the panel (like Delta Hedge).

## 2. Calendar Spread hedge choice

**Today.** Listed in the Hedge choices panel as "Planned" and disabled. Polymarket calendar rows already keep each leg's own expiry, so the per-leg expiry groundwork exists.

**Idea.** Sell a near-dated option and buy a far-dated one at the same strike, to use the term-structure slope that the scanner intelligence layer already measures.

**To decide before building.**

- The score assumes one expiry per candidate. A two-expiry position needs its own payoff and worst-case calculation.
- How the payoff heatmap shows value after the near leg expires.

## 3. Under consideration

These are ideas, not commitments.

- **Polymarket Hedge score, second version.** Replace the current score with an explainable net-return figure. The formula is to be proposed and agreed before any code is written.
- **AI event risk in the Builder score.** Feed the AI desk's event analysis into the catalyst part of the score, which today uses tracked catalysts at ±5 each, capped at ±15.

## Known limits

Stated on the topology and not currently planned to change:

- **Early exercise is not modelled.** Prices are European reference prices.
- **Discrete dividends are not modelled.** A continuous yield q is supported.
- **Backtests use synthetic options** priced from historical volatility, not historical option fills.
- **The Builder score is a heuristic.** Turning it into a checked probability is part of the [quant engine roadmap](../06-quant-engine/ROADMAP.md#5-sigmoid-and-cross-entropy).
