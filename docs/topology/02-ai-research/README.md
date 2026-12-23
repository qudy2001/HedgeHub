# 2 · AI research

**English** · [中文](../../zh/topology/02-ai-research/README.md) · [Back to README](../../../README.md) · Previous: [Data sources](../01-data-sources/README.md) · Next: [Runtime and storage](../03-runtime-storage/README.md)

The top of the centre column. Two separate AI systems feed HedgeHub: a **Daily desk** where four AI platforms each research one lane, and **TradingAgents**, a multi-agent workflow that researches one stock at a time.

Everything shown in this section of the topology is built.

## Daily desk: four AI platforms

<img src="../../images/en/topology/ai-daily-desk.png" alt="Topology card: Daily desk with four AI platforms, task flow and topic lifecycle" width="100%">

Each platform owns one lane and one standing anchor topic:

| Platform | Role | Standing topic |
|---|---|---|
| ChatGPT | Macro strategist | US market risk regime |
| Grok | Sentiment analyst | Social: X market mood |
| Gemini | News editor | News: market drivers today |
| Claude | Deep researcher | Research: deep-dive log |

**Task flow.** An admin writes a task template. The scheduler checks every 60 seconds and creates due tasks. The AI platform picks them up through the MCP server, does the research and writes the result back as a market topic.

```
Admin task template → Scheduler (every 60 s) → analysis_tasks → MCP server → AI platform → market_topics
```

**MCP tools.** The MCP server listens on port 8790 and is reached through a Cloudflare tunnel, so no inbound port is opened.

| Tool | Purpose |
|---|---|
| `get_next_analysis_task` | Take the next due task |
| `complete_analysis_task` | Hand the result back |
| `list_market_topics` | Read what is already tracked |
| `upsert_market_topic` | Write or update a topic |
| `submit_topic_analysis` | File one analysis snapshot for a topic |
| `list_topic_analysis` | Read a topic's earlier snapshots |

The last two belong to [Social & News](../07-topic-radar/README.md), a separate deep-analysis lane with its own prompt. Its snapshots never change a topic's weight or scores.

Two more tools, `list_seeking_alpha_emails` and `submit_seeking_alpha_brief`, belong to the [Seeking Alpha](../08-seeking-alpha/README.md) lane: the first reads the alert emails that arrived since the last brief, the second files the brief. The MCP server also takes the alert emails in, on a signed `POST /inbound/email`.

Two more, `list_risk_assessments` and `submit_risk_assessment`, feed the [Builder score](../../builder-score.md#ai-risk-assessment): the AI grades each stock's tail risk and lists the dated events before the coming expiries, and HedgeHub turns that into a line of the suggested tail tolerance and the calendar-risk points. Which stocks are assessed comes from a list an admin keeps in Admin → Analysis tasks; each scheduled run takes the next few due for its platform.

One more, `list_portfolio_stocks`, points the AI lanes at the stocks picked into the [Alpha books](../../alpha-books.md#ai-tracking-and-social--news): it returns the next few stocks due for one lane (stock outlook topics, social snapshots or news snapshots), never-covered stocks first. The "Portfolio stocks" prompt template uses it, so a newly picked stock gets research and snapshots without anyone editing a prompt.

**Topic lifecycle.** A trending topic moves through `new → developing → active → fading → resolved`. Anchor topics are `standing` and never resolve.

**Conventions.** Title prefixes decide the lane: `Social:`, `News:`, `Event:`, `Thesis:`, `Research:`. Prompts exist in English and Chinese. The cadence is twice a day, before the open and after the close.

In the product, the topics appear at the top of the AI catalyst tracker, heaviest first:

<img src="../../images/product/main-ai-tracker.png" alt="AI catalyst tracker with AI market topics and tracked items" width="100%">

## TradingAgents

<img src="../../images/en/topology/section-tradingagents.png" alt="Topology card: TradingAgents workflow with 12 roles in 5 stages" width="100%">

A multi-agent equity research workflow with 12 roles in 5 stages. It follows the division of work in institutional research: evidence gathering, bull and bear debate, trade plan, risk review, final rating.

| Stage | Roles | What happens |
|---|---|---|
| Request | HedgeHub | Sends the symbol, review window, report language and a cached option brief, so the agents know the option market's view |
| 1 · Evidence | Market, News, Social and Fundamentals analysts, in parallel | Each writes a report from its own tools. Analysts do not vote and are told to avoid Buy, Sell or Hold |
| 2 · Debate | Bull researcher, Bear researcher | Each builds its case from all four reports and answers the other point by point. One round by default, up to five |
| 3 · Plan | Research manager, Trader | The manager referees the debate and commits to one rating. The trader turns it into entry, take-profit, stop-loss and position size |
| 4 · Risk review | Aggressive, Neutral and Conservative risk analysts | Three views challenge the trade from different risk appetites |
| 5 · Final rating | Portfolio manager | Weighs everything, including the option brief, and gives the final rating: Buy, Overweight, Hold, Underweight or Sell |

**Two speeds of thinking.** The two managers default to a deep-thinking model because they make the calls. Every other role defaults to a fast model. Each role can be set separately.

**Compatible providers.** OpenAI, Google Gemini, Anthropic Claude, xAI Grok, DeepSeek, Qwen, Zhipu GLM, Ollama, OpenRouter and Azure OpenAI.

**Daily discovery.** Once every 24 hours for a saved strategy, first 10 symbols only. It spends the model credits configured in TradingAgents.

**Guard rail.** A suggestion must be added to the strategy to persist, and an AI claim never marks evidence as verified.

Reports come back in English or Chinese as each stage finishes. In the product they fill the agent valuation panel and the AI stock analysis page:

<img src="../../images/product/main-agent-valuation.png" alt="Agent valuation panel with price target, rating, key levels and what stands out" width="100%">

<img src="../../images/product/main-ai-stock-analysis.png" alt="AI stock analysis page with rating, keywords and supporting evidence" width="100%">

## Setup

TradingAgents and the MCP server are optional Compose profiles. See the [deployment guide](../../deployment.md#optional-integrations).
