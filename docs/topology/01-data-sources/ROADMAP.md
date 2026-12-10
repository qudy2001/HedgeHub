# Data sources · roadmap

**English** · [中文](../../zh/topology/01-data-sources/ROADMAP.md) · [Back to Data sources](README.md)

What the topology shows for this section that is not finished. Nothing here has a committed date.

## 1. Real M2 for the remaining four regions

**Today.** The global M2 heatmap uses official figures for the US, Euro area, Japan and China. The UK, India, Other Asia and Rest of World are estimates.

**Planned work.**

| Region | Candidate source | Open question |
|---|---|---|
| UK | Bank of England monetary statistics | The UK publishes M4, not M2. Decide whether to show M4 or a derived M2 equivalent. |
| India | Reserve Bank of India | India's headline measure is M3. Same decision as the UK. |
| Other Asia | National central banks through DBnomics | Which countries make up the group, and how to handle different release dates. |
| Rest of World | To be decided | May stay an estimate, labelled as one. |

**Done when.** Each region either shows an official figure with its source and date, or is clearly labelled as an estimate on the heatmap itself.

## 2. Social feeds

**Today.** The X and Reddit readers are built and off by default. They need paid API access to run.

**Planned work.** No code change is planned. Turning them on is a cost decision. If they are enabled, the next step is to sample comments as well as submissions on Reddit, which the reader does not do today.

## Known limits, not planned to change

- TradingView provides embeddable widgets, not a general quote or options API. HedgeHub uses it for the strategy finder and calendars only.
- Polymarket matching depends on what markets are live. Sparse results are expected for some stocks.
- Tiger keeps order-size capital flow for the latest session only. History is built up locally and cannot be downloaded again if lost.
