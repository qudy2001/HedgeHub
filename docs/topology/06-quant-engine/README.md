# 6 · Quant engine

**English** · [中文](../../zh/topology/06-quant-engine/README.md) · [Back to README](../../../README.md) · Previous: [Outputs](../05-outputs/README.md) · Next: [Topic radar](../07-topic-radar/README.md)

The band along the bottom of the topology. Eight measures, each answering one question about risk.

> **Read this first.** The topology shows this band as the finished design. Today only **Volatility and Sharpe ratio** is in the code. The other seven cards are planned, and the numbers in their example panels are sample numbers, not output from the product. The work for each is described in the [roadmap](ROADMAP.md).

<img src="../../images/en/topology/section-quant-engine.png" alt="Topology band: the eight quant engine cards" width="100%">

| # | Measure | Question it answers | Status |
|---|---|---|---|
| 1 | [Volatility and Sharpe ratio](#volatility-and-sharpe-ratio) | How much does the price swing, and what did a backtest earn for its risk? | **Built** |
| 2 | [Market beta and specific return](#market-beta-and-specific-return) | Is this stock's risk the market's, or its own? | Planned |
| 3 | [Covariance matrix and portfolio variance](#covariance-matrix-and-portfolio-variance) | How much risk does a new trade add to the portfolio? | Planned |
| 4 | [Skew and kurtosis](#skew-and-kurtosis) | Are large drops more likely than the model assumes? | Planned |
| 5 | [Entropy and Gini](#entropy-and-gini) | Is open interest or portfolio weight crowded in a few places? | Planned |
| 6 | [Sigmoid and cross-entropy](#sigmoid-and-cross-entropy) | What probability does a score really correspond to? | Planned |
| 7 | [Text similarity](#text-similarity) | Are two AI topics the same event? | Planned |
| 8 | [Backtest best practices](#backtest-best-practices) | Can this backtest be trusted? | Partly built |

## Volatility and Sharpe ratio

**Status: built.**

<img src="../../images/en/topology/quant-volatility.png" alt="Topology card: volatility and Sharpe ratio" width="870">

Volatility is the sample standard deviation of 20 sessions of log returns, annualised over 252 trading days:

$$\sigma=\sqrt{\frac{252}{n-1}\sum_{i=1}^{n}(r_i-\bar r)^2},\qquad r_i=\ln\frac{P_i}{P_{i-1}}$$

It is used for modelled option prices, the IV against HV comparison and backtests, which also report Sharpe ratio and maximum drawdown.

- Code: `realizedVol` in `shared/builderEngine.js` (20 sessions); `hv20`, `hv60`, `hv252` in `server/scannerIntelligence.js`.

In the product:

<img src="../../images/product/main-technicals-options.png" alt="Options analytics panel showing realised volatility history, IV and HV" width="100%">

## Market beta and specific return

**Status: planned.** [Roadmap item 1](ROADMAP.md#1-market-beta-and-specific-return).

<img src="../../images/en/topology/quant-beta.png" alt="Topology card: market beta and specific return, with sample numbers" width="870">

Splits each stock's return into a market part and a stock-specific part. When the market part dominates, an index hedge covers most of the risk at lower cost. When the specific part dominates, a hedge on the stock itself applies.

## Covariance matrix and portfolio variance

**Status: planned.** [Roadmap item 2](ROADMAP.md#2-covariance-matrix-and-portfolio-variance).

<img src="../../images/en/topology/quant-covariance.png" alt="Topology card: covariance matrix and portfolio variance, with sample numbers" width="870">

Measures co-movement between positions from price history instead of inferring it from sector labels, and reports portfolio volatility before and after a new trade.

## Skew and kurtosis

**Status: planned.** [Roadmap item 3](ROADMAP.md#3-skew-and-kurtosis).

<img src="../../images/en/topology/quant-skew-kurtosis.png" alt="Topology card: skew and kurtosis, with sample numbers" width="870">

Quantifies how lopsided and how fat-tailed a stock's returns are. A normal curve scores 0 and 3. Stocks with a heavy downside tail would be flagged.

## Entropy and Gini

**Status: planned.** [Roadmap item 4](ROADMAP.md#4-entropy-and-gini).

<img src="../../images/en/topology/quant-entropy-gini.png" alt="Topology card: entropy and Gini concentration, with sample numbers" width="870">

Turns the spread of open interest across strikes, or of weight across a portfolio, into one concentration number from 0 to 100.

## Sigmoid and cross-entropy

**Status: planned.** [Roadmap item 7](ROADMAP.md#7-sigmoid-and-cross-entropy). This one needs months of saved snapshots with outcomes before it can be built.

<img src="../../images/en/topology/quant-sigmoid.png" alt="Topology card: sigmoid and cross-entropy calibration, with sample numbers" width="870">

Converts the 0 to 100 Builder score into a probability checked against actual outcomes, and scores Polymarket odds, option-implied odds and each AI platform's forecasts on the same scale.

## Text similarity

**Status: planned.** [Roadmap item 5](ROADMAP.md#5-text-similarity).

<img src="../../images/en/topology/quant-text-similarity.png" alt="Topology card: text similarity for merging topics, with sample numbers" width="870">

When AI platforms report the same event under different headlines, similarity would suggest merging the topics and linking new topics to the matching tracker item.

## Backtest best practices

**Status: partly built.** Results already carry `ENGINE_VERSION`. The held-out period, the count of configurations tried and the dated engine changes are planned: [roadmap item 6](ROADMAP.md#6-backtest-discipline).

<img src="../../images/en/topology/quant-backtest.png" alt="Topology card: backtest best practices, with sample numbers" width="870">

The backtest page as it is today:

<img src="../../images/product/main-backtests.png" alt="Backtest results page" width="100%">
