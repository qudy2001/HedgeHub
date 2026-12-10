import "./env.js";

const dbType = String(process.env.DB_TYPE ?? "sqlite").trim().toLowerCase();
const backend =
  dbType === "postgres" ? await import("./db-postgres.js") : await import("./db-sqlite.js");

export const getStrategies = (...args) => backend.getStrategies(...args);
export const saveStrategyRun = (...args) => backend.saveStrategyRun(...args);
export const listStrategyWatchlist = (...args) => backend.listStrategyWatchlist(...args);
export const addStrategyToWatchlist = (...args) => backend.addStrategyToWatchlist(...args);
export const removeStrategyFromWatchlist = (...args) => backend.removeStrategyFromWatchlist(...args);
export const listSetupWatchlist = (...args) => backend.listSetupWatchlist(...args);
export const upsertSetupWatchlistItem = (...args) => backend.upsertSetupWatchlistItem(...args);
export const deleteSetupWatchlistItem = (...args) => backend.deleteSetupWatchlistItem(...args);
export const listScannerPromotions = (...args) => backend.listScannerPromotions(...args);
export const getRecentRuns = (...args) => backend.getRecentRuns(...args);
export const upsertScannerPreset = (...args) => backend.upsertScannerPreset(...args);
export const listScannerPresets = (...args) => backend.listScannerPresets(...args);
export const saveScannerRun = (...args) => backend.saveScannerRun(...args);
export const getLatestScannerRun = (...args) => backend.getLatestScannerRun(...args);
export const listCandidateRankHistory = (...args) => backend.listCandidateRankHistory(...args);
export const upsertIv30History = (...args) => backend.upsertIv30History(...args);
export const listIv30History = (...args) => backend.listIv30History(...args);
export const upsertIvRankDaily = (...args) => backend.upsertIvRankDaily(...args);
export const getLatestIvRankDaily = (...args) => backend.getLatestIvRankDaily(...args);
export const createScannerPromotion = (...args) => backend.createScannerPromotion(...args);
export const recordOptionShortlistObservations = (...args) => backend.recordOptionShortlistObservations(...args);
export const listOptionShortlistObservations = (...args) => backend.listOptionShortlistObservations(...args);
export const createOptionsHistoryIngestionRun = (...args) => backend.createOptionsHistoryIngestionRun(...args);
export const updateOptionsHistoryIngestionRun = (...args) => backend.updateOptionsHistoryIngestionRun(...args);
export const listOptionsHistoryIngestionRuns = (...args) => backend.listOptionsHistoryIngestionRuns(...args);
export const listPaperOrders = (...args) => backend.listPaperOrders(...args);
export const createPaperOrder = (...args) => backend.createPaperOrder(...args);
export const updatePaperOrder = (...args) => backend.updatePaperOrder(...args);
export const deletePaperOrder = (...args) => backend.deletePaperOrder(...args);
export const recordPaperOrderSnapshots = (...args) => backend.recordPaperOrderSnapshots(...args);
export const listPaperOrderSnapshots = (...args) => backend.listPaperOrderSnapshots(...args);
export const deletePaperOrderSnapshots = (...args) => backend.deletePaperOrderSnapshots(...args);
export const createPaperCalculatorSnapshot = (...args) => backend.createPaperCalculatorSnapshot(...args);
export const listPaperCalculatorSnapshots = (...args) => backend.listPaperCalculatorSnapshots(...args);
export const deletePaperCalculatorSnapshots = (...args) => backend.deletePaperCalculatorSnapshots(...args);
export const recordMarketSnapshots = (...args) => backend.recordMarketSnapshots(...args);
export const getLatestSnapshots = (...args) => backend.getLatestSnapshots(...args);
export const saveMacroDashboardSnapshot = (...args) => backend.saveMacroDashboardSnapshot(...args);
export const getLatestMacroDashboardSnapshot = (...args) => backend.getLatestMacroDashboardSnapshot(...args);
export const listStrategyAssetMappings = (...args) => backend.listStrategyAssetMappings(...args);
export const upsertStrategyAssetMapping = (...args) => backend.upsertStrategyAssetMapping(...args);
export const deleteStrategyAssetMapping = (...args) => backend.deleteStrategyAssetMapping(...args);
export const listDeltaHedgeScannerSymbols = (...args) => backend.listDeltaHedgeScannerSymbols(...args);
export const upsertDeltaHedgeScannerSymbol = (...args) => backend.upsertDeltaHedgeScannerSymbol(...args);
export const deleteDeltaHedgeScannerSymbol = (...args) => backend.deleteDeltaHedgeScannerSymbol(...args);
export const countUsers = (...args) => backend.countUsers(...args);
export const createUser = (...args) => backend.createUser(...args);
export const listUsers = (...args) => backend.listUsers(...args);
export const getUserByUsername = (...args) => backend.getUserByUsername(...args);
export const getUserById = (...args) => backend.getUserById(...args);
export const setUserPassword = (...args) => backend.setUserPassword(...args);
export const createSession = (...args) => backend.createSession(...args);
export const getSessionWithUser = (...args) => backend.getSessionWithUser(...args);
export const touchSession = (...args) => backend.touchSession(...args);
export const deleteSession = (...args) => backend.deleteSession(...args);
export const deleteExpiredSessions = (...args) => backend.deleteExpiredSessions(...args);
export const getAppSetting = (...args) => backend.getAppSetting(...args);
export const upsertAppSetting = (...args) => backend.upsertAppSetting(...args);
export const createUserApiKey = (...args) => backend.createUserApiKey(...args);
export const listUserApiKeys = (...args) => backend.listUserApiKeys(...args);
export const getUserApiKeyWithUser = (...args) => backend.getUserApiKeyWithUser(...args);
export const touchUserApiKey = (...args) => backend.touchUserApiKey(...args);
export const revokeUserApiKey = (...args) => backend.revokeUserApiKey(...args);
export const createGptApiRequestLog = (...args) => backend.createGptApiRequestLog(...args);
export const listGptApiRequestLogs = (...args) => backend.listGptApiRequestLogs(...args);
export const summarizeGptApiRequestLogs = (...args) => backend.summarizeGptApiRequestLogs(...args);
export const claimLegacyUserData = (...args) => backend.claimLegacyUserData(...args);
export const listMarketTopics = (...args) => backend.listMarketTopics(...args);
export const findMarketTopicByTitle = (...args) => backend.findMarketTopicByTitle(...args);
export const createMarketTopic = (...args) => backend.createMarketTopic(...args);
export const updateMarketTopic = (...args) => backend.updateMarketTopic(...args);
export const recordMarketTopicHistory = (...args) => backend.recordMarketTopicHistory(...args);
export const listMarketTopicHistory = (...args) => backend.listMarketTopicHistory(...args);
export const maintainMarketTopics = (...args) => backend.maintainMarketTopics(...args);
export const createMarketTopicSnapshot = (...args) => backend.createMarketTopicSnapshot(...args);
export const listMarketTopicSnapshots = (...args) => backend.listMarketTopicSnapshots(...args);
export const listRecentMarketTopicSnapshots = (...args) => backend.listRecentMarketTopicSnapshots(...args);
export const listAnalysisTaskDefinitions = (...args) => backend.listAnalysisTaskDefinitions(...args);
export const createAnalysisTaskDefinition = (...args) => backend.createAnalysisTaskDefinition(...args);
export const updateAnalysisTaskDefinition = (...args) => backend.updateAnalysisTaskDefinition(...args);
export const deleteAnalysisTaskDefinition = (...args) => backend.deleteAnalysisTaskDefinition(...args);
export const createAnalysisTask = (...args) => backend.createAnalysisTask(...args);
export const claimNextPendingTask = (...args) => backend.claimNextPendingTask(...args);
export const completeAnalysisTask = (...args) => backend.completeAnalysisTask(...args);
export const listAnalysisTasks = (...args) => backend.listAnalysisTasks(...args);
export const listDueAnalysisTaskDefinitions = (...args) => backend.listDueAnalysisTaskDefinitions(...args);
export const advanceAnalysisTaskDefinitionNextRun = (...args) =>
  backend.advanceAnalysisTaskDefinitionNextRun(...args);

// ── Monitored stocks ────────────────────────────────────────────────────────
export const listMonitoredStocks = (...args) => backend.listMonitoredStocks(...args);
export const insertMonitoredStock = (...args) => backend.insertMonitoredStock(...args);
export const deleteMonitoredStock = (...args) => backend.deleteMonitoredStock(...args);
export const countMonitoredStocks = (...args) => backend.countMonitoredStocks(...args);
export const getMaxMonitoredStocks = (...args) => backend.getMaxMonitoredStocks(...args);
export const setMaxMonitoredStocks = (...args) => backend.setMaxMonitoredStocks(...args);

// ── Tiger IV history (shared) ───────────────────────────────────────────────
export const listAllMonitoredSymbols = (...args) => backend.listAllMonitoredSymbols(...args);
export const upsertTigerIvHistory = (...args) => backend.upsertTigerIvHistory(...args);
export const listTigerIvHistory = (...args) => backend.listTigerIvHistory(...args);
export const getIvRefreshRun = (...args) => backend.getIvRefreshRun(...args);
export const saveIvRefreshRun = (...args) => backend.saveIvRefreshRun(...args);

// ── Calendar cache ───────────────────────────────────────────────────────────
export const getCalendarCache = (...args) => backend.getCalendarCache(...args);
export const upsertCalendarCache = (...args) => backend.upsertCalendarCache(...args);

export default backend.default ?? null;
