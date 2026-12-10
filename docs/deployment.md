# Deployment guide

**English** · [中文](zh/deployment.md) · [Back to README](../README.md)

## Local development

```bash
npm install
npm run dev
```

- frontend: `http://localhost:5173`
- backend: `http://localhost:8787`

Production build:

```bash
npm run build
npm start
```

Service scripts:

```bash
./scripts/startup.sh
./scripts/startup.sh --local-db
./scripts/restart.sh
./scripts/shutdown.sh
```

The scripts write the PID file and application log under `logs/`.

## Docker and NAS

```bash
cp .env.compose.example .env
docker compose pull
docker compose up -d
```

The default Compose stack includes:

- `postgres` using `timescale/timescaledb:latest-pg16`
- `web` for the Express API and the built React frontend
- `scanner` for background refresh and scanner persistence jobs
- deterministic SQL bootstrap from `db/init/`
- persistent Postgres data in the `postgres_data` volume

Details:

- app: `http://localhost:8787` by default, or the host port set in `.env`
- frontend data flow: browser -> `web` API -> PostgreSQL
- scanner data flow: `scanner` worker -> PostgreSQL
- image source: set `HEDGEHUB_IMAGE` in `.env`, for example `ghcr.io/qudy2001/hedgehub-postgresql:latest`
- persistent data: `data/` for SQLite files and `dashboards/` for saved layouts
- logs: `docker compose logs -f web` or `docker compose logs -f scanner`
- default dashboard layouts are seeded on first boot if the dashboards volume starts empty

To keep your local data when moving to a NAS, copy `data/` and `dashboards/` with the project. For absolute bind mounts, set `HEDGEHUB_IMAGE`, `HEDGEHUB_DATA_DIR` and `HEDGEHUB_DASHBOARDS_DIR` in `.env`.

## Optional integrations

Both are off by default and enabled with Docker Compose profiles.

```bash
# Tiger market-data bridge: routes stock and option quotes through Tiger
# instead of Yahoo/Polymarket. Set MARKET_DATA_PROVIDER=tiger,
# TIGER_BRIDGE_TOKEN and TIGER_CONFIG_FILE in .env first.
docker compose --profile tiger up -d

# TradingAgents AI research. After it is up, open http://localhost:8000,
# log in with TRADINGAGENTS_WEB_ADMIN_PASSWORD and issue an API token from
# its UI; set that token as TRADINGAGENTS_TOKEN in .env, then restart web/scanner.
docker compose --profile tradingagents up -d

# Both together:
docker compose --profile tiger --profile tradingagents up -d
```

Without `MARKET_DATA_PROVIDER=tiger`, quotes and option chains fall back to Yahoo and Polymarket, and the Tiger bridge container never needs to run. Without `TRADINGAGENTS_TOKEN`, the TradingAgents research panel reports itself as unconfigured instead of erroring. Tiger access requires your own OpenAPI data permissions.

## Database modes

Configuration is environment-driven:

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

The values above are local-development defaults. Change the password for any deployment that others can reach.

Runtime roles:

- `web` starts Express, serves `dist`, exposes `/api/*` and keeps background jobs off by default.
- `scanner` disables HTTP and runs the background refresh and scanner persistence loops against PostgreSQL.

Local macOS PostgreSQL:

```bash
brew install postgresql@16
brew services start postgresql@16
createdb optionsdb
psql postgresql://postgres:postgres@localhost:5432/optionsdb -c "CREATE EXTENSION IF NOT EXISTS timescaledb;"
./scripts/startup.sh --local-db
```

SQLite fallback:

```bash
DB_TYPE=sqlite ./scripts/startup.sh
```

SQLite-to-PostgreSQL migration:

```bash
./scripts/migrate_sqlite_to_postgres.py --resume
```

More detail is in [database.md](database.md).

## Image publishing

- The GitHub Actions workflow at `.github/workflows/docker-publish.yml` builds multi-arch images for `linux/amd64` and `linux/arm64`.
- It runs on pushes to `main`, `master`, `codex/livedata`, tags starting with `v`, and manual runs.
- Images go to GitHub Container Registry as `ghcr.io/<owner>/<repo>`.
- The `codex/livedata` branch still publishes the legacy `ghcr.io/qudy2001/hedgehub-livedata` line.
- The `codex/postgresql` branch publishes the PostgreSQL line at `ghcr.io/qudy2001/hedgehub-postgresql`.
- If the package stays private, the NAS must log in first with `docker login ghcr.io`.

Manual publish:

```bash
./scripts/publish-image.sh
./scripts/publish-image-fast.sh
```

## Nginx reverse proxy

An example config lives at `deploy/nginx/hedgehub.conf.example`.

- Replace `hedgehub.example.com` with your hostname.
- Replace `192.168.1.50:8787` with your NAS IP and exposed HedgeHub port.
- Replace the certificate paths with the certificates installed on your Nginx host.

Test and reload:

```bash
sudo nginx -t
sudo systemctl reload nginx
```
