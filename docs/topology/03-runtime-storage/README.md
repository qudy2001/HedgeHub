# 3 · Runtime and storage

**English** · [中文](../../zh/topology/03-runtime-storage/README.md) · [Back to README](../../../README.md) · Previous: [AI research](../02-ai-research/README.md) · Next: [Logic](../04-logic/README.md)

The centre of the topology. Every arrow on the map passes through the HedgeHub runtime, which reads and writes the storage layer below it.

<img src="../../images/en/topology/section-runtime-storage.png" alt="Runtime and storage" width="100%">

Everything shown in this section of the topology is built.

## Runtime

<img src="../../images/en/topology/runtime.png" alt="Topology card: HedgeHub Docker Compose services and background job schedule" width="100%">

One Docker Compose stack. The `web` and `scanner` containers run the same image in two roles.

| Service | Port | Role |
|---|---|---|
| `web` | 8787 | Express API, the built React pages, and the jobs that share its scan queue or data files: Builder auto-scan, market scan, probability log |
| `scanner` | none | No HTTP. Refreshes quotes, IV history, macro data and calendars, and creates due AI tasks |
| `postgres` | 5432 | PostgreSQL 16 with TimescaleDB |
| `tiger-bridge` | 8788, internal only | Optional profile. Market data from Tiger |
| `tradingagents` | 8000 | Optional profile. Own data volume |
| `mcp` + `cloudflared` | 8790 | Optional profile. No inbound ports opened |

Stack: Docker Compose, Express, React 18, Vite, an Nginx reverse proxy and images on GitHub Container Registry.

### Background jobs

| Job | Interval |
|---|---|
| Dashboard quotes | every 5 min |
| IV history refresh tick | every 5 min |
| Builder auto-scan, per monitored stock | every 1 h |
| Economic and earnings calendars | every 1 h |
| Analysis task scheduler | every 60 s |
| TradingAgents run polling | every 60 s |
| Saved research routines | every 15 min |
| Market scan, whole US market (needs Tiger) | every 1 h in the US session |
| Probability log | twice each trading day |
| Workspace panel prebuild | after each auto-scan |
| Macro check / full refresh | 1 h / 24 h |
| Snapshot pruning | every 6 h |

Splitting `web` from `scanner` keeps the steady refresh work away from page loads. The hourly scans stay in `web`, because manual scans run there too and both share one queue.

## Storage

<img src="../../images/en/topology/storage.png" alt="Topology card: PostgreSQL tables, SQLite files and plain files" width="100%">

### PostgreSQL 16 + TimescaleDB

| Group | Tables |
|---|---|
| Market history | `underlyings`, `underlying_prices`, `option_contracts`, `option_chain_snapshots`, `option_minute_aggregates`, `option_trade_ticks`, `iv`, `iv_rank_daily`, `tiger_iv_history` |
| Scanners | `scanner_presets`, `scanner_runs`, `scanner_candidates`, `candidate_rank_history`, `scanner_promotions`, `market_regime_daily` |
| AI | `market_topics`, `market_topic_history`, `market_topic_snapshots` and `market_topic_merge_decisions` ([Social & News](../07-topic-radar/README.md)), `analysis_task_definitions`, `analysis_tasks`, `stock_risk_assessments` and `risk_assessment_stocks` ([AI risk assessment](../../builder-score.md#ai-risk-assessment)), and for [Seeking Alpha](../08-seeking-alpha/README.md): `inbound_emails`, `seeking_alpha_briefs`, `seeking_alpha_rating_imports`, `seeking_alpha_ratings` |
| Users, trading, caches | `users`, `user_api_keys`, `monitored_stocks`, `paper_orders`, `strategy_watchlist`, `calendar_cache`, `macro_dashboard_snapshots` |

### SQLite files in `data/`

| File | Holds |
|---|---|
| `builder.db` | Saved strategies, tracker history and scan jobs |
| `builder-snapshots.db` | Saved scans, up to 5 per stock per market day, for 30 days |
| `builder-panels.db` | Prebuilt workspace panels, so a page opens at once |
| `builder-outcomes.db` | Every scored row and its result after expiry. No retention limit |
| `market-scan.db` | Hourly market scans and the daily bars behind the multi-day patterns |
| `probability-log.db` | Probabilities written down before the event, and the answers. No retention limit |
| `page-snapshots.db` | Pages saved by hand, kept until their owner deletes them |
| `research.db` | Entry research: raw observations for 30 days, daily features for 3 years, saved decision snapshots kept |
| `stock-volume.db` | Price bars as compressed chunks, reused across restarts |
| `capital-flow.db` | Order-size flow. Tiger keeps only the latest session, so this history cannot be downloaded again |

### Plain files

- `data/catalysts.json`: the supplemental catalyst calendar.
- `dashboards/`: saved page layouts.

Back up `data/` and `dashboards/` together with the Postgres volume. `capital-flow.db`, `builder-outcomes.db` and `probability-log.db` in particular cannot be rebuilt.

## More detail

- [Deployment guide](../../deployment.md): Compose, profiles, database modes, image publishing.
- [Database notes](../../database.md): schema and the SQLite-to-PostgreSQL migration.
