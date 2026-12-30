<div align="center">

# HedgeHub

**An options and hedging workstation: live option chains, scored hedge candidates, AI research lanes and prediction-market odds on one self-hosted stack.**

**English** · [中文](docs/zh/README.md)

![Node](https://img.shields.io/badge/Node-Express-3c873a)
![React](https://img.shields.io/badge/React-18-61dafb)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%20%2B%20TimescaleDB-336791)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ed)
![MCP](https://img.shields.io/badge/MCP-server-a78bfa)

<img src="docs/images/product/main-workspace.png" alt="HedgeHub Main workspace showing AI tracking, agent valuation, key levels and Seeking Alpha ratings" width="100%">

<sub>Main workspace in demo mode. Product screenshots in this repository use the built-in sample data, except the payoff heatmap, the open interest, volume and capital flow panels, and the Legacy and Admin pages, which show live data.</sub>

</div>

## What it does

- **Scores hedges from real quotes.** Seven option templates (collar, protective put, covered call and more) are built from the live chain, bought at the ask and sold at the bid, then scored 0 to 100. The base is protection, cost, upside and liquidity; signals from research and capital flow, your own catalysts, support levels and dated events then move it up or down.
- **Says what a bad outcome looks like.** Beside the maximum loss, every row shows a bad case (1 in 20) and an extreme case (1 in 100), worked out from the stock's own price history and today's volatility.
- **Scans the whole US market.** Once an hour during the session, about 2,350 stocks and ETFs are checked for unusual volume and price behaviour.
- **Shows where the option market is positioned.** Open interest, volume, unusual-volume marks and order-size capital flow by strike and expiry.
- **Runs an AI research desk.** Four AI platforms each own a research lane and write market topics back through an MCP server. A 12-role TradingAgents workflow produces a rating, a price target and the evidence behind it.
- **Follows topics over time.** Social & News keeps a structured AI analysis snapshot of each social-media and news topic per run, and draws attention, sentiment, links between topics and tickers, and each topic's version history.
- **Reads your subscription research.** Alert emails from a Seeking Alpha subscription are pushed in as they arrive. Twice a day an AI files a brief of them, and the page adds charts, a searchable inbox and the three Seeking Alpha ratings per stock.
- **Compares option prices with event odds.** Polymarket markets are matched to a stock's price thresholds for threshold hedges and probability-mismatch checks. Each stock's page shows the odds Polymarket gives its price by date, and a Polymarket page lists every open bet about the stock.
- **Keeps a record to be judged by.** Twice each trading day it writes down what Polymarket, option prices and its own model say about each price question, then adds the real answer. Scored rows are checked against their result after expiry in the same way.
- **Lets a person review and edit.** Anything an AI writes can be reviewed and edited by a person. Only then is it passed to the other AI workflows as evidence for their analysis.

Try it without any account or data feed: start the app and open `/builder?demo=1`.

## System topology

The whole system is drawn as one map. Data flows left to right: sources, AI research and runtime, logic, outputs. The quant engine band sits underneath.

<a href="docs/images/en/topology/overview-full.png"><img src="docs/images/en/topology/overview.png" alt="HedgeHub system topology: data sources, AI research, runtime and storage, logic, outputs" width="100%"></a>

<sub>Click the image for the full map including the quant engine band. The interactive, zoomable version is [docs/hedgehub-system-map.html](docs/hedgehub-system-map.html) (download and open in a browser).</sub>

Each part of the map is shown on its own below, re-arranged to fit the page, and has its own page with an explanation and product screenshots. The small map at the top right of each image shows where the part sits on the full topology. Click any image to see it full size.

| # | Section | What it covers | Status |
|---|---|---|---|
| 1 | [Data sources](docs/topology/01-data-sources/README.md) | Tiger, Yahoo, Stooq, CoinGecko, Polymarket, TradingView, global M2, social feeds, manual input | Built. Rest of World M2 is a partial sum: [roadmap](docs/topology/01-data-sources/ROADMAP.md) |
| 2 | [AI research](docs/topology/02-ai-research/README.md) | Daily desk on four AI platforms, stock risk assessment, MCP server, TradingAgents 12-role workflow | Built |
| 3 | [Runtime and storage](docs/topology/03-runtime-storage/README.md) | Docker Compose services, background jobs, PostgreSQL + TimescaleDB, SQLite files | Built |
| 4 | [Logic](docs/topology/04-logic/README.md) | Builder score and loss numbers, covered-income score, scanner intelligence, IV rank, hedge choices, distributions, pricing | Built. Two hedge choices are planned: [roadmap](docs/topology/04-logic/ROADMAP.md) |
| 5 | [Outputs](docs/topology/05-outputs/README.md) | Main (with Market scan, Polymarket and Probabilities pages), Flex and Legacy interfaces, paper trading, admin, MCP and API, Greeks reference | Built |
| 6 | [Quant engine](docs/topology/06-quant-engine/README.md) | Volatility and Sharpe, beta, covariance, skew and kurtosis, entropy, calibration, text similarity, backtest practice | Volatility and Sharpe, market beta and specific return, covariance and portfolio variance, and skew and kurtosis are built; entropy and Gini and text similarity are partly built. The others are planned: [roadmap](docs/topology/06-quant-engine/ROADMAP.md) |
| 7 | [Social & News](docs/topology/07-topic-radar/README.md) | Deep-analysis snapshots filed through the MCP server, and the page that draws them: attention stream, sentiment ladder, movers, sentiment and momentum map, ticker × topic links, strongest links, focused network, lifecycle timeline | Built. Additions under consideration: [roadmap](docs/topology/07-topic-radar/ROADMAP.md) |
| 8 | [Seeking Alpha](docs/topology/08-seeking-alpha/README.md) | Alert emails pushed in by a Cloudflare Email Worker, the twice-daily AI brief, and the page: brief, charts, inbox and imported ratings | Built. Newsletters and digests are not read item by item yet: [roadmap](docs/topology/08-seeking-alpha/ROADMAP.md) |

### Data sources

Six groups of external feeds: market data, prediction markets, strategies and calendars, macro, social and manual input. [Read more →](docs/topology/01-data-sources/README.md)

<img src="docs/images/en/topology/section-data-sources.png" alt="Data sources" width="100%">

### AI research · Daily desk

Four AI platforms each own a research lane and write market topics back through the MCP server. [Read more →](docs/topology/02-ai-research/README.md)

<img src="docs/images/en/topology/section-ai-daily-desk.png" alt="AI research · Daily desk" width="100%">

### Social & News

A separate deep-analysis lane. An AI files one structured snapshot per topic per run, and the page draws the series in eight views. [Read more →](docs/topology/07-topic-radar/README.md)

<img src="docs/images/en/topology/section-topic-radar.png" alt="Social & News" width="100%">

### Seeking Alpha

A lane for subscription research. Alert emails are pushed in as they arrive, an AI files a brief twice a day, and ratings are imported from the portfolio export. The Seeking Alpha site is never fetched. [Read more →](docs/topology/08-seeking-alpha/README.md)

<img src="docs/images/en/topology/section-seeking-alpha.png" alt="Seeking Alpha" width="100%">

### AI research · TradingAgents

Twelve roles in five stages, from evidence gathering to the final rating. [Read more →](docs/topology/02-ai-research/README.md#tradingagents)

<img src="docs/images/en/topology/section-tradingagents.png" alt="AI research · TradingAgents" width="100%">

### Runtime and storage

The Docker Compose services and background jobs, and the databases and files they read and write. [Read more →](docs/topology/03-runtime-storage/README.md)

<img src="docs/images/en/topology/section-runtime-storage.png" alt="Runtime and storage" width="100%">

### Logic

How raw data becomes ranked hedge candidates: scoring, volatility, hedge choices, distributions and pricing. [Read more →](docs/topology/04-logic/README.md)

<img src="docs/images/en/topology/section-logic.png" alt="Logic" width="100%">

### Outputs

The three interfaces, paper trading, admin, and the MCP and API interfaces. [Read more →](docs/topology/05-outputs/README.md)

<img src="docs/images/en/topology/section-outputs.png" alt="Outputs" width="100%">

### Greeks

What each Greek measures and where HedgeHub uses it. [Read more →](docs/topology/05-outputs/README.md#greeks-reference)

<img src="docs/images/en/topology/section-greeks.png" alt="Greeks" width="100%">

### Quant engine

Eight risk measures. Volatility and Sharpe, market beta and specific return, covariance and portfolio variance, and skew and kurtosis are built; entropy and Gini and text similarity are partly built; the others are planned and their example panels show sample numbers. [Read more →](docs/topology/06-quant-engine/README.md)

<img src="docs/images/en/topology/section-quant-engine.png" alt="Quant engine" width="100%">

## Product tour

### Payoff heatmap and hedge choices

Pick a candidate and see its modelled profit and loss across price and date, next to the hedge choices that produced it. Shown here: a Polymarket Hedge on SPY, pairing a prediction-market position with an option leg, with the scanned results below.

<img src="docs/images/product/main-payoff-hedges.png" alt="Polymarket plus option payoff heatmap, hedge choices panel and scanned option results" width="100%">

**The percentage in each cell** is the chance that the stock price touches that row's price at some point between today and that column's date.

- The row at today's price always reads 100%, because the price is already there.
- The further a row is from today's price, the smaller the number.
- Reading a row left to right, the number only goes up: more days give the price more time to get there.

Example: the cell showing `US$1,427 35%` under 23 Dec means that if the stock is at US$690.35 on 23 Dec, the modelled profit is US$1,427, and there is about a 35% chance the price touches US$690.35 by then. The percentages come from simulated price paths based on implied volatility, so they are estimates.

### Open interest, volume and capital flow

<img src="docs/images/product/main-distributions.png" alt="Open interest and volume distribution by strike range with unusual-volume marks, the stock volume layer and net capital flow lanes" width="100%">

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

### AI catalyst tracker

Market topics written by the AI desk, plus tracked catalysts sorted into bullish, neutral and bearish. Each tracked item adds or removes points from the score only after it is reviewed.

<img src="docs/images/product/main-ai-tracker.png" alt="AI catalyst tracker with market topics and tracked items" width="100%">

### Social & News

How much attention each social-media and news topic holds, which way sentiment leans, how topics link to one another and to tickers, and how each has changed. Readings are AI assessments. A fresh snapshot that names a stock counts toward the signal part of that stock's score. The screenshot shows the built-in sample data. [How each view is calculated →](docs/topology/07-topic-radar/README.md#the-page)

<img src="docs/images/product/main-topic-radar.png" alt="Social & News page with the attention stream, in demo mode with sample data" width="100%">

### Seeking Alpha

A read of your Seeking Alpha alert emails, written by an AI before the open and after the close: the mood of the emails, the themes they share, what they say about your stocks and the headlines that are easy to miss. Three more tabs hold charts counted from the AI's tags, every email, and the Quant, SA Analysts and Wall Street ratings. The brief is a summary of email text. The ratings, their changes and a brief that names a stock count toward the signal part of that stock's score. The screenshot shows the built-in sample data. [What each tab shows →](docs/topology/08-seeking-alpha/README.md#the-page)

<img src="docs/images/product/main-seeking-alpha.png" alt="Seeking Alpha page on the Brief tab, in demo mode with sample data" width="100%">

### Polymarket

What Polymarket's bets say about a stock's price: the chance it closes above each price on a date, with the median close and the 10%–90% range read off that curve, and the chance each price is touched before then. A line from option prices at one flat implied volatility is drawn beside it as a yardstick. The same panel sits on each stock's page; the Polymarket page adds every open bet about the stock, sorted into price, earnings and company bets. Odds are prices people are trading at, not a forecast, and do not feed position scoring. The screenshot shows the built-in sample data. [Which bets are read, and how →](docs/topology/01-data-sources/README.md#prediction-markets)

<img src="docs/images/product/main-polymarket.png" alt="Polymarket page with the price outlook and the open bets about a stock, in demo mode with sample data" width="100%">

### Market scan

Once an hour during the US session HedgeHub reads the whole market above a size floor and marks unusual trading: a volume surge with a flat price, a breakout on volume, a quiet and tight range, a dip on low volume. Each pattern says that trading is unusual, not which way the price goes next. One click adds a stock to the monitored list. Live scans need a Tiger account. The screenshot shows the built-in sample data.

<img src="docs/images/product/main-market-scan.png" alt="Market scan page listing stocks by activity score with their volume and price patterns, in demo mode with sample data" width="100%">

### Probabilities

For every price question Polymarket lists on a followed stock, three answers side by side: Polymarket's, the one option prices imply, and HedgeHub's own model. They are written down twice each trading day, before the outcome is known, and the real answer is added afterwards. Nothing here is a signal; it is a record for finding out which of the three to trust. The screenshot shows the built-in sample data.

<img src="docs/images/product/main-probabilities.png" alt="Probabilities page comparing Polymarket, option and model probabilities for one stock, in demo mode with sample data" width="100%">

### Flex interface

The same data in a denser layout, with a stock rail and a scanner view that explains why a candidate ranks where it does.

<img src="docs/images/product/flex-scanner.png" alt="Flex scanner with scanned option results and score breakdown" width="100%">

### Backtests

<img src="docs/images/product/main-backtests.png" alt="Backtest results per stock with equity curve, drawdown, win rate and Sharpe" width="100%">

### Phone and tablet

The Main interface works on a phone or iPad and installs to the home screen.

<img src="docs/images/product/mobile-main.png" alt="Main workspace on a phone" width="300">

## Prerequisites and reference prices

**To try it out you need nothing but Docker, or Node.js 22.** Demo mode runs on built-in sample data, and without any account quotes fall back to Yahoo, Stooq, CoinGecko and Polymarket, which are free.

Everything below is optional. Each item switches on one part of the system, and you can add them one at a time.

| Subscription or account | What it switches on | Reference price |
|---|---|---|
| Tiger Brokers account with OpenAPI and API quote permissions | Live option chains, IV history, price bars and capital flow | The account and the API are free. API quotes are bought separately from the ones in the app: US options Level 1 is about US$1.99 a month; Nasdaq Basic for US stock quotes is US$35 for 30 days (US$105 for 90 days, US$385 for 365 days). See [Tiger's market data fees](https://docs.itigerup.com/docs/fee) |
| ChatGPT Plus | Daily desk: overall market view | About US$20 a month |
| SuperGrok | Daily desk: social sentiment, and Social & News | About US$30 a month |
| Seeking Alpha subscription | The Seeking Alpha page: brief, charts, inbox and ratings | See seekingalpha.com for the current price |
| Claude Pro | Daily desk: deep research | About US$20 a month, or US$17 a month billed yearly |
| Google AI Pro (Gemini) | Daily desk: news and calendar | About US$19.99 a month |
| An API key for a large language model | TradingAgents stock research | Pay per use, depending on the model. Free with a local model through Ollama |
| Cloudflare account and a domain name | The tunnel that lets the AI platforms reach the MCP server, and the Email Worker that receives Seeking Alpha alerts | The tunnel is free. A domain is roughly US$10 a year |
| X API | Social feed, off by default | Pay per use with no monthly fee: US$0.005 per post read. HedgeHub reads up to 100 posts per query, about US$0.50; ten queries a day comes to roughly US$150 a month. See [X API pricing](https://docs.x.com/x-api/getting-started/pricing) |

- The four AI subscriptions are independent. Each one runs its own lane of the Daily desk, so you can start with one. All four together come to about US$90 a month.
- Each AI platform decides which plans may run scheduled tasks and connect to a custom MCP server, and these rules change. Check the platform's own plan page, and run the prompt by hand once before scheduling it.
- Prices are US list prices before tax, checked in December 2026. They are for reference only and vary by country.

## Quick start

```bash
npm install
npm run dev
```

- frontend: `http://localhost:5173`
- backend: `http://localhost:8787`
- sample data, no sign-in: `http://localhost:5173/builder?demo=1`

Docker:

```bash
cp .env.compose.example .env
docker compose pull
docker compose up -d
```

The Tiger market-data bridge, TradingAgents and the MCP server are optional Compose profiles. Without them, quotes fall back to Yahoo and Polymarket and the AI panels report themselves as unconfigured. Full instructions, database modes, image publishing and the Nginx example are in the [deployment guide](docs/deployment.md).

Run the regression tests with `npm test`.

## Three interfaces

Switch with the **Main | Flex | Legacy** control at the top right. All three are served from the same build and process.

| Interface | Address | Best for |
|---|---|---|
| Main | `/builder` (also `/`) | Hedge scoring, payoff heatmap, distributions, market scan, probabilities, AI tracker, backtests, portfolio |
| Flex | `/flex` | The same data in a denser, rail-based layout |
| Legacy | `/legacy` | Macro heatmap, the original scanners, entry research, paper trading |

Admin pages are at `/admin/*`.

**Legacy: macro heatmap**

<img src="docs/images/product/legacy-macro-heatmap.png" alt="Legacy macro heatmap of global risk markets" width="100%">

**Admin: Daily desk status**

<img src="docs/images/product/admin-daily-desk-status.png" alt="Admin Daily desk status with the four AI platform lanes" width="100%">

## Documentation

| Topic | Document |
|---|---|
| Deployment, database modes, image publishing | [docs/deployment.md](docs/deployment.md) |
| Strategy Studio setup and data notes | [docs/strategy-studio.md](docs/strategy-studio.md) |
| Database schema and migration | [docs/database.md](docs/database.md) |
| Scanner architecture | [docs/scanner-architecture.md](docs/scanner-architecture.md) |
| Scoring system (Legacy) | [docs/scoring-system.md](docs/scoring-system.md) |
| Builder score and loss estimates | [docs/builder-score.md](docs/builder-score.md) |
| Volatility regime | [docs/volatility-regime.md](docs/volatility-regime.md) |
| Entry research and Tiger data | [docs/entry-research.md](docs/entry-research.md) |
| UI architecture | [docs/ui-architecture.md](docs/ui-architecture.md) |
| GPT strategy query API (OpenAPI) | [docs/gpt-strategy-query-openapi.json](docs/gpt-strategy-query-openapi.json) |

## What is not built yet

The topology shows a few things that are designed but not finished. Each has a roadmap page:

- [Data sources roadmap](docs/topology/01-data-sources/ROADMAP.md): a more current Indonesia figure and more economies in Rest of World M2.
- [Logic roadmap](docs/topology/04-logic/ROADMAP.md): the Macro Breakout and Calendar Spread hedge choices, and pricing limits.
- [Quant engine roadmap](docs/topology/06-quant-engine/ROADMAP.md): entropy and Gini, calibration, text similarity and backtest discipline.
- [Social & News roadmap](docs/topology/07-topic-radar/ROADMAP.md): tuning the duplicate suggestions, lead and lag arrows, a price line on the timeline, and calibrating the projection weights.
- [Seeking Alpha roadmap](docs/topology/08-seeking-alpha/ROADMAP.md): newsletters and digests, and what is still unverified about the rating changes read from emails. Real portfolio exports have been imported and all three rating columns were found; a real export's header row still has to be added to the tests.

## Disclaimer

HedgeHub is a personal research tool. Scores are heuristics, not probabilities of profit. Modelled prices are estimates and never stand in for market quotes. Nothing here is investment advice.
