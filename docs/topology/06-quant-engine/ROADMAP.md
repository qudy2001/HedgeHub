# Quant engine · roadmap

**English** · [中文](../../zh/topology/06-quant-engine/ROADMAP.md) · [Back to Quant engine](README.md)

The quant engine band on the topology shows what these features look like once they are done. Volatility and Sharpe ratio and item 1 (market beta and specific return) are built, item 2 (entropy and Gini) is built on the distribution panels, item 3 (covariance and portfolio variance) is built for paper trading orders, item 4 (skew and kurtosis) is built as a Builder panel, item 5 (sigmoid and cross-entropy) is recording outcomes; the other items have no code yet, and the numbers in their example panels are illustrative. Nothing here has a committed date. Each item can be developed and released on its own; item 3 reuses the results of item 1.

Option pricing and IV rank formulas are already in the code and are out of scope here.

## Priorities

| Order | Item | Plugs into | New data needed | Effort | Status |
|---|---|---|---|---|---|
| 1 | Market beta and specific return | Builder stock page; later Builder score, Delta Hedge, tracker | None; SPY daily bars come from the same providers | Small | **Built** (Builder panel) |
| 2 | Entropy and Gini (concentration) | Open interest and volume distributions, portfolio impact | None | Small | Partly built (distribution panels) |
| 3 | Covariance matrix and portfolio variance | Builder, scan results, paper trading | None | Medium | **Built** (paper orders) |
| 4 | Skew and kurtosis | Scanner intelligence, Builder risk flags | None | Small | **Built** (Builder panel) |
| 5 | Sigmoid and cross-entropy (calibration) | Builder score, Probability Mismatch, Daily desk status | Several months of snapshots with outcomes | Large | Recording outcomes |
| 6 | Text similarity (topic de-duplication) | Market topics, tracker | None; Chinese needs a word segmenter | Medium | Partly built (Social & News) |
| 7 | Backtest discipline | Backtests page | None | Medium | On hold |

Item 1 came first because it is closest to hedging itself and only needs daily bars. Calibration (item 5) cannot be fitted yet, but its first step, recording outcomes, should start early because the data takes months to collect.

## Already in use

**Volatility and Sharpe ratio.**

$$\sigma=\sqrt{\frac{252}{n-1}\sum_{i=1}^{n}(r_i-\bar r)^2},\qquad r_i=\ln\frac{P_i}{P_{i-1}}$$

- `realizedVol` in `shared/builderEngine.js` (20 trading days); `hv20`, `hv60`, `hv252` in `server/scannerIntelligence.js`.
- Backtest results already include Sharpe ratio and maximum drawdown.

## 1. Market beta and specific return

**Status: built.** Shown in the Builder as the **Market vs specific risk** panel, under Options analytics.

$$r_i=\alpha_i+\beta_i r_m+s_i,\qquad \beta_i=\frac{\mathrm{Cov}(r_i,r_m)}{\mathrm{Var}(r_m)}$$

$$\mathrm{Var}(r_i)=\beta_i^2\mathrm{Var}(r_m)+\mathrm{Var}(s_i),\qquad R^2=\frac{\beta_i^2\mathrm{Var}(r_m)}{\mathrm{Var}(r_i)}$$

- **What it does.** Regresses the stock's last 252 daily log returns on SPY's by ordinary least squares, using only dates both series have. It reports β with its standard error, R² as the market part of the variance, and annualised total, market and specific volatility. Variances use n − 1 throughout, so the market part and the specific part add up to the total exactly.
- **Data.** The stock's bars are the ones the Builder already loads. SPY daily closes come from `GET /api/builder/benchmark`, fetched from the same providers (Tiger, Yahoo, Stooq) and kept in server memory for six hours. Daily bars are fetched when needed and are not stored in the database; nothing new is stored for this item.
- **Conclusion.** R² of 0.6 or more: market-driven, so an index hedge covers most of the risk. Shorting β dollars of SPY per dollar of stock removes about R² of the variance. R² of 0.3 or less: stock-driven, so hedge the stock itself. In between: mixed. With fewer than 60 shared trading days no split is shown.
- **Code.** `marketBetaSplit` in `shared/quantStats.js`, `server/builder/benchmark.js`, the `risk-split` panel in `src/builder/BuilderApp.jsx`. Tests: `tests/quantStats.test.js`, `tests/builderBenchmark.test.js`.
- **Not built yet.** Feeding the split into the Builder score, Delta Hedge and the tracker; showing the provider's `beta1y` alongside for comparison; the prompt to check for a catalyst on a quiet market day with a large specific return. The latest day's specific return and its z-score are already computed for that prompt.

## 2. Entropy and Gini

**Status: partly built.** On the open interest and volume distribution panels.

$$H=-\sum_{i=1}^{n}p_i\log_2 p_i,\qquad G=\sum_{k=1}^{K}p_k(1-p_k)$$

$$\text{score}=100\left(1-\frac{H}{\log_2 n}\right),\qquad N_{\text{eff}}=2^{H}$$

- **What it does.** p is each strike's share of open interest (or volume), with calls and puts added together and every expiry in the chosen horizon counted. Strikes are taken one by one, before the chart groups them into bars. n is the number of strikes with a value. The panel shows the score, the effective number of strikes and the top three strikes with their combined share; entropy and Gini impurity are in the tooltip.
- **Code.** `concentration` in `shared/quantStats.js`, called from `distribution` in `shared/optionDistribution.js`; summary row in `src/builder/OptionDistribution.jsx`. Tests in `tests/quantStats.test.js`.
- **On real chains (11 Dec 2026).** Open interest scores about 10 to 30 and volume about 20 to 40, so the score is best compared across stocks or over time. Gini is about 0.9 or more for nearly every liquid chain, which is why it stays in the tooltip.
- **Not built yet.** The same measure on portfolio weight by sector, to replace the "low, medium, high" overlap label.
- **Later.** With outcome data, information gain can test which of the four score parts best separates good from bad.

## 3. Covariance matrix and portfolio variance

$$\mathrm{Var}=\mathbf{x}^{T}\Sigma\,\mathbf{x},\qquad \Sigma_{ij}=252\cdot\mathrm{Cov}(r_i,r_j)$$

x is each symbol's delta-equivalent dollar exposure, Σ the annualised sample covariance of daily log returns.

- **Built (11 Dec 2026).** Covariance and correlation over the last 252 trading days every included symbol shares (at least 60; the shortest histories are dropped and named). Portfolio annual and daily 1σ in dollars, net and gross exposure, market share of variance through each symbol's beta against SPY, and each symbol's risk contribution x_i(Σx)_i / Var, which adds up to 1.
- **Holdings.** Open paper trading orders. Stock legs as they are; option legs converted by Black-Scholes delta × contracts × multiplier; Polymarket legs left out and flagged; option legs past expiry left out and flagged.
- **Trade impact.** The selected Builder row's delta exposure added to the holdings: daily 1σ before and after. The same change for every scan row in the Portfolio risk / day column, which can be sorted.
- **Placing orders from Main.** **+ Portfolio** on the Profit & loss panel, or **Add to portfolio** in the Portfolio risk panel, turns the selected row into a paper order (stock, option and Polymarket legs at the prices shown) after a confirmation.
- **Portfolio page in Main** (`/builder/portfolio`): open orders with cost, value, P&L, a return-at-expiry-by-price colour bar, delta shares, risk share and Close, the portfolio risk, and the last 20 closed orders. The Legacy paper trading page shows the portfolio risk above its open orders.
- **Code.** `covarianceMatrix`, `portfolioRisk`, `tradeImpact`, `rowExposure` in `shared/quantStats.js`; `paperHoldings`, `buildPortfolioRisk` in `server/builder/portfolioRisk.js`; `GET /api/builder/portfolio-risk`; `paperOrderFromRow` in `shared/paperFromRow.js`; `src/components/PortfolioRiskView.jsx`, `src/builder/PaperPage.jsx`. Tests in `tests/quantStats.test.js`, `tests/paperFromRow.test.js`, `tests/builderBenchmark.test.js`.
- **Not built yet.** A gamma-aware (scenario) view for large moves; Polymarket legs as exposure; replacing the hand-written "correlation cluster" rule in `server/scannerIntelligence.js` with measured correlation; monitored stocks (not only paper orders) as a portfolio.

## 4. Skew and kurtosis

$$\gamma=E\left[\left(\frac{r-\mu}{\sigma}\right)^{3}\right],\qquad \kappa=E\left[\left(\frac{r-\mu}{\sigma}\right)^{4}\right]$$

**Built** (see [Skew and kurtosis](README.md#skew-and-kurtosis) for how to read it).

- **Measured.** Skew, kurtosis, days beyond 3σ against the normal count, worst and best day, over the last 252 daily log returns (at least 60), with the standard errors √(6/n) and √(24/n).
- **Tail flag.** "Heavy downside tail", "Upside tail", "Fat tails both ways" or "Close to normal" (rules in the README).
- **Option market.** Put skew = IV of the put nearest 90% of spot minus at-the-money IV at the expiry nearest 30 days, from the option chain Main already loads; "Puts look cheap / expensive for this tail" against the measured tail. This replaces the planned comparison with the Legacy scanner's `putCallSkew`, which Main does not load.
- **In the product.** A Tail risk panel in Main under Market vs specific risk, with a histogram against a normal curve and SPY over the same days (purple bars).
- **Still to decide.** Whether to adjust the weight of the −30% scenario in the protection score. Changing the score formula changes existing behaviour and needs agreement first. Judging put skew against the stock's own history needs a stored daily put-skew series, which does not exist yet.

## 5. Sigmoid and cross-entropy

$$\hat p=\frac{1}{1+e^{-(wx+b)}},\qquad CE=-\frac{1}{m}\sum_{j=1}^{m}\left[y_j\ln\hat p_j+(1-y_j)\ln(1-\hat p_j)\right]$$

- **Today.** The Builder score is a heuristic. The documentation says plainly that it is not a probability of profit.
- **Work.** Fit a logistic regression on saved snapshots and their later outcomes to map the score to the probability that "this hedge did its job". Use cross-entropy to score Polymarket odds, option-implied odds and each AI platform's calls.
- **Prerequisite.** A definition of "did its job", and several months of snapshots with outcomes. Snapshots have only been kept at up to five a day since November 2026, so there is not enough data yet.
- **First step: built.** Every scored row goes into an outcome ledger with no retention, and its P&L at expiry is filled in once the expiry has passed. See [the outcome ledger](README.md#the-outcome-ledger). The model and the panel come once at least 100 hedge rows have resolved.

## 6. Text similarity

$$\cos\theta=\frac{\mathbf{A}\cdot\mathbf{B}}{\lVert\mathbf{A}\rVert\,\lVert\mathbf{B}\rVert},\qquad J(A,B)=\frac{|A\cap B|}{|A\cup B|}$$

- **Today.** Topics match only on an identical normalised title (`topicTitleKey` in `shared/marketTopics.js`). The same event written under two titles by two platforms becomes two topics.
- **Work.** Compute similarity over title and summary words; above a threshold, suggest a merge and suggest which tracker item a new topic belongs to.
- **Built for Social & News.** Possible duplicates among the Social & News topics are scored this way and offered to the AI, which leads merging; an admin can also merge, and a score alone never merges anything. See [Possible duplicates](../07-topic-radar/README.md#possible-duplicates). Chinese text is split with the word splitter built into Node; a proper segmenter is still open.
- **Not built.** The same check for Daily desk topics, and suggesting which tracker item a new topic belongs to.
- **Optional.** A sentiment word list (Loughran-McDonald) as a rule-based second opinion on each AI stance. That list is English only.

## 7. Backtest discipline

- **Held-out period.** Split each backtest into in-sample and out-of-sample and show the out-of-sample result separately.
- **Count the tries.** Show how many configurations a strategy has been run with.
- **Date the model changes.** Results already carry `ENGINE_VERSION` (currently `studio-v1`). The start date of each version still needs recording, as the starting point for true out-of-sample performance.
- **Output.** The backtests page shows in-sample Sharpe, out-of-sample Sharpe, configurations tried and the date the engine last changed, side by side.

## Not recommended for now

| Item | Why |
|---|---|
| Fama-French three factors | Needs a new data source for size and value factor returns. Reconsider after item 1 |
| A long-short portfolio of 20 to 60 common factors | Factor returns only show across hundreds of positions. [Alpha books](../../alpha-books.md) uses a handful of common factors (growth, quality, trend, analyst view, low volatility) the other way round: to rank candidates for three hand-picked books of 15 to 30 stocks |
| Perceptrons, decision trees | Need many labelled outcomes that do not exist yet. Logistic regression is the better first model |
| Word2vec, GloVe, one-hot, t-SNE | The four AI platforms and TradingAgents already read and summarise text better |
