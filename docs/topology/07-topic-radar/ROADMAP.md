# Topic radar · roadmap

**English** · [中文](../../zh/topology/07-topic-radar/ROADMAP.md) · [Back to Topic radar](README.md)

What was designed for this section and is not built, and what is still unverified. Nothing here has a committed date.

## 1. Semantic links and merge suggestions

**Today.** Every link in the network is one the AI reported. Two topics that describe the same story under different titles stay separate unless the AI files one as the predecessor of the other.

**Idea.** A dotted link between topics whose text is similar, with a "Merge?" hint. This would use the text-similarity measure planned in the [quant engine roadmap](../06-quant-engine/ROADMAP.md).

**To decide before building.**

- Which text is compared: titles, analysis text or evidence.
- The similarity threshold, and how to keep Chinese and English titles of the same story together.
- Whether a merge is only suggested to a person or also offered to the AI on its next run.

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
- **Real data.** The page has been checked with sample data and with an empty database. Its behaviour over months of real runs has not been observed yet.
