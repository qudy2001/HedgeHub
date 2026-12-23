# 2 · AI 研究

[English](../../../topology/02-ai-research/README.md) · **中文** · [返回首页](../../README.md) · 上一部分：[数据源](../01-data-sources/README.md) · 下一部分：[运行环境与存储](../03-runtime-storage/README.md)

拓扑中间一列的上半部分。有两套独立的 AI 系统为 HedgeHub 提供研究：**每日研究台**由四个 AI 平台各负责一条研究线；**TradingAgents** 是一套多角色流程，每次研究一只股票。

拓扑在这一部分展示的内容都已完成。

## 每日研究台：四个 AI 平台

<img src="../../../images/zh/topology/ai-daily-desk.png" alt="拓扑卡片：每日研究台的四个 AI 平台、任务流程和话题生命周期" width="100%">

每个平台负责一条线，并有一个长期锚点话题：

| 平台 | 角色 | 长期话题 |
|---|---|---|
| ChatGPT | 宏观策略师 | 美股大势研判 |
| Grok | 舆情分析师 | 社交: X 市场情绪 |
| Gemini | 新闻编辑 | 新闻: 今日要闻 |
| Claude | 深度研究员 | 研究: 深度研究日志 |

**任务流程。** 管理员编写任务模板。调度器每 60 秒检查一次并生成到期的任务。AI 平台通过 MCP 服务领取任务、完成研究，再把结果写成市场话题。

```
后台任务模板 → 调度器（每 60 秒）→ analysis_tasks → MCP 服务 → AI 平台 → market_topics
```

**MCP 工具。** MCP 服务监听 8790 端口，通过 Cloudflare 隧道访问，不需要开放入站端口。

| 工具 | 用途 |
|---|---|
| `get_next_analysis_task` | 领取下一个到期任务 |
| `complete_analysis_task` | 交回分析结果 |
| `list_market_topics` | 读取已追踪的话题 |
| `upsert_market_topic` | 新建或更新话题 |
| `submit_topic_analysis` | 为一个话题提交一份分析快照 |
| `list_topic_analysis` | 读取某个话题此前的快照 |

最后两个工具属于[社交媒体与新闻](../07-topic-radar/README.md)，那是一条独立的深度分析线，有自己的提示词。它的快照不会改动话题的权重和评分。

另有两个工具 `list_seeking_alpha_emails` 和 `submit_seeking_alpha_brief` 属于 [Seeking Alpha](../08-seeking-alpha/README.md) 专线：前者读取上一份简报之后到达的提醒邮件，后者提交简报。提醒邮件也经由 MCP 服务进入系统，入口是带签名的 `POST /inbound/email`。

还有两个工具 `list_risk_assessments` 和 `submit_risk_assessment` 服务于 [Builder 评分](../../builder-score.md#ai-风险评估)：AI 给每只股票的尾部风险定级，列出到期前带日期的事件，HedgeHub 据此算出尾部容忍度建议值里的一行和日历风险分。评估哪些股票，来自管理员在 Admin → Analysis tasks 里维护的列表；每次定时运行取本平台接下来轮到的几只。

还有一个工具 `list_portfolio_stocks`，让 AI 各条线去覆盖选进 [Alpha 组合](../../alpha-books.md#ai-跟踪与社交和新闻)的股票：它返回某一条线接下来该处理的几只股票（股票展望话题、社交快照或新闻快照），从未覆盖过的排在前面。“Portfolio stocks” 提示词模板使用它，所以新选入的股票不用改任何提示词就能得到研究和快照。

**话题生命周期。** 热门话题依次经过 `新增 → 发酵中 → 活跃 → 降温 → 已结束`。锚点话题的状态是"长期"，不会结束。

**约定。** 标题前缀决定归属：`社交:`、`新闻:`、`事件:`、`专题:`、`研究:`。提示词有中英文两套。每天运行两次，开盘前和收盘后。

在产品里，这些话题显示在 AI 催化剂追踪页的顶部，权重最高的排在最前：

<img src="../../../images/product/main-ai-tracker.png" alt="AI 催化剂追踪页：AI 市场话题和追踪项" width="100%">

## TradingAgents

<img src="../../../images/zh/topology/section-tradingagents.png" alt="拓扑卡片：TradingAgents 的 12 个角色和 5 个阶段" width="100%">

一套多角色的股票研究流程，12 个角色、5 个阶段，参照机构投研与交易的分工：证据收集、多空辩论、交易计划、风险评审、最终评级。

| 阶段 | 角色 | 职责 |
|---|---|---|
| 发起请求 | HedgeHub | 发送股票代码、回看区间、报告语言，以及一份缓存的期权摘要，让各角色了解期权市场的定价信息 |
| 1 · 证据收集 | 市场、新闻、社交、基本面四位分析师并行 | 各自用自己的工具写一份报告。分析师不投票，并被要求不写 Buy、Sell 或 Hold |
| 2 · 多空辩论 | 多头研究员、空头研究员 | 各自根据四份报告立论，并逐条回应对方。默认 1 轮，最多 5 轮 |
| 3 · 方案与计划 | 研究主管、交易员 | 主管裁决辩论并给出一个明确评级。交易员把方案落成入场价、止盈、止损和仓位 |
| 4 · 风险评审 | 激进、中性、保守三位风险分析师 | 从三种风险偏好出发质疑这笔交易 |
| 5 · 最终评级 | 投资组合经理 | 综合所有材料（包括期权摘要），按五级评级给出最终结论：Buy、Overweight、Hold、Underweight、Sell |

**两档思考速度。** 两位主管负责拍板，默认使用深度思考模型；其余角色默认使用快速模型。每个角色都可以单独设置。

**兼容的大模型平台。** OpenAI、Google Gemini、Anthropic Claude、xAI Grok、DeepSeek、通义千问 Qwen、智谱 GLM、Ollama、OpenRouter、Azure OpenAI。

**每日发现。** 对已保存的策略每 24 小时运行一次，只研究前 10 只股票，会消耗 TradingAgents 里配置的模型额度。

**人工核对。** 建议要加入策略才会保存；AI 的结论允许人工核对和修改，不会自动标为已核实。

报告支持中文或英文，每个阶段完成后都会回传。在产品里，它们填充 AI 估值面板和 AI 股票分析页：

<img src="../../../images/product/main-agent-valuation.png" alt="AI 估值面板：目标价、评级、关键价位和要点" width="100%">

<img src="../../../images/product/main-ai-stock-analysis.png" alt="AI 股票分析页：评级、关键词和支持证据" width="100%">

## 配置

TradingAgents 和 MCP 服务是可选的 Compose profile，见[部署指南](../../deployment.md#可选组件)。
