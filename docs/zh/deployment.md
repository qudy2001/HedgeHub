# 部署指南

[English](../deployment.md) · **中文** · [返回首页](README.md)

## 本地开发

```bash
npm install
npm run dev
```

- 前端：`http://localhost:5173`
- 后端：`http://localhost:8787`

生产构建：

```bash
npm run build
npm start
```

服务脚本：

```bash
./scripts/startup.sh
./scripts/startup.sh --local-db
./scripts/restart.sh
./scripts/shutdown.sh
```

脚本会把 PID 文件和应用日志写到 `logs/` 目录。

## Docker 与 NAS

```bash
cp .env.compose.example .env
docker compose pull
docker compose up -d
```

默认的 Compose 服务包括：

- `postgres`：使用 `timescale/timescaledb:latest-pg16`
- `web`：Express API 和构建好的 React 前端
- `scanner`：后台刷新和扫描结果入库
- 从 `db/init/` 执行的确定性 SQL 初始化
- Postgres 数据保存在 `postgres_data` 数据卷

说明：

- 应用地址：默认 `http://localhost:8787`，或 `.env` 里设置的主机端口
- 前端数据流：浏览器 -> `web` API -> PostgreSQL
- 扫描数据流：`scanner` -> PostgreSQL
- 镜像来源：在 `.env` 里设置 `HEDGEHUB_IMAGE`，例如 `ghcr.io/qudy2001/hedgehub-postgresql:latest`
- 持久化数据：`data/` 存放 SQLite 文件，`dashboards/` 存放保存的布局
- 日志：`docker compose logs -f web` 或 `docker compose logs -f scanner`
- 如果 dashboards 目录一开始是空的，首次启动会自动写入默认布局

迁移到 NAS 时如果要保留本地数据，把 `data/` 和 `dashboards/` 两个目录随项目一起复制。如果用绝对路径挂载，在 `.env` 里设置 `HEDGEHUB_IMAGE`、`HEDGEHUB_DATA_DIR` 和 `HEDGEHUB_DASHBOARDS_DIR`。

## 可选组件

两者默认关闭，通过 Docker Compose profile 启用。

```bash
# 老虎行情桥接：股票和期权报价改走老虎，不再走 Yahoo/Polymarket。
# 先在 .env 里设置 MARKET_DATA_PROVIDER=tiger、TIGER_BRIDGE_TOKEN 和 TIGER_CONFIG_FILE。
docker compose --profile tiger up -d

# TradingAgents AI 研究。启动后打开 http://localhost:8000，
# 用 TRADINGAGENTS_WEB_ADMIN_PASSWORD 登录并在界面里生成 API token；
# 把它填到 .env 的 TRADINGAGENTS_TOKEN，然后重启 web 和 scanner。
docker compose --profile tradingagents up -d

# 两者一起启用：
docker compose --profile tiger --profile tradingagents up -d
```

没有设置 `MARKET_DATA_PROVIDER=tiger` 时，报价和期权链会自动回落到 Yahoo 和 Polymarket，老虎桥接容器不需要运行。没有设置 `TRADINGAGENTS_TOKEN` 时，TradingAgents 研究面板会显示"未配置"，不会报错。使用老虎数据需要你自己的 OpenAPI 行情权限。

## 数据库模式

配置全部来自环境变量：

```env
HEDGEHUB_ROLE=web
HEDGEHUB_ENABLE_HTTP=true
HEDGEHUB_ENABLE_BACKGROUND_JOBS=false

DB_TYPE=postgres
POSTGRES_HOST=localhost
POSTGRES_PORT=5432
POSTGRES_DB=optionsdb
POSTGRES_USER=postgres
POSTGRES_PASSWORD=postgres
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/optionsdb

SQLITE_DATA_DIR=./data
SQLITE_DB_PATH=./data/hedgehub.db
```

以上是本地开发的默认值。只要部署环境能被其他人访问，就应当修改密码。

运行角色：

- `web`：启动 Express，提供 `dist` 和 `/api/*`，默认不跑后台任务。
- `scanner`：不提供 HTTP，针对 PostgreSQL 运行后台刷新和扫描入库循环。

macOS 本地 PostgreSQL：

```bash
brew install postgresql@16
brew services start postgresql@16
createdb optionsdb
psql postgresql://postgres:postgres@localhost:5432/optionsdb -c "CREATE EXTENSION IF NOT EXISTS timescaledb;"
./scripts/startup.sh --local-db
```

回退到 SQLite：

```bash
DB_TYPE=sqlite ./scripts/startup.sh
```

从 SQLite 迁移到 PostgreSQL：

```bash
./scripts/migrate_sqlite_to_postgres.py --resume
```

更多细节见 [database.md](../database.md)（英文）。

## 镜像发布

- GitHub Actions 工作流 `.github/workflows/docker-publish.yml` 会构建 `linux/amd64` 和 `linux/arm64` 两种架构的镜像。
- 触发条件：推送到 `main`、`master`、`codex/livedata`，以 `v` 开头的标签，以及手动运行。
- 镜像发布到 GitHub Container Registry，地址为 `ghcr.io/<owner>/<repo>`。
- `codex/livedata` 分支仍然发布旧的 `ghcr.io/qudy2001/hedgehub-livedata` 系列。
- `codex/postgresql` 分支发布 PostgreSQL 系列 `ghcr.io/qudy2001/hedgehub-postgresql`。
- 如果镜像包是私有的，NAS 需要先执行 `docker login ghcr.io`。

手动发布：

```bash
./scripts/publish-image.sh
./scripts/publish-image-fast.sh
```

## Nginx 反向代理

示例配置在 `deploy/nginx/hedgehub.conf.example`。

- 把 `hedgehub.example.com` 换成你的域名。
- 把 `192.168.1.50:8787` 换成 NAS 的 IP 和 HedgeHub 对外的端口。
- 把证书路径换成 Nginx 主机上已安装的证书。

测试并重新加载：

```bash
sudo nginx -t
sudo systemctl reload nginx
```
