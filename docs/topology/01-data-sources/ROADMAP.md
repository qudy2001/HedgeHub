# Data sources · roadmap

**English** · [中文](../../zh/topology/01-data-sources/ROADMAP.md) · [Back to Data sources](README.md)

What the topology shows for this section that is not finished. Nothing here has a committed date.

## 1. Finish the M2 regions

**Today.** The global M2 heatmap uses official figures for the US, Euro area, Japan, China, the UK and India. Other Asia is the sum of Hong Kong, Taiwan, Korea, Singapore, Thailand, Malaysia and Indonesia. Rest of World is an estimate and is marked `est.` on the heatmap.

**Decisions already made.**

- UK: the Bank of England publishes its own estimate of M2 on the euro-area definition, so the tile uses that instead of M4.
- India: the tile uses the IMF's broad money figure, compiled from Reserve Bank of India returns. It is the closest official series to M3 that can be read without a login.
- Different release dates: a regional total only covers months that every member has reported. Indonesia is the exception: the IMF publishes it a few months late, so its latest level is held for up to three months and the tile says so.

**Planned work.**

| Region | What is missing | Open question |
|---|---|---|
| Other Asia | A current Indonesia figure and a registered Bank of Korea key | Bank Indonesia's own tables are spreadsheets on a site that refuses automated requests. Korea is read with the public sample key, ten rows a request; a free registered key (`BOK_ECOS_API_KEY`) is sturdier. |
| Rest of World | A measured figure | Could be built from IMF broad money for the larger remaining economies. It would still be a partial sum, so it may stay an estimate. |
| China | History beyond 13 months | The mirror used for PBoC data keeps a rolling year, so 2-year and 5-year changes show n/a. |

**Done when.** Indonesia no longer needs a held value, and Rest of World either shows a measured figure with its coverage stated or stays marked as an estimate.

## 2. Social feeds

**Today.** The X and Reddit readers are built and off by default. They need paid API access to run.

**Planned work.** No code change is planned. Turning them on is a cost decision. If they are enabled, the next step is to sample comments as well as submissions on Reddit, which the reader does not do today.

## Known limits, not planned to change

- TradingView provides embeddable widgets, not a general quote or options API. HedgeHub uses it for the strategy finder and calendars only.
- Polymarket matching depends on what markets are live. Sparse results are expected for some stocks.
- Tiger keeps order-size capital flow for the latest session only. History is built up locally and cannot be downloaded again if lost.
