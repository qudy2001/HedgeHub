# Alpha books

**English** · [中文](zh/alpha-books.md) · [Back to README](../README.md)

Three stock books, each picked by hand from its own daily scan of the whole US market and scored on the same eight measures as you pick: a **growth book** for a rising market, a **bear book** for a falling one, and a book of **blow-off shorts**. Main → Alpha books.

<img src="images/product/main-alpha-books.png" alt="Alpha books page in demo mode: market regime, the three books, the scan funnel, the candidate table with P/E and the growth book's eight scores" width="100%">

<sub>Demo mode, sample data.</sub>

The page is a funnel. A scan ranks every liquid stock and keeps a few hundred candidates; you pick 15 to 30 of them into a book; the book's total and its eight scores change with every pick; and the page lists the additions and swaps that would lift the total. Picking a stock also puts it into **AI tracking**, and its scores move as topics, Social & News snapshots and AI risk grades arrive for it.

Twenty names is a hand-picked book, not a factor portfolio. Factor returns only show reliably across hundreds of positions, so here the factors are used to rank candidates and the risk measures to keep the book balanced. Nothing on this page is a forecast, and none of the weights has been fitted to outcomes yet.

## The three books

| Book | Side | Default size | What it is for | Scores that weigh most |
|---|---|---|---|---|
| Growth | Long | 20 | A rising market: the strongest growth, quality and trend in each sector | Growth engine 22, Potential growth 22, Sector engine 15 |
| Bear | Long | 20 | A falling market: low beta, calm, profitable names | Crash resistance 28, Potential drawdown 20, Market risk 12, Balance 12 |
| Blow-off shorts | Short | 15 | Stocks that ran far in a short time, new listings included, once they have turned | Exhaustion 26, Potential fall 24, Squeeze resistance 12 |

Each book has its own candidates, picks and target size (10 to 30). Weights inside a book are equal, or risk-balanced: each stock's weight is in proportion to 1 ÷ its volatility, so calmer stocks get more capital and each adds a similar amount of risk.

## Step 1: the market scan

Once a day after the US close the whole market is read in one request and three candidate lists are built. On 23 December 2026:

| Stage | Count | Rule |
|---|---|---|
| Universe | 1,682 | US-listed common stocks with a market value of $2B or more, the floor the hourly [market scan](scanner-architecture.md) uses |
| Liquid | 1,236 | Price $5 or more and $50M or more traded a day (30-day average) |
| Growth candidates | 150 | Ranked by the growth composite; the best 9 of every sector first, then the best of the rest, at most 24 a sector. The stocks the desk already follows are added |
| Bear candidates | 80 | Beta under 1.1 (875 stocks), ranked by the bear composite; 3 to 16 a sector |
| Blow-off candidates | 60 | 66 stocks ran far and are still extended; the top 60 by the blow-off composite |

Every input is a rank among the liquid stocks, from 0 to 1; a missing value counts as 0.5.

| Composite | Made of |
|---|---|
| Growth | 30% growth (revenue growth 60%, earnings growth 40%) · 25% quality (return on invested capital 40%, net margin 30%, free-cash-flow margin 30%) · 25% trend (6 months 40%, 12 months 35%, price over its 200-day average 25%) · 10% analysts (target upside 60%, rating 40%) · 10% calm (low monthly volatility) |
| Bear | 30% low beta · 25% calm · 25% quality · 10% dividend yield · 10% 12-month performance |
| Blow-off | 35% size of the run (the six-month high against the price a year ago) · 20% volatility · 20% weak quality · 15% listed under two years · 10% price to sales |

A stock is a blow-off candidate when it is up 50% in three months, or 90% in six, or 60% above its 200-day average, or its six-month high was 120% above the price a year ago and it is still 20% above its 200-day average, or it listed under two years ago, is up 40% since and, once it has a 200-day average, is 10% above it.

What you already hold in a book stays a candidate of that book when it drops out of the scan, so it can still be scored and sold.

## Step 2: the eight scores

Each is 0 to 100. A book's total is their weighted average. Risk numbers (beta, volatility, correlation, risk share) use the last 104 weekly returns; crash, rally and drawdown numbers use all five years.

| Score | Long books | Short book (its name there) |
|---|---|---|
| **Sector exposure** | 100 less 3 points for every percentage point a sector is above the cap (25%), less 8 for every sector short of the minimum held (5 growth, 4 bear) | *Theme exposure*: the same with a 30% cap and 3 themes |
| **Market risk** | Beta against SPY. 100 inside the book's band (0.9 to 1.2 growth, under 0.6 bear), less 2 points per 0.01 outside | Beta of the stocks you are short. 100 between 0.5 and 1.3, less 1 point per 0.01 outside |
| **Crash resistance** | Expected loss as a multiple of SPY's in a sell-off: 0.5× scores 100, 1.0× 50, 1.5× 0 | *Squeeze resistance*: expected rise as a multiple of SPY's in a rally: 0.5× scores 100, 1.5× 50, 2.5× 0 |
| **Growth engine** | Expected gain as a multiple of SPY's in the weeks SPY rose: 1.0× scores 50, 1.5× 100 | *Crash engine*: expected fall as a multiple of SPY's in a sell-off: 1.5× scores 50, 2.5× 100 |
| **Sector engine** | Each holding's lead over its sector ETF in six months (60%) and that sector's lead over SPY (40%), as ranks | *Exhaustion*: how far each stock has turned: distance below its high (50%, full at 30%), below its 50-day average (30%), down over a month (20%) |
| **Balance** | Half how evenly risk is spread (the number of equal positions the risk shares are worth ÷ the number held), half the diversification ratio (weighted average volatility ÷ book volatility: 1 scores 0, 2 scores 100) | The same |
| **Potential growth** | Analyst target upside 35%, revenue growth 25%, earnings growth 15%, 12-month momentum less the last month 25%, as ranks among all candidates; then the desk's signal | *Potential fall*: distance above the 200-day average 45%, size of the run 25%, weak quality 20%, price above analyst targets 10%; then the desk's signal and AI risk grade |
| **Potential drawdown** | The worst fall from a peak, as a percentage: 15% scores 100, 37.5% 50, 60% 0; then the AI risk grades | *Potential squeeze*: the worst 13 weeks against you: 10% scores 100, 35% 50, 60% 0 |

"A sell-off" is SPY's worst 15% of weeks in five years (39 of 261), "a rally" its best 15%.

Each stock has its own eight scores inside the book, shown as a strip of eight cells and in full when you click a row. Three differ from the book's: a stock's sector score is 100 with its sector empty, 50 at the cap and 0 at twice the cap; its balance score is 100 × (1 − its average correlation with the other holdings), reduced when it carries more risk than its weight; and its own fall is judged on a wider scale (20% scores 100, 55% 50, 90% 0), because one stock falls further than a book.

**Fit** in the candidate table is the change in the book's total if you add that stock. It depends on what you already hold, which is why the list re-ranks after every pick.

### Three rules that keep the scores honest

1. **Hindsight.** The scans pick stocks partly for how they did, so their behaviour in past sell-offs flatters them. Every measured capture ratio is averaged half and half with beta, and the drawdown used is the worse of the measured one and a stress estimate: the book's volatility × the ratio of SPY's worst fall to SPY's own volatility (about 1.4). For the short book the stress is a 1-in-100 quarter at the book's volatility. The page shows both numbers.
2. **Timing.** A short is only suggested once the stock has turned: 10% below its 52-week high and either below its 50-day average or down over a month, or 20% below its high. Shorting a stock still at its high is where squeezes happen. The rest are marked **watch**; you can still pick one by hand, and the page flags it.
3. **Fresh evidence.** With nothing on the desk about a stock, it is scored on price and fundamentals alone and is never marked down for the silence. See the next section for what moves when data arrives.

## AI tracking and Social & News

Picking a stock is what starts its tracking. When an admin adds a stock to a book:

- it joins the **risk assessment list** (Admin → Analysis tasks), so the "Stock risk assessment" task grades it on its next run. A stock this page put on the list is taken off again when nobody holds it any more; one an admin added by hand is left alone;
- it joins the **portfolio list** the AI lanes read through the `list_portfolio_stocks` connector tool.

Another user's picks are saved and scored but not sent to the AI lanes: those runs cost the owner time and money.

### Pointing the AI lanes at the books

The other prompt templates carry their tickers in the prompt. The **Portfolio stocks: AI tracking and Social & News** template (Admin → Analysis tasks → Stocks) asks HedgeHub instead, a few stocks per run. Schedule it once per lane:

| Lane | Platform | What a run writes | A stock is due when |
|---|---|---|---|
| AI tracking | The one that does your research | One topic per stock: its "TICKER: overall outlook" topic, created if missing | No ticker topic covers it, or the newest is over 3 days old |
| Social media | Grok | One Social & News snapshot per stock, under a social topic about it | No social snapshot, or the newest is over 2 days old |
| News | Any platform with web search | One Social & News snapshot per stock, under a news or outlook topic | No news snapshot, or the newest is over 2 days old |

Each run takes the stocks that lane has never covered first, longest in the books first, then the ones it covered longest ago. A newly picked stock is therefore at the front of every lane. Refresh the HedgeHub connector's tools on each platform once, so `list_portfolio_stocks` appears.

### How the scores follow

Every minute the page asks for what the desk holds on each candidate, and re-scores when it changes:

| Data | What it moves | By how much |
|---|---|---|
| AI topics, Social & News snapshots, Seeking Alpha ratings and briefs | Potential growth (long), Potential fall (short) | The stock's lean from −1 (bearish) to +1 (bullish), the same reading the [Builder score](builder-score.md) uses, × 30 points. A bullish lean adds to a long's potential growth and takes away from a short's potential fall |
| AI risk assessment | Potential drawdown (long), Potential fall (short) | Each tail-tolerance point of the assessment (grade 3 and up, weighted by conviction and age) takes 3 points off a long's drawdown score and adds 1.5 to a short's potential fall |

Each holding shows three lights: AI tracking has topics on it, Social & News has snapshots of it, it has a fresh AI risk grade. Empty lights fill in as the data arrives. Hover for the dates.

## Suggestions and flags

- **Add**: while a book is under its target, the three additions that lift the total most, with the scores that gain.
- **Swap**: a swap is listed only when it lifts the total by 1 point or more, so small daily wobbles do not make you trade. One swap per incoming stock.
- **Suggest N** builds a book from empty, one best addition at a time. It is a starting point to change by hand.
- **Worth a look** lists a sector over its cap, a holding carrying twice its share of risk, a short picked before it turned, a desk signal against your side, a high AI risk grade, earnings within three weeks, a 180-day lock-up ending near now, and the holdings nothing has arrived for yet.

## Market regime and the split of capital

Up to four readings, each scaled from −1 (bear) to +1 (bull) and averaged: SPY against its 200-day average (±5% is the full scale), SPY below its 52-week high (0% is +1, −15% is −1), the share of liquid stocks above their 200-day average (30% to 70%), and the desk's regime topic (bullish less bearish, ±30). The shorts get 10% of capital, rising to 20% in a full bear reading; the rest is split between Growth and Bear, from 90:10 to 10:90.

This is a starting rule. It has not been tested against later returns.

## Data, refresh and settings

- **Sources.** The universe comes from the public stock screener the app already uses for single-stock fundamentals, in one request. Price history is five years of dividend-adjusted daily closes from Yahoo, one request per candidate, paced; a stock Yahoo cannot serve falls back to the app's public history. No account is needed. A stock listed inside the five years takes its sector ETF's return for the weeks before its listing, and the page says so.
- **Schedule.** Once at start-up when there is no data yet, then every weekday after 17:30 New York. A refresh takes about two minutes (256 candidates on 23 December 2026). An admin can start one with **Refresh scan**. A failed refresh keeps the last data set and is tried three times that day.
- **Storage.** `data/alpha-books.db` (SQLite): the data set, each user's picks and settings. `ALPHA_BOOKS_DB_PATH` moves it; `ALPHA_BOOKS=off` turns the daily scan off, and the page then shows the last data set.
- **Without Postgres** the page works, but AI topics, snapshots and risk assessments do not exist, so the books are scored on price and fundamentals alone and nothing is sent to the AI lanes.

## What the scores cannot see

- **Short interest, borrow fees and share availability.** These decide whether a blow-off short is possible at all, and the data has none of them. The page's past cost of a short book leaves borrow fees out.
- **Whether the weights are right.** They are a first judgement. Fitting them needs months of picks and outcomes.
- **One sector source.** The screener's 20 sectors are mapped onto the 11 that have a sector ETF, so a few stocks sit in a debatable sector.
- **Positions and orders.** A book is a list of stocks with weights. It does not place orders or track fills; hedging a book's stocks is done in the Builder.

## Code

| Part | Where |
|---|---|
| Scans and data set | `shared/alphaScan.js` |
| Scores, suggestions, regime | `shared/alphaBooks.js` |
| Desk signals and the AI lanes' rotation | `shared/alphaDesk.js`, `server/alphaDesk.js` |
| Data fetch, storage, daily refresh | `server/builder/alphaData.js` |
| Routes | `server/builder/alphaBooks.js` (`/api/builder/alpha-books`, and `/api/gpt/portfolio-stocks` in `server/index.js`) |
| Connector tool and prompt | `mcp-server/src/server.js` (`list_portfolio_stocks`), `shared/aiScheduleTemplates.js` (`portfolio-coverage`) |
| Page | `src/builder/AlphaBooks.jsx`, `src/builder/alphaBooks.css`; demo data in `shared/alphaBooksSample.js` |
| Tests | `tests/alphaScan.test.js`, `tests/alphaBooks.test.js`, `tests/alphaDesk.test.js`, `tests/alphaBooksServer.test.js`, `tests/mcpPortfolioStocks.test.js` |
