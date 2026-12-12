# 6 · Quant engine

**English** · [中文](../../zh/topology/06-quant-engine/README.md) · [Back to README](../../../README.md) · Previous: [Outputs](../05-outputs/README.md) · Next: [Social & News](../07-topic-radar/README.md)

The band along the bottom of the topology. Eight measures, each answering one question about risk.

> **Read this first.** The topology shows this band as the finished design. Today **Volatility and Sharpe ratio**, **Market beta and specific return**, **Covariance matrix and portfolio variance** and **Skew and kurtosis** are in the code, and Entropy and Gini and Text similarity are partly built. The other cards are planned, and the numbers in their example panels are sample numbers, not output from the product. The work for each is described in the [roadmap](ROADMAP.md).

<img src="../../images/en/topology/section-quant-engine.png" alt="Topology band: the eight quant engine cards" width="100%">

| # | Measure | Question it answers | Status |
|---|---|---|---|
| 1 | [Volatility and Sharpe ratio](#volatility-and-sharpe-ratio) | How much does the price swing, and what did a backtest earn for its risk? | **Built** |
| 2 | [Market beta and specific return](#market-beta-and-specific-return) | Is this stock's risk the market's, or its own? | **Built** |
| 3 | [Covariance matrix and portfolio variance](#covariance-matrix-and-portfolio-variance) | How much risk does a new trade add to the portfolio? | **Built** |
| 4 | [Skew and kurtosis](#skew-and-kurtosis) | Are large drops more likely than the model assumes? | **Built** |
| 5 | [Entropy and Gini](#entropy-and-gini) | Is open interest or portfolio weight crowded in a few places? | Partly built |
| 6 | [Sigmoid and cross-entropy](#sigmoid-and-cross-entropy) | What probability does a score really correspond to? | Planned |
| 7 | [Text similarity](#text-similarity) | Are two AI topics the same event? | Partly built |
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

**Status: built.** [Roadmap item 1](ROADMAP.md#1-market-beta-and-specific-return).

<img src="../../images/en/topology/quant-beta.png" alt="Topology card: market beta and specific return, with sample numbers" width="870">

Splits each stock's return into a market part and a stock-specific part. When the market part dominates, an index hedge covers most of the risk at lower cost. When the specific part dominates, a hedge on the stock itself applies.

### In the product

The Builder stock page has a **Market vs specific risk** panel under Options analytics. It answers one question: how much of this stock's movement follows the market, and how much is its own? The answer decides what to hedge with.

<img src="../../images/product/main-risk-split.png" alt="Market vs specific risk panel for the demo AAPL: beta 0.97, market part 52%, specific part 48%, conclusion Mixed" width="100%">

The panel compares the stock's daily moves with SPY's on the same days over the last 252 trading days (about a year):

> stock's daily move = β × SPY's daily move + the stock's own part

- **β × SPY's move** is the market part: the market moves and the stock follows.
- **What is left** is the specific part: earnings, products, sector news and anything else that concerns only this stock.

### How to read the panel

The example is AAPL in the demo:

| Item | Example | Meaning |
|---|---|---|
| **Beta** | 0.97 | When SPY rises 1%, the stock rises 0.97% on average. Above 1 moves more than the market, below 1 less, negative moves against it |
| **Market part** | 52% | The share of the stock's variance the market explains (R²) |
| **Specific part** | 48% | The share that is the stock's own and the market cannot explain |
| **Specific vol** | 11.2% | Annualised volatility of the stock's own part only |
| **Total vol** | 16.1% | Annualised volatility of the stock as a whole |

The **bar** under the numbers draws the two parts: blue is the market part, purple the specific part.

**The conclusion line** uses the market part:

- **60% or more, Market-driven.** Most of the risk comes from the market, so an SPY hedge covers most of it, usually at lower cost.
- **30% or less, Stock-driven.** Most of the risk is the stock's own. Shorting SPY does little; hedge the stock itself, for example with its puts.
- **In between, Mixed.** Both matter.

For market-driven and mixed stocks the line adds a hedge ratio, for example "short about $0.97 of SPY per $1 of stock, which removes about 52% of the variance". With $10,000 of the stock, shorting about $9,700 of SPY takes out roughly half of the swings; the other half needs a hedge on the stock itself. A stock with negative β gets no index hedge ratio.

**The small print** at the bottom, for example `β 0.97 ± 0.06 · market vol 11.6% · … 252 sessions 2025-12-25 to 2026-12-11`:

- **± 0.06** is the standard error of β. The smaller it is, the more β can be trusted. When it is about as large as β itself (say 0.3 ± 0.25), do not rely on β.
- **market vol** is the annualised volatility that comes from the market part.
- **252 sessions** and the dates are the data used. With fewer than 60 shared trading days the panel shows a note and no split.

Selecting SPY itself shows 100% market and β = 1, with a note that it is the benchmark. The panel is for reading only: it does not change the Builder score, Delta Hedge or the tracker yet.

### What real stocks look like

Computed on 11 December 2026:

| Stock | β | Market part | Conclusion |
|---|---|---|---|
| QQQ | 1.46 | 88% | Market-driven |
| NVDA | 2.38 | 51% | Mixed |
| TSLA | 2.07 | 43% | Mixed |
| AAPL | 0.57 | 12% | Stock-driven |
| KO | −0.22 | 3% | Stock-driven |

- **An ETF such as QQQ is almost all market**, as expected.
- **Most single stocks have a small market part.** Over this year most of AAPL's moves were its own, so AAPL is better hedged with AAPL options than by shorting SPY.
- **NVDA has a high β but only about half its variance is market.** It moves with the market and amplifies it, but it also has a lot of movement of its own.
- **KO has a negative β.** Over the year it moved slightly against the market, so an index hedge makes no sense for it.

Because most single stocks fall below 30%, the 0.6 and 0.3 thresholds may turn out to be high and can be lowered after some use.

Code: `marketBetaSplit` in `shared/quantStats.js`; SPY prices from `GET /api/builder/benchmark`.

## Covariance matrix and portfolio variance

**Status: built** for open paper trading orders. [Roadmap item 3](ROADMAP.md#3-covariance-matrix-and-portfolio-variance).

<img src="../../images/en/topology/quant-covariance.png" alt="Topology card: covariance matrix and portfolio variance, with sample numbers" width="870">

Measures how the positions move together from a year of daily prices, rather than from sector labels, and shows how much a new trade would change the portfolio's risk before you place it.

### What counts as the portfolio

The portfolio is your **open paper trading orders**. Each order is turned into a number of shares of its stock:

- **Stock legs** count as they are: long 100 shares is +100, short 100 is −100.
- **Option legs** count as their **delta-equivalent shares**: Black-Scholes delta × contracts × 100. A long put is negative, a short call is negative, a long call is positive. A collar of 100 shares, a long put and a short call usually comes to about +40 shares.
- **Polymarket legs** cannot be turned into shares. They are left out and flagged.
- **Option legs past their expiry** add nothing and are flagged, because the order should be closed.

Exposure in dollars is shares × the latest close. Several orders on the same stock add up.

### In the product

**Main → Workspace → Portfolio risk panel.** It shows the open orders, their combined risk and the impact of the scan result you have selected:

<img src="../../images/product/main-portfolio-risk.png" alt="Portfolio risk panel in the demo: daily 1 sigma $542, annual $8,597, two sample holdings of SPY and MSFT, and adding the AAPL collar raises daily 1 sigma to $616" width="100%">

**Main → Scan results → Portfolio risk / day column.** The same impact for every scan result, so trades can be sorted by how much risk they add or take away:

<img src="../../images/product/main-portfolio-risk-column.png" alt="Scan results with the Portfolio risk / day column: +$74 for the AAPL collar, +$133 for the protective put, +$25 for the put credit spread" width="60%">

**Main → Portfolio.** A page for what you hold: open orders with cost, value and P&L, a return-by-price colour bar, delta shares and risk share, a Close button, the portfolio risk, and recently closed orders. Orders are placed from the Workspace with **+ Portfolio** on the Profit & loss panel (or **Add to portfolio** in the Portfolio risk panel), after a confirmation that lists the legs. Hedging plans, broker executions and leg-by-leg edits stay on the Legacy paper trading page, which also shows the portfolio risk above its open orders.

<img src="../../images/product/main-portfolio.png" alt="Main Portfolio page in the demo: two sample holdings, their cost and P&L, and the portfolio risk" width="100%">

### How to read it

The example is the demo above: 100 SPY shares and 30 MSFT shares, and the AAPL collar selected.

| Figure | Example | Meaning |
|---|---|---|
| **Daily 1σ** | $542 | One standard deviation of the portfolio's dollar move in a day. About two days in three move less than this |
| **Annual 1σ** | $8,597 | The same over a year (daily × √252) |
| **Net / Gross exposure** | $72,157 | Long minus short, and long plus short, in delta dollars |
| **Market part** | 100% | Share of the variance explained by SPY. Near 100% means an index hedge would cover most of the risk |
| **Shares (Δ)** | +100 | Stock plus option legs converted to shares |
| **Risk share** | 82% | Each symbol's share of the portfolio variance. Shares add up to 100%; a negative share means the position offsets the rest |
| **If you add** | +43 shares · $9,549 | The selected trade's own delta exposure |
| **Daily 1σ now → after** | $542 → $616, +$74 a day | The portfolio's daily risk with the trade added. Green and negative means the trade offsets what you hold |
| **Return at expiry, by price** (Portfolio page) | $0.00 above $476 ━━▼━━ $714 (SPY) | Each order's P&L at its first option expiry (today for stock only) across prices of its stock: lower prices on the left, higher on the right. Colours are the payoff heatmap's, blended into a smooth gradient: losses run yellow, orange, red and gains light green to deep green as the amount grows against the largest move on the bar, so a small capped gain next to a large possible loss stays light green, as it does on the heatmap. The small arrow above the bar points at today's price, and the figure above it is the return if the price stays there until expiry; thin ticks are breakevens. Hover for the end values and breakevens. Later expiries are valued by Black-Scholes; Polymarket legs are left out |
| **Correlation** | SPY / AAPL 0.72 | How closely two stocks' daily returns move together, from −1 to 1. Blue moves together, orange moves apart |

- **Adding a hedge should lower the daily 1σ.** A long put on a stock you hold, or a short position in something highly correlated, shows in green. If a "hedge" shows in red, it adds risk.
- **Two stocks with correlation near 1 are nearly the same bet.** Holding both does not diversify.
- **Risk share larger than exposure share** means that position is the volatile one.
- **The column is the quickest screen.** Sort Scan results by Portfolio risk / day to see which trades reduce the portfolio's risk.

### Limits

- **Delta is a straight-line view.** It is right for small moves; on large moves option exposure changes (gamma), so 1σ understates or overstates the risk of option-heavy portfolios.
- **The window is the last 252 shared trading days.** A stock with less history is left out and named under the panel.
- **Polymarket legs are not counted**, and Main can only place orders on the symbols it has scanned.

Code: `covarianceMatrix`, `portfolioRisk`, `tradeImpact` and `rowExposure` in `shared/quantStats.js`; holdings in `server/builder/portfolioRisk.js` from `GET /api/builder/portfolio-risk?with=…`; Builder row to paper order in `shared/paperFromRow.js`; panel in `src/components/PortfolioRiskView.jsx`; page in `src/builder/PaperPage.jsx`.

## Skew and kurtosis

**Status: built** (Builder panel). [Roadmap item 4](ROADMAP.md#4-skew-and-kurtosis).

<img src="../../images/en/topology/quant-skew-kurtosis.png" alt="Topology card: skew and kurtosis, with sample numbers" width="870">

Quantifies how lopsided and how fat-tailed a stock's returns are. Volatility treats a stock's daily moves as a normal curve; skew and kurtosis say how far the real moves differ from that curve, and so how much the volatility-based models in HedgeHub (expected value per buying power assumes lognormal prices) understate large moves.

Over the last 252 daily log returns $r_i$ (at least 60), with $z_i=(r_i-\bar r)/\sigma$ and $\sigma$ taken over $n$:

$$\gamma=\frac{1}{n}\sum z_i^{3},\qquad \kappa=\frac{1}{n}\sum z_i^{4}$$

A normal curve gives $\gamma=0$ and $\kappa=3$. By chance alone the two move by about $\sqrt{6/n}$ and $\sqrt{24/n}$ (0.15 and 0.31 for a year).

### In the product

**Main → Tail risk**, under Market vs specific risk. It shows the five figures below, a histogram of daily moves measured in standard deviations against a normal curve, and two conclusions: one on the tail shape and one on how the option market prices the downside.

<img src="../../images/product/main-tail-risk.png" alt="Tail risk panel for the demo AAPL: 1σ a day 1.01% (SPY 0.75%), annual vol 16.1% (SPY 11.9%), skew 0.00, kurtosis 3.9, tail days 1 down and 3 up, worst day −3.1%, put skew +5.5 points, histogram against a normal curve and SPY, conclusions Close to normal, Against SPY and Put pricing in line, each with Chinese below" width="100%">

### How to read the panel

| Figure | Example | Meaning |
|---|---|---|
| **1σ a day** | 1.01% / SPY 0.75% | One standard deviation of a day's move over the window; SPY's over the same days below it in purple. Every σ on the histogram is this size |
| **Annual vol** | 16.1% / SPY 11.9% | The same, annualised (× √252) |
| **Skew** | 0.00 | Negative: the big moves were mostly drops. Positive: mostly jumps up. 0 is balanced |
| **Kurtosis** | 3.9 | 3 is a normal curve. Higher means more very large moves (both ways) and fewer middling ones |
| **Tail days** | 1 down · 3 up | Days that moved more than 3 standard deviations. A normal curve expects about 0.3 a year on each side |
| **Worst day** | −3.1% | The largest one-day fall in the window; the small print gives its date and the best day |
| **Put skew** | +5.5 pts | Implied volatility of the put nearest 90% of spot minus at-the-money implied volatility, at the listed expiry nearest 30 days (7 to 120 days). How much extra the market charges for protection against a fall |

**The histogram.** Bars are days, grouped by how many standard deviations the stock moved. Under each σ mark is the day's move it stands for (the average day plus that many standard deviations); the stock's bars are coloured by how far the day moved, one shade per σ like the payoff heatmap: down days yellow (0 to −1σ), orange (−1σ to −2σ), red (−2σ to −3σ) and deep red beyond −3σ; up days light green through deep green beyond +3σ. The grey dashed line is what a normal curve would give; bars standing above it at the edges are the fat tails. The purple bar beside each bin is SPY over the same days, in SPY's own standard deviations and scaled to the same number of days, so you can see whether the stock's tails are its own or the market's (not drawn when the stock is SPY). Heights use a square-root scale so single tail days stay visible next to the crowded middle. Hover over any bin for a card with its total days and days per calendar month, for the stock and SPY side by side, plus the % move the bin covers for each.

**Against SPY** gives SPY's skew, kurtosis and tail days over the same days, and says whether the stock is more or less lopsided than the market (skew more than 0.25 apart) and whether its tails are fatter or thinner (kurtosis more than 25% apart). A stock whose tails match SPY's mostly carries the market's crashes, so an index hedge covers that part; tails fatter than SPY's are the stock's own.

**English and Chinese.** Every box label, legend item, conclusion and footnote shows its Chinese beside or under the English.

**Reading the chart, step by step.**

1. Look at the edges first. Past ±3σ the dashed line almost touches the axis: a normal curve expects about 0.3 days a year on each side. Any red or green bar out there means big moves came more often than the models assume.
2. Compare left with right (skew). More and longer bars on the left mean the big moves were mostly drops, and skew is negative.
3. Compare the middle with the shoulders (kurtosis). Middle bars above the line, bars around ±1σ to ±2σ below it and bars out at the edges are the usual "peaked with fat tails" shape of real stocks: quieter than the model most days, much wilder on a few. Kurtosis is then well above 3.
4. Compare with the purple bars. Tails like SPY's mostly come from the market, and an index hedge covers them; tails fatter than SPY's are the stock's own.
5. Read the conclusions on the right. They come from the same figures; the chart shows where they come from.

**What a negative skew means.** Skew is the average of z³, where z is each day's move in standard deviations. Cubing keeps the sign and blows up large values: one −4σ day adds −64, while ten +1σ days add only +10. So skew is set mostly by a few extreme days, and a negative skew means the extreme drops were bigger or more frequent than the extreme jumps. The typical shape is many small gains and an occasional large fall (a bad earnings report, a market panic). For hedging this means Black-Scholes and expected value per buying power, which assume symmetric moves, understate the chance of a big drop: puts and other downside protection are worth more than they show, and selling puts or short straddles carries more risk than they show. Judge it against the standard error (about ±0.15 for a year): −0.1 is effectively 0, and the panel only calls a heavy downside tail at −0.5 or below and at least two standard errors from 0. Most stocks and indices are mildly negative (SPY −0.27, AAPL −0.45, TSLA −0.61 over the last year), which is why out-of-the-money puts usually carry a premium and put skew is usually positive. A positive skew is the reverse: big jumps up beat big drops (NVDA +1.88), and selling calls gives up more than a normal curve suggests.

**The tail conclusion**, checked in this order:

| Conclusion | When | What it means |
|---|---|---|
| **Heavy downside tail** | Skew ≤ −0.5 and at least two standard errors from 0, or negative skew with at least 3 days below −3σ, at least three times the normal count and more than the days above +3σ | Large drops came more often than the models assume; protection is worth more than they show |
| **Upside tail** | Skew ≥ +0.5 and at least two standard errors from 0 | Large jumps up dominated; selling calls gives up more than it looks. If kurtosis is also 6 or more the text adds that a big drop is still more likely than volatility implies |
| **Fat tails both ways** | Kurtosis ≥ 6 | Big moves either way, more often than volatility alone suggests |
| **Close to normal** | None of the above | Volatility-based models describe the stock reasonably well |

**The put pricing conclusion** compares the put skew with the tail:

| Conclusion | When |
|---|---|
| **Puts look cheap for this tail** | Heavy downside tail, yet put skew below 2 vol points |
| **Puts look expensive for this tail** | No downside tail (skew above −0.2), yet put skew above 8 vol points |
| **Put pricing in line** | Otherwise |

The 2 and 8 point marks are a rough guide, not a measured history of the stock's own put skew; HedgeHub does not store that history yet.

### What real stocks look like

Computed on 11 December 2026 over the last 252 sessions:

| Stock | Skew | Kurtosis | Tail days (down / up) | Worst day | Conclusion |
|---|---|---|---|---|---|
| SPY | −0.27 | 7.2 | 3 / 1 | −4.4% | Heavy downside tail |
| AAPL | −0.45 | 6.2 | 3 / 1 | −7.4% | Heavy downside tail |
| TSLA | −0.61 | 6.4 | 3 / 1 | −14.5% | Heavy downside tail |
| MSFT | +0.87 | 12.1 | 1 / 2 | −10.0% | Upside tail |
| NVDA | +1.88 | 23.9 | 1 / 1 | −14.0% | Upside tail |

- **Every one has kurtosis well above 3.** Real daily returns have fatter tails than a normal curve, even for the index.
- **SPY, AAPL and TSLA had three days below −3σ each**, against about 0.3 for a normal curve: ten times as many large drops as volatility implies.
- **NVDA's skew is positive** because its biggest moves this year were jumps up, but its kurtosis of 24 means large moves of any kind were far more common than its volatility suggests.

### Limits

- One year of daily closes: a single crash or a single earnings jump moves the figures a lot. The standard errors in the small print show how much is noise.
- Moves between closes only; intraday swings and gaps that recover by the close do not count.
- Put skew uses one expiry and one strike, and needs the option chain to be loaded (the Open interest distribution panel loads it).
- Used by the Builder score since `studio-v2`: a heavy downside tail or fat tails tighten the suggested tail tolerance, and the loss numbers are built from the stock's own past windows, so the tail is in them directly. See [Builder score and loss estimates](../../builder-score.md).

Code: `returnShape`, `shapeVerdict`, `impliedPutSkew` and `putPricingVerdict` in `shared/quantStats.js`; the panel is `src/builder/TailRiskView.jsx`.

## Entropy and Gini

**Status: partly built.** Built on the open interest and volume distribution panels; the portfolio side is still planned. [Roadmap item 2](ROADMAP.md#2-entropy-and-gini).

<img src="../../images/en/topology/quant-entropy-gini.png" alt="Topology card: entropy and Gini concentration, with sample numbers" width="870">

Turns the spread of open interest across strikes, or of weight across a portfolio, into one concentration number from 0 to 100.

### In the product

The **Open interest distribution** and **Volume distribution** panels show two more figures in their summary row: **Concentration** and **Top 3 strikes**. They answer: is the open interest (or today's volume) spread over many strikes, or crowded at a few?

<img src="../../images/product/main-oi-concentration.png" alt="Open interest distribution panel for the demo AAPL: concentration 9 / 100, like 27 equal strikes of 37, top 3 strikes $226, $220, $215 with 19%" width="60%">

### How to read it

The example is the demo AAPL open interest panel above:

| Figure | Example | Meaning |
|---|---|---|
| **Concentration score** | 9 / 100 | 0 = spread evenly over every strike that has a value, 100 = all at one strike |
| **like N equal strikes** | like 27 equal strikes | The effective number of strikes: the spread is as even as 27 strikes holding exactly the same amount |
| **of M** | of 37 | How many strikes have any open interest (or volume) at all |
| **Top 3 strikes** | $226, $220, $215 · 19% | The three biggest strikes and their combined share of the total |

- **Compare N with M.** When N is close to M, the positions are spread out. When N is much smaller than M, a handful of strikes hold most of it, and the top 3 share says how much.
- **Calls and puts are added together** at each strike, over every expiry in the chosen horizon (1 year or 2 years).
- **Strikes are counted one by one**, even when the chart groups several strikes into one bar.
- **Hovering over Concentration** shows the raw entropy in bits and the Gini impurity. Gini is about 0.9 or more for nearly every liquid chain, so it is not shown on the panel itself.

What it is useful for:

- **Open interest** shows where existing positions sit. Crowded strikes are often watched as possible support, resistance or pin levels near expiry, and they usually have the most liquid contracts, which matters when choosing a hedge strike.
- **Volume** shows where today's trading is focused. Volume that is far more concentrated than open interest means today's activity is aimed at a few strikes.

### What real stocks look like

Computed from saved chains of 11 December 2026:

| Stock | Measure | Score | Like N equal strikes | Top 3 share |
|---|---|---|---|---|
| SPY | Open interest | 17 | 170 of 484 | 7% |
| SPY | Volume | 32 | 51 of 326 | 17% |
| TSLA | Open interest | 14 | 104 of 219 | 9% |
| TSLA | Volume | 38 | 25 of 188 | 37% |
| NKE | Volume | 34 | 12.5 of 46 | 57% |

- **Open interest is usually spread out** (scores of about 10 to 30): it builds up over months, across many expiries.
- **Volume is more concentrated** (about 20 to 40): the day's trading clusters near the current price.
- **The score is compressed.** Most liquid stocks land between 10 and 40, so compare a stock with itself over time, or with other stocks, rather than reading the number on its own.
- **A score near 100 with only one or two strikes** means very little trading, not a crowded bet. The "of M" figure shows this.

### Not built yet

The same measure on portfolio weight by sector, to replace the "low, medium, high" overlap label in portfolio impact.

Code: `concentration` in `shared/quantStats.js`; the per-strike totals in `distribution` in `shared/optionDistribution.js`.

## Sigmoid and cross-entropy

**Status: recording outcomes.** [Roadmap item 5](ROADMAP.md#5-sigmoid-and-cross-entropy). The model needs months of outcomes, so the first step, keeping them, runs now; nothing is shown in the product yet.

<img src="../../images/en/topology/quant-sigmoid.png" alt="Topology card: sigmoid and cross-entropy calibration, with sample numbers" width="870">

Converts the 0 to 100 Builder score into a probability checked against actual outcomes, and scores Polymarket odds, option-implied odds and each AI platform's forecasts on the same scale.

$$\hat p=\sigma(wx+b)=\frac{1}{1+e^{-(wx+b)}},\qquad CE=-\frac{1}{m}\sum_{j=1}^{m}\left[y_j\ln\hat p_j+(1-y_j)\ln(1-\hat p_j)\right]$$

x is the score, y is 1 when the row "did its job" and 0 when it did not, and $\hat p$ is the fitted probability. Cross-entropy is the average surprise: 0.693 (ln 2) is a coin toss, lower is better. A fit is only worth having if its cross-entropy is clearly below that of the base rate, the constant probability that ignores the score.

### The outcome ledger

Builder snapshots are deleted after 30 days, long before most rows expire. So every scored row is copied into a ledger that has no retention:

- **What is kept.** One entry per row per market day, so the five snapshots a day do not count five times. The scan kept is one taken during the regular session, where quotes are live: rows recorded while the market was closed stand only until that day's first in-session scan of the stock replaces them, and weekend days are not recorded (they would repeat Friday's close). The entry holds the score, its parts (protection, cost, upside, liquidity, catalysts, risk layer), DTE, IV, HV, IV rank and the position itself (legs, shares, prices, capital).
- **Rows with only a range.** Under `studio-v1` a row whose quotes were not verified had no single score, only a range. That was most option rows (3,652 of 4,312 hedge rows on 12 Dec 2026): quotes are only verified during the regular session, and the first scan of a New York day is always before the open. Those rows are kept, scored at the bottom of their adjusted range and marked as range-only. Since `studio-v2` a closed-market row gets one score from its closing quotes, and the ledger prefers the in-session scan.
- **Both formulas.** A `studio-v2` entry also holds the score without signals, the v1 score, the loss numbers (bad case, extreme case, chance of max loss), the signal view and the tail tolerance, so the two formulas are compared on the same rows. See [Builder score and loss estimates](../../builder-score.md).
- **The outcome.** Once a row's expiry has passed and a daily bar for that day exists, the hourly resolver adds the stock's close on the expiry day (or the last close before it, for a holiday), the position's P&L at that close, the P&L of the same shares held alone, the return on capital, and the lowest close on the way.
- **The first copy.** At start-up the ledger copies the scored rows of every snapshot still kept, once. On 12 Dec 2026 that was 5,187 entries from 14 stocks, back to 12 Nov 2026. The first of them expire on 18 Dec 2026.

### What "did its job" means

Three answers are kept for every resolved row, so any of them can be fitted:

| Label | Yes when | Fits |
|---|---|---|
| profit | The position made money at expiry | Income rows: covered call, cash-secured put, put credit spread |
| beatStock | The position did at least as well as the same shares held alone | Hedges: protective put, collar, put debit spread |
| withinTolerance | The loss at expiry stayed inside the tail tolerance the row was scored with (`studio-v2` rows only) | Any row: did the structure keep the tail as thin as the user asked |

Stock-only rows are recorded but left out of the fit, because their outcome only says whether the stock rose.

### Not built yet

- The panel in Main: score bands against how often each band did its job, with the fitted curve. It needs at least 100 resolved hedge rows; until then `GET /api/builder/outcomes/summary` reports the counts and the next expiry.
- Cross-entropy for Polymarket odds, option-implied odds and each AI platform's calls.
- Rows from the same stock and expiry on consecutive days are not independent, so the fit's real sample size is smaller than its count.

Code: `shared/scoreOutcomes.js` (entry, outcome, labels, sigmoid, cross-entropy, Brier score, logistic fit, score bands), `server/builder/outcomeLedger.js` (the ledger, in `data/builder-outcomes.db`). Tests: `tests/scoreOutcomes.test.js`.

## Text similarity

**Status: partly built.** Possible duplicates on Social & News are found this way; Daily desk topics and tracker matching are not. [Roadmap item 6](ROADMAP.md#6-text-similarity).

<img src="../../images/en/topology/quant-text-similarity.png" alt="Topology card: text similarity for merging topics, with sample numbers" width="870">

When AI platforms report the same event under different headlines, similarity would suggest merging the topics and linking new topics to the matching tracker item.

## Backtest best practices

**Status: partly built.** Results already carry `ENGINE_VERSION`. The held-out period, the count of configurations tried and the dated engine changes are planned: [roadmap item 7](ROADMAP.md#7-backtest-discipline).

<img src="../../images/en/topology/quant-backtest.png" alt="Topology card: backtest best practices, with sample numbers" width="870">

The backtest page as it is today:

<img src="../../images/product/main-backtests.png" alt="Backtest results page" width="100%">
