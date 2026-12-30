# 5 · Outputs

**English** · [中文](../../zh/topology/05-outputs/README.md) · [Back to README](../../../README.md) · Previous: [Logic](../04-logic/README.md) · Next: [Quant engine](../06-quant-engine/README.md)

The right column of the topology: the pages people use and the interfaces other programs use.

Everything shown in this section of the topology is built.

<img src="../../images/en/topology/section-outputs.png" alt="Topology cards: Main, Flex, Legacy, paper trading, admin and external interfaces" width="100%">

| Output | Address | What it is |
|---|---|---|
| [Main](#main) | `/builder` | Hedge scoring workspace. The home page |
| [Flex](#flex) | `/flex` | The same data in a rail-based layout |
| [Legacy](#legacy) | `/legacy` | Macro heatmap, original scanners, entry research |
| [Paper trading](#paper-trading) | in Legacy, and Portfolio in Main | Candidate to paper order |
| [Admin](#admin) | `/admin/*` | Analysis tasks, catalysts, users |
| [External interfaces](#external-interfaces) | | MCP tools, strategy query API, CSV export |

Switch between Main, Flex and Legacy with the control at the top right. All three are served from the same build.

## Main

Payoff heatmap, ranked results and a broker-style option chain. Open interest and volume distributions with unusual-volume marks. A tracker with pinned AI topics, backtests and the agent report. The [Social & News](../07-topic-radar/README.md) page shows how social-media and news topics develop over time. The [Seeking Alpha](../08-seeking-alpha/README.md) page holds the AI brief of your alert emails, charts, the inbox and ratings, and adds a ratings strip and a panel to each stock's page. The Polymarket page lists every open Polymarket bet about a stock, and the Polymarket odds panel on each stock's page shows what the price bets say: see [Bets about one stock](../01-data-sources/README.md#bets-about-one-stock).

More pages in the sidebar:

- **Market scan** (`/builder/market-scan`): the whole US market each hour of the session, marked for unusual volume and price behaviour. Live scans need Tiger.
- **Probabilities** (`/builder/probabilities`): what Polymarket, option prices and HedgeHub's model said about each price question, recorded twice each trading day and later compared with the real answer. Not a signal.
- **Economy** (`/builder/economy`): the macro heatmap, with live data only.
- **Portfolio** (`/builder/portfolio`): paper positions and portfolio risk.
- **Snapshots** (`/builder/snapshots`): pages saved by hand. Saved scans can also be played back, for the whole workspace or one panel.

<img src="../../images/product/main-market-scan.png" alt="Market scan page, in demo mode with sample data" width="100%">

<img src="../../images/product/main-workspace.png" alt="Main workspace" width="100%">

Backtests run repeated daily rules over historical stock prices with explicitly modelled options, and report final equity, maximum drawdown, win rate and Sharpe per stock:

<img src="../../images/product/main-backtests.png" alt="Backtest results" width="100%">

Main works on a phone and iPad and installs to the home screen:

<img src="../../images/product/mobile-main.png" alt="Main on a phone" width="300">

## Flex

A monitored-stock rail with selectable tiles, the agent valuation panel and the company summary. Tabs for Overview, Stock & options, Distributions and Events.

<img src="../../images/product/flex-stock-options.png" alt="Flex Stock and options tab with agent valuation, technicals and options analytics" width="100%">

<img src="../../images/product/flex-distributions.png" alt="Flex Distributions tab" width="100%">

## Legacy

- Macro heatmap with live M2.
- Scanners: Covered Income, Delta Hedge, Vol Crush, TradingView Finder.
- Entry research with six views and saved snapshots. See [entry-research.md](../../entry-research.md).

Legacy has no demo mode, so it needs a signed-in session and live data. The screenshots below are from a live session.

<img src="../../images/product/legacy-macro-heatmap.png" alt="Legacy macro heatmap: Global Risk Markets, with stocks, bonds, commodities, forex and crypto sized by value" width="100%">

<img src="../../images/product/legacy-money-supply.png" alt="Legacy macro heatmap: money supply and official reserves, with M2 and M1 by region and central bank balance sheets" width="100%">

<img src="../../images/product/legacy-tradingview-finder.png" alt="Legacy TradingView Finder: scan filters, current market regime and ranked option strategies" width="100%">

## Paper trading

A scanner candidate can be promoted to a paper trade. The live portfolio streams to the browser. Syncing with IBKR and TWS is switched off in the current version.

## Admin

- Analysis tasks with 12 schedule templates, the Daily desk, Social & News, Seeking Alpha brief and Stock risk assessment prompts, the risk assessment list, and the Daily desk status panel.
- Catalysts calendar and user management.

The Daily desk status panel shows what each AI platform last wrote in its lane and when:

<img src="../../images/product/admin-daily-desk-status.png" alt="Admin Daily desk status: Gemini, Grok, Claude and ChatGPT lanes with their topics, weights and stances" width="100%">

The schedule templates produce a prompt to paste into a scheduled task on each platform:

<img src="../../images/product/admin-schedule-templates.png" alt="Admin AI schedule templates: template list, fields and the prompt to paste" width="100%">

## External interfaces

- **MCP tools**: ten tools let AI platforms read and write topics, tasks, analysis snapshots, the Seeking Alpha brief and risk assessments. See [AI research](../02-ai-research/README.md#daily-desk-four-ai-platforms), [Social & News](../07-topic-radar/README.md#2--file) and [Seeking Alpha](../08-seeking-alpha/README.md#3--brief).
- **Strategy query API** with per-user API keys, described in [gpt-strategy-query-openapi.json](../../gpt-strategy-query-openapi.json).
- **CSV export** from the results table.

## Greeks reference

<img src="../../images/en/topology/section-greeks.png" alt="Topology card: Greeks reference table with formulas" width="100%">

| Greek | Question it answers | In HedgeHub |
|---|---|---|
| Δ Delta | How much the option moves when the stock moves $1 | Sizes a hedge: one contract with delta −0.40 offsets about 40 shares. The Delta Hedge choice and scenario P&L start from it |
| Γ Gamma | How fast delta itself changes | The second term of scenario P&L, and what the Delta Hedge scan looks at alongside straddle liquidity |
| 𝒱 Vega | How much the option moves when implied volatility moves | Where IV rank pays off: at a high rank, selling vega profits if IV falls back |
| Θ Theta | How much value the option loses each day | The income in Covered Income and cash-secured puts, and the running cost of a protective put |
| ρ Rho | How much the option moves when interest rates move | Shown as a chain column only where the provider supplies it. Scenario maths does not use it |

The relationship between them is the Black-Scholes equation rewritten in Greeks: time decay is the price paid for gamma.
