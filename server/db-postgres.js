import "./env.js";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { logWarn } from "./logger.js";
import { defaultStrategyConfig, sidebarStrategies } from "./marketCatalog.js";

const initDir = path.join(process.cwd(), "db", "init");
const DEFAULT_PSQL_MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const DEFAULT_PSQL_TIMEOUT_MS = 15000;

function buildDatabaseUrl() {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }

  const host = process.env.POSTGRES_HOST || "localhost";
  const port = process.env.POSTGRES_PORT || "5432";
  const database = process.env.POSTGRES_DB || "optionsdb";
  const user = encodeURIComponent(process.env.POSTGRES_USER || "postgres");
  const password = encodeURIComponent(process.env.POSTGRES_PASSWORD || "postgres");
  return `postgresql://${user}:${password}@${host}:${port}/${database}`;
}

const databaseUrl = buildDatabaseUrl();

function quoteLiteral(value) {
  if (value == null) {
    return "NULL";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

function quoteJson(value) {
  return `${quoteLiteral(JSON.stringify(value ?? {}))}::jsonb`;
}

function runPsql(sql) {
  const maxBuffer = Number.parseInt(process.env.PSQL_MAX_BUFFER_BYTES ?? "", 10);
  const timeoutMs = Number.parseInt(process.env.PSQL_TIMEOUT_MS ?? "", 10);
  const result = spawnSync(
    "psql",
    ["-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", databaseUrl, "-f", "-"],
    {
      cwd: process.cwd(),
      env: process.env,
      encoding: "utf8",
      input: sql,
      // Paper-trade history can legitimately return large JSON payloads.
      maxBuffer: Number.isFinite(maxBuffer) && maxBuffer > 0 ? maxBuffer : DEFAULT_PSQL_MAX_BUFFER_BYTES,
      timeout: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_PSQL_TIMEOUT_MS
    }
  );

  if (result.error) {
    if (result.error.code === "ETIMEDOUT") {
      throw new Error(
        `psql timed out after ${Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_PSQL_TIMEOUT_MS}ms.`
      );
    }
    if (result.error.code === "ENOENT") {
      throw new Error(
        "psql was not found on PATH. Install PostgreSQL client tools locally or run HedgeHub in Docker mode."
      );
    }
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || "psql command failed").trim());
  }

  return result.stdout.trim();
}

function queryJson(sql, expectMany = true) {
  const wrapped = expectMany
    ? `SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) AS payload FROM (${sql}) AS t;`
    : `SELECT row_to_json(t) AS payload FROM (${sql}) AS t LIMIT 1;`;
  const raw = runPsql(`${wrapped}`);
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const payloadLine = lines[lines.length - 1] ?? "";
  if (!payloadLine || payloadLine === "") {
    return expectMany ? [] : null;
  }
  return JSON.parse(payloadLine);
}

function mutateJson(sql, expectMany = false) {
  const wrapped = expectMany
    ? `WITH mutation AS (${sql}) SELECT COALESCE(json_agg(row_to_json(mutation)), '[]'::json) AS payload FROM mutation;`
    : `WITH mutation AS (${sql}) SELECT row_to_json(mutation) AS payload FROM mutation LIMIT 1;`;
  const raw = runPsql(wrapped);
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const payloadLine = lines[lines.length - 1] ?? "";
  if (!payloadLine || payloadLine === "") {
    return expectMany ? [] : null;
  }
  return JSON.parse(payloadLine);
}

function execute(sql) {
  runPsql(sql);
}

function executeReturning(sql) {
  const raw = runPsql(sql);
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length > 0;
}

function executeTransaction(statements) {
  const sql = ["BEGIN", ...statements, "COMMIT"].join(";\n");
  execute(sql);
}

function applyInitFiles() {
  if (!fs.existsSync(initDir)) {
    return;
  }

  const files = fs
    .readdirSync(initDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(initDir, file), "utf8");
    execute(sql);
  }
}

function repairOwnedSequences() {
  execute(`
    DO $$
    DECLARE
      sequence_record RECORD;
      next_value BIGINT;
    BEGIN
      FOR sequence_record IN
        SELECT
          table_name,
          column_name,
          pg_get_serial_sequence(format('%I.%I', table_schema, table_name), column_name) AS sequence_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND column_default LIKE 'nextval(%'
      LOOP
        IF sequence_record.sequence_name IS NULL THEN
          CONTINUE;
        END IF;

        EXECUTE format(
          'SELECT COALESCE(MAX(%I), 0) + 1 FROM %I.%I',
          sequence_record.column_name,
          'public',
          sequence_record.table_name
        )
        INTO next_value;

        EXECUTE format(
          'ALTER SEQUENCE %s RESTART WITH %s',
          sequence_record.sequence_name,
          GREATEST(next_value, 1)
        );
      END LOOP;
    END $$;
  `);
}

function shouldRepairSequencesOnBoot() {
  return String(process.env.POSTGRES_REPAIR_SEQUENCES_ON_BOOT ?? "false").trim().toLowerCase() === "true";
}

function seedStrategies() {
  for (const strategy of sidebarStrategies) {
    const configJson = JSON.stringify(
      strategy.id === defaultStrategyConfig.id ? defaultStrategyConfig : {}
    );
    execute(`
      INSERT INTO strategy_profiles (
        id,
        name,
        status,
        asset_label,
        description,
        config_json
      ) VALUES (
        ${quoteLiteral(strategy.id)},
        ${quoteLiteral(strategy.name)},
        ${quoteLiteral(strategy.status)},
        ${quoteLiteral(strategy.assetLabel)},
        ${quoteLiteral(strategy.description)},
        ${quoteJson(JSON.parse(configJson))}
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        status = EXCLUDED.status,
        asset_label = EXCLUDED.asset_label,
        description = EXCLUDED.description,
        config_json = EXCLUDED.config_json,
        updated_at = NOW();
    `);
  }
}

applyInitFiles();
seedStrategies();
if (shouldRepairSequencesOnBoot()) {
  try {
    repairOwnedSequences();
  } catch (error) {
    logWarn("Postgres sequence repair skipped", {
      subsystem: "db-postgres",
      error
    });
  }
}

function mapPaperOrderRow(row) {
  return row
    ? {
        ...row,
        userId: row.userId ?? "",
        strategyId: row.strategyId,
        combinationId: row.combinationId,
        position: JSON.parse(row.positionJson)
      }
    : null;
}

function normalizeUsername(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function getPaperOrderRow(id) {
  return mapPaperOrderRow(
    queryJson(
      `
        SELECT
          id,
          user_id AS "userId",
          strategy_id AS "strategyId",
          combination_id AS "combinationId",
          position_json::text AS "positionJson",
          created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM paper_orders
        WHERE id = ${Number(id)}
      `,
      false
    )
  );
}

export function getStrategies() {
  const rows = queryJson(`
    SELECT
      id,
      name,
      status,
      asset_label AS "assetLabel",
      description,
      config_json::text AS "configJson",
      updated_at AS "updatedAt"
    FROM strategy_profiles
    ORDER BY
      CASE
        WHEN id = 'strategy-1' THEN 0
        WHEN id = 'strategy-tv-finder' THEN 1
        ELSE 2
      END,
      id
  `);

  return rows.map((row) => ({
    ...row,
    config: JSON.parse(row.configJson)
  }));
}

export function saveStrategyRun(strategyId, scenario, userId = "legacy") {
  execute(`
    INSERT INTO strategy_runs (
      user_id,
      strategy_id,
      scenario_json
    ) VALUES (
      ${quoteLiteral(userId)},
      ${quoteLiteral(strategyId)},
      ${quoteJson(scenario)}
    )
  `);
}

export function listStrategyWatchlist(userId = "legacy") {
  return queryJson(`
    SELECT
      strategy_id AS "strategyId",
      created_at AS "createdAt"
    FROM strategy_watchlist
    WHERE user_id = ${quoteLiteral(userId)}
    ORDER BY created_at DESC, strategy_id ASC
  `);
}

export function addStrategyToWatchlist(strategyId, userId = "legacy") {
  execute(`
    INSERT INTO strategy_watchlist (
      user_id,
      strategy_id
    ) VALUES (
      ${quoteLiteral(userId)},
      ${quoteLiteral(strategyId)}
    )
    ON CONFLICT (user_id, strategy_id) DO NOTHING
  `);

  return queryJson(
    `
      SELECT
        strategy_id AS "strategyId",
        created_at AS "createdAt"
      FROM strategy_watchlist
      WHERE user_id = ${quoteLiteral(userId)}
        AND strategy_id = ${quoteLiteral(strategyId)}
    `,
    false
  );
}

export function removeStrategyFromWatchlist(strategyId, userId = "legacy") {
  return executeReturning(`
    DELETE FROM strategy_watchlist
    WHERE user_id = ${quoteLiteral(userId)}
      AND strategy_id = ${quoteLiteral(strategyId)}
    RETURNING strategy_id
  `);
}

export function listSetupWatchlist(userId = "legacy") {
  const whereClause =
    userId == null ? "" : `WHERE user_id = ${quoteLiteral(String(userId).trim() || "legacy")}`;
  const rows = queryJson(`
    SELECT
      user_id AS "userId",
      id,
      source,
      strategy_id AS "strategyId",
      combination_id AS "combinationId",
      title,
      payload_json::text AS "payloadJson",
      created_at AS "createdAt",
      updated_at AS "updatedAt"
    FROM setup_watchlist
    ${whereClause}
    ORDER BY created_at DESC, id ASC
  `);

  return rows.map((row) => ({
    ...row,
    payload: JSON.parse(row.payloadJson)
  }));
}

export function upsertSetupWatchlistItem(item, userId = "legacy") {
  execute(`
    INSERT INTO setup_watchlist (
      user_id,
      id,
      source,
      strategy_id,
      combination_id,
      title,
      payload_json
    ) VALUES (
      ${quoteLiteral(userId)},
      ${quoteLiteral(item.id)},
      ${quoteLiteral(item.source)},
      ${quoteLiteral(item.strategyId)},
      ${quoteLiteral(item.combinationId)},
      ${quoteLiteral(item.title)},
      ${quoteJson(item.payload ?? {})}
    )
    ON CONFLICT (user_id, id) DO UPDATE SET
      source = EXCLUDED.source,
      strategy_id = EXCLUDED.strategy_id,
      combination_id = EXCLUDED.combination_id,
      title = EXCLUDED.title,
      payload_json = EXCLUDED.payload_json,
      updated_at = NOW()
  `);

  const row = queryJson(
    `
      SELECT
        id,
        source,
        strategy_id AS "strategyId",
        combination_id AS "combinationId",
        title,
        payload_json::text AS "payloadJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM setup_watchlist
      WHERE user_id = ${quoteLiteral(userId)}
        AND id = ${quoteLiteral(item.id)}
    `,
    false
  );

  return row
    ? {
        ...row,
        payload: JSON.parse(row.payloadJson)
      }
    : null;
}

export function deleteSetupWatchlistItem(id, userId = "legacy") {
  return executeReturning(`
    DELETE FROM setup_watchlist
    WHERE user_id = ${quoteLiteral(userId)}
      AND id = ${quoteLiteral(id)}
    RETURNING id
  `);
}

export function getRecentRuns(limit = 8, userId = "legacy") {
  const rows = queryJson(`
    SELECT
      id,
      strategy_id AS "strategyId",
      scenario_json::text AS "scenarioJson",
      created_at AS "createdAt"
    FROM strategy_runs
    WHERE user_id = ${quoteLiteral(userId)}
    ORDER BY created_at DESC
    LIMIT ${Math.max(Number(limit) || 0, 0)}
  `);

  return rows.map((row) => ({
    ...row,
    scenario: JSON.parse(row.scenarioJson)
  }));
}

export function upsertScannerPreset({ scannerType, name, config = {}, isDefault = false }, userId = "legacy") {
  execute(`
    INSERT INTO scanner_presets (
      user_id,
      scanner_type,
      name,
      config_json,
      is_default
    ) VALUES (
      ${quoteLiteral(userId)},
      ${quoteLiteral(scannerType)},
      ${quoteLiteral(name)},
      ${quoteJson(config)},
      ${quoteLiteral(Boolean(isDefault))}
    )
    ON CONFLICT (user_id, scanner_type, name) DO UPDATE SET
      config_json = EXCLUDED.config_json,
      is_default = EXCLUDED.is_default,
      updated_at = NOW()
  `);

  const row = queryJson(
    `
      SELECT
        id,
        scanner_type AS "scannerType",
        name,
        config_json::text AS "configJson",
        is_default AS "isDefault",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM scanner_presets
      WHERE user_id = ${quoteLiteral(userId)}
        AND scanner_type = ${quoteLiteral(scannerType)}
        AND name = ${quoteLiteral(name)}
    `,
    false
  );

  return row
    ? {
        ...row,
        isDefault: Boolean(row.isDefault),
        config: JSON.parse(row.configJson)
      }
    : null;
}

export function listScannerPresets(scannerType, userId = "legacy") {
  const rows = queryJson(`
    SELECT
      id,
      scanner_type AS "scannerType",
      name,
      config_json::text AS "configJson",
      is_default AS "isDefault",
      created_at AS "createdAt",
      updated_at AS "updatedAt"
    FROM scanner_presets
    WHERE user_id = ${quoteLiteral(userId)}
      AND scanner_type = ${quoteLiteral(scannerType)}
    ORDER BY is_default DESC, updated_at DESC, id DESC
  `);

  return rows.map((row) => ({
    ...row,
    isDefault: Boolean(row.isDefault),
    config: JSON.parse(row.configJson)
  }));
}

export function saveScannerRun(run, userId = "legacy") {
  const runRow = mutateJson(
    `
      INSERT INTO scanner_runs (
        user_id,
        scanner_type,
        strategy_id,
        preset_id,
        config_json,
        summary_json,
        market_regime_json,
        candidate_count
      ) VALUES (
        ${quoteLiteral(userId)},
        ${quoteLiteral(run.scannerType)},
        ${quoteLiteral(run.strategyId ?? null)},
        ${quoteLiteral(run.presetId ?? null)},
        ${quoteJson(run.config ?? {})},
        ${quoteJson(run.summary ?? {})},
        ${quoteLiteral(run.marketRegime ? JSON.stringify(run.marketRegime) : null)}::jsonb,
        ${quoteLiteral(Array.isArray(run.rows) ? run.rows.length : 0)}
      )
      RETURNING id
    `,
    false
  );

  const scannerRunId = Number(runRow?.id ?? 0);
  const storedRows = [];

  (run.rows ?? []).forEach((row, index) => {
    const candidateRow = mutateJson(
      `
        INSERT INTO scanner_candidates (
          scanner_run_id,
          scanner_type,
          symbol,
          strategy_type,
          rank_position,
          score,
          payload_json,
          explanation_data,
          risk_flags,
          portfolio_impact_json
        ) VALUES (
          ${quoteLiteral(scannerRunId)},
          ${quoteLiteral(run.scannerType)},
          ${quoteLiteral(String(row.symbol ?? "").trim().toUpperCase())},
          ${quoteLiteral(row.strategyType ?? null)},
          ${quoteLiteral(index + 1)},
          ${quoteLiteral(row.scoreValue ?? null)},
          ${quoteJson(row.payload ?? row)},
          ${quoteJson(row.explanationData ?? {})},
          ${quoteJson(row.riskFlags ?? [])},
          ${quoteJson(row.portfolioImpact ?? {})}
        )
        RETURNING id
      `,
      false
    );

    const scannerCandidateId = Number(candidateRow?.id ?? 0);
    execute(`
      INSERT INTO candidate_rank_history (
        user_id,
        scanner_type,
        symbol,
        strategy_type,
        scanner_candidate_id,
        scanner_run_id,
        score,
        rank_position
      ) VALUES (
        ${quoteLiteral(userId)},
        ${quoteLiteral(run.scannerType)},
        ${quoteLiteral(String(row.symbol ?? "").trim().toUpperCase())},
        ${quoteLiteral(row.strategyType ?? null)},
        ${quoteLiteral(scannerCandidateId)},
        ${quoteLiteral(scannerRunId)},
        ${quoteLiteral(row.scoreValue ?? null)},
        ${quoteLiteral(index + 1)}
      )
    `);

    storedRows.push({
      ...row,
      scannerCandidateId,
      rankPosition: index + 1
    });
  });

  return {
    id: scannerRunId,
    rows: storedRows
  };
}

export function getLatestScannerRun(scannerType, userId = "legacy", includeRows = true) {
  const run = queryJson(
    `
      SELECT
        id,
        scanner_type AS "scannerType",
        strategy_id AS "strategyId",
        preset_id AS "presetId",
        config_json::text AS "configJson",
        summary_json::text AS "summaryJson",
        market_regime_json::text AS "marketRegimeJson",
        candidate_count AS "candidateCount",
        created_at AS "createdAt"
      FROM scanner_runs
      WHERE user_id = ${quoteLiteral(userId)}
        AND scanner_type = ${quoteLiteral(scannerType)}
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    `,
    false
  );

  if (!run) {
    return null;
  }

  return {
    ...run,
    config: JSON.parse(run.configJson),
    summary: JSON.parse(run.summaryJson),
    marketRegime: run.marketRegimeJson ? JSON.parse(run.marketRegimeJson) : null,
    rows: includeRows
      ? queryJson(`
          SELECT
            id,
            symbol,
            strategy_type AS "strategyType",
            rank_position AS "rankPosition",
            score,
            payload_json::text AS "payloadJson",
            explanation_data::text AS "explanationDataJson",
            risk_flags::text AS "riskFlagsJson",
            portfolio_impact_json::text AS "portfolioImpactJson",
            created_at AS "createdAt"
          FROM scanner_candidates
          WHERE scanner_run_id = ${quoteLiteral(run.id)}
          ORDER BY rank_position ASC, id ASC
        `).map((row) => ({
          ...row,
          payload: JSON.parse(row.payloadJson),
          explanationData: row.explanationDataJson ? JSON.parse(row.explanationDataJson) : {},
          riskFlags: row.riskFlagsJson ? JSON.parse(row.riskFlagsJson) : [],
          portfolioImpact: row.portfolioImpactJson ? JSON.parse(row.portfolioImpactJson) : {}
        }))
      : []
  };
}

export function listCandidateRankHistory(scannerType, symbol, strategyType = null, userId = "legacy", limit = 12) {
  const condition = strategyType == null ? "" : `AND strategy_type = ${quoteLiteral(strategyType)}`;
  return queryJson(`
    SELECT
      id,
      scanner_candidate_id AS "scannerCandidateId",
      scanner_run_id AS "scannerRunId",
      score,
      rank_position AS "rankPosition",
      created_at AS "createdAt"
    FROM candidate_rank_history
    WHERE user_id = ${quoteLiteral(userId)}
      AND scanner_type = ${quoteLiteral(scannerType)}
      AND symbol = ${quoteLiteral(String(symbol ?? "").trim().toUpperCase())}
      ${condition}
    ORDER BY created_at DESC, id DESC
    LIMIT ${Math.max(Number(limit) || 0, 0)}
  `);
}

export function upsertIv30History(snapshot = {}) {
  const symbol = String(snapshot.symbol ?? "").trim().toUpperCase();
  const date = String(snapshot.date ?? "").trim();
  if (!symbol || !date) {
    throw new Error("symbol and date are required for iv30 history");
  }

  execute(`
    INSERT INTO iv30_history (
      date,
      symbol,
      underlying_price,
      iv30,
      atm_call_iv,
      atm_put_iv,
      near_expiry,
      far_expiry,
      near_dte,
      far_dte,
      option_volume,
      open_interest
    ) VALUES (
      ${quoteLiteral(date)},
      ${quoteLiteral(symbol)},
      ${quoteLiteral(snapshot.underlyingPrice ?? null)},
      ${quoteLiteral(snapshot.iv30 ?? null)},
      ${quoteLiteral(snapshot.atmCallIv ?? null)},
      ${quoteLiteral(snapshot.atmPutIv ?? null)},
      ${quoteLiteral(snapshot.nearExpiry ?? null)},
      ${quoteLiteral(snapshot.farExpiry ?? null)},
      ${quoteLiteral(snapshot.nearDte ?? null)},
      ${quoteLiteral(snapshot.farDte ?? null)},
      ${quoteLiteral(snapshot.optionVolume ?? null)},
      ${quoteLiteral(snapshot.openInterest ?? null)}
    )
    ON CONFLICT (date, symbol) DO UPDATE SET
      underlying_price = EXCLUDED.underlying_price,
      iv30 = EXCLUDED.iv30,
      atm_call_iv = EXCLUDED.atm_call_iv,
      atm_put_iv = EXCLUDED.atm_put_iv,
      near_expiry = EXCLUDED.near_expiry,
      far_expiry = EXCLUDED.far_expiry,
      near_dte = EXCLUDED.near_dte,
      far_dte = EXCLUDED.far_dte,
      option_volume = EXCLUDED.option_volume,
      open_interest = EXCLUDED.open_interest
  `);
}

export function listIv30History(symbol, limit = 252) {
  const normalizedSymbol = String(symbol ?? "").trim().toUpperCase();
  if (!normalizedSymbol) {
    return [];
  }

  return queryJson(`
    SELECT
      date,
      symbol,
      underlying_price AS "underlyingPrice",
      iv30,
      atm_call_iv AS "atmCallIv",
      atm_put_iv AS "atmPutIv",
      near_expiry AS "nearExpiry",
      far_expiry AS "farExpiry",
      near_dte AS "nearDte",
      far_dte AS "farDte",
      option_volume AS "optionVolume",
      open_interest AS "openInterest",
      created_at AS "createdAt"
    FROM iv30_history
    WHERE symbol = ${quoteLiteral(normalizedSymbol)}
    ORDER BY date DESC
    LIMIT ${Math.max(Number(limit) || 0, 0)}
  `);
}

export function upsertIvRankDaily(metrics = {}) {
  const symbol = String(metrics.symbol ?? "").trim().toUpperCase();
  const date = String(metrics.date ?? "").trim();
  if (!symbol || !date) {
    throw new Error("symbol and date are required for iv_rank_daily");
  }

  execute(`
    INSERT INTO iv_rank_daily (
      date,
      symbol,
      iv30,
      iv30_min_52w,
      iv30_max_52w,
      iv_rank_52w,
      iv_percentile_52w,
      hv20,
      hv252
    ) VALUES (
      ${quoteLiteral(date)},
      ${quoteLiteral(symbol)},
      ${quoteLiteral(metrics.iv30 ?? null)},
      ${quoteLiteral(metrics.iv30Min52w ?? null)},
      ${quoteLiteral(metrics.iv30Max52w ?? null)},
      ${quoteLiteral(metrics.ivRank52w ?? null)},
      ${quoteLiteral(metrics.ivPercentile52w ?? null)},
      ${quoteLiteral(metrics.hv20 ?? null)},
      ${quoteLiteral(metrics.hv252 ?? null)}
    )
    ON CONFLICT (date, symbol) DO UPDATE SET
      iv30 = EXCLUDED.iv30,
      iv30_min_52w = EXCLUDED.iv30_min_52w,
      iv30_max_52w = EXCLUDED.iv30_max_52w,
      iv_rank_52w = EXCLUDED.iv_rank_52w,
      iv_percentile_52w = EXCLUDED.iv_percentile_52w,
      hv20 = EXCLUDED.hv20,
      hv252 = EXCLUDED.hv252
  `);
}

export function getLatestIvRankDaily(symbol, asOfDate = null) {
  const normalizedSymbol = String(symbol ?? "").trim().toUpperCase();
  if (!normalizedSymbol) {
    return null;
  }

  const datePredicate = asOfDate ? `AND date <= ${quoteLiteral(String(asOfDate).trim())}` : "";

  return queryJson(
    `
      SELECT
        date,
        symbol,
        iv30,
        iv30_min_52w AS "iv30Min52w",
        iv30_max_52w AS "iv30Max52w",
        iv_rank_52w AS "ivRank52w",
        iv_percentile_52w AS "ivPercentile52w",
        hv20,
        hv252
      FROM iv_rank_daily
      WHERE symbol = ${quoteLiteral(normalizedSymbol)}
        ${datePredicate}
      ORDER BY date DESC
      LIMIT 1
    `,
    false
  );
}

export function createScannerPromotion(promotion, userId = "legacy") {
  const row = mutateJson(
    `
      INSERT INTO scanner_promotions (
        user_id,
        scanner_type,
        scanner_run_id,
        scanner_candidate_id,
        paper_order_id,
        symbol,
        strategy_type,
        promotion_status,
        notes_json
      ) VALUES (
        ${quoteLiteral(userId)},
        ${quoteLiteral(promotion.scannerType)},
        ${quoteLiteral(promotion.scannerRunId ?? null)},
        ${quoteLiteral(promotion.scannerCandidateId ?? null)},
        ${quoteLiteral(promotion.paperOrderId ?? null)},
        ${quoteLiteral(String(promotion.symbol ?? "").trim().toUpperCase())},
        ${quoteLiteral(promotion.strategyType ?? null)},
        ${quoteLiteral(promotion.promotionStatus ?? "paper_trade")},
        ${quoteJson(promotion.notes ?? {})}
      )
      RETURNING
        id,
        scanner_type AS "scannerType",
        scanner_run_id AS "scannerRunId",
        scanner_candidate_id AS "scannerCandidateId",
        paper_order_id AS "paperOrderId",
        symbol,
        strategy_type AS "strategyType",
        promotion_status AS "promotionStatus",
        notes_json::text AS "notesJson",
        created_at AS "createdAt"
    `,
    false
  );

  return row
    ? {
        ...row,
        notes: row.notesJson ? JSON.parse(row.notesJson) : {}
      }
    : null;
}

export function listScannerPromotions(userId = null, limit = 100) {
  const whereClause =
    userId == null ? "" : `WHERE promotions.user_id = ${quoteLiteral(String(userId).trim() || "legacy")}`;
  const rows = queryJson(`
    SELECT
      promotions.id,
      promotions.user_id AS "userId",
      promotions.scanner_type AS "scannerType",
      promotions.scanner_run_id AS "scannerRunId",
      promotions.scanner_candidate_id AS "scannerCandidateId",
      promotions.paper_order_id AS "paperOrderId",
      promotions.symbol,
      promotions.strategy_type AS "strategyType",
      promotions.promotion_status AS "promotionStatus",
      promotions.notes_json::text AS "notesJson",
      candidates.payload_json::text AS "candidatePayloadJson",
      promotions.created_at AS "createdAt"
    FROM scanner_promotions AS promotions
    LEFT JOIN scanner_candidates AS candidates
      ON candidates.id = promotions.scanner_candidate_id
    ${whereClause}
    ORDER BY promotions.created_at DESC, promotions.id DESC
    LIMIT ${Math.max(Number(limit) || 0, 0)}
  `);

  return rows.map((row) => ({
    ...row,
    notes: row.notesJson ? JSON.parse(row.notesJson) : {},
    candidatePayload: row.candidatePayloadJson ? JSON.parse(row.candidatePayloadJson) : null
  }));
}

export function recordOptionShortlistObservations(observations = []) {
  if (!Array.isArray(observations) || observations.length === 0) {
    return 0;
  }

  const values = observations
    .map(
      (observation) => `(
        ${quoteLiteral(observation.observedAt ?? new Date().toISOString())},
        ${quoteLiteral(observation.userId ?? "legacy")},
        ${quoteLiteral(observation.source ?? "shortlist")},
        ${quoteLiteral(observation.scannerType ?? null)},
        ${quoteLiteral(observation.scannerCandidateId ?? null)},
        ${quoteLiteral(observation.paperOrderId ?? null)},
        ${quoteLiteral(String(observation.contractSymbol ?? "").trim())},
        ${quoteLiteral(observation.underlyingSymbol ?? null)},
        ${quoteLiteral(observation.expiration ?? null)},
        ${quoteLiteral(observation.strike ?? null)},
        ${quoteLiteral(observation.optionType ?? null)},
        ${quoteLiteral(observation.bid ?? null)},
        ${quoteLiteral(observation.ask ?? null)},
        ${quoteLiteral(observation.mark ?? null)},
        ${quoteLiteral(observation.bidSize ?? null)},
        ${quoteLiteral(observation.askSize ?? null)},
        ${quoteLiteral(observation.lastTradePrice ?? null)},
        ${quoteLiteral(observation.lastTradeSize ?? null)},
        ${quoteLiteral(observation.openInterest ?? null)},
        ${quoteLiteral(observation.volume ?? null)},
        ${quoteLiteral(observation.quoteTimestamp ?? null)}
      )`
    )
    .join(",\n");

  execute(`
    INSERT INTO options_shortlist_observations (
      observed_at,
      user_id,
      source,
      scanner_type,
      scanner_candidate_id,
      paper_order_id,
      contract_symbol,
      underlying_symbol,
      expiration,
      strike,
      option_type,
      bid,
      ask,
      mark,
      bid_size,
      ask_size,
      last_trade_price,
      last_trade_size,
      open_interest,
      volume,
      quote_timestamp
    ) VALUES ${values}
  `);

  return observations.length;
}

export function listOptionShortlistObservations({
  userId = "legacy",
  contractSymbol,
  fromTimestamp = null,
  toTimestamp = null,
  limit = 100
} = {}) {
  const conditions = [`user_id = ${quoteLiteral(String(userId).trim() || "legacy")}`];
  if (contractSymbol) {
    conditions.push(`contract_symbol = ${quoteLiteral(String(contractSymbol).trim())}`);
  }
  if (fromTimestamp) {
    conditions.push(`observed_at >= ${quoteLiteral(fromTimestamp)}`);
  }
  if (toTimestamp) {
    conditions.push(`observed_at <= ${quoteLiteral(toTimestamp)}`);
  }

  return queryJson(`
    SELECT
      id,
      observed_at AS "observedAt",
      user_id AS "userId",
      source,
      scanner_type AS "scannerType",
      scanner_candidate_id AS "scannerCandidateId",
      paper_order_id AS "paperOrderId",
      contract_symbol AS "contractSymbol",
      underlying_symbol AS "underlyingSymbol",
      expiration,
      strike,
      option_type AS "optionType",
      bid,
      ask,
      mark,
      bid_size AS "bidSize",
      ask_size AS "askSize",
      last_trade_price AS "lastTradePrice",
      last_trade_size AS "lastTradeSize",
      open_interest AS "openInterest",
      volume,
      quote_timestamp AS "quoteTimestamp"
    FROM options_shortlist_observations
    WHERE ${conditions.join(" AND ")}
    ORDER BY observed_at DESC, id DESC
    LIMIT ${Math.max(Number(limit) || 0, 0)}
  `);
}

export function createOptionsHistoryIngestionRun(run = {}) {
  return mutateJson(
    `
      INSERT INTO options_history_ingestion_runs (
        dataset,
        status,
        requested_by,
        source_path,
        window_start,
        window_end,
        files_total,
        files_completed,
        rows_ingested,
        details_json,
        started_at,
        completed_at,
        error_text
      ) VALUES (
        ${quoteLiteral(run.dataset ?? "minute_aggregates")},
        ${quoteLiteral(run.status ?? "queued")},
        ${quoteLiteral(run.requestedBy ?? null)},
        ${quoteLiteral(run.sourcePath ?? null)},
        ${quoteLiteral(run.windowStart ?? null)},
        ${quoteLiteral(run.windowEnd ?? null)},
        ${quoteLiteral(run.filesTotal ?? 0)},
        ${quoteLiteral(run.filesCompleted ?? 0)},
        ${quoteLiteral(run.rowsIngested ?? 0)},
        ${quoteJson(run.details ?? {})},
        ${quoteLiteral(run.startedAt ?? null)},
        ${quoteLiteral(run.completedAt ?? null)},
        ${quoteLiteral(run.errorText ?? null)}
      )
      RETURNING
        id,
        dataset,
        status,
        requested_by AS "requestedBy",
        source_path AS "sourcePath",
        window_start AS "windowStart",
        window_end AS "windowEnd",
        files_total AS "filesTotal",
        files_completed AS "filesCompleted",
        rows_ingested AS "rowsIngested",
        details_json::text AS "detailsJson",
        requested_at AS "requestedAt",
        started_at AS "startedAt",
        completed_at AS "completedAt",
        error_text AS "errorText"
    `,
    false
  );
}

export function updateOptionsHistoryIngestionRun(id, patch = {}) {
  const statements = [];
  if (patch.status !== undefined) {
    statements.push(`status = ${quoteLiteral(patch.status)}`);
  }
  if (patch.sourcePath !== undefined) {
    statements.push(`source_path = ${quoteLiteral(patch.sourcePath)}`);
  }
  if (patch.windowStart !== undefined) {
    statements.push(`window_start = ${quoteLiteral(patch.windowStart)}`);
  }
  if (patch.windowEnd !== undefined) {
    statements.push(`window_end = ${quoteLiteral(patch.windowEnd)}`);
  }
  if (patch.filesTotal !== undefined) {
    statements.push(`files_total = ${quoteLiteral(patch.filesTotal)}`);
  }
  if (patch.filesCompleted !== undefined) {
    statements.push(`files_completed = ${quoteLiteral(patch.filesCompleted)}`);
  }
  if (patch.rowsIngested !== undefined) {
    statements.push(`rows_ingested = ${quoteLiteral(patch.rowsIngested)}`);
  }
  if (patch.details !== undefined) {
    statements.push(`details_json = ${quoteJson(patch.details ?? {})}`);
  }
  if (patch.startedAt !== undefined) {
    statements.push(`started_at = ${quoteLiteral(patch.startedAt)}`);
  }
  if (patch.completedAt !== undefined) {
    statements.push(`completed_at = ${quoteLiteral(patch.completedAt)}`);
  }
  if (patch.errorText !== undefined) {
    statements.push(`error_text = ${quoteLiteral(patch.errorText)}`);
  }

  if (!statements.length) {
    return null;
  }

  return mutateJson(
    `
      UPDATE options_history_ingestion_runs
      SET ${statements.join(",\n")}
      WHERE id = ${quoteLiteral(id)}
      RETURNING
        id,
        dataset,
        status,
        requested_by AS "requestedBy",
        source_path AS "sourcePath",
        window_start AS "windowStart",
        window_end AS "windowEnd",
        files_total AS "filesTotal",
        files_completed AS "filesCompleted",
        rows_ingested AS "rowsIngested",
        details_json::text AS "detailsJson",
        requested_at AS "requestedAt",
        started_at AS "startedAt",
        completed_at AS "completedAt",
        error_text AS "errorText"
    `,
    false
  );
}

export function listOptionsHistoryIngestionRuns(limit = 20) {
  const rows = queryJson(`
    SELECT
      id,
      dataset,
      status,
      requested_by AS "requestedBy",
      source_path AS "sourcePath",
      window_start AS "windowStart",
      window_end AS "windowEnd",
      files_total AS "filesTotal",
      files_completed AS "filesCompleted",
      rows_ingested AS "rowsIngested",
      details_json::text AS "detailsJson",
      requested_at AS "requestedAt",
      started_at AS "startedAt",
      completed_at AS "completedAt",
      error_text AS "errorText"
    FROM options_history_ingestion_runs
    ORDER BY requested_at DESC, id DESC
    LIMIT ${Math.max(Number(limit) || 0, 0)}
  `);

  return rows.map((row) => ({
    ...row,
    details: row.detailsJson ? JSON.parse(row.detailsJson) : {}
  }));
}

export function listPaperOrders(strategyId = null, userId = null) {
  const conditions = [];
  if (userId != null) {
    conditions.push(`user_id = ${quoteLiteral(String(userId).trim())}`);
  }
  if (strategyId != null) {
    conditions.push(`strategy_id = ${quoteLiteral(String(strategyId).trim())}`);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = queryJson(`
    SELECT
      id,
      user_id AS "userId",
      strategy_id AS "strategyId",
      combination_id AS "combinationId",
      position_json::text AS "positionJson",
      created_at AS "createdAt",
      updated_at AS "updatedAt"
    FROM paper_orders
    ${whereClause}
    ORDER BY updated_at DESC, id DESC
  `);

  return rows.map(mapPaperOrderRow);
}

export function createPaperOrder(order) {
  const row = mutateJson(
    `
      INSERT INTO paper_orders (
        user_id,
        strategy_id,
        combination_id,
        position_json
      ) VALUES (
        ${quoteLiteral(order.userId ?? "legacy")},
        ${quoteLiteral(order.strategyId)},
        ${quoteLiteral(order.combinationId)},
        ${quoteJson(order)}
      )
      RETURNING id
    `,
    false
  );

  return row ? getPaperOrderRow(row.id) : null;
}

export function updatePaperOrder(id, order) {
  execute(`
    UPDATE paper_orders
    SET
      strategy_id = ${quoteLiteral(order.strategyId)},
      combination_id = ${quoteLiteral(order.combinationId)},
      position_json = ${quoteJson(order)},
      updated_at = NOW()
    WHERE id = ${Number(id)}
  `);

  return getPaperOrderRow(id);
}

export function deletePaperOrder(id) {
  return executeReturning(`
    DELETE FROM paper_orders
    WHERE id = ${Number(id)}
    RETURNING id
  `);
}

export function recordPaperOrderSnapshots(snapshots) {
  if (!Array.isArray(snapshots) || snapshots.length === 0) {
    return;
  }

  const values = snapshots.map((snapshot) => `(
    ${Number(snapshot.orderId)},
    ${quoteLiteral(snapshot.status)},
    ${quoteLiteral(snapshot.currentHoldingValue)},
    ${quoteLiteral(snapshot.netMarkedValue)},
    ${quoteLiteral(snapshot.profitLossValue)},
    ${quoteLiteral(snapshot.profitLossPercent)},
    ${quoteLiteral(snapshot.capturedAt)}
  )`);

  execute(`
    INSERT INTO paper_order_snapshots (
      order_id,
      status,
      current_holding_value,
      net_marked_value,
      profit_loss_value,
      profit_loss_percent,
      captured_at
    ) VALUES
      ${values.join(",\n")}
    ON CONFLICT (order_id, captured_at) DO UPDATE SET
      status = EXCLUDED.status,
      current_holding_value = EXCLUDED.current_holding_value,
      net_marked_value = EXCLUDED.net_marked_value,
      profit_loss_value = EXCLUDED.profit_loss_value,
      profit_loss_percent = EXCLUDED.profit_loss_percent
  `);
}

export function listPaperOrderSnapshots(orderIds = null) {
  if (Array.isArray(orderIds) && orderIds.length === 0) {
    return [];
  }

  const whereClause =
    Array.isArray(orderIds) && orderIds.length
      ? `WHERE order_id IN (${orderIds.map((id) => Number(id)).join(", ")})`
      : "";

  const rows = queryJson(`
    SELECT
      order_id AS "orderId",
      status,
      current_holding_value AS "currentHoldingValue",
      net_marked_value AS "netMarkedValue",
      profit_loss_value AS "profitLossValue",
      profit_loss_percent AS "profitLossPercent",
      captured_at AS "capturedAt"
    FROM paper_order_snapshots
    ${whereClause}
    ORDER BY order_id ASC, captured_at ASC
  `);

  return rows.map((row) => ({
    ...row,
    orderId: Number(row.orderId)
  }));
}

export function deletePaperOrderSnapshots(orderId) {
  execute(`
    DELETE FROM paper_order_snapshots
    WHERE order_id = ${Number(orderId)}
  `);
  return true;
}

export function createPaperCalculatorSnapshot(orderId, snapshotName, payload) {
  const row = mutateJson(
    `
      INSERT INTO paper_calculator_snapshots (
        order_id,
        snapshot_name,
        snapshot_json
      ) VALUES (
        ${Number(orderId)},
        ${quoteLiteral(snapshotName)},
        ${quoteJson(payload)}
      )
      RETURNING id
    `,
    false
  );

  const stored = row
    ? queryJson(
        `
          SELECT
            id,
            order_id AS "orderId",
            snapshot_name AS "snapshotName",
            snapshot_json::text AS "snapshotJson",
            created_at AS "createdAt"
          FROM paper_calculator_snapshots
          WHERE id = ${Number(row.id)}
        `,
        false
      )
    : null;

  return stored
    ? {
        ...stored,
        orderId: Number(stored.orderId),
        payload: JSON.parse(stored.snapshotJson)
      }
    : null;
}

export function listPaperCalculatorSnapshots(orderIds = null) {
  if (Array.isArray(orderIds) && orderIds.length === 0) {
    return [];
  }

  const whereClause =
    Array.isArray(orderIds) && orderIds.length
      ? `WHERE order_id IN (${orderIds.map((id) => Number(id)).join(", ")})`
      : "";

  const rows = queryJson(`
    SELECT
      id,
      order_id AS "orderId",
      snapshot_name AS "snapshotName",
      snapshot_json::text AS "snapshotJson",
      created_at AS "createdAt"
    FROM paper_calculator_snapshots
    ${whereClause}
    ORDER BY created_at DESC, id DESC
  `);

  return rows.map((row) => ({
    ...row,
    orderId: Number(row.orderId),
    payload: JSON.parse(row.snapshotJson)
  }));
}

export function deletePaperCalculatorSnapshots(orderId) {
  execute(`
    DELETE FROM paper_calculator_snapshots
    WHERE order_id = ${Number(orderId)}
  `);
  return true;
}

export function recordMarketSnapshots(snapshots) {
  if (!Array.isArray(snapshots) || snapshots.length === 0) {
    return;
  }

  const values = snapshots.map((snapshot) => `(
    ${quoteLiteral(snapshot.symbol)},
    ${quoteLiteral(snapshot.label)},
    ${quoteLiteral(snapshot.groupName)},
    ${quoteLiteral(snapshot.provider)},
    ${quoteLiteral(snapshot.price)},
    ${quoteLiteral(snapshot.changePercent)},
    ${quoteLiteral(snapshot.currency)}
  )`);

  execute(`
    INSERT INTO market_snapshots (
      symbol,
      label,
      group_name,
      provider,
      price,
      change_percent,
      currency
    ) VALUES
      ${values.join(",\n")}
  `);
}

export function getLatestSnapshots() {
  const rows = queryJson(`
    SELECT DISTINCT ON (symbol)
      symbol,
      label,
      group_name AS "group",
      provider,
      price,
      change_percent AS "changePercent",
      currency,
      captured_at AS "capturedAt"
    FROM market_snapshots
    ORDER BY symbol, captured_at DESC, id DESC
  `);

  return rows.sort((left, right) => {
    const groupDiff = String(left.group ?? "").localeCompare(String(right.group ?? ""));
    return groupDiff !== 0 ? groupDiff : String(left.label ?? "").localeCompare(String(right.label ?? ""));
  });
}

export function saveMacroDashboardSnapshot(snapshot, keepCount = 14) {
  executeTransaction([
    `
      INSERT INTO macro_dashboard_snapshots (
        payload_json,
        refreshed_at
      ) VALUES (
        ${quoteJson(snapshot)},
        ${quoteLiteral(snapshot.refreshedAt)}
      )
    `,
    `
      DELETE FROM macro_dashboard_snapshots
      WHERE id NOT IN (
        SELECT id
        FROM macro_dashboard_snapshots
        ORDER BY refreshed_at DESC
        LIMIT ${Math.max(Number(keepCount) || 0, 0)}
      )
    `
  ]);
}

export function getLatestMacroDashboardSnapshot() {
  const row = queryJson(
    `
      SELECT
        payload_json::text AS "payloadJson",
        refreshed_at AS "refreshedAt"
      FROM macro_dashboard_snapshots
      ORDER BY refreshed_at DESC
      LIMIT 1
    `,
    false
  );

  if (!row) {
    return null;
  }

  const payload = JSON.parse(row.payloadJson);
  const refreshedAt = payload.refreshedAt ?? row.refreshedAt;
  const nextRefreshAt =
    payload.nextRefreshAt ?? new Date(new Date(refreshedAt).getTime() + 24 * 60 * 60 * 1000).toISOString();

  return {
    ...payload,
    refreshedAt,
    nextRefreshAt
  };
}

export function listStrategyAssetMappings() {
  const rows = queryJson(`
    SELECT
      id,
      mapping_json::text AS "mappingJson",
      created_at AS "createdAt",
      updated_at AS "updatedAt"
    FROM strategy_asset_mappings
    ORDER BY updated_at DESC, id ASC
  `);

  return rows.map((row) => ({
    ...JSON.parse(row.mappingJson),
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }));
}

export function upsertStrategyAssetMapping(mapping) {
  execute(`
    INSERT INTO strategy_asset_mappings (
      id,
      mapping_json
    ) VALUES (
      ${quoteLiteral(mapping.id)},
      ${quoteJson(mapping)}
    )
    ON CONFLICT (id) DO UPDATE SET
      mapping_json = EXCLUDED.mapping_json,
      updated_at = NOW()
  `);

  return queryJson(
    `
      SELECT
        id,
        mapping_json::text AS "mappingJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM strategy_asset_mappings
      WHERE id = ${quoteLiteral(mapping.id)}
    `,
    false
  );
}

export function deleteStrategyAssetMapping(id) {
  return executeReturning(`
    DELETE FROM strategy_asset_mappings
    WHERE id = ${quoteLiteral(id)}
    RETURNING id
  `);
}

export function listDeltaHedgeScannerSymbols() {
  const rows = queryJson(`
    SELECT
      symbol,
      label,
      created_at AS "createdAt",
      updated_at AS "updatedAt"
    FROM delta_hedge_scanner_symbols
    ORDER BY updated_at DESC, symbol ASC
  `);

  return rows.map((row) => ({
    ...row,
    isCustom: true
  }));
}

export function upsertDeltaHedgeScannerSymbol(symbolRecord) {
  execute(`
    INSERT INTO delta_hedge_scanner_symbols (
      symbol,
      label
    ) VALUES (
      ${quoteLiteral(symbolRecord.symbol)},
      ${quoteLiteral(symbolRecord.label)}
    )
    ON CONFLICT (symbol) DO UPDATE SET
      label = EXCLUDED.label,
      updated_at = NOW()
  `);

  return queryJson(
    `
      SELECT
        symbol,
        label,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM delta_hedge_scanner_symbols
      WHERE symbol = ${quoteLiteral(symbolRecord.symbol)}
    `,
    false
  );
}

export function deleteDeltaHedgeScannerSymbol(symbol) {
  return executeReturning(`
    DELETE FROM delta_hedge_scanner_symbols
    WHERE symbol = ${quoteLiteral(symbol)}
    RETURNING symbol
  `);
}

export function countUsers() {
  const row = queryJson(`SELECT COUNT(*)::int AS "userCount" FROM users`, false);
  return Number(row?.userCount ?? 0) || 0;
}

export function createUser({ id, username, passwordHash, role = "user", disabled = false } = {}) {
  const normalizedUsername = normalizeUsername(username);
  const normalizedRole = String(role ?? "user").trim().toLowerCase() === "admin" ? "admin" : "user";

  if (!id) {
    throw new Error("User id is required");
  }
  if (!normalizedUsername) {
    throw new Error("Username is required");
  }
  if (!passwordHash) {
    throw new Error("Password hash is required");
  }

  execute(`
    INSERT INTO users (
      id,
      username,
      password_hash,
      role,
      disabled
    ) VALUES (
      ${quoteLiteral(id)},
      ${quoteLiteral(normalizedUsername)},
      ${quoteLiteral(passwordHash)},
      ${quoteLiteral(normalizedRole)},
      ${disabled ? "TRUE" : "FALSE"}
    )
  `);

  return getUserById(id);
}

export function listUsers() {
  return queryJson(`
    SELECT
      id,
      username,
      role,
      disabled::int AS disabled,
      created_at AS "createdAt",
      updated_at AS "updatedAt"
    FROM users
    ORDER BY created_at DESC, username ASC
  `);
}

export function getUserByUsername(username) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername) {
    return null;
  }

  return queryJson(
    `
      SELECT
        id,
        username,
        password_hash AS "passwordHash",
        role,
        disabled::int AS disabled,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM users
      WHERE username = ${quoteLiteral(normalizedUsername)}
      LIMIT 1
    `,
    false
  );
}

export function getUserById(userId) {
  const normalizedId = String(userId ?? "").trim();
  if (!normalizedId) {
    return null;
  }

  return queryJson(
    `
      SELECT
        id,
        username,
        password_hash AS "passwordHash",
        role,
        disabled::int AS disabled,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM users
      WHERE id = ${quoteLiteral(normalizedId)}
      LIMIT 1
    `,
    false
  );
}

export function setUserPassword(userId, passwordHash) {
  const normalizedId = String(userId ?? "").trim();
  if (!normalizedId) {
    throw new Error("User id is required");
  }
  if (!passwordHash) {
    throw new Error("Password hash is required");
  }

  return executeReturning(`
    UPDATE users
    SET
      password_hash = ${quoteLiteral(passwordHash)},
      updated_at = NOW()
    WHERE id = ${quoteLiteral(normalizedId)}
    RETURNING id
  `);
}

export function createUserApiKey({ id, userId, label, tokenHash, tokenPrefix } = {}) {
  const normalizedId = String(id ?? "").trim();
  const normalizedUserId = String(userId ?? "").trim();
  const normalizedLabel = String(label ?? "").trim();
  const normalizedTokenHash = String(tokenHash ?? "").trim();
  const normalizedTokenPrefix = String(tokenPrefix ?? "").trim();

  if (!normalizedId || !normalizedUserId || !normalizedLabel || !normalizedTokenHash || !normalizedTokenPrefix) {
    throw new Error("id, userId, label, tokenHash, and tokenPrefix are required");
  }

  mutateJson(`
    INSERT INTO user_api_keys (
      id,
      user_id,
      label,
      token_hash,
      token_prefix
    ) VALUES (
      ${quoteLiteral(normalizedId)},
      ${quoteLiteral(normalizedUserId)},
      ${quoteLiteral(normalizedLabel)},
      ${quoteLiteral(normalizedTokenHash)},
      ${quoteLiteral(normalizedTokenPrefix)}
    )
    RETURNING id
  `);

  return listUserApiKeys().find((item) => item.id === normalizedId) ?? null;
}

export function listUserApiKeys() {
  return queryJson(`
    SELECT
      k.id,
      k.user_id AS "userId",
      u.username,
      k.label,
      k.token_prefix AS "tokenPrefix",
      k.revoked_at AS "revokedAt",
      k.last_used_at AS "lastUsedAt",
      k.created_at AS "createdAt",
      k.updated_at AS "updatedAt"
    FROM user_api_keys k
    INNER JOIN users u
      ON u.id = k.user_id
    ORDER BY
      CASE WHEN k.revoked_at IS NULL THEN 0 ELSE 1 END,
      k.created_at DESC,
      k.label ASC
  `);
}

export function getUserApiKeyWithUser(tokenHash) {
  const normalizedTokenHash = String(tokenHash ?? "").trim();
  if (!normalizedTokenHash) {
    return null;
  }

  return queryJson(
    `
      SELECT
        k.id,
        k.user_id AS "userId",
        u.username,
        u.role,
        u.disabled::int AS disabled,
        k.label,
        k.token_hash AS "tokenHash",
        k.token_prefix AS "tokenPrefix",
        k.revoked_at AS "revokedAt",
        k.last_used_at AS "lastUsedAt",
        k.created_at AS "createdAt",
        k.updated_at AS "updatedAt"
      FROM user_api_keys k
      INNER JOIN users u
        ON u.id = k.user_id
      WHERE k.token_hash = ${quoteLiteral(normalizedTokenHash)}
      LIMIT 1
    `,
    false
  );
}

export function touchUserApiKey(id) {
  const normalizedId = String(id ?? "").trim();
  if (!normalizedId) {
    return false;
  }

  return executeReturning(`
    UPDATE user_api_keys
    SET
      last_used_at = NOW(),
      updated_at = NOW()
    WHERE id = ${quoteLiteral(normalizedId)}
      AND revoked_at IS NULL
    RETURNING id
  `);
}

export function revokeUserApiKey(id) {
  const normalizedId = String(id ?? "").trim();
  if (!normalizedId) {
    return false;
  }

  return executeReturning(`
    UPDATE user_api_keys
    SET
      revoked_at = NOW(),
      updated_at = NOW()
    WHERE id = ${quoteLiteral(normalizedId)}
      AND revoked_at IS NULL
    RETURNING id
  `);
}

export function createGptApiRequestLog(entry = {}) {
  const normalizedId = String(entry.id ?? "").trim();
  if (!normalizedId) {
    throw new Error("Log id is required");
  }

  mutateJson(`
    INSERT INTO gpt_api_request_logs (
      id,
      system_name,
      method,
      path,
      ip_address,
      user_id,
      username,
      api_key_id,
      api_key_label,
      api_key_prefix,
      auth_status,
      status_code,
      response_time_ms,
      request_ticker,
      expected_price_range_low,
      expected_price_range_high,
      option_expiration_start_date,
      option_expiration_end_date,
      request_body_json,
      error_message
    ) VALUES (
      ${quoteLiteral(normalizedId)},
      ${quoteLiteral(String(entry.systemName ?? "gpt-strategy-query").trim() || "gpt-strategy-query")},
      ${quoteLiteral(String(entry.method ?? "POST").trim() || "POST")},
      ${quoteLiteral(String(entry.path ?? "/api/gpt/strategy-query").trim() || "/api/gpt/strategy-query")},
      ${quoteLiteral(entry.ipAddress == null ? null : String(entry.ipAddress).trim() || null)},
      ${quoteLiteral(entry.userId == null ? null : String(entry.userId).trim() || null)},
      ${quoteLiteral(entry.username == null ? null : String(entry.username).trim() || null)},
      ${quoteLiteral(entry.apiKeyId == null ? null : String(entry.apiKeyId).trim() || null)},
      ${quoteLiteral(entry.apiKeyLabel == null ? null : String(entry.apiKeyLabel).trim() || null)},
      ${quoteLiteral(entry.apiKeyPrefix == null ? null : String(entry.apiKeyPrefix).trim() || null)},
      ${quoteLiteral(String(entry.authStatus ?? "unknown").trim() || "unknown")},
      ${Number(entry.statusCode ?? 0) || 0},
      ${Number.isFinite(Number(entry.responseTimeMs)) ? Number(entry.responseTimeMs) : "NULL"},
      ${quoteLiteral(entry.requestTicker == null ? null : String(entry.requestTicker).trim() || null)},
      ${Number.isFinite(Number(entry.expectedPriceRangeLow)) ? Number(entry.expectedPriceRangeLow) : "NULL"},
      ${Number.isFinite(Number(entry.expectedPriceRangeHigh)) ? Number(entry.expectedPriceRangeHigh) : "NULL"},
      ${quoteLiteral(entry.optionExpirationStartDate == null ? null : String(entry.optionExpirationStartDate).trim() || null)}::date,
      ${quoteLiteral(entry.optionExpirationEndDate == null ? null : String(entry.optionExpirationEndDate).trim() || null)}::date,
      ${quoteJson(entry.requestBody ?? {})},
      ${quoteLiteral(entry.errorMessage == null ? null : String(entry.errorMessage).trim() || null)}
    )
    RETURNING id
  `);

  return true;
}

export function listGptApiRequestLogs(limit = 100) {
  const normalizedLimit = Math.max(Number(limit) || 100, 1);
  const rows = queryJson(`
    SELECT
      id,
      system_name AS "systemName",
      method,
      path,
      ip_address AS "ipAddress",
      user_id AS "userId",
      username,
      api_key_id AS "apiKeyId",
      api_key_label AS "apiKeyLabel",
      api_key_prefix AS "apiKeyPrefix",
      auth_status AS "authStatus",
      status_code AS "statusCode",
      response_time_ms AS "responseTimeMs",
      request_ticker AS "requestTicker",
      expected_price_range_low AS "expectedPriceRangeLow",
      expected_price_range_high AS "expectedPriceRangeHigh",
      option_expiration_start_date::text AS "optionExpirationStartDate",
      option_expiration_end_date::text AS "optionExpirationEndDate",
      request_body_json::text AS "requestBodyJson",
      error_message AS "errorMessage",
      created_at AS "createdAt"
    FROM gpt_api_request_logs
    ORDER BY created_at DESC
    LIMIT ${normalizedLimit}
  `);

  return rows.map((row) => ({
    ...row,
    requestBody: row.requestBodyJson ? JSON.parse(row.requestBodyJson) : {}
  }));
}

export function summarizeGptApiRequestLogs() {
  const row = queryJson(
    `
      SELECT
        COUNT(*)::int AS "totalRequests",
        SUM(CASE WHEN status_code >= 200 AND status_code < 300 THEN 1 ELSE 0 END)::int AS "successCount",
        SUM(CASE WHEN auth_status = 'authorized' THEN 1 ELSE 0 END)::int AS "authorizedCount",
        SUM(CASE WHEN auth_status != 'authorized' THEN 1 ELSE 0 END)::int AS "unknownCount",
        COUNT(DISTINCT COALESCE(ip_address, ''))::int AS "uniqueIpCount",
        COUNT(DISTINCT COALESCE(user_id, ''))::int AS "uniqueUserCount",
        ROUND(AVG(response_time_ms)::numeric, 1) AS "averageResponseTimeMs",
        MAX(created_at) AS "latestRequestAt"
      FROM gpt_api_request_logs
    `,
    false
  ) ?? {};

  return {
    totalRequests: Number(row.totalRequests ?? 0) || 0,
    successCount: Number(row.successCount ?? 0) || 0,
    authorizedCount: Number(row.authorizedCount ?? 0) || 0,
    unknownCount: Number(row.unknownCount ?? 0) || 0,
    uniqueIpCount: Number(row.uniqueIpCount ?? 0) || 0,
    uniqueUserCount: Number(row.uniqueUserCount ?? 0) || 0,
    averageResponseTimeMs: Number.isFinite(Number(row.averageResponseTimeMs)) ? Number(row.averageResponseTimeMs) : null,
    latestRequestAt: row.latestRequestAt ?? null
  };
}

export function createSession({ tokenHash, userId, expiresAt } = {}) {
  if (!tokenHash || !userId || !expiresAt) {
    throw new Error("tokenHash, userId, and expiresAt are required");
  }

  execute(`
    INSERT INTO user_sessions (
      token_hash,
      user_id,
      expires_at
    ) VALUES (
      ${quoteLiteral(tokenHash)},
      ${quoteLiteral(userId)},
      ${quoteLiteral(expiresAt)}
    )
  `);

  return getSessionWithUser(tokenHash);
}

export function getSessionWithUser(tokenHash) {
  const normalizedTokenHash = String(tokenHash ?? "").trim();
  if (!normalizedTokenHash) {
    return null;
  }

  return queryJson(
    `
      SELECT
        s.token_hash AS "tokenHash",
        s.user_id AS "userId",
        s.created_at AS "createdAt",
        s.last_seen_at AS "lastSeenAt",
        s.expires_at AS "expiresAt",
        u.username AS username,
        u.role AS role,
        u.disabled::int AS disabled
      FROM user_sessions AS s
      INNER JOIN users AS u
        ON u.id = s.user_id
      WHERE s.token_hash = ${quoteLiteral(normalizedTokenHash)}
      LIMIT 1
    `,
    false
  );
}

export function touchSession(tokenHash) {
  const normalizedTokenHash = String(tokenHash ?? "").trim();
  if (!normalizedTokenHash) {
    return false;
  }

  return executeReturning(`
    UPDATE user_sessions
    SET last_seen_at = NOW()
    WHERE token_hash = ${quoteLiteral(normalizedTokenHash)}
    RETURNING token_hash
  `);
}

export function deleteSession(tokenHash) {
  const normalizedTokenHash = String(tokenHash ?? "").trim();
  if (!normalizedTokenHash) {
    return false;
  }

  return executeReturning(`
    DELETE FROM user_sessions
    WHERE token_hash = ${quoteLiteral(normalizedTokenHash)}
    RETURNING token_hash
  `);
}

export function deleteExpiredSessions(nowIso = new Date().toISOString()) {
  const timestamp = String(nowIso ?? "").trim();
  if (!timestamp) {
    return 0;
  }

  const raw = runPsql(`
    DELETE FROM user_sessions
    WHERE expires_at <= ${quoteLiteral(timestamp)}
    RETURNING 1
  `);

  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length;
}

export function getAppSetting(key) {
  const normalizedKey = String(key ?? "").trim();
  if (!normalizedKey) {
    return null;
  }

  const row = queryJson(
    `
      SELECT
        key,
        value_json::text AS "valueJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM app_settings
      WHERE key = ${quoteLiteral(normalizedKey)}
      LIMIT 1
    `,
    false
  );

  if (!row) {
    return null;
  }

  return {
    ...row,
    value: JSON.parse(row.valueJson ?? "null")
  };
}

export function upsertAppSetting(key, value) {
  const normalizedKey = String(key ?? "").trim();
  if (!normalizedKey) {
    throw new Error("Setting key is required");
  }

  execute(`
    INSERT INTO app_settings (
      key,
      value_json
    ) VALUES (
      ${quoteLiteral(normalizedKey)},
      ${quoteJson(value ?? null)}
    )
    ON CONFLICT (key) DO UPDATE SET
      value_json = EXCLUDED.value_json,
      updated_at = NOW()
  `);

  return getAppSetting(normalizedKey);
}

export function claimLegacyUserData(userId) {
  const normalizedId = String(userId ?? "").trim();
  if (!normalizedId) {
    throw new Error("User id is required");
  }

  executeTransaction([
    `UPDATE paper_orders SET user_id = ${quoteLiteral(normalizedId)} WHERE user_id = 'legacy'`,
    `UPDATE strategy_runs SET user_id = ${quoteLiteral(normalizedId)} WHERE user_id = 'legacy'`,
    `UPDATE strategy_watchlist SET user_id = ${quoteLiteral(normalizedId)} WHERE user_id = 'legacy'`,
    `UPDATE setup_watchlist SET user_id = ${quoteLiteral(normalizedId)} WHERE user_id = 'legacy'`
  ]);
}

// Columns returned for a market topic wherever it is read or written.
const MARKET_TOPIC_COLUMNS = `
  id,
  title,
  weight,
  bullish_score AS "bullishScore",
  bearish_score AS "bearishScore",
  summary,
  category,
  symbols,
  status,
  created_by AS "createdBy",
  created_at AS "createdAt",
  updated_at AS "updatedAt"`;

// text[] literal; an empty list becomes an empty array rather than NULL.
function textArrayLiteral(values) {
  const items = (values ?? []).map((value) => quoteLiteral(String(value)));
  return items.length ? `ARRAY[${items.join(", ")}]::text[]` : "'{}'::text[]";
}

export function listMarketTopics() {
  return queryJson(`
    SELECT ${MARKET_TOPIC_COLUMNS}
    FROM market_topics
    ORDER BY weight DESC, updated_at DESC
  `);
}

// Titles are compared case-insensitively with width variants folded and spaces ignored (shared/marketTopics.js
// topicTitleKey is the same rule): a title typed with a full-width colon, or with or without a space between Chinese
// and Latin text, is the same topic. When several rows fold to one key, the one spelled exactly as asked wins, then an
// active one, then the most recently updated.
const topicTitleKeySql = (expression) => `lower(regexp_replace(normalize(${expression}, NFKC), '\\s+', '', 'g'))`;

export function findMarketTopicByTitle(title) {
  const wanted = quoteLiteral(String(title ?? "").trim());
  return queryJson(
    `
      SELECT ${MARKET_TOPIC_COLUMNS}
      FROM market_topics
      WHERE ${topicTitleKeySql("title")} = ${topicTitleKeySql(wanted)}
      ORDER BY (lower(title) = lower(${wanted})) DESC, (status = 'active') DESC, updated_at DESC, id
      LIMIT 1
    `,
    false
  );
}

export function createMarketTopic(data) {
  return mutateJson(
    `
      INSERT INTO market_topics (
        title, weight, bullish_score, bearish_score, summary, category, symbols, status, created_by
      ) VALUES (
        ${quoteLiteral(data.title)},
        ${Number(data.weight)},
        ${Number(data.bullishScore)},
        ${Number(data.bearishScore)},
        ${quoteLiteral(data.summary)},
        ${quoteLiteral(data.category ?? "general")},
        ${textArrayLiteral(data.symbols)},
        ${quoteLiteral(data.status ?? "active")},
        ${quoteLiteral(data.createdBy ?? "agent")}
      )
      RETURNING ${MARKET_TOPIC_COLUMNS}
    `,
    false
  );
}

// Appends the topic's current analysis to its history unless it is identical to the latest entry.
export function recordMarketTopicHistory(topic) {
  return mutateJson(
    `
      INSERT INTO market_topic_history (topic_id, weight, bullish_score, bearish_score, summary, category, symbols)
      SELECT t.id, t.weight, t.bullish_score, t.bearish_score, t.summary, t.category, t.symbols
      FROM market_topics t
      WHERE t.id = ${Number(topic.id)}
        AND NOT EXISTS (
          SELECT 1 FROM (
            SELECT * FROM market_topic_history WHERE topic_id = t.id ORDER BY recorded_at DESC, id DESC LIMIT 1
          ) h
          WHERE h.summary = t.summary AND h.weight = t.weight
            AND h.bullish_score = t.bullish_score AND h.bearish_score = t.bearish_score
        )
      RETURNING id
    `,
    false
  );
}

export function listMarketTopicHistory(topicId, limit = 60) {
  return queryJson(`
    SELECT
      id,
      recorded_at AS "recordedAt",
      weight,
      bullish_score AS "bullishScore",
      bearish_score AS "bearishScore",
      summary,
      category,
      symbols
    FROM market_topic_history
    WHERE topic_id = ${Number(topicId)}
    ORDER BY recorded_at DESC, id DESC
    LIMIT ${Math.min(Math.max(Number(limit) || 60, 1), 500)}
  `);
}

// ---- Topic analysis snapshots (Topic Radar) -----------------------------------------------------------------
const MARKET_TOPIC_SNAPSHOT_COLUMNS = `
  id,
  topic_id AS "topicId",
  recorded_at AS "recordedAt",
  platform,
  source_type AS "sourceType",
  attention,
  attention_basis AS "attentionBasis",
  net_sentiment AS "netSentiment",
  manipulation_risk AS "manipulationRisk",
  stage,
  version,
  version_title AS "versionTitle",
  version_reason AS "versionReason",
  attention_outlook AS "attentionOutlook",
  sentiment_outlook AS "sentimentOutlook",
  outlook_conviction AS "outlookConviction",
  outlook_reason AS "outlookReason",
  analysis,
  detail`;

// Stores one snapshot (already validated by shared/topicSnapshots.js). The version is numbered here: a topic's first
// snapshot opens version 1, and a later one opens the next version only when the AI says the core claim has changed.
// Within a version the title is carried forward; the reason stays on the row that opened it.
export function createMarketTopicSnapshot(topicId, data) {
  const opens = `(latest.version IS NULL OR ${data.newVersion ? "TRUE" : "FALSE"})`;
  return mutateJson(
    `
      INSERT INTO market_topic_snapshots (
        topic_id, platform, source_type, attention, attention_basis, net_sentiment, manipulation_risk, stage,
        version, version_title, version_reason,
        attention_outlook, sentiment_outlook, outlook_conviction, outlook_reason, analysis, detail
      )
      SELECT
        t.id,
        ${quoteLiteral(data.platform)},
        ${quoteLiteral(data.sourceType)},
        ${Number(data.attention)},
        ${quoteLiteral(data.attentionBasis)},
        ${Number(data.netSentiment)},
        ${quoteLiteral(data.manipulationRisk)},
        ${quoteLiteral(data.stage)},
        COALESCE(latest.version, 0) + CASE WHEN ${opens} THEN 1 ELSE 0 END,
        CASE
          WHEN ${opens} THEN COALESCE(${quoteLiteral(data.versionTitle ?? null)}, 'Initial version')
          ELSE latest.version_title
        END,
        CASE WHEN ${opens} THEN ${quoteLiteral(data.versionReason ?? null)} ELSE NULL END,
        ${quoteLiteral(data.outlook?.attention ?? null)},
        ${quoteLiteral(data.outlook?.sentiment ?? null)},
        ${quoteLiteral(data.outlook?.conviction ?? null)},
        ${quoteLiteral(data.outlook?.reason ?? null)},
        ${quoteLiteral(data.analysis)},
        ${quoteLiteral(JSON.stringify(data.detail ?? {}))}::jsonb
      FROM market_topics t
      LEFT JOIN LATERAL (
        SELECT version, version_title
        FROM market_topic_snapshots
        WHERE topic_id = t.id
        ORDER BY recorded_at DESC, id DESC
        LIMIT 1
      ) latest ON TRUE
      WHERE t.id = ${Number(topicId)}
      RETURNING ${MARKET_TOPIC_SNAPSHOT_COLUMNS}
    `,
    false
  );
}

// Newest first.
export function listMarketTopicSnapshots(topicId, limit = 30) {
  return queryJson(`
    SELECT ${MARKET_TOPIC_SNAPSHOT_COLUMNS}
    FROM market_topic_snapshots
    WHERE topic_id = ${Number(topicId)}
    ORDER BY recorded_at DESC, id DESC
    LIMIT ${Math.min(Math.max(Number(limit) || 30, 1), 500)}
  `);
}

// Every topic's snapshots of the last `days` days, oldest first: what the Topic Radar page is drawn from.
export function listRecentMarketTopicSnapshots(days = 100) {
  return queryJson(`
    SELECT ${MARKET_TOPIC_SNAPSHOT_COLUMNS}
    FROM market_topic_snapshots
    WHERE recorded_at >= NOW() - INTERVAL '${Math.min(Math.max(Math.trunc(Number(days)) || 100, 1), 400)} days'
    ORDER BY recorded_at ASC, id ASC
  `);
}

// ---- Topic merge decisions (db/init/017, shared/topicSimilarity.js) ---------------------------------------------
const TOPIC_MERGE_DECISION_COLUMNS = `
  id,
  topic_a_id AS "topicAId",
  topic_b_id AS "topicBId",
  decision,
  into_topic_id AS "intoTopicId",
  decided_by AS "decidedBy",
  decider,
  score::float8 AS score,
  reason,
  decided_at AS "decidedAt"`;

export function listTopicMergeDecisions() {
  return queryJson(`SELECT ${TOPIC_MERGE_DECISION_COLUMNS} FROM market_topic_merge_decisions ORDER BY decided_at ASC, id ASC`);
}

// Stores the decision on one pair and returns the row, or null when the pair was merged before: a merge is final.
// A pair first kept separate can still be merged later, which replaces the earlier row.
export function recordTopicMergeDecision({ topicId, otherTopicId, decision, decidedBy, decider = null, score = null, reason = null }) {
  const [a, b] = [Number(topicId), Number(otherTopicId)].sort((x, y) => x - y);
  const into = decision === "merged" ? Number(topicId) : null;
  return mutateJson(
    `
      INSERT INTO market_topic_merge_decisions (topic_a_id, topic_b_id, decision, into_topic_id, decided_by, decider, score, reason)
      VALUES (${a}, ${b}, ${quoteLiteral(decision)}, ${into ?? "NULL"}, ${quoteLiteral(decidedBy)}, ${quoteLiteral(decider)},
              ${score == null ? "NULL" : Number(score)}, ${quoteLiteral(reason)})
      ON CONFLICT (topic_a_id, topic_b_id) DO UPDATE
        SET decision = EXCLUDED.decision, into_topic_id = EXCLUDED.into_topic_id, decided_by = EXCLUDED.decided_by,
            decider = EXCLUDED.decider, score = EXCLUDED.score, reason = EXCLUDED.reason, decided_at = NOW()
        WHERE market_topic_merge_decisions.decision = 'separate'
      RETURNING ${TOPIC_MERGE_DECISION_COLUMNS}
    `,
    false
  );
}

// Lifecycle: 30 days without an update -> archived (hidden from suggestions); 180 days archived -> deleted.
export function maintainMarketTopics() {
  const archived = mutateJson(
    `UPDATE market_topics SET status = 'archived', archived_at = NOW()
     WHERE status = 'active' AND updated_at < NOW() - INTERVAL '30 days' RETURNING id`,
    true
  );
  const removed = mutateJson(
    `DELETE FROM market_topics
     WHERE status = 'archived' AND archived_at < NOW() - INTERVAL '180 days' RETURNING id`,
    true
  );
  return { archived: archived.length, removed: removed.length };
}

// ---- Inbound alert emails (Seeking Alpha) -----------------------------------------------------------------
// Everything except the two bodies: what a list shows.
const INBOUND_EMAIL_COLUMNS = `
  id,
  source,
  message_id AS "messageId",
  received_at AS "receivedAt",
  sent_at AS "sentAt",
  sender,
  subject,
  kind,
  title,
  author,
  symbols,
  article_url AS "articleUrl",
  detail,
  tags`;

// Stores one parsed email (see server/inboundEmail.js). Returns the stored row, or null when an email with the same
// Message-ID is already there.
export function createInboundEmail(data) {
  return mutateJson(
    `
      INSERT INTO inbound_emails (
        source, message_id, sent_at, sender, subject, kind, title, author, symbols, article_url, detail, html, text_body
      )
      VALUES (
        ${quoteLiteral(data.source)},
        ${quoteLiteral(data.messageId)},
        ${quoteLiteral(data.sentAt ?? null)},
        ${quoteLiteral(data.sender ?? "")},
        ${quoteLiteral(data.subject ?? "")},
        ${quoteLiteral(data.kind ?? "other")},
        ${quoteLiteral(data.title ?? "")},
        ${quoteLiteral(data.author ?? null)},
        ${quoteLiteral(JSON.stringify(data.symbols ?? []))}::jsonb,
        ${quoteLiteral(data.articleUrl ?? null)},
        ${quoteLiteral(JSON.stringify(data.detail ?? {}))}::jsonb,
        ${quoteLiteral(data.html ?? "")},
        ${quoteLiteral(data.text ?? "")}
      )
      ON CONFLICT (message_id) DO NOTHING
      RETURNING ${INBOUND_EMAIL_COLUMNS}
    `,
    false
  );
}

// An article that Seeking Alpha alerted on twice (once per reason it matched) is two emails with one address.
const INBOUND_ARTICLE_KEY = "COALESCE(article_url, 'id:' || id)";
const inboundSymbolFilter = (symbol) =>
  `symbols @> ${quoteLiteral(JSON.stringify([String(symbol).toUpperCase()]))}::jsonb`;
// The two "whose emails" filters of the inbox: emails naming any of a list of tickers (an empty list matches none),
// and emails sent for one reason.
function inboundAudienceFilters({ anySymbols = null, alertType = null } = {}) {
  const where = [];
  if (Array.isArray(anySymbols)) {
    const names = anySymbols.map((symbol) => quoteLiteral(String(symbol).toUpperCase().slice(0, 12)));
    where.push(names.length ? `symbols ?| ARRAY[${names.join(", ")}]` : "FALSE");
  }
  if (alertType) where.push(`detail->>'alertType' = ${quoteLiteral(String(alertType))}`);
  return where;
}

// Newest first, without the bodies. `symbol` keeps the emails that name that ticker; `before` (an id) pages back;
// `search` looks in the headline, the author and the tickers; `distinct` keeps one email (the first) per article.
// `after` and `through` bound the ids (after < id <= through); `ids` keeps just those emails; `receivedAfter` (a
// Date) drops older ones; `ascending` returns the oldest first; `anySymbols` keeps emails naming at least one of
// those tickers; `alertType` keeps one reason for the alert ("author" = an author the reader follows).
export function listInboundEmails({ limit = 50, symbol = null, kind = null, before = null, search = null, distinct = false, after = null, through = null, ids = null, receivedAfter = null, ascending = false, anySymbols = null, alertType = null } = {}) {
  const where = [...inboundAudienceFilters({ anySymbols, alertType })];
  const whole = (value) => Number.isInteger(Number(value)) && Number(value) > 0;
  if (whole(after)) where.push(`id > ${Number(after)}`);
  if (whole(through)) where.push(`id <= ${Number(through)}`);
  if (Array.isArray(ids)) where.push(`id IN (${[0, ...ids.filter(whole).map(Number)].join(", ")})`);
  if (receivedAfter instanceof Date && !Number.isNaN(receivedAfter.getTime())) where.push(`received_at > ${quoteLiteral(receivedAfter.toISOString())}::timestamptz`);
  if (symbol) where.push(inboundSymbolFilter(symbol));
  if (kind) where.push(`kind = ${quoteLiteral(kind)}`);
  if (Number.isInteger(Number(before)) && Number(before) > 0) where.push(`id < ${Number(before)}`);
  const words = String(search ?? "").trim().slice(0, 80);
  if (words) {
    const needle = quoteLiteral(words.toLowerCase());
    where.push(
      `(POSITION(${needle} IN LOWER(title)) > 0 OR POSITION(${needle} IN LOWER(COALESCE(author, ''))) > 0 OR ${inboundSymbolFilter(words)})`
    );
  }
  if (distinct) where.push(`id IN (SELECT MIN(id) FROM inbound_emails GROUP BY ${INBOUND_ARTICLE_KEY})`);
  return queryJson(`
    SELECT ${INBOUND_EMAIL_COLUMNS}
    FROM inbound_emails
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY id ${ascending ? "ASC" : "DESC"}
    LIMIT ${Math.min(Math.max(Math.trunc(Number(limit)) || 50, 1), 200)}
  `);
}

// How many articles there are of each kind (all of them, or those naming `symbol`), and when the last email came.
export function countInboundEmails({ symbol = null, anySymbols = null, alertType = null } = {}) {
  const where = [...(symbol ? [inboundSymbolFilter(symbol)] : []), ...inboundAudienceFilters({ anySymbols, alertType })];
  return queryJson(`
    SELECT kind, COUNT(DISTINCT ${INBOUND_ARTICLE_KEY})::int AS count, MAX(received_at) AS "lastReceivedAt"
    FROM inbound_emails
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    GROUP BY kind
    ORDER BY kind
  `);
}

// What the charts count: one row per article received after `since`, with its tags and nothing of its text.
export function listInboundEmailTags({ since } = {}) {
  const from = since instanceof Date && !Number.isNaN(since.getTime()) ? since : new Date(Date.now() - 91 * 86_400_000);
  return queryJson(`
    SELECT id, received_at AS "receivedAt", kind, symbols, tags
    FROM inbound_emails
    WHERE received_at > ${quoteLiteral(from.toISOString())}::timestamptz
      AND id IN (SELECT MIN(id) FROM inbound_emails GROUP BY ${INBOUND_ARTICLE_KEY})
    ORDER BY id DESC
    LIMIT 20000
  `);
}

// ---- Seeking Alpha ratings (db/init/016, shared/seekingAlphaRatings.js) ----------------------------------------
const score = (value) => (value === null || value === undefined ? "NULL" : quoteLiteral(String(Number(value))));
const label = (value) => (value ? quoteLiteral(String(value)) : "NULL");

// Stores one import: [{ symbol, quant, saAnalysts, wallStreet, quantLabel, ... }]. Returns { id, createdAt, filename, symbols }.
export function createSeekingAlphaRatingImport({ userId = null, filename = "", entries = [] } = {}) {
  const batch = mutateJson(
    `
      INSERT INTO seeking_alpha_rating_imports (user_id, filename, symbols)
      VALUES (${userId == null ? "NULL" : quoteLiteral(String(userId))}, ${quoteLiteral(String(filename))}, ${entries.length})
      RETURNING id, created_at AS "createdAt", filename, symbols
    `,
    false
  );
  const values = entries
    .map(
      (entry) =>
        `(${quoteLiteral(entry.symbol)}, ${score(entry.quant)}, ${score(entry.saAnalysts)}, ${score(entry.wallStreet)}, ${label(entry.quantLabel)}, ${label(entry.saAnalystsLabel)}, ${label(entry.wallStreetLabel)})`
    )
    .join(", ");
  try {
    mutateJson(
      `
        INSERT INTO seeking_alpha_ratings (import_id, symbol, as_of, quant, sa_analysts, wall_street, quant_label, sa_analysts_label, wall_street_label)
        SELECT ${Number(batch.id)}, v.symbol, ${quoteLiteral(batch.createdAt)}::timestamptz, v.quant::numeric, v.sa::numeric, v.ws::numeric, v.quant_label, v.sa_label, v.ws_label
        FROM (VALUES ${values}) AS v(symbol, quant, sa, ws, quant_label, sa_label, ws_label)
        RETURNING id
      `,
      true
    );
  } catch (error) {
    execute(`DELETE FROM seeking_alpha_rating_imports WHERE id = ${Number(batch.id)}`); // an import is all or nothing
    throw error;
  }
  return batch;
}

// For each stock (or just `symbol`): its newest rating row (position 1) and the one before it (position 2).
export function listSeekingAlphaRatings({ symbol = null } = {}) {
  return queryJson(`
    SELECT * FROM (
      SELECT
        symbol,
        as_of AS "asOf",
        quant,
        sa_analysts AS "saAnalysts",
        wall_street AS "wallStreet",
        quant_label AS "quantLabel",
        sa_analysts_label AS "saAnalystsLabel",
        wall_street_label AS "wallStreetLabel",
        ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY id DESC)::int AS position
      FROM seeking_alpha_ratings
      ${symbol ? `WHERE symbol = ${quoteLiteral(String(symbol).toUpperCase())}` : ""}
    ) ranked
    WHERE position <= 2
    ORDER BY symbol, position
  `);
}

// Emails that announced rating changes (detail.ratingChanges, read from the portfolio digest), newest first.
export function listSeekingAlphaRatingChanges({ since } = {}) {
  const from = since instanceof Date && !Number.isNaN(since.getTime()) ? since : new Date(Date.now() - 60 * 86_400_000);
  return queryJson(`
    SELECT id, received_at AS "receivedAt", detail->'ratingChanges' AS changes
    FROM inbound_emails
    WHERE received_at > ${quoteLiteral(from.toISOString())}::timestamptz
      AND jsonb_typeof(detail->'ratingChanges') = 'array'
      AND jsonb_array_length(detail->'ratingChanges') > 0
    ORDER BY id DESC
    LIMIT 400
  `);
}

export function getLastSeekingAlphaRatingImport() {
  return queryJson(`SELECT id, created_at AS "createdAt", filename, symbols FROM seeking_alpha_rating_imports ORDER BY id DESC`, false);
}

// Stores what an AI made of some emails: [{ emailId, stance, themes, importance }]. Returns how many were tagged.
export function tagInboundEmails(tags, briefId = null) {
  const rows = tags.filter((tag) => Number.isInteger(tag.emailId) && tag.emailId > 0);
  if (!rows.length) return 0;
  const values = rows
    .map((tag) => `(${tag.emailId}, ${quoteLiteral(JSON.stringify({ stance: tag.stance, themes: tag.themes, importance: tag.importance, briefId }))}::jsonb)`)
    .join(", ");
  return mutateJson(
    `UPDATE inbound_emails AS email SET tags = fresh.tags FROM (VALUES ${values}) AS fresh(id, tags) WHERE email.id = fresh.id RETURNING email.id`,
    true
  ).length;
}

const SEEKING_ALPHA_BRIEF_COLUMNS = `
  id,
  created_at AS "createdAt",
  platform,
  session,
  language,
  mood,
  mood_label AS "moodLabel",
  from_email_id AS "fromEmailId",
  to_email_id AS "toEmailId",
  detail`;

// Files one Seeking Alpha brief (see shared/seekingAlpha.js for its shape). Returns the stored row.
export function createSeekingAlphaBrief(data) {
  return mutateJson(
    `
      INSERT INTO seeking_alpha_briefs (platform, session, language, mood, mood_label, from_email_id, to_email_id, detail)
      VALUES (
        ${quoteLiteral(data.platform)},
        ${quoteLiteral(data.session)},
        ${quoteLiteral(data.language)},
        ${Math.trunc(Number(data.mood)) || 0},
        ${quoteLiteral(data.moodLabel)},
        ${Math.trunc(Number(data.fromEmailId)) || 0},
        ${Math.trunc(Number(data.toEmailId)) || 0},
        ${quoteLiteral(JSON.stringify(data.detail ?? {}))}::jsonb
      )
      RETURNING ${SEEKING_ALPHA_BRIEF_COLUMNS}
    `,
    false
  );
}

// Briefs, newest first.
export function listSeekingAlphaBriefs(limit = 14) {
  return queryJson(`
    SELECT ${SEEKING_ALPHA_BRIEF_COLUMNS}
    FROM seeking_alpha_briefs
    ORDER BY id DESC
    LIMIT ${Math.min(Math.max(Math.trunc(Number(limit)) || 14, 1), 60)}
  `);
}

// ---- AI risk assessments (db/init/018, shared/riskAssessment.js) -------------------------------------------------
const RISK_ASSESSMENT_COLUMNS = `
  id,
  recorded_at AS "recordedAt",
  platform,
  language,
  symbol,
  tail_risk AS "tailRisk",
  conviction,
  reason,
  detail`;

// Files the assessments of one submission (already checked by sanitizeRiskInput), one row per stock, in one statement.
export function createStockRiskAssessments({ platform, language, assessments }) {
  if (!assessments?.length) return [];
  const values = assessments
    .map(
      (a) =>
        `(${quoteLiteral(platform)}, ${quoteLiteral(language)}, ${quoteLiteral(a.symbol)}, ${Math.trunc(Number(a.tailRisk)) || 1}, ${quoteLiteral(a.conviction)}, ${quoteLiteral(a.reason)}, ${quoteLiteral(JSON.stringify({ events: a.events ?? [], sources: a.sources ?? [], ...(a.upProbability != null ? { upProbability: a.upProbability } : {}) }))}::jsonb)`
    )
    .join(", ");
  return mutateJson(
    `INSERT INTO stock_risk_assessments (platform, language, symbol, tail_risk, conviction, reason, detail) VALUES ${values} RETURNING ${RISK_ASSESSMENT_COLUMNS}`,
    true
  );
}

// Assessments newest first, optionally for some symbols and from the last `days` days.
export function listStockRiskAssessments({ symbols = null, days = 14, limit = 200 } = {}) {
  const list = (symbols ?? []).map((s) => String(s).toUpperCase()).filter((s) => /^[A-Z0-9][A-Z0-9.\-=^]{0,11}$/.test(s));
  const where = [`recorded_at >= NOW() - INTERVAL '${Math.min(Math.max(Math.trunc(Number(days)) || 14, 1), 400)} days'`];
  if (symbols) where.push(list.length ? `symbol IN (${list.map(quoteLiteral).join(", ")})` : "FALSE");
  return queryJson(`
    SELECT ${RISK_ASSESSMENT_COLUMNS}
    FROM stock_risk_assessments
    WHERE ${where.join(" AND ")}
    ORDER BY recorded_at DESC, id DESC
    LIMIT ${Math.min(Math.max(Math.trunc(Number(limit)) || 200, 1), 1000)}
  `);
}

// The admin's risk-assessment list (db/init/019), oldest first.
export function listRiskAssessmentStocks() {
  return queryJson(`SELECT symbol, added_at AS "addedAt", added_by AS "addedBy" FROM risk_assessment_stocks ORDER BY added_at, symbol`);
}

// Adds tickers (already checked) to the list; ones already there are kept as they are. Returns the rows added.
export function addRiskAssessmentStocks(symbols = [], addedBy = null) {
  if (!symbols.length) return [];
  // A microsecond apart, so stocks added together keep the order they were typed in.
  const values = symbols.map((symbol, i) => `(${quoteLiteral(symbol)}, ${quoteLiteral(addedBy)}, NOW() + INTERVAL '${i} microseconds')`).join(", ");
  return mutateJson(
    `INSERT INTO risk_assessment_stocks (symbol, added_by, added_at) VALUES ${values} ON CONFLICT (symbol) DO NOTHING RETURNING symbol, added_at AS "addedAt", added_by AS "addedBy"`,
    true
  );
}

// Every ticker any user monitors, with how many users monitor it, most watched first.
export function listMonitoredSymbolCounts() {
  return queryJson(
    `SELECT symbol, COUNT(DISTINCT user_id)::int AS users FROM monitored_stocks GROUP BY symbol ORDER BY users DESC, symbol`
  );
}

// Removes one ticker from the list. Its stored assessments stay. Returns true when it was there.
export function removeRiskAssessmentStock(symbol) {
  return mutateJson(`DELETE FROM risk_assessment_stocks WHERE symbol = ${quoteLiteral(symbol)} RETURNING symbol`, true).length > 0;
}

// One email with its HTML and plain-text bodies.
export function getInboundEmail(id) {
  return queryJson(
    `SELECT ${INBOUND_EMAIL_COLUMNS}, html, text_body AS "text" FROM inbound_emails WHERE id = ${Number(id) || 0}`,
    false
  );
}

// Replaces the fields read out of an email (not its bodies), after the reader in server/inboundEmail.js has learnt a
// new layout. Returns the updated row, or null when there is no such email.
export function updateInboundEmailParsed(id, data) {
  return mutateJson(
    `
      UPDATE inbound_emails SET
        kind = ${quoteLiteral(data.kind ?? "other")},
        title = ${quoteLiteral(data.title ?? "")},
        author = ${quoteLiteral(data.author ?? null)},
        symbols = ${quoteLiteral(JSON.stringify(data.symbols ?? []))}::jsonb,
        article_url = ${quoteLiteral(data.articleUrl ?? null)},
        detail = ${quoteLiteral(JSON.stringify(data.detail ?? {}))}::jsonb
      WHERE id = ${Number(id) || 0}
      RETURNING ${INBOUND_EMAIL_COLUMNS}
    `,
    false
  );
}

// Deletes emails that arrived more than `months` months ago. Returns how many went.
export function purgeExpiredInboundEmails(months = 6) {
  const span = Math.min(Math.max(Math.trunc(Number(months)) || 6, 1), 120);
  return mutateJson(
    `DELETE FROM inbound_emails WHERE received_at < NOW() - INTERVAL '${span} months' RETURNING id`,
    true
  ).length;
}

// category / symbols are only written when provided, so callers that predate them cannot reset them.
export function updateMarketTopic(id, data) {
  return mutateJson(
    `
      UPDATE market_topics SET
        weight = ${Number(data.weight)},
        bullish_score = ${Number(data.bullishScore)},
        bearish_score = ${Number(data.bearishScore)},
        summary = ${quoteLiteral(data.summary)},
        ${data.category ? `category = ${quoteLiteral(data.category)},` : ""}
        ${data.symbols ? `symbols = ${textArrayLiteral(data.symbols)},` : ""}
        status = ${quoteLiteral(data.status ?? "active")},
        archived_at = NULL,
        updated_at = NOW()
      WHERE id = ${Number(id)}
      RETURNING ${MARKET_TOPIC_COLUMNS}
    `,
    false
  );
}

export function listAnalysisTaskDefinitions() {
  return queryJson(`
    SELECT
      d.id,
      d.topic_id AS "topicId",
      t.title AS "topicTitle",
      d.prompt,
      d.source,
      d.cadence,
      d.next_run_at AS "nextRunAt",
      d.active,
      d.created_at AS "createdAt",
      d.updated_at AS "updatedAt"
    FROM analysis_task_definitions d
    LEFT JOIN market_topics t ON t.id = d.topic_id
    ORDER BY d.created_at DESC
  `);
}

export function createAnalysisTaskDefinition(data) {
  return mutateJson(
    `
      INSERT INTO analysis_task_definitions (
        topic_id, prompt, source, cadence, next_run_at, active
      ) VALUES (
        ${data.topicId == null ? "NULL" : Number(data.topicId)},
        ${quoteLiteral(data.prompt)},
        ${quoteLiteral(data.source ?? "agent")},
        ${data.cadence ? quoteLiteral(data.cadence) : "NULL"},
        ${data.nextRunAt ? quoteLiteral(data.nextRunAt) : "NOW()"},
        ${data.active === false ? "FALSE" : "TRUE"}
      )
      RETURNING
        id,
        topic_id AS "topicId",
        prompt,
        source,
        cadence,
        next_run_at AS "nextRunAt",
        active,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
    `,
    false
  );
}

export function updateAnalysisTaskDefinition(id, data) {
  const fields = [];
  if (data.prompt !== undefined) fields.push(`prompt = ${quoteLiteral(data.prompt)}`);
  if (data.cadence !== undefined) fields.push(`cadence = ${data.cadence ? quoteLiteral(data.cadence) : "NULL"}`);
  if (data.active !== undefined) fields.push(`active = ${data.active ? "TRUE" : "FALSE"}`);
  if (data.nextRunAt !== undefined) fields.push(`next_run_at = ${quoteLiteral(data.nextRunAt)}`);
  fields.push("updated_at = NOW()");

  return mutateJson(
    `
      UPDATE analysis_task_definitions SET ${fields.join(", ")}
      WHERE id = ${Number(id)}
      RETURNING
        id,
        topic_id AS "topicId",
        prompt,
        source,
        cadence,
        next_run_at AS "nextRunAt",
        active,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
    `,
    false
  );
}

export function deleteAnalysisTaskDefinition(id) {
  return executeReturning(`
    DELETE FROM analysis_task_definitions WHERE id = ${Number(id)} RETURNING id
  `);
}

export function createAnalysisTask(data) {
  return mutateJson(
    `
      INSERT INTO analysis_tasks (
        definition_id, topic_id, prompt, scheduled_for
      ) VALUES (
        ${data.definitionId == null ? "NULL" : Number(data.definitionId)},
        ${data.topicId == null ? "NULL" : Number(data.topicId)},
        ${quoteLiteral(data.prompt)},
        ${data.scheduledFor ? quoteLiteral(data.scheduledFor) : "NOW()"}
      )
      RETURNING
        id,
        definition_id AS "definitionId",
        topic_id AS "topicId",
        prompt,
        status,
        scheduled_for AS "scheduledFor",
        claimed_at AS "claimedAt",
        completed_at AS "completedAt",
        result,
        created_at AS "createdAt"
    `,
    false
  );
}

// A claimed task that never gets completed (chat closed, client crashed) is handed out again after this long.
export const ANALYSIS_TASK_CLAIM_TIMEOUT_MINUTES = 30;

export function claimNextPendingTask() {
  return mutateJson(
    `
      UPDATE analysis_tasks SET status = 'claimed', claimed_at = NOW()
      WHERE id = (
        SELECT id FROM analysis_tasks
        WHERE status = 'pending'
          OR (status = 'claimed' AND claimed_at < NOW() - INTERVAL '${ANALYSIS_TASK_CLAIM_TIMEOUT_MINUTES} minutes')
        ORDER BY scheduled_for ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING
        id,
        definition_id AS "definitionId",
        topic_id AS "topicId",
        prompt,
        status,
        scheduled_for AS "scheduledFor",
        claimed_at AS "claimedAt",
        completed_at AS "completedAt",
        result,
        created_at AS "createdAt"
    `,
    false
  );
}

export function completeAnalysisTask(id, result) {
  return mutateJson(
    `
      UPDATE analysis_tasks SET
        status = 'done',
        completed_at = NOW(),
        result = ${quoteLiteral(result)}
      WHERE id = ${Number(id)}
      RETURNING
        id,
        definition_id AS "definitionId",
        topic_id AS "topicId",
        prompt,
        status,
        scheduled_for AS "scheduledFor",
        claimed_at AS "claimedAt",
        completed_at AS "completedAt",
        result,
        created_at AS "createdAt"
    `,
    false
  );
}

// Newest first, for the Admin "Recent runs" list. `prompt` is the copy the task was created with, so it stays
// accurate after its definition is edited or deleted; `result` is the write-up the AI submitted.
export function listAnalysisTasks(limit = 50) {
  return queryJson(`
    SELECT
      k.id,
      k.definition_id AS "definitionId",
      k.topic_id AS "topicId",
      t.title AS "topicTitle",
      k.prompt,
      k.status,
      k.scheduled_for AS "scheduledFor",
      k.claimed_at AS "claimedAt",
      k.completed_at AS "completedAt",
      k.result,
      k.created_at AS "createdAt"
    FROM analysis_tasks k
    LEFT JOIN market_topics t ON t.id = k.topic_id
    ORDER BY k.scheduled_for DESC, k.id DESC
    LIMIT ${Math.min(Math.max(Math.trunc(Number(limit)) || 50, 1), 200)}
  `);
}

export function listDueAnalysisTaskDefinitions() {
  return queryJson(`
    SELECT
      id,
      topic_id AS "topicId",
      prompt,
      cadence,
      next_run_at AS "nextRunAt"
    FROM analysis_task_definitions
    WHERE active = TRUE AND next_run_at <= NOW()
  `);
}

export function advanceAnalysisTaskDefinitionNextRun(id, nextRunAt) {
  execute(`
    UPDATE analysis_task_definitions SET next_run_at = ${quoteLiteral(nextRunAt)}, updated_at = NOW()
    WHERE id = ${Number(id)}
  `);
}

// ── Monitored stocks ────────────────────────────────────────────────────────

export function listMonitoredStocks(userId) {
  return queryJson(
    `SELECT symbol, added_at AS "addedAt"
     FROM monitored_stocks
     WHERE user_id = ${quoteLiteral(String(userId))}
     ORDER BY added_at DESC`
  );
}

export function insertMonitoredStock(userId, symbol) {
  mutateJson(
    `INSERT INTO monitored_stocks (user_id, symbol)
     VALUES (${quoteLiteral(String(userId))}, ${quoteLiteral(symbol.toUpperCase())})
     ON CONFLICT DO NOTHING
     RETURNING symbol`,
    false
  );
}

export function deleteMonitoredStock(userId, symbol) {
  execute(
    `DELETE FROM monitored_stocks
     WHERE user_id = ${quoteLiteral(String(userId))}
       AND symbol = ${quoteLiteral(symbol.toUpperCase())}`
  );
}

export function countMonitoredStocks(userId) {
  const row = queryJson(
    `SELECT COUNT(*)::int AS count FROM monitored_stocks WHERE user_id = ${quoteLiteral(String(userId))}`,
    false
  );
  return row?.count ?? 0;
}

export function getMaxMonitoredStocks(userId) {
  const row = queryJson(
    `SELECT max_monitored_stocks AS "maxSlots" FROM users WHERE id = ${quoteLiteral(String(userId))}`,
    false
  );
  return row?.maxSlots ?? 5;
}

export function setMaxMonitoredStocks(userId, limit) {
  execute(
    `UPDATE users SET max_monitored_stocks = ${Number(limit)}, updated_at = NOW()
     WHERE id = ${quoteLiteral(String(userId))}`
  );
}

export function getCalendarCache(key) {
  return queryJson(
    `SELECT payload_json AS payload, fetched_date AS "fetchedDate"
     FROM calendar_cache
     WHERE cache_key = ${quoteLiteral(String(key))}
       AND fetched_date = CURRENT_DATE`,
    false
  );
}

export function upsertCalendarCache(key, payload) {
  mutateJson(
    `INSERT INTO calendar_cache (cache_key, payload_json, fetched_date)
     VALUES (${quoteLiteral(String(key))}, ${quoteJson(payload)}, CURRENT_DATE)
     ON CONFLICT (cache_key) DO UPDATE
       SET payload_json = EXCLUDED.payload_json,
           fetched_date = CURRENT_DATE`,
    false
  );
}

export default {
  type: "postgres",
  databaseUrl
};

// ── Tiger IV history (shared across users) ───────────────────────────────────

export function listAllMonitoredSymbols() {
  return queryJson(`SELECT DISTINCT symbol FROM monitored_stocks ORDER BY symbol`).map((row) => row.symbol);
}

export function upsertTigerIvHistory(symbol, rows = []) {
  const normalized = String(symbol).trim().toUpperCase();
  for (let i = 0; i < rows.length; i += 500) {
    const values = rows
      .slice(i, i + 500)
      .map(
        (r) =>
          `(${quoteLiteral(normalized)}, ${quoteLiteral(r.date)}, ${quoteLiteral(r.impliedVol ?? null)}, ${quoteLiteral(r.hisVolatility ?? null)}, ${quoteLiteral(r.providerRank ?? null)}, ${quoteLiteral(r.providerPercentile ?? null)}, NOW())`
      )
      .join(",\n");
    execute(`
      INSERT INTO tiger_iv_history (symbol, date, implied_vol, his_volatility, provider_rank, provider_percentile, fetched_at)
      VALUES ${values}
      ON CONFLICT (symbol, date) DO UPDATE SET
        implied_vol = EXCLUDED.implied_vol,
        his_volatility = EXCLUDED.his_volatility,
        provider_rank = EXCLUDED.provider_rank,
        provider_percentile = EXCLUDED.provider_percentile,
        fetched_at = NOW()
    `);
  }
}

export function listTigerIvHistory(symbol, limit = 800) {
  return queryJson(`
    SELECT date, implied_vol AS "impliedVol", his_volatility AS "hisVolatility",
           provider_rank AS "providerRank", provider_percentile AS "providerPercentile"
    FROM tiger_iv_history
    WHERE symbol = ${quoteLiteral(String(symbol).trim().toUpperCase())}
    ORDER BY date DESC
    LIMIT ${Math.max(Number(limit) || 0, 0)}
  `);
}

export function getIvRefreshRun(runDate) {
  return queryJson(
    `SELECT run_date AS "runDate", status, symbols_total AS "symbolsTotal", symbols_ok AS "symbolsOk",
            failed_symbols AS "failedSymbols", attempts, error, finished_at AS "finishedAt"
     FROM iv_refresh_runs WHERE run_date = ${quoteLiteral(runDate)}`,
    false
  );
}

export function saveIvRefreshRun(run) {
  execute(`
    INSERT INTO iv_refresh_runs (run_date, status, symbols_total, symbols_ok, failed_symbols, attempts, error, finished_at)
    VALUES (${quoteLiteral(run.runDate)}, ${quoteLiteral(run.status)}, ${quoteLiteral(run.symbolsTotal)}, ${quoteLiteral(run.symbolsOk)},
            ${quoteLiteral(run.failedSymbols ?? null)}, ${quoteLiteral(run.attempts)}, ${quoteLiteral(run.error ?? null)}, NOW())
    ON CONFLICT (run_date) DO UPDATE SET
      status = EXCLUDED.status, symbols_total = EXCLUDED.symbols_total, symbols_ok = EXCLUDED.symbols_ok,
      failed_symbols = EXCLUDED.failed_symbols, attempts = EXCLUDED.attempts, error = EXCLUDED.error, finished_at = NOW()
  `);
}
