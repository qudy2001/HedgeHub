# 7 · Social & News

**English** · [中文](../../zh/topology/07-topic-radar/README.md) · [Back to README](../../../README.md) · Previous: [Quant engine](../06-quant-engine/README.md) · Next: [Seeking Alpha](../08-seeking-alpha/README.md)

A deep-analysis lane for social-media and news topics. An AI platform researches each topic, files one structured snapshot per topic per run through the MCP server, and HedgeHub draws the accumulated snapshots: attention over time, sentiment and momentum, links between topics and tickers, and each topic's version history.

On the topology it sits in the centre column between the Daily desk and TradingAgents, and it reaches into three other sections: the MCP server ([AI research](../02-ai-research/README.md)), one PostgreSQL table ([Runtime and storage](../03-runtime-storage/README.md)) and one page in Main ([Outputs](../05-outputs/README.md)).

<img src="../../images/en/topology/section-topic-radar.png" alt="Topology card: Social & News pipeline from AI platform to MCP server, PostgreSQL and the Social & News page, with the fields of one snapshot and the four views" width="100%">

> **Read this first.**
> - Everything on this page of the topology is built. A few additions that were designed but have no data source yet are in the [roadmap](ROADMAP.md).
> - The screenshots below use the built-in **sample data**: every topic, account, figure and source in them is invented. The live page shows the same label whenever sample data is on screen.
> - Every reading is an AI assessment. Attention is an estimate unless a run actually counted posts or articles, and projections are labelled as projections. A fresh snapshot that names a stock counts toward the [signal part](../../builder-score.md#signal-view) of that stock's Builder score.

## Contents

- [How it differs from the Daily desk](#how-it-differs-from-the-daily-desk)
- [The pipeline](#the-pipeline)
- [What one snapshot holds](#what-one-snapshot-holds)
- [The page](#the-page)
  - [Attention stream](#attention-stream)
  - [Sentiment ladder](#sentiment-ladder)
  - [Movers](#movers)
  - [Sentiment and momentum map](#sentiment-and-momentum-map)
  - [Links: matrix, strongest links and focused network](#links-matrix-strongest-links-and-focused-network)
  - [Possible duplicates](#possible-duplicates)
  - [Lifecycle timeline](#lifecycle-timeline)
- [Rules](#rules)
- [Setup](#setup)
- [Where the code is](#where-the-code-is)

## How it differs from the Daily desk

Both lanes use the same MCP server and the same list of market topics, but they do different jobs and are kept apart on purpose.

| | Daily desk | Social & News |
|---|---|---|
| Question | What matters in the market today? | How has this one topic developed, and what is it tied to? |
| What a run writes | A topic: title, summary, weight, bullish and bearish scores | A snapshot of an existing topic: attention, sentiment, stage, version, evidence, links |
| Effect on the topic | Updates it, and resets its 30-day archive clock | None. The topic's weight, scores and summary are left as they were |
| History | The latest state, plus a short change log | Every run is kept; the page is drawn from the series |
| Prompt | Four lane prompts, one per AI platform | One prompt, run with a social or a news focus |

A topic must exist before a snapshot can be filed for it. The Social & News prompt creates the few new topics it needs with `upsert_market_topic` and then files its snapshots.

## The pipeline

```
Social & News prompt → AI platform → MCP: submit_topic_analysis → market_topic_snapshots → GET /api/builder/topic-radar → Social & News page
```

### 1 · Research

The prompt lives in **Admin → Analysis tasks**, in the group **Social & News** (template "Social & News: deep analysis snapshots"). It is written in English and in Chinese and is pasted into the AI platform as a scheduled task; it is not sent through HedgeHub's own task queue.

| Setting | Default | Meaning |
|---|---|---|
| Focus | Social media (X) | The lens for this run: social media or news. Use one scheduled task per lens |
| AI platform | Grok | Recorded on every snapshot. Grok, ChatGPT, Claude and Gemini are supported |
| Always include these tickers | TSLA, NVDA | Topics covering them are analysed on every run |
| Topics analysed per run | 6 | The most topics analysed in one run |
| New topics per run | 2 | The most topics the run may create |
| Linked themes HedgeHub does not have yet | Show as grey nodes only | Whether a theme that turns up in a link is only recorded, or also created as a topic and analysed. Creating one counts toward the new topics per run |

The suggested schedule is 07:15 on weekdays, after the Daily desk's social and news runs and before the US open. Run it by hand once first: whether a scheduled task may call a custom connector differs by AI platform.

### 2 · File

Two MCP tools were added for this lane. The other four tools are unchanged.

| Tool | Purpose | Notes |
|---|---|---|
| `submit_topic_analysis` | File one snapshot for one existing topic | Returns the stored snapshot with its version number. Also carries the AI's decisions on [possible duplicates](#possible-duplicates) |
| `list_topic_analysis` | Read a topic's earlier snapshots, newest first | Marked read-only. Each entry carries the change in attention since the run before. A note follows when the topic has possible duplicates or was merged into another topic |

The server checks every field before anything is stored and refuses the whole snapshot with a plain message when something is wrong: a topic title it does not hold, a score outside its scale, an unknown stage, a malformed date, a link that is not `http` or `https`, or a topic linked to itself.

### 3 · Store

One table, `market_topic_snapshots`, in PostgreSQL. One row per topic per run, append-only. The scalar readings are columns with database-level range checks; evidence, key sources, events, links and predecessors are kept together in one JSON column. Deleting a topic deletes its snapshots.

A second table, `market_topic_merge_decisions`, holds one row per pair of topics that was merged or judged to be separate stories: who decided, when, and the similarity score at that moment.

### 4 · Read

The page makes one request, `GET /api/builder/topic-radar`, and receives every topic that has at least one snapshot in the last 100 days, each with its series oldest first. Only a topic's newest snapshot carries the long analysis text and the evidence lists; older ones carry what the charts replay (links, events, lineage). All chart arithmetic then runs in the browser from that one response.

## What one snapshot holds

| Field | Values | Meaning |
|---|---|---|
| `platform` | grok, chatgpt, claude, gemini, other | Which AI filed it |
| `sourceType` | social, news | The lens the run used |
| `attention` | 0 to 100 | How much discussion or coverage the topic holds |
| `attentionBasis` | observed, estimated | Observed when the run counted posts or articles; otherwise an estimate, shown as "est." |
| `netSentiment` | −100 to +100 | Bearish to bullish balance of the discussion |
| `manipulationRisk` | low, medium, high | Signs of coordinated or promotional posting |
| `stage` | standing, new, developing, active, fading, resolved | Where the topic is in its life |
| `newVersion`, `versionTitle`, `versionReason` | text | Set when the AI judges the core claim has changed. HedgeHub then numbers the version |
| `outlook` | attention: rising, steady, fading · sentiment: improving, steady, worsening · conviction: low, medium, high · reason | The AI's direction call for the next five trading days |
| `analysis` | up to 4,000 characters | The detailed read |
| `confirmed`, `unconfirmed` | up to 6 each | Evidence, each with text, source, date and link |
| `voices` | up to 6 | Key sources: the accounts and outlets driving the topic |
| `events` | up to 5 | Dated events ahead |
| `relations` | up to 8 | Links to other topics or tickers: supports or opposes, strength 1 to 100, reason, up to 3 sources |
| `predecessors` | up to 5 | Topics this one merged in or was split from. Naming an existing topic as merged folds it into this one for good |
| `referenceName` | up to 120 characters, English | The story in a short English name, the same on every run. Topics are compared by it when HedgeHub looks for duplicates |
| `keepSeparate` | up to 5, each with a reason | Topics offered as possible duplicates that the AI judges to be a different story |

## The page

Open **Main → Analysis → Social & News** (`/builder/radar`; it is also available in Flex at `/flex/radar`). To see it without any data or account, open `/builder/radar?demo=1`.

<img src="../../images/product/main-topic-radar.png" alt="Social & News page in demo mode: sidebar link, source and window controls, summary row and the attention stream" width="100%">

Two controls apply to every view:

- **Source**: All, Social media or News. A topic can be analysed through both lenses, and the two attention scales are not the same thing, so a topic is always read through one lens at a time. With All, that is the lens of its newest snapshot.
- **Window**: 30 or 90 days.

The summary row counts the topics analysed, the runs in the window, the latest run and its platform, the topics gaining ten points of attention or more in a week, and the topics flagged with high manipulation risk.

Before the first analysis run there is nothing to draw. The page then explains how to start and offers **Preview with sample data**.

Below the attention stream come six views, in this order. Each is a section that folds open and shut by its heading, and the browser remembers which are open. The three meant for a quick look start open; the three meant for digging deeper start folded.

| # | View | Starts | Question it answers |
|---|---|---|---|
| 1 | Sentiment ladder | open | Which way is the mood on each topic? |
| 2 | Movers | open | What changed most, and what is the full story of one topic? |
| 3 | Sentiment and momentum map | folded | Where does each topic sit on attention momentum and sentiment, and where may it go? |
| 4 | Ticker × topic links | open | Which topics link to which tickers, and does the news lean for or against a ticker? |
| 5 | Strongest links | folded | What are the 20 strongest topic-to-ticker links? |
| 6 | Focused network | folded | What is one topic or ticker linked to? |

Until 13 December 2026 the page drew sentiment and momentum as one bubble chart and the links as one force-directed network. With 40 or more topics both became too crowded to read, so they were split into the views above. Page snapshots saved before then still replay the old charts.

### Attention stream

<img src="../../images/product/topic-radar-stream.png" alt="Attention stream: stacked bands per topic, coloured by sentiment, with dashed event lines" width="100%">

Each band is one topic. Its width on a day is the attention index of the run that was current at the end of that day; a topic nobody has analysed for four days drops to zero rather than being carried forward indefinitely. The eight largest topics get their own band and the rest are folded into one. Colour is the direction of the topic's latest sentiment: bullish at +15 or above, bearish at −15 or below, neutral in between. Dashed lines mark dated events filed with the snapshots, at most four and one per day.

Pointing at a band opens a card for that topic, shown pinned in the picture above. It gives the attention index and net sentiment on the day under the pointer next to the latest readings, the 7-day change, the peak in the window, the stage and version, the manipulation risk, the AI's outlook for the next five trading days, the opening lines of the newest analysis, and up to three pieces of evidence and three key sources from the newest snapshot, those filed with a link first. Clicking the band selects the topic and pins the card, so its links can be opened in a new tab; Esc, the close button or a click on empty chart space releases it. The folded band's card lists the topics inside it, and once pinned each of them can be selected. The evidence and sources are the ones the AI chose to cite, not posts ranked by reach: snapshots carry no engagement counts.

### Sentiment ladder

<img src="../../images/product/topic-radar-ladder.png" alt="Sentiment ladder: one bar per topic from most bullish to most bearish, with the 7-day change on the right" width="100%">

One row per topic, sorted from the most bullish to the most bearish latest net sentiment. Bar length is net sentiment and colour its direction (bullish at +15 or above, bearish at −15 or below). A faint bar means the topic holds little attention. The right-hand column is the 7-day change in attention. The dot after the name is the source (purple social, orange news), ⚠ marks high manipulation risk and ≈ a possible duplicate. Clicking a row selects the topic. Topics whose latest run is more than eight days old are left off this and the next two views.

### Movers

<img src="../../images/product/topic-radar-movers.png" alt="Movers table sorted by biggest movers, with the selected topic's trajectory chart and detail on the right" width="100%">

A table of the topics, sorted by default by biggest movers: the size of the 7-day attention change times the attention index. Clicking a column header sorts by it and a second click reverses it. The table shows the top 15 with a button for the rest.

| Column | Meaning |
|---|---|
| Topic | Name, source dot, category, ⚠ and ≈ marks |
| Attention | The attention index, with a bar |
| 7-day change | Attention now minus seven days earlier |
| Sentiment | Latest net sentiment |
| 30-day attention | Sparkline of the attention index of each run in the last 30 days |
| AI call (5 days) | The AI's sentiment direction for the next five trading days; pointing at it shows the attention direction, conviction and reason |

Clicking a row fills the right-hand side. At the top is a chart of the topic's last 30 runs: attention with the trend model's range for the next five runs (80% outside, 50% inside), and net sentiment with the AI's direction call as an arrow. Below it is the full detail: the latest readings, stage and version, the AI's outlook and the projected position, the analysis text, confirmed and unconfirmed evidence with source links, key sources, dated events and the version list. Selecting a topic in any other view selects it here too.

A projection has up to three parts:

| Part | What it is | Needs |
|---|---|---|
| Trend model | Damped-trend exponential smoothing of the topic's own attention and sentiment, five runs ahead. The range is the spread of the model's own one-step errors: 80% outside, 50% inside | Three runs |
| AI call | The direction the AI gave for the next five trading days. The AI is asked for direction only, so the size of the move is the topic's own typical five-run move | An outlook in the latest snapshot |
| Blend | The two combined | Either one |

The trend model keeps a level $\ell$ and a trend $b$ and projects $h$ runs ahead with a damping factor $\phi$, so each step ahead adds less than the one before:

$$\hat{y}_{t+h} = \ell_t + \left(\phi + \phi^2 + \dots + \phi^h\right) b_t$$

The smoothing parameters are fixed ($\alpha = 0.5$, $\beta = 0.3$, $\phi = 0.85$) and not fitted, because a few dozen points cannot support fitting them.

The blend moves from the model's end point toward the AI's by a weight set by the conviction the AI stated:

$$\mathrm{blend} = \mathrm{model} + w \cdot (\mathrm{AI} - \mathrm{model}) \qquad w = 0.3,\ 0.5,\ 0.7 \ \text{for low, medium, high conviction}$$

When the AI's target sits inside the model's 80% range on both axes the detail reads "the two agree"; otherwise "the two diverge". The three weights are starting values chosen by judgement and have not been calibrated against outcomes.

### Sentiment and momentum map

<img src="../../images/product/topic-radar-scatter.png" alt="Sentiment and momentum map: a Social panel and a News panel, numbered bubbles, one topic's path, range, AI call and blended projection" width="100%">

The two-axis view, with one panel per source.

- **Horizontal**: attention momentum, the 7-day change. The axis is symmetric, so losing and gaining attention are drawn equally wide.
- **Vertical**: net sentiment.
- **Numbered bubbles**: the six largest topics of each panel by attention, sized by it and named in the key underneath. There are no labels on the chart itself.
- **Grey dots**: the other topics.
- **Dashed amber ring**: high manipulation risk.

Nothing else is drawn until you point at a topic. Then it shows its 30-day path (one node per run), the trend model's range at its end point (shaded: 80% outside, 50% inside), the AI's direction call (blue arrow) and the blended projection (dotted line), with a small card of its readings. All of it is projected, not observed.

### Links: matrix, strongest links and focused network

The three link views read the same links: the ones filed with each topic's snapshot as of one date. A bar above them holds the controls they share:

- **Link colours**: blue to pink, or red to green. A link's colour runs from −1 (opposes) to +1 (supports); the value is the direction times the strength the AI gave, divided by 100.
- **Replay** and the date slider: step through the window day by day. When two topics each report a link to the other, the stronger report is used and the other is noted in the link's detail.

Every link's detail shows the reason, direction, strength, which topic's run reported it, when it was first observed, the date of the reading and the sources filed with it.

#### Ticker × topic links

<img src="../../images/product/topic-radar-matrix.png" alt="Ticker by topic matrix with one cell selected and its rationale and sources on the right" width="100%">

Rows are tickers, those with the most links first. Columns are topics, grouped Social, News and other topics (named in a link but not analysed in this view; a theme HedgeHub holds no topic for yet is in italics), larger attention first. A filled cell is a link, coloured by its value; empty cells are pale. **Net** adds up each ticker's links: to the right the topics filed about it lean supporting, to the left opposing. Clicking a cell shows the link's detail on the right. Clicking a ticker or topic name opens it in the focused network. The list of [possible duplicates](#possible-duplicates) sits under the matrix.

Only topic-to-ticker links are cells. Links between two topics appear in the focused network.

#### Strongest links

<img src="../../images/product/topic-radar-flow.png" alt="Strongest links: topics on the left, tickers on the right, joined by bands whose width is link strength" width="100%">

The 20 strongest topic-to-ticker links as bands: topics on the left (coloured by source), tickers on the right, band width for strength and colour for direction. Tickers are ordered by the average place of their topics, which keeps most bands from crossing. Pointing at a topic or ticker shows only its bands; clicking it opens it in the focused network.

#### Focused network

<img src="../../images/product/topic-radar-focus.png" alt="Focused network around TSLA: the topics linked to it on the left, and one link's detail on the right" width="100%">

One topic or ticker in the centre with only its own neighbourhood, at most eight a side.

| Centre | Left | Right |
|---|---|---|
| A topic | Topics it links to directly, then topics that share one of its tickers | Tickers it links to |
| A ticker | Topics that link to it | Tickers it links to directly, then tickers named by the same topics |

Solid lines are links the AI filed, coloured and weighted as above, with their value; clicking one shows its detail on the right. Dashed grey lines are indirect: they only share a ticker or a topic with the centre, which the label under the node names. Rings are coloured by kind: purple social topic, orange news topic, green ticker, grey dashed a theme HedgeHub holds no topic for yet, grey solid a topic with no snapshot in this view.

The view follows the selected topic until you click a node in it, a name in the matrix or a node in the strongest links; those also open the section and scroll to it. Clicking a node moves the focus there, and **Back** returns to the previous one.

### Possible duplicates

<img src="../../images/product/topic-radar-duplicates.png" alt="Possible duplicates under the ticker by topic matrix: one pair with its score and what the two topics share, and the decisions taken so far" width="100%">

Two AI platforms often open the same story under two titles, and each topic then collects half of the history. HedgeHub compares the topics analysed in the last 30 days pair by pair and flags the pairs that look like one story. The score only flags a pair: whether two topics are merged is decided by the AI, or by an admin on the page.

$$\mathrm{score} = \min\left(1,\ \cos\theta + \mathrm{bonus}\right) \qquad \cos\theta = \frac{\mathbf{A}\cdot\mathbf{B}}{\lVert\mathbf{A}\rVert\,\lVert\mathbf{B}\rVert} \qquad \mathrm{bonus} = 0 \ \text{when} \ \cos\theta \lt 0.30$$

- **Text.** A and B are TF-IDF word vectors, one per topic, built from the topic's name (its title and its English reference name, counted three times) and the analysis text of its newest snapshot. English words are cut to a crude stem. Chinese is split by the word splitter built into Node (`Intl.Segmenter`); where that breaks a term into single characters, neighbouring characters are joined into pairs again.
- **Shared signals.** The bonus is +0.20 when both topics cite the same evidence link, +0.10 when both list a dated event on the same day, and +0.05 when they name a ticker in common. The bonus is added only when the text similarity is 0.30 or more: shared signals confirm a likeness the text already shows and cannot create one.
- **Pairs never offered.** Two topics that both name tickers and share none; a topic and a predecessor it already records; a pair decided before; a topic that was already merged away.
- **Threshold.** Pairs scoring 0.35 or more are offered, at most the five highest. These two numbers and the bonus sizes are rules of thumb.
- **Why the bonus has a condition.** On the first real data (11 December 2026, 19 topics, 117 pairs) almost every pair shared an event day, such as the FOMC date, and one article was cited by 21 pairs. With the bonus unconditional, 33 pairs passed the threshold, most of them different stories. With the condition, 5 did.

The reference name matters. In a hand-written test, the same story under two unrelated titles with paraphrased text scored 0.34 without reference names, just under the threshold, and 0.59 once both snapshots carried a matching English reference name. That is why the prompt asks for it on every snapshot. It is also what pairs a Chinese topic with an English one: the reference names are English on both sides, so the text similarity can reach 0.30 even when the analysis texts share no words.

| Who decides | How | When |
|---|---|---|
| The AI, which leads | `list_topic_analysis` lists the possible duplicates of the topic it is about to analyse. In that topic's next snapshot it names a duplicate in `predecessors` as `merged`, or in `keepSeparate` with a reason | On every run |
| An admin | The list under the ticker × topic matrix offers "Merge into" either topic, which asks for confirmation, and "Keep separate" | At any time; expected to be rare |

- **Merged** is final. The topic that was folded in takes no further snapshots: the server refuses them and names the topic to file under. On the timeline its lane ends with "Merged into" and a ribbon joins the two lanes.
- **Kept separate** stops the pair being offered again. It can still be merged later.
- Every decision is listed under "Decisions so far" with who took it and the score at that moment, which is the record the threshold will be tuned from.
- A decision never changes a topic's weight, scores or summary. The folded topic stays in the topic list, where the Daily desk's own rules still apply to it.

Both topics of a pair carry a ≈ mark in the sentiment ladder, the movers table and the matrix column headers.

### Lifecycle timeline

<img src="../../images/product/topic-radar-timeline.png" alt="Lifecycle timeline with one lane per topic, version segments, merge and split ribbons, and a version's dialog" width="100%">

One lane per topic, oldest first, up to ten lanes. A lane is cut into the versions the AI opened. Each segment is coloured by the stage of its last run, and pointing at it shows the version's name, period, stage, platform, number of runs and the reason it was opened. A topic that is still being analysed runs to today; one that is not ends at its last run. Purple ribbons join a topic to the topic it merged in or was split from, and diamonds mark dated events.

## Rules

- **Snapshots never change the topic.** Weight, bullish and bearish scores, summary and the archive clock are untouched, so this page cannot move a hedge score.
- **Versions belong to the AI.** It names version 1 and decides when the core claim has changed enough to open the next. HedgeHub only numbers them and keeps the reason.
- **Links may run ahead of the topic list.** A link to a theme HedgeHub does not hold is stored and drawn as a grey node. It joins the real topic as soon as one with that title exists.
- **A merge is final.** The AI leads merging and an admin can also merge. There is no undo, and a similarity score alone never merges anything.
- **Estimates are labelled.** Attention reads "est." unless the run counted posts or articles. Every projection is marked as projected, not observed.
- **Sample data is labelled.** Demo mode and the preview always show a "Sample data" mark and a notice.

## Setup

1. Start the MCP server (an optional Compose profile) and connect it to the AI platform: see the [deployment guide](../../deployment.md#optional-integrations) and `mcp-server/README.md`.
2. `MCP_ACCESS_TOKEN` may hold several tokens separated by commas, so each AI platform can have its own. After an upgrade, refresh the connector on the AI platform so it lists all ten tools with their current fields (`referenceName` and `keepSeparate` were added to `submit_topic_analysis`).
3. In **Admin → Analysis tasks**, open the **Social & News** group, choose the focus, platform and language, and copy the prompt into the AI platform. Run it once by hand, read the report, then schedule it.
4. Open **Main → Analysis → Social & News**. The stream, the ladder, the movers and the link views fill in after the first run; the model range appears once a topic has three runs.

The feature needs the PostgreSQL backend. On SQLite the page says so and stays empty.

## Where the code is

| Part | File |
|---|---|
| Tables | `db/init/013_market_topic_snapshots.sql`, `db/init/017_market_topic_merge_decisions.sql` |
| Validation and limits | `shared/topicSnapshots.js` |
| MCP tools | `mcp-server/src/server.js` |
| API routes | `server/index.js` (`/api/gpt/market-topics/analysis`), `server/builder/service.js` (`/api/builder/topic-radar`, `/api/builder/topic-radar/merge-decision`) |
| Prompt | `shared/aiScheduleTemplates.js`, `shared/aiScheduleTemplates.zh.js` |
| Chart arithmetic | `shared/topicRadar.js` (including `linkTable` and `focusModel` for the link views) |
| Possible duplicates | `shared/topicSimilarity.js` (score), `server/topicMerges.js` (decisions) |
| Page | `src/builder/TopicRadar.jsx` (page, stream, timeline, topic detail), `src/builder/TopicRadarViews.jsx` (the six views), `src/builder/topicRadar.css` |
| Sample data | `shared/topicRadarSample.js` |
| Tests | `tests/topicSnapshots.test.js`, `tests/topicRadar.test.js`, `tests/topicRadarApi.test.js`, `tests/topicRadarLinks.test.js`, `tests/marketTopicSnapshotsDb.test.js`, `tests/mcpTopicAnalysis.test.js`, `tests/topicSimilarity.test.js`, `tests/topicMergesDb.test.js` |
