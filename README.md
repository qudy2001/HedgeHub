# HedgeHub

HedgeHub is a personal hedge-strategy workstation with:

- a React frontend tuned for dense market monitoring, with classic, Momentum, and Strategy Studio UI variants
- an Express backend for live quote refresh and strategy analytics
- SQLite compatibility through `better-sqlite3`
- PostgreSQL 16 + TimescaleDB bootstrap for historical-data migration, including OHLC and option IV history
- TradingView widgets for market context and calendars

## Strategy Studio

HedgeHub has three interfaces, switched with the **Main | Flex | Legacy** control at the top right of each. **Main** is the Builder dashboard and the home page: `/` opens it at `/builder`, with an interactive sample at `/builder?demo=1`. **Flex** (formerly Momentum) is at `/flex`. **Legacy** (formerly the classic UI) is at `/legacy`. The admin pages stay at `/admin/*`. Older addresses (`/momentum/*`, `/watchlist`, `/paper-trading` and so on) still open the page they used to. All three are path-routed from the same build and served by the same process — see [src/main.jsx](src/main.jsx) and [src/appMode.js](src/appMode.js). See [Strategy Studio setup and data notes](docs/strategy-studio.md).

## Run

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

Docker / NAS deployment:

```bash
cp .env.compose.example .env
docker compose pull
docker compose up -d
```

The default compose stack now includes:

- `postgres` using `timescale/timescaledb:latest-pg16`
- `web` for the Express API and built React frontend
- `scanner` for background refresh and scanner persistence jobs
- deterministic SQL bootstrap from `db/init/`
- persistent Postgres data in the `postgres_data` volume

- app: `http://localhost:8787` by default, or the host port set in `.env`
- frontend data flow: browser -> `web` API -> PostgreSQL
- scanner data flow: `scanner` worker -> PostgreSQL
- image source: set `HEDGEHUB_IMAGE` in `.env`, for example `ghcr.io/qudy2001/hedgehub-postgresql:latest`
- persistent data: `data/` for SQLite and `dashboards/` for saved layouts
- persistent PostgreSQL data: Docker volume `postgres_data`
- logs: use `docker compose logs -f web` or `docker compose logs -f scanner`
- default dashboard layouts are seeded automatically on first boot if the dashboards volume starts empty

Optional integrations (both off by default, enabled with Docker Compose profiles):

```bash
# Tiger market-data bridge — routes stock/option quotes through Tiger
# instead of Yahoo/Polymarket. Set MARKET_DATA_PROVIDER=tiger,
# TIGER_BRIDGE_TOKEN, and TIGER_CONFIG_FILE in .env first.
docker compose --profile tiger up -d

# TradingAgents AI research — powers the "Research with TradingAgents"
# feature in Strategy Studio. After it's up, open http://localhost:8000,
# log in with TRADINGAGENTS_WEB_ADMIN_PASSWORD, and issue an API token from
# its UI; set that token as TRADINGAGENTS_TOKEN in .env, then restart web/scanner.
docker compose --profile tradingagents up -d

# Both together:
docker compose --profile tiger --profile tradingagents up -d
```

Without `MARKET_DATA_PROVIDER=tiger` set, quotes/option chains fall back to Yahoo/Polymarket automatically — the Tiger bridge container never needs to run. Without `TRADINGAGENTS_TOKEN` set, the TradingAgents research panel reports itself as unconfigured rather than erroring.

If you want to keep your current local data when moving to the NAS, copy these folders with the project:

- `data/`
- `dashboards/`

For NAS setups that prefer absolute bind mounts, update these values in `.env`:

- `HEDGEHUB_IMAGE`
- `HEDGEHUB_DATA_DIR`
- `HEDGEHUB_DASHBOARDS_DIR`

GitHub image publishing:

- a GitHub Actions workflow at `.github/workflows/docker-publish.yml` builds multi-arch images for `linux/amd64` and `linux/arm64`
- pushes on `main`, `master`, `codex/livedata`, tags starting with `v`, and manual runs
- publishes to GitHub Container Registry as `ghcr.io/<owner>/<repo>`
- the `codex/livedata` branch still publishes the legacy `ghcr.io/qudy2001/hedgehub-livedata` line
- the `codex/postgresql` branch publishes the PostgreSQL line at `ghcr.io/qudy2001/hedgehub-postgresql`
- if the package stays private, the NAS must log in first with `docker login ghcr.io`

Nginx reverse proxy:

- a ready-to-copy example config lives at `deploy/nginx/hedgehub.conf.example`
- replace `hedgehub.example.com` with your real hostname
- replace `192.168.1.50:8787` with your NAS IP and exposed HedgeHub port
- replace the certificate paths with the certs already installed on your Nginx host
- test and reload on the Nginx host with:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

Service scripts:

```bash
./scripts/startup.sh
./scripts/restart.sh
./scripts/shutdown.sh
./scripts/publish-image.sh
./scripts/publish-image-fast.sh
```

The scripts write the PID file and application log under `logs/`.

## Database modes

App configuration is now environment-driven:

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

Runtime roles:

- `web`
  Starts Express, serves `dist`, exposes `/api/*`, and keeps background jobs off by default.
- `scanner`
  Disables HTTP and runs background refresh / scanner persistence loops against PostgreSQL.

Local macOS PostgreSQL:

```bash
brew install postgresql@16
brew services start postgresql@16
createdb optionsdb
psql postgresql://postgres:postgres@localhost:5432/optionsdb -c "CREATE EXTENSION IF NOT EXISTS timescaledb;"
./scripts/startup.sh --local-db
```

SQLite fallback remains available:

```bash
DB_TYPE=sqlite ./scripts/startup.sh
```

SQLite-to-PostgreSQL migration:

```bash
./scripts/migrate_sqlite_to_postgres.py --resume
```

More detail lives in [docs/database.md](docs/database.md).

Manual PostgreSQL image publish:

```bash
./scripts/publish-image.sh
./scripts/publish-image-fast.sh
```

## What is implemented

- front page dashboard for US, UK, EU, commodities, bonds, crypto, forex, and global trade
- left strategy rail with the Bitcoin / IBIT example strategy
- live proxy quote tracking stored in SQLite or PostgreSQL, depending on `DB_TYPE`
- P&L timeline for daily BTC-to-80k scenarios through March 31
- Greek-aware option model using delta, gamma, vega, and theta
- TradingView embeds for ticker tape, advanced chart, market overview, economic calendar, and events
- shared scanner persistence for TradingView Finder and Covered Income runs
- candidate rank history and paper-trade promotion tracking for scanner workflows
- regime-aware scanner payloads with IV rank, IV/HV spread, EV/BP, portfolio impact, and explainability data
- progressive-disclosure scanner UI with a lean decision grid and deeper analytics in the detail area

## Scanner intelligence

The scanner platform is moving from stateless tables to persistent strategy-intelligence workflows:

- shared run persistence and presets
- candidate rank drift tracking
- volatility regime classification
- portfolio overlap diagnostics
- explainable score breakdowns

Implementation notes live here:

- [docs/scanner-architecture.md](docs/scanner-architecture.md)
- [docs/scoring-system.md](docs/scoring-system.md)
- [docs/volatility-regime.md](docs/volatility-regime.md)
- [docs/ui-architecture.md](docs/ui-architecture.md)

## Current limits

- TradingView provides embeddable widgets but not a public general-purpose quote/options REST API for this use case
- Polymarket search is wired through the public Gamma API, but matching markets can be sparse depending on what is live
- options chain quotes currently fall back to modeled pricing when a public chain feed is not available

## Next upgrades

- persist editable strategy parameters in the UI
- add background jobs for recurring scans and alerting

## Entry Research and Tiger data

Covered Income and Threshold Hedge include a shared Entry Research panel for support, financial quality, comparable valuation, volatility history, demand and put-entry comparisons. See [setup, data semantics and validation](docs/entry-research.md). Tiger access is optional and requires your own OpenAPI data permissions. Run regression tests with `npm test`.
