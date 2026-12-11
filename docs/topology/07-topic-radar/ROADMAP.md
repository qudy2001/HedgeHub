# Topic radar · roadmap

**English** · [中文](../../zh/topology/07-topic-radar/ROADMAP.md) · [Back to Topic radar](README.md)

What was designed for this section and is not built, and what is still unverified. Nothing here has a committed date.

## 1. Semantic links and merge suggestions

**Today.** Every link in the network is one the AI reported. Two topics that describe the same story under different titles stay separate unless the AI files one as the predecessor of the other.

**Idea.** A dotted link between topics whose text is similar, with a "Merge?" hint. This would use the text-similarity measure planned in the [quant engine roadmap](../06-quant-engine/ROADMAP.md).

**Decided on 2026-12-11.**

- **Text compared.** The title and the analysis text together. Evidence that points at the same source raises the score. Two topics that name different tickers are never suggested, however alike the text is.
- **Chinese and English.** Each snapshot will carry an English reference name written by the AI, and titles are compared through that name. Shared tickers, event dates and evidence links count as a second signal that needs no text at all. No multilingual embedding model is added.
- **Who merges.** The AI leads. On its next run it is shown the suggested pairs and may merge them by filing one topic as the predecessor of the other. A person can also merge from the page, which is expected to be rare.
- **No undo.** A wrong merge stays as it is.
- **Chinese text, for now.** Chinese analysis text is split with the word splitter built into Node (`Intl.Segmenter`), so no library is added. It breaks finance terms and company names into single characters, which lowers the score of Chinese pairs but still separates related text from unrelated text.
- **Threshold, to start with.** Pairs scoring 0.35 or more are shown to the AI, at most the 5 highest per run. The score only chooses what the AI looks at and the AI makes the call, so the starting value is deliberately loose. It is a rule of thumb, not a value measured on HedgeHub data.

**Still open.**

- Tuning the threshold. After a few weeks of real runs, compare the pairs the AI merged with the pairs it declined and adjust the value.
- A proper Chinese word segmenter with a finance word list, if the built-in splitter turns out to miss too many pairs.

## 2. Lead and lag arrows

**Today.** A link has a sign and a strength but no direction in time.

**Idea.** An arrow from the topic that tends to move first to the one that follows, measured from the two attention series.

**To decide before building.**

- The method. A lagged correlation is simple but weak on short series; anything stronger needs about 100 runs per topic, which a daily schedule reaches after several months.
- How to show that a lead is a statistical tendency and not a cause.

## 3. Price line on the timeline

**Today.** The timeline shows versions, lineage and dated events only.

**Idea.** The linked ticker's price drawn under a topic's lane, so a version change can be read against the move in the stock, with the projected range shaded ahead of today.

**To decide before building.**

- Which ticker to draw when a topic is linked to several.
- Where the price history comes from for topics with no ticker.

## 4. Research a grey node from the page

**Today.** Whether an unresearched theme is only recorded or also researched is a setting of the prompt, chosen before the run.

**Idea.** A "Research this theme" action on a grey node that queues one analysis task for it.

**To decide before building.**

- Which AI platform picks the task up, since the radar prompt is not run through HedgeHub's task queue today.

## 5. Calibrating the blend

**Today.** The AI's direction call is weighted 30, 50 or 70% against the trend model by the conviction it states. The weights and the trend model's smoothing parameters are fixed values chosen by judgement.

**Idea.** Once enough runs exist, score past projections against what happened and set the weights from that, per platform.

## 6. Not yet verified

- **Unattended runs.** Whether a scheduled task on each AI platform may call a custom connector without a person present has not been confirmed for every platform. Run the prompt by hand first.
- **Attention scale.** The attention index is the AI's estimate unless a run counts posts or articles. Two platforms may not use the scale the same way, which is one reason a topic is read through one source at a time.
- **Real data.** The page was checked with sample data and with an empty database before the first real run. Real snapshots have been arriving since 10 December 2026: 61 snapshots across 19 topics in the first two days, all filed by Grok. No other platform has filed a snapshot yet, and the page's behaviour over months of real runs has not been observed.
