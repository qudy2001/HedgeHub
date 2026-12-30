# 3 · 运行环境与存储

[English](../../../topology/03-runtime-storage/README.md) · **中文** · [返回首页](../../README.md) · 上一部分：[AI 研究](../02-ai-research/README.md) · 下一部分：[计算逻辑](../04-logic/README.md)

拓扑的中心。图上每一条连线都经过 HedgeHub 运行环境，它读写下方的存储层。

<img src="../../../images/zh/topology/section-runtime-storage.png" alt="运行环境与存储" width="100%">

拓扑在这一部分展示的内容都已完成。

## 运行环境

<img src="../../../images/zh/topology/runtime.png" alt="拓扑卡片：HedgeHub 的 Docker Compose 服务和后台任务周期" width="100%">

一套 Docker Compose 服务。`web` 和 `scanner` 两个容器用同一个镜像，角色不同。

| 服务 | 端口 | 角色 |
|---|---|---|
| `web` | 8787 | Express API、构建好的 React 页面，以及共用其扫描队列或数据文件的任务：Builder 自动扫描、全市场扫描、概率记录 |
| `scanner` | 无 | 不提供 HTTP。刷新报价、IV 历史、宏观数据和日历，并生成到期的 AI 任务 |
| `postgres` | 5432 | PostgreSQL 16 加 TimescaleDB |
| `tiger-bridge` | 8788，仅内部 | 可选。老虎行情 |
| `tradingagents` | 8000 | 可选。有自己的数据卷 |
| `mcp` + `cloudflared` | 8790 | 可选。不需要开放入站端口 |

技术栈：Docker Compose、Express、React 18、Vite、Nginx 反向代理，镜像发布在 GitHub Container Registry。

### 后台任务

| 任务 | 周期 |
|---|---|
| 看板报价 | 每 5 分钟 |
| IV 历史刷新 | 每 5 分钟 |
| Builder 自动扫描（每只监控股票） | 每 1 小时 |
| 经济日历和财报日历 | 每 1 小时 |
| 分析任务调度器 | 每 60 秒 |
| TradingAgents 进度轮询 | 每 60 秒 |
| 已保存的研究例行任务 | 每 15 分钟 |
| 全美股市场扫描（需要老虎行情） | 美股盘中每 1 小时 |
| 概率记录 | 每个交易日两次 |
| 工作区面板预生成 | 每次自动扫描后 |
| 宏观数据检查 / 完整刷新 | 1 小时 / 24 小时 |
| 清理过期快照 | 每 6 小时 |

把 `web` 和 `scanner` 分开，可以让持续的刷新工作不影响页面加载。每小时的扫描留在 `web`，因为手动扫描也在那里运行，两者共用一个队列。

## 存储

<img src="../../../images/zh/topology/storage.png" alt="拓扑卡片：PostgreSQL 表、SQLite 文件和普通文件" width="100%">

### PostgreSQL 16 + TimescaleDB

| 分组 | 表 |
|---|---|
| 行情历史 | `underlyings`、`underlying_prices`、`option_contracts`、`option_chain_snapshots`、`option_minute_aggregates`、`option_trade_ticks`、`iv`、`iv_rank_daily`、`tiger_iv_history` |
| 扫描器 | `scanner_presets`、`scanner_runs`、`scanner_candidates`、`candidate_rank_history`、`scanner_promotions`、`market_regime_daily` |
| AI | `market_topics`、`market_topic_history`、`market_topic_snapshots` 和 `market_topic_merge_decisions`（[社交媒体与新闻](../07-topic-radar/README.md)）、`analysis_task_definitions`、`analysis_tasks`、`stock_risk_assessments` 和 `risk_assessment_stocks`（[AI 风险评估](../../builder-score.md)），以及 [Seeking Alpha](../08-seeking-alpha/README.md) 的 `inbound_emails`、`seeking_alpha_briefs`、`seeking_alpha_rating_imports`、`seeking_alpha_ratings` |
| 用户、交易、缓存 | `users`、`user_api_keys`、`monitored_stocks`、`paper_orders`、`strategy_watchlist`、`calendar_cache`、`macro_dashboard_snapshots` |

### `data/` 目录下的 SQLite 文件

| 文件 | 内容 |
|---|---|
| `builder.db` | 保存的策略、追踪历史和扫描任务 |
| `builder-snapshots.db` | 保存的扫描，每只股票每个交易日最多 5 份，保留 30 天 |
| `builder-panels.db` | 预先生成的工作区面板，页面可以立即打开 |
| `builder-outcomes.db` | 每一行评分及其到期后的结果，长期保留 |
| `market-scan.db` | 每小时的全市场扫描，以及多日形态所用的日线 |
| `probability-log.db` | 事前记下的概率和事后的答案，长期保留 |
| `page-snapshots.db` | 手动保存的页面，所有者删除前一直保留 |
| `research.db` | 入场研究：原始观测保留 30 天，每日特征保留 3 年，已保存的决策快照长期保留 |
| `stock-volume.db` | 压缩分块存储的 K 线，重启后可继续复用 |
| `capital-flow.db` | 按订单大小划分的资金流。老虎只保留最近一个交易日，所以这份历史无法重新下载 |

### 普通文件

- `data/catalysts.json`：补充催化剂日历。
- `dashboards/`：保存的页面布局。

备份时把 `data/`、`dashboards/` 和 Postgres 数据卷一起备份。`capital-flow.db`、`builder-outcomes.db` 和 `probability-log.db` 丢失后无法重建。

## 更多细节

- [部署指南](../../deployment.md)：Compose、可选组件、数据库模式、镜像发布。
- [数据库说明](../../../database.md)（英文）：表结构和 SQLite 到 PostgreSQL 的迁移。
