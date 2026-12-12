# Social & News · roadmap

**English** · [中文](../../zh/topology/07-topic-radar/ROADMAP.md) · [Back to Social & News](README.md)

What was designed for this section and is not built, and what is still unverified. Nothing here has a committed date.

## 1. Tuning the duplicate suggestions

**Today.** Possible duplicates are scored, offered to the AI and shown on the page, and the AI or an admin merges them: see [Possible duplicates](README.md#possible-duplicates). The threshold of 0.35, the limit of five pairs and the bonus sizes are starting values. After the first real data, the bonus for shared signals was limited to pairs whose text similarity is 0.30 or more.

**Still open.**

- Tuning the threshold. After a few weeks of real runs, compare the pairs the AI merged with the pairs it kept separate (both are stored with their score) and adjust the value.
- Whether the AI names stories consistently. Without matching reference names, paraphrased text under unrelated titles scored just under the threshold in a hand-written test.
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

- Which AI platform picks the task up, since the Social & News prompt is not run through HedgeHub's task queue today.

## 5. Calibrating the blend

**Today.** The AI's direction call is weighted 30, 50 or 70% against the trend model by the conviction it states. The weights and the trend model's smoothing parameters are fixed values chosen by judgement.

**Idea.** Once enough runs exist, score past projections against what happened and set the weights from that, per platform.

## 6. Not yet verified

- **Unattended runs.** Whether a scheduled task on each AI platform may call a custom connector without a person present has not been confirmed for every platform. Run the prompt by hand first.
- **Attention scale.** The attention index is the AI's estimate unless a run counts posts or articles. Two platforms may not use the scale the same way, which is one reason a topic is read through one source at a time.
- **Real data.** The page was checked with sample data and with an empty database before the first real run. Real snapshots have been arriving since 10 December 2026: 61 snapshots across 19 topics in the first two days, all filed by Grok. No other platform has filed a snapshot yet, and the page's behaviour over months of real runs has not been observed.
