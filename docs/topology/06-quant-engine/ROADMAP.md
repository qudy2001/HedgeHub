# Quant engine · roadmap

**English** · [中文](../../zh/topology/06-quant-engine/ROADMAP.md) · [Back to Quant engine](README.md)

The quant engine band on the topology shows what these features look like once they are done. Apart from volatility and Sharpe ratio, none of them has code yet, and the numbers in the example panels are illustrative. Nothing here has a committed date. Each item can be developed and released on its own; item 2 reuses the results of item 1.

Option pricing and IV rank formulas are already in the code and are out of scope here.

## Priorities

| Order | Item | Plugs into | New data needed | Effort |
|---|---|---|---|---|
| 1 | Market beta and specific return | Builder score, Delta Hedge, tracker | None; SPY daily bars are already stored | Small |
| 2 | Covariance matrix and portfolio variance | Scanner intelligence, paper trading | None | Medium |
| 3 | Skew and kurtosis | Scanner intelligence, Builder risk flags | None | Small |
| 4 | Entropy and Gini (concentration) | Open interest and volume distributions, portfolio impact | None | Small |
| 5 | Text similarity (topic de-duplication) | Market topics, tracker | None; Chinese needs a word segmenter | Medium |
| 6 | Backtest discipline | Backtests page | None | Medium |
| 7 | Sigmoid and cross-entropy (calibration) | Builder score, Probability Mismatch, Daily desk status | Several months of snapshots with outcomes | Large |

Items 1 and 2 come first: they are closest to hedging itself and only use daily bars that are already stored.

## Already in use

**Volatility and Sharpe ratio.**

$$\sigma=\sqrt{\frac{252}{n-1}\sum_{i=1}^{n}(r_i-\bar r)^2},\qquad r_i=\ln\frac{P_i}{P_{i-1}}$$

- `realizedVol` in `shared/builderEngine.js` (20 trading days); `hv20`, `hv60`, `hv252` in `server/scannerIntelligence.js`.
- Backtest results already include Sharpe ratio and maximum drawdown.

## 1. Market beta and specific return

$$r_i=\beta_i f_m+s_i,\qquad \beta_i=\frac{\mathrm{Cov}(r_i,r_m)}{\mathrm{Var}(r_m)}$$

$$\mathrm{Var}(r_i)=\beta_i^2\mathrm{Var}(f_m)+\mathrm{Var}(s_i)$$

- **Today.** Scanners take `beta1y` straight from the data provider. Nothing is computed in-house and risk is not split into market and specific parts.
- **Work.** Regress stored daily returns on SPY to get beta, the market share of variance (R²) and specific volatility.
- **Output.** Each stock shows "market part x%, specific part y%" with a conclusion: an index hedge is enough when the market part is high; hedge the stock itself when the specific part is high.
- **Side use.** On a quiet market day with a large specific return, prompt a catalyst check and suggest a tracker item.
- **To decide.** The look-back window (252 trading days suggested) and the threshold for "high".

## 2. Covariance matrix and portfolio variance

$$\mathrm{Var}(r_p)=\mathbf{x}^{T}\left(\mathbf{B}\mathbf{F}\mathbf{B}^{T}+\mathbf{S}\right)\mathbf{x}$$

x is position weights, B betas, F factor variance, S the diagonal matrix of specific variances.

- **Today.** "Correlation cluster" is a hand-written rule by sector and beta (`inferCorrelationCluster` in `server/scannerIntelligence.js`). "Portfolio impact" only counts positions in the same sector.
- **Work.** Compute the measured correlation matrix and portfolio volatility for monitored stocks and paper positions; recompute with a new candidate added to get its risk increment.
- **Output.** A correlation heatmap, current portfolio volatility, and "volatility after adding this trade".
- **Depends on.** Beta and specific variance from item 1.
- **Note.** Option positions must first be converted to delta-equivalent stock exposure. That step needs its own design.

## 3. Skew and kurtosis

$$\gamma=E\left[\left(\frac{r-\mu}{\sigma}\right)^{3}\right],\qquad \kappa=E\left[\left(\frac{r-\mu}{\sigma}\right)^{4}\right]$$

- **Today.** Expected value per buying power assumes lognormal prices, which have thin tails. There is no skew or kurtosis in the code.
- **Work.** Add measured skew and kurtosis next to the volatility metrics.
- **Output.** A "heavy downside tail" flag when skew is negative or kurtosis is clearly above 3, and a comparison with the option market's `putCallSkew` to judge whether puts are cheap or expensive against history.
- **To decide.** Whether to adjust the weight of the −30% scenario in the protection score. Changing the score formula changes existing behaviour and needs agreement first.

## 4. Entropy and Gini

$$H=-\sum_{i=1}^{n}p_i\log_2 p_i,\qquad G=\sum_{k=1}^{K}p_k(1-p_k)$$

- **Work.** Let p be each strike's share of open interest (or volume) and normalise entropy into a 0 to 100 concentration.
- **Output.** One concentration number on the distribution panels. The same measure on portfolio weight by sector replaces the "low, medium, high" overlap label.
- **Where.** `shared/optionDistribution.js` already aggregates by strike and can be reused.
- **Later.** With outcome data, information gain can test which of the four score parts best separates good from bad.

## 5. Text similarity

$$\cos\theta=\frac{\mathbf{A}\cdot\mathbf{B}}{\lVert\mathbf{A}\rVert\,\lVert\mathbf{B}\rVert},\qquad J(A,B)=\frac{|A\cap B|}{|A\cup B|}$$

- **Today.** Topics match only on an identical normalised title (`topicTitleKey` in `shared/marketTopics.js`). The same event written under two titles by two platforms becomes two topics.
- **Work.** Compute similarity over title and summary words; above a threshold, suggest a merge and suggest which tracker item a new topic belongs to.
- **Built for Topic radar.** Possible duplicates among the Topic radar topics are scored this way and offered to the AI, which leads merging; an admin can also merge, and a score alone never merges anything. See [Possible duplicates](../07-topic-radar/README.md#possible-duplicates). Chinese text is split with the word splitter built into Node; a proper segmenter is still open.
- **Not built.** The same check for Daily desk topics, and suggesting which tracker item a new topic belongs to.
- **Optional.** A sentiment word list (Loughran-McDonald) as a rule-based second opinion on each AI stance. That list is English only.

## 6. Backtest discipline

- **Held-out period.** Split each backtest into in-sample and out-of-sample and show the out-of-sample result separately.
- **Count the tries.** Show how many configurations a strategy has been run with.
- **Date the model changes.** Results already carry `ENGINE_VERSION` (currently `studio-v1`). The start date of each version still needs recording, as the starting point for true out-of-sample performance.
- **Output.** The backtests page shows in-sample Sharpe, out-of-sample Sharpe, configurations tried and the date the engine last changed, side by side.

## 7. Sigmoid and cross-entropy

$$\hat p=\frac{1}{1+e^{-(wx+b)}},\qquad CE=-\frac{1}{m}\sum_{j=1}^{m}\left[y_j\ln\hat p_j+(1-y_j)\ln(1-\hat p_j)\right]$$

- **Today.** The Builder score is a heuristic. The documentation says plainly that it is not a probability of profit.
- **Work.** Fit a logistic regression on saved snapshots and their later outcomes to map the score to the probability that "this hedge did its job". Use cross-entropy to score Polymarket odds, option-implied odds and each AI platform's calls.
- **Prerequisite.** A definition of "did its job", and several months of snapshots with outcomes. Snapshots have only been kept at up to five a day since November 2026, so there is not enough data yet.
- **First step.** Record the outcome at expiry on each snapshot now. The model comes later.

## Not recommended for now

| Item | Why |
|---|---|
| Fama-French three factors | Needs a new data source for size and value factor returns. Reconsider after item 1 |
| 20 to 60 common factors | That is an alpha model for picking stocks. HedgeHub picks hedges for stocks already chosen |
| Perceptrons, decision trees | Need many labelled outcomes that do not exist yet. Logistic regression is the better first model |
| Word2vec, GloVe, one-hot, t-SNE | The four AI platforms and TradingAgents already read and summarise text better |
