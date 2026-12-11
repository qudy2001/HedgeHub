import { Fragment, useEffect, useMemo, useState } from "react";
import OptionMicrostructurePanel from "./OptionMicrostructurePanel.jsx";
import PortfolioRiskView from "./PortfolioRiskView.jsx";
import PaperPortfolioHistoryChart from "./PaperPortfolioHistoryChart.jsx";
import PaperTradeHistoryChart from "./PaperTradeHistoryChart.jsx";
import PaperTradeScenarioPanel, { buildPaperTradeHeatmapBenchmark } from "./PaperTradeScenarioPanel.jsx";
import { countTradingDaysBetween } from "../tradingCalendar.js";

function formatCurrency(value, digits = 2) {
  if (value == null || Number.isNaN(Number(value))) {
    return "n/a";
  }

  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(Number(value));
}

function formatPercent(value) {
  if (value == null || Number.isNaN(Number(value))) {
    return "n/a";
  }

  return `${Number(value).toFixed(2)}%`;
}

function formatWholeNumber(value) {
  if (value == null) {
    return "n/a";
  }

  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue < 0) {
    return "n/a";
  }

  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0
  }).format(numericValue);
}

function formatWholeUsd(value) {
  if (value == null) {
    return "n/a";
  }

  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue < 0) {
    return "n/a";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0
  }).format(numericValue);
}

function formatQuoteSizePair(bidSize, askSize) {
  if (bidSize == null || askSize == null) {
    return "n/a";
  }

  const numericBidSize = Number(bidSize);
  const numericAskSize = Number(askSize);

  if (
    !Number.isFinite(numericBidSize) ||
    numericBidSize < 0 ||
    !Number.isFinite(numericAskSize) ||
    numericAskSize < 0
  ) {
    return "n/a";
  }

  return `${formatWholeNumber(numericBidSize)}/${formatWholeNumber(numericAskSize)}`;
}

function getCloseSideQuoteSize(leg) {
  const rawSize =
    String(leg?.action ?? "LONG").trim().toUpperCase() === "SHORT" ? leg?.askSize : leg?.bidSize;

  if (rawSize == null) {
    return null;
  }

  const numericSize = Number(rawSize);
  return Number.isFinite(numericSize) ? numericSize : null;
}

function buildPaperLegLiquidityMeta(leg) {
  if (leg?.kind === "binary") {
    return leg?.marketVolume != null && Number.isFinite(Number(leg.marketVolume))
      ? `Market volume ${formatWholeUsd(leg.marketVolume)}`
      : "";
  }

  const parts = [];
  const closeSideQuoteSize = getCloseSideQuoteSize(leg);

  if (Number.isFinite(closeSideQuoteSize) && closeSideQuoteSize >= 0) {
    parts.push(`Close size ${formatWholeNumber(closeSideQuoteSize)}`);
  }

  if (leg?.bid != null && Number.isFinite(Number(leg.bid))) {
    parts.push(`Bid ${formatCurrency(leg.bid)}`);
  }

  if (leg?.ask != null && Number.isFinite(Number(leg.ask))) {
    parts.push(`Ask ${formatCurrency(leg.ask)}`);
  }

  const quoteSizePair = formatQuoteSizePair(leg?.bidSize, leg?.askSize);
  if (quoteSizePair !== "n/a") {
    parts.push(`B/A size ${quoteSizePair}`);
  }

  if (leg?.volume != null && Number.isFinite(Number(leg.volume))) {
    parts.push(`Vol ${formatWholeNumber(leg.volume)}`);
  }

  if (leg?.openInterest != null && Number.isFinite(Number(leg.openInterest))) {
    parts.push(`OI ${formatWholeNumber(leg.openInterest)}`);
  }

  return parts.join(" · ");
}

function formatLegLiquidityLabel(leg) {
  if (leg?.kind === "binary") {
    return leg?.outcome ? `PM ${leg.outcome}` : "Polymarket";
  }

  const strike = Number(leg?.strike ?? NaN);
  const strikeLabel = Number.isFinite(strike) && strike > 0 ? strike.toFixed(1) : "n/a";
  const typeLabel = leg?.optionType === "put" ? "P" : "C";

  return `${strikeLabel}${typeLabel}`;
}

function buildPaperOrderLiquidityMeta(order) {
  const legs = Array.isArray(order?.legs) ? order.legs : [];
  const summaries = legs
    .map((leg) => {
      const meta = buildPaperLegLiquidityMeta(leg);
      if (!meta) {
        return null;
      }

      if (leg?.kind === "option") {
        return `${formatLegLiquidityLabel(leg)} ${meta}`;
      }

      return meta;
    })
    .filter(Boolean);

  return summaries.join(" · ");
}

function parseIsoDate(value) {
  if (!value) {
    return null;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDateLabel(value) {
  const date = parseIsoDate(value);
  if (!date) {
    return "n/a";
  }

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  }).format(date);
}

function getTodayIsoDate() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(
    today.getDate()
  ).padStart(2, "0")}`;
}

function formatTimeLabel(value, { includeSeconds = false } = {}) {
  if (!value) {
    return "n/a";
  }

  const normalizedValue =
    typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
      ? `${value.replace(" ", "T")}Z`
      : value;
  const date = new Date(normalizedValue);

  if (Number.isNaN(date.getTime())) {
    return "n/a";
  }

  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: includeSeconds ? "2-digit" : undefined
  }).format(date);
}

function formatDateTimeLabel(value, { includeSeconds = false } = {}) {
  if (!value) {
    return "n/a";
  }

  const normalizedValue =
    typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
      ? `${value.replace(" ", "T")}Z`
      : value;
  const date = new Date(normalizedValue);

  if (Number.isNaN(date.getTime())) {
    return "n/a";
  }

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: includeSeconds ? "2-digit" : undefined
  }).format(date);
}

function formatSignedPercentValue(value, digits = 2) {
  if (value == null || Number.isNaN(Number(value))) {
    return "n/a";
  }

  const numericValue = Number(value);
  const prefix = numericValue > 0 ? "+" : numericValue < 0 ? "-" : "";
  return `${prefix}${Math.abs(numericValue).toFixed(digits)}%`;
}

function buildDrafts(orders) {
  return Object.fromEntries(
    (orders ?? []).map((order) => [
      String(order.id),
      {
        purchaseDate: order.purchaseDate ?? "",
        legs: Object.fromEntries(
          (order.legs ?? []).map((leg) => [
            String(leg.id),
            {
              entryPrice: String(leg.entryPrice ?? ""),
              quantity: String(leg.quantity ?? ""),
              closedPrice:
                String(order?.status ?? "").toLowerCase() === "closed" ||
                String(leg?.status ?? "").toLowerCase() === "closed" ||
                leg?.closedAt ||
                leg?.closedDate ||
                leg?.closedPrice != null
                  ? String(leg.closedPrice ?? leg.currentPrice ?? "")
                  : ""
            }
          ])
        )
      }
    ])
  );
}

function buildDefaultDraft(order) {
  if (!order) {
    return {
      purchaseDate: "",
      legs: {}
    };
  }

  return {
    purchaseDate: order.purchaseDate ?? "",
    legs: Object.fromEntries(
      (order.legs ?? []).map((leg) => [
        String(leg.id),
        {
          entryPrice: String(leg.entryPrice ?? ""),
          quantity: String(leg.quantity ?? ""),
          closedPrice:
            String(order?.status ?? "").toLowerCase() === "closed" ||
            String(leg?.status ?? "").toLowerCase() === "closed" ||
            leg?.closedAt ||
            leg?.closedDate ||
            leg?.closedPrice != null
              ? String(leg.closedPrice ?? leg.currentPrice ?? "")
              : ""
        }
      ])
    )
  };
}

function hasOrderDraftChanged(order, draft) {
  if (!draft) {
    return false;
  }

  if ((draft.purchaseDate ?? "") !== (order.purchaseDate ?? "")) {
    return true;
  }

  const orderStatus = String(order?.status ?? "").toLowerCase();
  const orderClosed = orderStatus === "closed";

  return (order.legs ?? []).some((leg) => {
    const legDraft = draft.legs?.[String(leg.id)];
    if (!legDraft) {
      return false;
    }

    const legStatus = String(leg?.status ?? "").toLowerCase();
    const legClosed =
      orderClosed ||
      legStatus === "closed" ||
      leg?.closedAt ||
      leg?.closedDate ||
      leg?.closedPrice != null;

    return (
      String(legDraft.entryPrice ?? "") !== String(leg.entryPrice ?? "") ||
      String(legDraft.quantity ?? "") !== String(leg.quantity ?? "") ||
      (legClosed
        ? String(legDraft.closedPrice ?? "") !== String(leg.closedPrice ?? leg.currentPrice ?? "")
        : String(legDraft.closedPrice ?? "").trim() !== "")
    );
  });
}

function groupOrdersByStrategy(orders) {
  return Object.values(
    (orders ?? []).reduce((groups, order) => {
      const key = order.strategyId || "paper";
      if (!groups[key]) {
        groups[key] = {
          id: key,
          strategyName: order.strategyName || "Strategy",
          orders: []
        };
      }

      groups[key].orders.push(order);
      return groups;
    }, {})
  );
}

function buildPatchFromDraft(order, draft) {
  const isClosed = String(order.status ?? "").toLowerCase() === "closed";

  return {
    purchaseDate: draft.purchaseDate,
    legs: order.legs.map((leg) => ({
      id: leg.id,
      entryPrice: draft.legs?.[String(leg.id)]?.entryPrice ?? leg.entryPrice,
      quantity: draft.legs?.[String(leg.id)]?.quantity ?? leg.quantity,
      ...(isClosed ||
      String(leg?.status ?? "").toLowerCase() === "closed" ||
      leg?.closedAt ||
      leg?.closedDate ||
      leg?.closedPrice != null
        ? {
            closedPrice:
              draft.legs?.[String(leg.id)]?.closedPrice ??
              leg.closedPrice ??
              leg.currentPrice ??
              null
          }
        : {})
    }))
  };
}

function hasBrokerPosition(order) {
  return (order?.legs ?? [])
    .filter((leg) => leg?.kind === "option")
    .some((leg) => Number(leg?.quantity ?? 0) > 0);
}

function renderLegDescriptor(leg) {
  if (leg.kind === "binary") {
    return `${leg.action} ${leg.outcome}`;
  }

  if (leg.kind === "stock") {
    return `${leg.action} shares`;
  }

  return `${leg.action} ${String(leg.optionType ?? "call").toUpperCase()} ${leg.strike}${leg.optionType === "put" ? "P" : "C"} ${leg.expiry}`;
}

function getLegTitle(order, leg) {
  if (leg.kind === "binary") {
    return order.polymarketQuestion || leg.label;
  }

  return leg.label;
}

function getPolymarketEventUrl(url) {
  const normalizedUrl = String(url ?? "").trim();
  return normalizedUrl.startsWith("https://polymarket.com/event/") ? normalizedUrl : "";
}

function derivePolymarketEventSlug(url) {
  const eventUrl = getPolymarketEventUrl(url);
  if (!eventUrl) {
    return "";
  }

  const match = eventUrl.match(/^https:\/\/polymarket\.com\/event\/([^/?#]+)/i);
  return match?.[1] ?? "";
}

function getLegUrl(order, leg) {
  return leg.kind === "binary" ? getPolymarketEventUrl(order.polymarketUrl) : "";
}

function getPolymarketReferenceLine(order, leg) {
  if (leg.kind !== "binary") {
    return "";
  }

  const parts = [];
  const marketId = String(leg.polymarketMarketId || order.polymarketMarketId || "").trim();
  const marketSlug = String(order.polymarketMarketSlug || "").trim();
  const eventSlug = String(order.polymarketEventSlug || derivePolymarketEventSlug(order.polymarketUrl) || "").trim();

  if (marketId) {
    parts.push(`ID ${marketId}`);
  }

  if (marketSlug) {
    parts.push(`slug ${marketSlug}`);
  }

  if (eventSlug) {
    parts.push(`event ${eventSlug}`);
  }

  if (parts.length) {
    return parts.join(" · ");
  }

  return String(order.polymarketSource || "").toLowerCase() === "seed"
    ? "Seed fallback market · no live slug/event yet"
    : "";
}

function formatBoundedCurrency(value, isUnbounded = false) {
  if (isUnbounded) {
    return "Unbounded";
  }

  return formatCurrency(value);
}

function formatPurchaseDateTimeLabel(order) {
  const dateLabel = formatDateLabel(order.purchaseDate || order.createdAt?.slice(0, 10));
  const timeLabel = formatTimeLabel(order.createdAt, { includeSeconds: true });

  if (dateLabel === "n/a") {
    return timeLabel;
  }

  if (timeLabel === "n/a") {
    return dateLabel;
  }

  return `${dateLabel} ${timeLabel}`;
}

function getOrderExpirationDate(order) {
  return order.strategyCloseDate || order.polymarketResolutionDate || "";
}

function getOrderTagLabel(order) {
  return order.marketBias || order.strategyName || "Open";
}

function countTradingDaysUntil(dateValue, startValue = getTodayIsoDate()) {
  return countTradingDaysBetween(startValue, dateValue, {
    includeStart: false,
    includeEnd: true
  });
}

function getExpirationCountdown(order) {
  const expirationDate = getOrderExpirationDate(order);

  if (!expirationDate) {
    return null;
  }

  const tradingDays = countTradingDaysUntil(expirationDate);

  return {
    label: `(${tradingDays} trading day${tradingDays === 1 ? "" : "s"})`,
    tone: tradingDays < 3 ? "negative" : tradingDays < 10 ? "warning" : "positive"
  };
}

function buildPurchaseDateSummaryItem(order) {
  const timeLabel = formatTimeLabel(order.createdAt, { includeSeconds: true });

  return {
    label: "Date in",
    value: formatDateLabel(order.purchaseDate || order.createdAt?.slice(0, 10)),
    note: timeLabel === "n/a" ? "" : timeLabel
  };
}

function buildActionSignalSummaryItem(order) {
  const actionSignal = String(order?.hedgeState?.actionSignal ?? "").trim().toUpperCase();
  const recommendedShares = Number(order?.hedgeState?.recommendedSharesDeltaNeutral ?? 0);
  const hasRecommendation = Number.isFinite(recommendedShares) && recommendedShares !== 0;

  if (!actionSignal) {
    return {
      label: "Action signal",
      value: "n/a",
      kind: "signal",
      pillClass: "pill--ghost",
      note: ""
    };
  }

  if (actionSignal === "HEDGE_SHORT") {
    return {
      label: "Action signal",
      value: "HEDGE_SHORT",
      kind: "signal",
      pillClass: "pill--short",
      note: hasRecommendation ? `Short ${formatWholeNumber(Math.abs(recommendedShares))} sh` : ""
    };
  }

  if (actionSignal === "HEDGE_LONG") {
    return {
      label: "Action signal",
      value: "HEDGE_LONG",
      kind: "signal",
      pillClass: "pill--long",
      note: hasRecommendation ? `Buy ${formatWholeNumber(Math.abs(recommendedShares))} sh` : ""
    };
  }

  if (actionSignal === "RECHECK") {
    return {
      label: "Action signal",
      value: "RECHECK",
      kind: "signal",
      pillClass: "pill--warning",
      note: ""
    };
  }

  if (actionSignal === "EXIT_SIGNAL") {
    return {
      label: "Action signal",
      value: "EXIT_SIGNAL",
      kind: "signal",
      pillClass: "pill--purple",
      note: ""
    };
  }

  return {
    label: "Action signal",
    value: "NO_ACTION",
    kind: "signal",
    pillClass: "pill--ghost",
    note: ""
  };
}

const OPEN_ORDER_TABLE_COLUMNS = [
  { key: "holding", label: "Holding", sortable: true },
  { key: "initialCost", label: "Initial cost", sortable: true },
  { key: "entryMarkPrice", label: "Entry mark", sortable: true },
  { key: "currentMarkPrice", label: "Current mark", sortable: true },
  { key: "entryTheoPrice", label: "Entry theo", sortable: true },
  { key: "currentTheoPrice", label: "Current theo", sortable: true },
  { key: "dateIn", label: "Date in", sortable: true },
  { key: "expiration", label: "Expiration", sortable: true },
  { key: "asset", label: "Asset", sortable: true },
  { key: "strategyType", label: "Strategy type", sortable: true },
  { key: "actionSignal", label: "Action signal", sortable: true },
  { key: "tag", label: "Tag", sortable: true },
  { key: "maxProfit", label: "Max profit", sortable: true },
  { key: "maxLoss", label: "Max loss", sortable: true },
  { key: "unrealisedPnL", label: "Unrealised P&L", sortable: true },
  { key: "heatmapPnlPercent", label: "1x Sigma P&L", sortable: true },
  { key: "viewDetail", label: "View detail", sortable: false },
  { key: "orderTree", label: "Order tree", sortable: false },
  { key: "closeOrder", label: "Close order", sortable: false }
];

const OPEN_ORDER_TABLE_COLUMN_COUNT = OPEN_ORDER_TABLE_COLUMNS.length;

const CLOSED_ORDER_TABLE_COLUMNS = [
  { key: "holding", label: "Holding", sortable: true },
  { key: "dateIn", label: "Date in", sortable: true },
  { key: "closedAt", label: "Closed", sortable: true },
  { key: "asset", label: "Asset", sortable: true },
  { key: "strategyType", label: "Strategy type", sortable: true },
  { key: "tag", label: "Tag", sortable: true },
  { key: "entryValue", label: "Entry value", sortable: true },
  { key: "exitValue", label: "Exit value", sortable: true },
  { key: "realizedPnL", label: "Realized P&L", sortable: true },
  { key: "realizedPnLPercent", label: "Realized P&L %", sortable: true },
  { key: "viewDetail", label: "View detail", sortable: false },
  { key: "removeHistory", label: "Remove history", sortable: false }
];

const CLOSED_ORDER_TABLE_COLUMN_COUNT = CLOSED_ORDER_TABLE_COLUMNS.length;
const PAPER_TRADING_TABS = new Set(["open", "history"]);
const HISTORY_SCOPE_LABELS = {
  open: "Open exposure",
  closed: "Closed history",
  combined: "Combined portfolio"
};

function getCreatedTimePart(value) {
  const match = String(value ?? "").match(/(\d{2}:\d{2}:\d{2})/);
  return match?.[1] ?? "00:00:00";
}

function getTimestampValue(value) {
  if (!value) {
    return Number.NEGATIVE_INFINITY;
  }

  const normalizedValue =
    typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
      ? `${value.replace(" ", "T")}Z`
      : value;
  const date = new Date(normalizedValue);

  return Number.isNaN(date.getTime()) ? Number.NEGATIVE_INFINITY : date.getTime();
}

function getPaperTradingTabFromUrl() {
  if (typeof window === "undefined") {
    return "open";
  }

  const params = new URLSearchParams(window.location.search);
  const nextTab = String(params.get("tab") ?? "").trim().toLowerCase();
  return PAPER_TRADING_TABS.has(nextTab) ? nextTab : "open";
}

function updatePaperTradingTabQuery(tab) {
  if (typeof window === "undefined") {
    return;
  }

  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
}

function getOrderStrategySourceLabel(order) {
  return String(order?.strategySource ?? order?.source ?? "").trim() || "Unknown source";
}

function getOrderStrategyTypeLabel(order) {
  return String(order?.strategyType ?? "").trim() || "Custom";
}

function getOrderAssetFilterLabel(order) {
  return (
    String(order?.assetLabel ?? "").trim() ||
    String(order?.valuationContext?.underlyingSymbol ?? "").trim() ||
    String(order?.valuationContext?.proxySymbol ?? "").trim() ||
    "Unknown asset"
  );
}

function getOrderTagFilterLabel(order) {
  return String(getOrderTagLabel(order) ?? "").trim() || "Unknown tag";
}

function getDateInputStartMs(value) {
  if (!value) {
    return null;
  }

  const timestamp = new Date(`${value}T00:00:00.000Z`).getTime();
  return Number.isNaN(timestamp) ? null : timestamp;
}

function getDateInputEndMs(value) {
  if (!value) {
    return null;
  }

  const timestamp = new Date(`${value}T23:59:59.999Z`).getTime();
  return Number.isNaN(timestamp) ? null : timestamp;
}

function isTimestampWithinRange(value, startDate, endDate) {
  const timestamp = getTimestampValue(value);
  if (!Number.isFinite(timestamp)) {
    return false;
  }

  const startMs = getDateInputStartMs(startDate);
  const endMs = getDateInputEndMs(endDate);

  if (startMs != null && timestamp < startMs) {
    return false;
  }

  if (endMs != null && timestamp > endMs) {
    return false;
  }

  return true;
}

function getClosedOrderTimestamp(order) {
  if (order?.closedAt) {
    return order.closedAt;
  }

  if (order?.closedDate) {
    return `${order.closedDate}T23:59:59.999Z`;
  }

  return "";
}

function getBucketStartIso(value, granularity) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const hour = date.getUTCHours();

  if (granularity === "month") {
    return new Date(Date.UTC(year, month, 1, 0, 0, 0, 0)).toISOString();
  }

  if (granularity === "week") {
    const dayOfWeek = date.getUTCDay();
    const diffToMonday = (dayOfWeek + 6) % 7;
    return new Date(Date.UTC(year, month, day - diffToMonday, 0, 0, 0, 0)).toISOString();
  }

  if (granularity === "day") {
    return new Date(Date.UTC(year, month, day, 0, 0, 0, 0)).toISOString();
  }

  return new Date(Date.UTC(year, month, day, hour, 0, 0, 0)).toISOString();
}

function formatPortfolioBucketLabel(value, granularity) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  if (granularity === "month") {
    return new Intl.DateTimeFormat("en-GB", {
      month: "short",
      year: "numeric"
    }).format(date);
  }

  if (granularity === "week") {
    return `Week of ${new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short"
    }).format(date)}`;
  }

  if (granularity === "day") {
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short"
    }).format(date);
  }

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function buildAggregatedPortfolioHistory(orders, { granularity, startDate, endDate }) {
  const bucketMap = new Map();

  for (const order of orders ?? []) {
    const orderBucketMap = new Map();

    for (const candle of order?.history?.candles ?? []) {
      if (!isTimestampWithinRange(candle?.bucketStart, startDate, endDate)) {
        continue;
      }

      const bucketStart = getBucketStartIso(candle.bucketStart, granularity);
      if (!bucketStart) {
        continue;
      }

      orderBucketMap.set(bucketStart, {
        bucketStart,
        close: Number(candle.close ?? 0) || 0
      });
    }

    for (const orderBucket of orderBucketMap.values()) {
      const existingBucket = bucketMap.get(orderBucket.bucketStart) ?? {
        bucketStart: orderBucket.bucketStart,
        date: orderBucket.bucketStart,
        label: formatPortfolioBucketLabel(orderBucket.bucketStart, granularity),
        pnl: 0
      };

      existingBucket.pnl += orderBucket.close;
      bucketMap.set(orderBucket.bucketStart, existingBucket);
    }
  }

  return [...bucketMap.values()]
    .sort((left, right) => left.bucketStart.localeCompare(right.bucketStart))
    .map((bucket) => ({
      ...bucket,
      pnl: Number(bucket.pnl.toFixed(2))
    }));
}

function getPurchaseDateTimeSortValue(order) {
  const datePart = order.purchaseDate || order.createdAt?.slice(0, 10);
  if (!datePart) {
    return Number.NEGATIVE_INFINITY;
  }

  return getTimestampValue(`${datePart}T${getCreatedTimePart(order.createdAt)}Z`);
}

function getExpirationSortValue(order) {
  const expirationDate = getOrderExpirationDate(order);
  return expirationDate ? getTimestampValue(`${expirationDate}T00:00:00Z`) : Number.POSITIVE_INFINITY;
}

function getOpenOrderSortValue(order, key, heatmapBenchmarkByOrder = {}) {
  switch (key) {
    case "holding":
      return order.combinationLabel || "";
    case "initialCost":
      return Number(order.initialPurchaseValue ?? 0);
    case "entryMarkPrice":
      return Number(order.entryMarkPrice ?? 0);
    case "currentMarkPrice":
      return Number(order.currentMarkPrice ?? 0);
    case "entryTheoPrice":
      return Number(order.entryTheoPrice ?? 0);
    case "currentTheoPrice":
      return Number(order.currentTheoPrice ?? 0);
    case "dateIn":
      return getPurchaseDateTimeSortValue(order);
    case "expiration":
      return getExpirationSortValue(order);
    case "asset":
      return order.assetLabel || "";
    case "strategyType":
      return order.strategyType || "";
    case "actionSignal":
      return String(order.hedgeState?.actionSignal ?? "");
    case "tag":
      return getOrderTagLabel(order);
    case "maxProfit":
      return order.maxProfitUnbounded ? Number.POSITIVE_INFINITY : Number(order.maxProfit ?? Number.NEGATIVE_INFINITY);
    case "maxLoss":
      return Number(order.maxLoss ?? Number.POSITIVE_INFINITY);
    case "unrealisedPnL":
      return Number(order.profitLossValue ?? 0);
    case "heatmapPnlPercent":
      return Number(heatmapBenchmarkByOrder[String(order.id)]?.percentValue ?? Number.NEGATIVE_INFINITY);
    default:
      return "";
  }
}

function getClosedOrderSortValue(order, key) {
  switch (key) {
    case "holding":
      return order.combinationLabel || "";
    case "dateIn":
      return getPurchaseDateTimeSortValue(order);
    case "closedAt":
      return getTimestampValue(order.closedAt || order.closedDate || "");
    case "asset":
      return order.assetLabel || "";
    case "strategyType":
      return order.strategyType || "";
    case "tag":
      return getOrderTagLabel(order);
    case "entryValue":
      return Number(order.initialPurchaseValue ?? 0);
    case "exitValue":
      return Number(order.currentHoldingValue ?? 0);
    case "realizedPnL":
      return Number(order.profitLossValue ?? 0);
    case "realizedPnLPercent":
      return Number(order.profitLossPercent ?? 0);
    default:
      return "";
  }
}

function compareSortValues(left, right) {
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }

  return String(left ?? "").localeCompare(String(right ?? ""), undefined, {
    numeric: true,
    sensitivity: "base"
  });
}

function sortOrders(orders, sortConfig, getValue) {
  if (!sortConfig?.key) {
    return orders;
  }

  return [...orders].sort((left, right) => {
    const comparison = compareSortValues(
      getValue(left, sortConfig.key),
      getValue(right, sortConfig.key)
    );

    return sortConfig.direction === "desc" ? -comparison : comparison;
  });
}

function getNextSortConfig(current, key) {
  if (current.key === key) {
    return {
      key,
      direction: current.direction === "asc" ? "desc" : "asc"
    };
  }

  return {
    key,
    direction: "asc"
  };
}

function getSortIndicator(sortConfig, key) {
  if (sortConfig?.key !== key) {
    return "↕";
  }

  return sortConfig.direction === "desc" ? "↓" : "↑";
}

function SortableTableHeader({ column, sortConfig, onToggle }) {
  if (!column.sortable) {
    return column.label;
  }

  const isActive = sortConfig?.key === column.key;

  return (
    <button
      type="button"
      className={`paper-open-table__sort ${isActive ? "paper-open-table__sort--active" : ""}`}
      onClick={() => onToggle(column.key)}
    >
      <span>{column.label}</span>
      <span className="paper-open-table__sort-indicator" aria-hidden="true">
        {getSortIndicator(sortConfig, column.key)}
      </span>
    </button>
  );
}

function renderOpenOrderMetricCell(item) {
  return (
    <div className="paper-open-table__metric">
      {item.kind === "tag" ? (
        <span className={`bias-pill bias-pill--${item.tone ?? "neutral"}`}>{item.value}</span>
      ) : item.kind === "signal" ? (
        <span className={`pill ${item.pillClass ?? "pill--ghost"}`}>{item.value}</span>
      ) : (
        <strong className={item.tone ?? ""}>{item.value}</strong>
      )}
      {item.note ? <small className={`paper-order-summary-note ${item.noteTone ?? ""}`}>{item.note}</small> : null}
    </div>
  );
}

function buildActiveLegRow(order, leg) {
  const proxySymbol = order.valuationContext?.proxySymbol || order.assetLabel || "Asset";
  const currentProxySpot = Number(order.valuationContext?.currentProxySpot ?? 0);
  const currentUnderlyingSpot = Number(order.valuationContext?.currentUnderlyingSpot ?? currentProxySpot);
  const targetUnderlyingValue = Number(order.valuationContext?.targetUnderlyingValue ?? 0);
  const profitLossValue = Number(leg.profitLossValue ?? NaN);
  const profitLossPercent = Number(leg.profitLossPercent ?? NaN);
  const profitLossTone =
    Number.isNaN(profitLossValue) || profitLossValue === 0 ? "" : profitLossValue > 0 ? "positive" : "negative";

  if (leg.kind === "binary") {
    return {
      id: leg.id,
      contractLabel: order.polymarketQuestion || leg.label || "Polymarket",
      contractHref: getLegUrl(order, leg),
      type: "Polymarket",
      side: leg.action === "SHORT" ? "Short" : "Long",
      sideTone: leg.action === "SHORT" ? "short" : "long",
      asset: order.assetLabel || proxySymbol,
      expiration: order.polymarketResolutionDate || order.strategyCloseDate || "n/a",
      reference: targetUnderlyingValue > 0 ? formatCurrency(targetUnderlyingValue) : "n/a",
      underlyingNow: formatCurrency(currentUnderlyingSpot || currentProxySpot),
      quantity: String(leg.quantity ?? "n/a"),
      entryPrice: formatCurrency(leg.entryPrice, 4),
      currentMark: formatCurrency(leg.currentPrice, 4),
      bid: "n/a",
      ask: "n/a",
      bidSize: "n/a",
      askSize: "n/a",
      volume: "n/a",
      openInterest: "n/a",
      currentValue: formatCurrency(leg.currentExposure),
      profitLossPercent: formatSignedPercentValue(profitLossPercent),
      profitLossValue: formatCurrency(profitLossValue),
      profitLossTone
    };
  }

  const strike = Number(leg.strike ?? 0);

  return {
    id: leg.id,
    contractLabel: leg.contractSymbol || leg.label || "n/a",
    contractHref: "",
    type: leg.kind === "binary" ? "Polymarket" : leg.kind === "stock" ? "Stock" : "Option",
    side: leg.action === "SHORT" ? "Short" : "Long",
    sideTone: leg.action === "SHORT" ? "short" : "long",
    asset: leg.rootSymbol || order.assetLabel || proxySymbol,
    expiration: leg.expiry || order.strategyCloseDate || "n/a",
    reference: Number.isFinite(strike) && strike > 0 ? `${strike.toFixed(1)}${leg.optionType === "put" ? "P" : "C"}` : "n/a",
    underlyingNow: formatCurrency(currentProxySpot),
    quantity: String(leg.quantity ?? "n/a"),
    entryPrice: formatCurrency(leg.entryPrice),
    currentMark: formatCurrency(leg.currentPrice),
    bid: formatCurrency(leg.bid),
    ask: formatCurrency(leg.ask),
    bidSize: formatWholeNumber(leg.bidSize),
    askSize: formatWholeNumber(leg.askSize),
    volume: formatWholeNumber(leg.volume),
    openInterest: formatWholeNumber(leg.openInterest),
    currentValue: formatCurrency(leg.currentExposure),
    profitLossPercent: formatSignedPercentValue(profitLossPercent),
    profitLossValue: formatCurrency(profitLossValue),
    profitLossTone
  };
}

function ActiveContractsTree({ order, compact = false }) {
  if (!(order.legs ?? []).length) {
    return null;
  }

  const rows = order.legs.map((leg) => buildActiveLegRow(order, leg));

  return (
    <section className={`paper-contract-tree ${compact ? "paper-contract-tree--inline" : ""}`}>
      <div className="paper-contract-tree__table-wrap">
        <table className="paper-contract-tree__table">
          <thead>
            <tr>
              <th scope="col">Contract / market</th>
              <th scope="col">Type</th>
              <th scope="col">Side</th>
              <th scope="col">Asset</th>
              <th scope="col">Expiration</th>
              <th scope="col">Strike / target</th>
              <th scope="col">Underlying now</th>
              <th scope="col">Quantity</th>
              <th scope="col">Entry price</th>
              <th scope="col">Current mark</th>
              <th scope="col">Bid</th>
              <th scope="col">Ask</th>
              <th scope="col">Bid size</th>
              <th scope="col">Ask size</th>
              <th scope="col">Vol</th>
              <th scope="col">OI</th>
              <th scope="col">Current value</th>
              <th scope="col">P/L%</th>
              <th scope="col">P/L</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="paper-contract-tree__name-cell">
                  {row.contractHref ? (
                    <a href={row.contractHref} target="_blank" rel="noreferrer">
                      {row.contractLabel}
                    </a>
                  ) : (
                    <span>{row.contractLabel}</span>
                  )}
                </td>
                <td>
                  <span className={`pill ${row.type === "Polymarket" ? "pill--ghost" : "pill--live"}`}>
                    {row.type}
                  </span>
                </td>
                <td>
                  <span className={`pill ${row.sideTone === "short" ? "pill--short" : "pill--long"}`}>
                    {row.side}
                  </span>
                </td>
                <td>{row.asset}</td>
                <td>{row.expiration}</td>
                <td>{row.reference}</td>
                <td>{row.underlyingNow}</td>
                <td>{row.quantity}</td>
                <td>{row.entryPrice}</td>
                <td>{row.currentMark}</td>
                <td>{row.bid}</td>
                <td>{row.ask}</td>
                <td>{row.bidSize}</td>
                <td>{row.askSize}</td>
                <td>{row.volume}</td>
                <td>{row.openInterest}</td>
                <td>{row.currentValue}</td>
                <td className={row.profitLossTone}>{row.profitLossPercent}</td>
                <td className={row.profitLossTone}>{row.profitLossValue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function OpenOrderDetails({
  order,
  draft,
  isDirty,
  orderBusy,
  lastUpdated,
  onResetDraft,
  onSave,
  onDelete,
  onAddHedge,
  onCloseLeg,
  onUpdateDraft,
  onSaveCalculatorSnapshot,
  theme
}) {
  const hedgeState = order?.hedgeState ?? null;
  const actionSignal = String(hedgeState?.actionSignal ?? "").trim().toUpperCase();
  const actionPillClass =
    actionSignal === "HEDGE_SHORT"
      ? "pill--short"
      : actionSignal === "HEDGE_LONG"
        ? "pill--long"
        : actionSignal === "RECHECK"
          ? "pill--warning"
          : actionSignal === "EXIT_SIGNAL"
            ? "pill--purple"
            : "pill--ghost";
  const netDeltaShares = Number(hedgeState?.netDeltaShares ?? NaN);
  const deltaThresholdShares = Number(hedgeState?.deltaThresholdShares ?? NaN);
  const priceMovePct = Number(hedgeState?.priceMovePct ?? NaN);
  const priceMoveThresholdPct = Number(hedgeState?.priceMoveThresholdPct ?? NaN);
  const recommendedShares = Number(hedgeState?.recommendedSharesDeltaNeutral ?? 0);
  const recommendationLabel =
    Number.isFinite(recommendedShares) && recommendedShares !== 0
      ? `${recommendedShares > 0 ? "Buy" : "Short"} ${formatWholeNumber(Math.abs(recommendedShares))} shares`
      : "—";
  const canAddHedge =
    typeof onAddHedge === "function" &&
    (actionSignal === "HEDGE_SHORT" || actionSignal === "HEDGE_LONG") &&
    Number.isFinite(recommendedShares) &&
    Math.round(recommendedShares) !== 0;

  return (
    <div className="paper-order-card__body paper-open-table__expanded-body">
      {hedgeState ? (
        <section className="paper-order-metrics">
          <article className="paper-order-metric">
            <span>Action signal</span>
            <strong>
              <span className={`pill ${actionPillClass}`}>{actionSignal || "n/a"}</span>
            </strong>
            <small>{recommendationLabel}</small>
          </article>
          <article className="paper-order-metric">
            <span>Net delta</span>
            <strong>
              {Number.isFinite(netDeltaShares)
                ? `${netDeltaShares >= 0 ? "+" : ""}${netDeltaShares.toFixed(2)} shares`
                : "n/a"}
            </strong>
            <small>
              Threshold{" "}
              {Number.isFinite(deltaThresholdShares) ? `${deltaThresholdShares.toFixed(0)} shares` : "n/a"}
            </small>
          </article>
          <article className="paper-order-metric">
            <span>Price move</span>
            <strong>{Number.isFinite(priceMovePct) ? formatPercent(priceMovePct * 100) : "n/a"}</strong>
            <small>
              Threshold{" "}
              {Number.isFinite(priceMoveThresholdPct) ? formatPercent(priceMoveThresholdPct * 100) : "n/a"}
            </small>
          </article>
          <article className="paper-order-metric">
            <span>Contracts</span>
            <strong>{formatWholeNumber(order?.hedgeState?.optionContracts ?? null)}</strong>
            <small>
              DTE{" "}
              {Number.isFinite(Number(order?.hedgeState?.minDaysToExpiry))
                ? formatWholeNumber(order.hedgeState.minDaysToExpiry)
                : "n/a"}
            </small>
          </article>
        </section>
      ) : null}
      {hedgeState && canAddHedge ? (
        <div className="paper-order-editbar paper-order-editbar--hedge">
          <div className="paper-order-editbar__copy">
            <span className="brand__eyebrow">Hedge action</span>
            <p>{recommendationLabel} to bring delta back inside the configured threshold.</p>
          </div>
          <div className="paper-order-editbar__actions">
            <button
              type="button"
              className="chart-toggle chart-toggle--active"
              onClick={() => onAddHedge(Math.round(recommendedShares))}
              disabled={orderBusy}
            >
              {orderBusy ? "Working..." : "Add hedge order"}
            </button>
          </div>
        </div>
      ) : null}
      <PaperTradeHistoryChart history={order.history} theme={theme} />
      <PaperTradeScenarioPanel
        order={order}
        lastUpdated={lastUpdated}
        onSaveCalculatorSnapshot={onSaveCalculatorSnapshot}
        theme={theme}
      />
      <OptionMicrostructurePanel title="Execution Review" orderId={order.id} anchorLabel="Since entry" />

      <div className="paper-order-editbar">
        <label>
          <span>Purchase date</span>
          <input
            type="date"
            value={draft.purchaseDate}
            onChange={(event) =>
              onUpdateDraft(order.id, (current) => ({
                ...current,
                purchaseDate: event.target.value
              }))
            }
          />
        </label>

        <div className="paper-order-editbar__actions">
          <button type="button" className="chart-toggle" onClick={onResetDraft} disabled={!isDirty || orderBusy}>
            Reset
          </button>
          <button
            type="button"
            className={`chart-toggle ${isDirty ? "chart-toggle--active" : ""}`}
            onClick={onSave}
            disabled={!isDirty || orderBusy}
          >
            {orderBusy ? "Saving..." : "Save changes"}
          </button>
          <button type="button" className="chart-toggle" onClick={onDelete} disabled={orderBusy}>
            Remove
          </button>
        </div>
      </div>

      <div className="paper-legs-table">
        <div className="paper-legs-table__head">
          <span>Sub item</span>
          <span>Type</span>
          <span>Purchase price</span>
          <span>Qty</span>
          <span>Current mark</span>
          <span>Current value</span>
          <span>P&amp;L</span>
          <span>Close price</span>
          <span>Action</span>
        </div>
        {order.legs.map((leg) => {
          const legDraft = draft.legs?.[String(leg.id)] ?? {
            entryPrice: String(leg.entryPrice ?? ""),
            quantity: String(leg.quantity ?? ""),
            closedPrice:
              String(order?.status ?? "").toLowerCase() === "closed" ||
              String(leg?.status ?? "").toLowerCase() === "closed" ||
              leg?.closedAt ||
              leg?.closedDate ||
              leg?.closedPrice != null
                ? String(leg.closedPrice ?? leg.currentPrice ?? "")
                : ""
          };
          const legUrl = getLegUrl(order, leg);
          const polymarketReferenceLine = getPolymarketReferenceLine(order, leg);
          const legStatus = String(leg.status ?? "open").trim().toLowerCase();
          const legClosed = legStatus === "closed";
          const closePriceDigits = leg.kind === "binary" ? 4 : 2;
          const suggestedClosePriceNumber = Number(leg.currentPrice ?? NaN);
          const suggestedClosePrice = Number.isFinite(suggestedClosePriceNumber)
            ? String(Number(suggestedClosePriceNumber.toFixed(closePriceDigits)))
            : "";

          return (
            <div key={leg.id} className="paper-legs-table__row">
              <span className="paper-legs-table__label">
                <strong>{getLegTitle(order, leg)}</strong>
                <small>{renderLegDescriptor(leg)}</small>
                {legClosed ? (
                  <small>Closed {formatDateTimeLabel(leg.closedAt, { includeSeconds: true })}</small>
                ) : null}
                {buildPaperLegLiquidityMeta(leg) ? <small>{buildPaperLegLiquidityMeta(leg)}</small> : null}
                {legUrl ? (
                  <a href={legUrl} target="_blank" rel="noreferrer">
                    {legUrl}
                  </a>
                ) : null}
                {polymarketReferenceLine ? <small>{polymarketReferenceLine}</small> : null}
              </span>
              <span>{leg.kind === "binary" ? "Polymarket" : leg.kind === "stock" ? "Shares" : "Option"}</span>
              <span>
                <input
                  type="number"
                  min="0"
                  max={leg.kind === "binary" ? "1" : undefined}
                  step="0.01"
                  value={legDraft.entryPrice}
                  onChange={(event) =>
                    onUpdateDraft(order.id, (current) => ({
                      ...current,
                      legs: {
                        ...current.legs,
                        [String(leg.id)]: {
                          ...(current.legs?.[String(leg.id)] ?? {}),
                          entryPrice: event.target.value
                        }
                      }
                    }))
                  }
                />
              </span>
              <span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={legDraft.quantity}
                  onChange={(event) =>
                    onUpdateDraft(order.id, (current) => ({
                      ...current,
                      legs: {
                        ...current.legs,
                        [String(leg.id)]: {
                          ...(current.legs?.[String(leg.id)] ?? {}),
                          quantity: event.target.value
                        }
                      }
                    }))
                  }
                />
              </span>
              <span>{formatCurrency(leg.currentPrice, leg.kind === "binary" ? 4 : 2)}</span>
              <span>{formatCurrency(leg.currentExposure)}</span>
              <span className={Number(leg.profitLossValue) >= 0 ? "positive" : "negative"}>
                {formatCurrency(leg.profitLossValue)}
              </span>
              <span>
                <input
                  type="number"
                  min="0"
                  max={leg.kind === "binary" ? "1" : undefined}
                  step={leg.kind === "binary" ? "0.0001" : "0.01"}
                  value={legDraft.closedPrice ?? ""}
                  placeholder={suggestedClosePrice}
                  onFocus={() => {
                    if (orderBusy || String(legDraft.closedPrice ?? "").trim()) {
                      return;
                    }

                    if (!suggestedClosePrice) {
                      return;
                    }

                    onUpdateDraft(order.id, (current) => ({
                      ...current,
                      legs: {
                        ...current.legs,
                        [String(leg.id)]: {
                          ...(current.legs?.[String(leg.id)] ?? {}),
                          closedPrice: suggestedClosePrice
                        }
                      }
                    }));
                  }}
                  onChange={(event) =>
                    onUpdateDraft(order.id, (current) => ({
                      ...current,
                      legs: {
                        ...current.legs,
                        [String(leg.id)]: {
                          ...(current.legs?.[String(leg.id)] ?? {}),
                          closedPrice: event.target.value
                        }
                      }
                    }))
                  }
                  disabled={orderBusy}
                />
              </span>
              <span>
                <button
                  type="button"
                  className="chart-toggle"
                  onClick={() => onCloseLeg?.(order, leg, legDraft.closedPrice)}
                  disabled={orderBusy || typeof onCloseLeg !== "function"}
                >
                  {legClosed ? "Closed | Revive" : "Close leg"}
                </button>
              </span>
            </div>
          );
        })}
      </div>

      <div className="paper-order-footer">
        <span>
          Live context: {order.valuationContext.proxySymbol || "Proxy"} {formatCurrency(order.valuationContext.currentProxySpot)}
        </span>
        <span>YES mark {formatPercent((order.valuationContext.currentYesPrice ?? 0) * 100)}</span>
        <span>Target {formatCurrency(order.valuationContext.targetUnderlyingValue)}</span>
      </div>
    </div>
  );
}

function OpenOrderTableRows({
  order,
  heatmapBenchmark,
  draft,
  isDirty,
  feedback,
  orderBusy,
  isExpanded,
  isTreeExpanded,
  lastUpdated,
  onToggle,
  onToggleTree,
  onResetDraft,
  onSave,
  onClose,
  onDelete,
  onAddHedge,
  onCloseLeg,
  onUpdateDraft,
  onSaveCalculatorSnapshot,
  theme
}) {
  const expirationDate = getOrderExpirationDate(order);
  const expirationCountdown = getExpirationCountdown(order);
  const holdingLiquidityMeta = buildPaperOrderLiquidityMeta(order);
  const summaryItems = [
    { label: "Initial cost", value: formatCurrency(order.initialPurchaseValue) },
    { label: "Entry mark", value: formatCurrency(order.entryMarkPrice) },
    { label: "Current mark", value: formatCurrency(order.currentMarkPrice) },
    { label: "Entry theo", value: formatCurrency(order.entryTheoPrice) },
    { label: "Current theo", value: formatCurrency(order.currentTheoPrice) },
    buildPurchaseDateSummaryItem(order),
    {
      label: "Expiration",
      value: formatDateLabel(expirationDate),
      note: expirationCountdown?.label ?? "",
      noteTone: expirationCountdown?.tone ?? ""
    },
    { label: "Asset", value: order.assetLabel || "n/a" },
    { label: "Strategy type", value: order.strategyType || "Custom" },
    buildActionSignalSummaryItem(order),
    { label: "Tag", value: getOrderTagLabel(order), kind: "tag", tone: order.marketBiasTone ?? "neutral" },
    { label: "Max profit", value: formatBoundedCurrency(order.maxProfit, order.maxProfitUnbounded) },
    { label: "Max loss", value: formatBoundedCurrency(order.maxLoss, order.maxLossUnbounded) },
    {
      label: "Unrealised P&L",
      value: formatCurrency(order.profitLossValue),
      tone: Number(order.profitLossValue) >= 0 ? "positive" : "negative"
    },
    {
      label: "1x heat map %",
      value: formatPercent(heatmapBenchmark?.percentValue),
      tone:
        Number(heatmapBenchmark?.percentValue) > 0
          ? "positive"
          : Number(heatmapBenchmark?.percentValue) < 0
            ? "negative"
            : ""
    }
  ];

  return (
    <Fragment>
      <tr
        className={[
          "paper-open-table__row",
          isExpanded ? "paper-open-table__row--detail-open" : "",
          isTreeExpanded ? "paper-open-table__row--tree-open" : ""
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <td className="paper-open-table__cell paper-open-table__cell--holding">
          <div className="paper-open-table__holding">
            <strong>{order.combinationLabel}</strong>
            <small>Purchased {formatPurchaseDateTimeLabel(order)}</small>
            {holdingLiquidityMeta ? (
              <small className="paper-open-table__holding-meta">{holdingLiquidityMeta}</small>
            ) : null}
          </div>
        </td>
        {summaryItems.map((item) => (
          <td key={item.label} className="paper-open-table__cell">
            {renderOpenOrderMetricCell(item)}
          </td>
        ))}
        <td className="paper-open-table__cell paper-open-table__cell--action">
          <button
            type="button"
            className={`chart-toggle ${isExpanded ? "chart-toggle--active" : ""}`}
            onClick={onToggle}
            disabled={orderBusy}
          >
            {isExpanded ? "Hide details" : "View details"}
          </button>
        </td>
        <td className="paper-open-table__cell paper-open-table__cell--action">
          <button
            type="button"
            className={`chart-toggle ${isTreeExpanded ? "chart-toggle--active" : ""}`}
            onClick={onToggleTree}
            disabled={orderBusy}
          >
            {isTreeExpanded ? "Collapse order tree" : "Expand order tree"}
          </button>
        </td>
        <td className="paper-open-table__cell paper-open-table__cell--action">
          <button
            type="button"
            className="chart-toggle paper-order-card__close-button"
            onClick={onClose}
            disabled={orderBusy}
          >
            {orderBusy ? "Working..." : "Close order"}
          </button>
        </td>
      </tr>

      {isTreeExpanded ? (
        <tr
          className={`paper-open-table__branch-row ${isExpanded ? "paper-open-table__branch-row--detail-open" : ""}`}
        >
          <td colSpan={OPEN_ORDER_TABLE_COLUMN_COUNT}>
            <ActiveContractsTree order={order} compact />
          </td>
        </tr>
      ) : null}

      {isExpanded ? (
        <tr className="paper-open-table__detail-row">
          <td colSpan={OPEN_ORDER_TABLE_COLUMN_COUNT}>
            <div className="paper-open-table__detail">
              {feedback ? (
                <div className={`refresh-feedback refresh-feedback--${feedback.tone}`}>
                  <span>{feedback.message}</span>
                </div>
              ) : null}
              <OpenOrderDetails
                order={order}
                draft={draft}
                isDirty={isDirty}
                orderBusy={orderBusy}
                lastUpdated={lastUpdated}
                onResetDraft={onResetDraft}
                onSave={onSave}
                onDelete={onDelete}
                onAddHedge={onAddHedge}
                onCloseLeg={onCloseLeg}
                onUpdateDraft={onUpdateDraft}
                onSaveCalculatorSnapshot={onSaveCalculatorSnapshot}
                theme={theme}
              />
            </div>
          </td>
        </tr>
      ) : feedback ? (
        <tr className="paper-open-table__feedback-row">
          <td colSpan={OPEN_ORDER_TABLE_COLUMN_COUNT}>
            <div className={`refresh-feedback refresh-feedback--${feedback.tone}`}>
              <span>{feedback.message}</span>
            </div>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

function ClosedOrderDetails({
  order,
  draft,
  isDirty,
  orderBusy,
  lastUpdated,
  onResetDraft,
  onSave,
  onDelete,
  onUpdateDraft,
  onSaveCalculatorSnapshot,
  theme
}) {
  return (
    <div className="paper-order-card__body paper-open-table__expanded-body">
      <PaperTradeHistoryChart history={order.history} theme={theme} />
      <PaperTradeScenarioPanel
        order={order}
        lastUpdated={lastUpdated}
        onSaveCalculatorSnapshot={onSaveCalculatorSnapshot}
        theme={theme}
      />
      <OptionMicrostructurePanel title="Execution Review" orderId={order.id} anchorLabel="Since entry" />

      <div className="paper-order-editbar">
        <div className="paper-order-editbar__copy">
          <span className="brand__eyebrow">Closed contract values</span>
          <p>Edit the recorded entry and exit prices to correct the realized fill marks.</p>
        </div>

        <div className="paper-order-editbar__actions">
          <button type="button" className="chart-toggle" onClick={onResetDraft} disabled={!isDirty || orderBusy}>
            Reset
          </button>
          <button
            type="button"
            className={`chart-toggle ${isDirty ? "chart-toggle--active" : ""}`}
            onClick={onSave}
            disabled={!isDirty || orderBusy}
          >
            {orderBusy ? "Saving..." : "Save changes"}
          </button>
        </div>
      </div>

      <div className="paper-legs-table paper-legs-table--history">
        <div className="paper-legs-table__head">
          <span>Sub item</span>
          <span>Type</span>
          <span>Entry price</span>
          <span>Exit price</span>
          <span>Qty</span>
          <span>Realized P&amp;L</span>
        </div>
        {order.legs.map((leg) => {
          const legDraft = draft.legs?.[String(leg.id)] ?? {
            entryPrice: String(leg.entryPrice ?? ""),
            quantity: String(leg.quantity ?? ""),
            closedPrice:
              leg.closedPrice != null
                ? String(leg.closedPrice)
                : String(leg.currentPrice ?? "")
          };

          return (
            <div key={leg.id} className="paper-legs-table__row paper-legs-table__row--history">
              <span className="paper-legs-table__label">
                <strong>{getLegTitle(order, leg)}</strong>
                <small>{renderLegDescriptor(leg)}</small>
                {buildPaperLegLiquidityMeta(leg) ? <small>{buildPaperLegLiquidityMeta(leg)}</small> : null}
                {getLegUrl(order, leg) ? (
                  <a href={getLegUrl(order, leg)} target="_blank" rel="noreferrer">
                    {getLegUrl(order, leg)}
                  </a>
                ) : null}
              </span>
              <span>{leg.kind === "binary" ? "Polymarket" : leg.kind === "stock" ? "Shares" : "Option"}</span>
              <span>
                <input
                  type="number"
                  min="0"
                  max={leg.kind === "binary" ? "1" : undefined}
                  step={leg.kind === "binary" ? "0.0001" : "0.01"}
                  value={legDraft.entryPrice}
                  onChange={(event) =>
                    onUpdateDraft(order.id, (current) => ({
                      ...current,
                      legs: {
                        ...current.legs,
                        [String(leg.id)]: {
                          ...(current.legs?.[String(leg.id)] ?? {}),
                          entryPrice: event.target.value
                        }
                      }
                    }))
                  }
                />
              </span>
              <span>
                <input
                  type="number"
                  min="0"
                  max={leg.kind === "binary" ? "1" : undefined}
                  step={leg.kind === "binary" ? "0.0001" : "0.01"}
                  value={legDraft.closedPrice}
                  onChange={(event) =>
                    onUpdateDraft(order.id, (current) => ({
                      ...current,
                      legs: {
                        ...current.legs,
                        [String(leg.id)]: {
                          ...(current.legs?.[String(leg.id)] ?? {}),
                          closedPrice: event.target.value
                        }
                      }
                    }))
                  }
                />
              </span>
              <span>{leg.quantity}</span>
              <span className={Number(leg.profitLossValue) >= 0 ? "positive" : "negative"}>
                {formatCurrency(leg.profitLossValue)}
              </span>
            </div>
          );
        })}
      </div>

      <div className="paper-order-footer">
        <span>Bought date {formatDateLabel(order.purchaseDate)}</span>
        <span>Bought time {formatDateTimeLabel(order.createdAt, { includeSeconds: true })}</span>
        <span>Close time {formatDateTimeLabel(order.closedAt, { includeSeconds: true })}</span>
        <span>Proxy {order.valuationContext.proxySymbol || "Proxy"}</span>
        <span>Target {formatCurrency(order.valuationContext.targetUnderlyingValue)}</span>
      </div>
    </div>
  );
}

function ClosedOrderTableRows({
  order,
  draft,
  isDirty,
  orderBusy,
  isExpanded,
  lastUpdated,
  onToggle,
  onResetDraft,
  onSave,
  onDelete,
  onUpdateDraft,
  onSaveCalculatorSnapshot,
  feedback,
  theme
}) {
  const summaryItems = [
    buildPurchaseDateSummaryItem(order),
    { label: "Closed", value: formatDateTimeLabel(order.closedAt, { includeSeconds: true }) },
    { label: "Asset", value: order.assetLabel || "n/a" },
    { label: "Strategy type", value: order.strategyType || "Custom" },
    { label: "Tag", value: getOrderTagLabel(order), kind: "tag", tone: order.marketBiasTone ?? "neutral" },
    { label: "Entry value", value: formatCurrency(order.initialPurchaseValue) },
    { label: "Exit value", value: formatCurrency(order.currentHoldingValue) },
    {
      label: "Realized P&L",
      value: formatCurrency(order.profitLossValue),
      tone: Number(order.profitLossValue) >= 0 ? "positive" : "negative"
    },
    {
      label: "Realized P&L %",
      value: formatPercent(order.profitLossPercent),
      tone: Number(order.profitLossValue) >= 0 ? "positive" : "negative"
    }
  ];

  return (
    <Fragment>
      <tr className={`paper-open-table__row ${isExpanded ? "paper-open-table__row--expanded" : ""}`}>
        <td className="paper-open-table__cell paper-open-table__cell--holding">
          <div className="paper-open-table__holding">
            <strong>{order.combinationLabel}</strong>
            <small>
              Bought {formatPurchaseDateTimeLabel(order)} · Closed {formatDateTimeLabel(order.closedAt, { includeSeconds: true })}
            </small>
          </div>
        </td>
        {summaryItems.map((item) => (
          <td key={item.label} className="paper-open-table__cell">
            {renderOpenOrderMetricCell(item)}
          </td>
        ))}
        <td className="paper-open-table__cell paper-open-table__cell--action">
          <button
            type="button"
            className={`chart-toggle ${isExpanded ? "chart-toggle--active" : ""}`}
            onClick={onToggle}
            disabled={orderBusy}
          >
            {isExpanded ? "Hide details" : "View details"}
          </button>
        </td>
        <td className="paper-open-table__cell paper-open-table__cell--action">
          <button
            type="button"
            className="chart-toggle paper-order-card__close-button"
            onClick={onDelete}
            disabled={orderBusy}
          >
            Remove history
          </button>
        </td>
      </tr>

      {isExpanded ? (
        <tr className="paper-open-table__detail-row">
          <td colSpan={CLOSED_ORDER_TABLE_COLUMN_COUNT}>
            <div className="paper-open-table__detail">
              {feedback ? (
                <div className={`refresh-feedback refresh-feedback--${feedback.tone}`}>
                  <span>{feedback.message}</span>
                </div>
              ) : null}
              <ClosedOrderDetails
                order={order}
                draft={draft}
                isDirty={isDirty}
                orderBusy={orderBusy}
                lastUpdated={lastUpdated}
                onResetDraft={onResetDraft}
                onSave={onSave}
                onDelete={onDelete}
                onUpdateDraft={onUpdateDraft}
                onSaveCalculatorSnapshot={onSaveCalculatorSnapshot}
                theme={theme}
              />
            </div>
          </td>
        </tr>
      ) : feedback ? (
        <tr className="paper-open-table__feedback-row">
          <td colSpan={CLOSED_ORDER_TABLE_COLUMN_COUNT}>
            <div className={`refresh-feedback refresh-feedback--${feedback.tone}`}>
              <span>{feedback.message}</span>
            </div>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

export default function PaperTradingWorkspace({
  paperPortfolio,
  lastUpdated,
  onUpdatePaperOrder,
  onClosePaperOrder,
  onClosePaperOrderLeg = null,
  onRevivePaperOrderLeg = null,
  onAddPaperHedge = null,
  onDeletePaperOrder,
  onSaveCalculatorSnapshot,
  theme = "dark"
}) {
  const openOrders = paperPortfolio?.openOrders ?? paperPortfolio?.orders ?? [];
  const closedOrders = paperPortfolio?.closedOrders ?? [];
  const allOrders = [...openOrders, ...closedOrders];
  const summary = paperPortfolio?.summary ?? {};
  const [drafts, setDrafts] = useState(() => buildDrafts(allOrders));
  const [busyOrderId, setBusyOrderId] = useState(null);
  const [feedbackByOrder, setFeedbackByOrder] = useState({});
  const [expandedOrderKey, setExpandedOrderKey] = useState(null);
  const [expandedTreeOrderIds, setExpandedTreeOrderIds] = useState([]);
  const [openSortConfig, setOpenSortConfig] = useState({ key: null, direction: "asc" });
  const [closedSortConfig, setClosedSortConfig] = useState({ key: null, direction: "asc" });
  const [activeTab, setActiveTab] = useState(() => getPaperTradingTabFromUrl());
  const [historyScope, setHistoryScope] = useState("combined");
  const [historyGranularity, setHistoryGranularity] = useState("day");
  const [historyStartDate, setHistoryStartDate] = useState("");
  const [historyEndDate, setHistoryEndDate] = useState("");
  const [historyStrategySource, setHistoryStrategySource] = useState("all");
  const [historyStrategyType, setHistoryStrategyType] = useState("all");
  // Portfolio risk of the open orders (quant engine item 3): delta-equivalent exposure and covariance.
  const [portfolioRisk, setPortfolioRisk] = useState({ data: null, error: "", loading: false });
  const openOrderKey = openOrders.map((o) => `${o.id}:${o.updatedAt ?? ""}`).join(",");
  useEffect(() => {
    let live = true;
    setPortfolioRisk((p) => ({ ...p, loading: true }));
    fetch("/api/builder/portfolio-risk", { credentials: "same-origin" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
        return body;
      })
      .then((data) => live && setPortfolioRisk({ data, error: "", loading: false }))
      .catch((e) => live && setPortfolioRisk((p) => ({ ...p, error: e.message, loading: false })));
    return () => {
      live = false;
    };
  }, [openOrderKey]);
  const [historyAsset, setHistoryAsset] = useState("all");
  const [historyTag, setHistoryTag] = useState("all");
  const openOrderHeatmapBenchmarks = useMemo(
    () =>
      Object.fromEntries(
        openOrders.map((order) => [String(order.id), buildPaperTradeHeatmapBenchmark(order, lastUpdated)])
      ),
    [openOrders, lastUpdated]
  );
  const historyFilterOptions = useMemo(
    () => ({
      strategySources: [...new Set(allOrders.map(getOrderStrategySourceLabel))].sort((left, right) =>
        left.localeCompare(right, undefined, { sensitivity: "base" })
      ),
      strategyTypes: [...new Set(allOrders.map(getOrderStrategyTypeLabel))].sort((left, right) =>
        left.localeCompare(right, undefined, { sensitivity: "base" })
      ),
      assets: [...new Set(allOrders.map(getOrderAssetFilterLabel))].sort((left, right) =>
        left.localeCompare(right, undefined, { sensitivity: "base" })
      ),
      tags: [...new Set(allOrders.map(getOrderTagFilterLabel))].sort((left, right) =>
        left.localeCompare(right, undefined, { sensitivity: "base" })
      )
    }),
    [allOrders]
  );
  const filteredHistoryOrders = useMemo(
    () =>
      allOrders.filter((order) => {
        if (historyStrategySource !== "all" && getOrderStrategySourceLabel(order) !== historyStrategySource) {
          return false;
        }

        if (historyStrategyType !== "all" && getOrderStrategyTypeLabel(order) !== historyStrategyType) {
          return false;
        }

        if (historyAsset !== "all" && getOrderAssetFilterLabel(order) !== historyAsset) {
          return false;
        }

        if (historyTag !== "all" && getOrderTagFilterLabel(order) !== historyTag) {
          return false;
        }

        return true;
      }),
    [allOrders, historyAsset, historyStrategySource, historyStrategyType, historyTag]
  );
  const scopedHistoryOrders = useMemo(() => {
    if (historyScope === "open") {
      return filteredHistoryOrders.filter((order) => String(order?.status ?? "").toLowerCase() !== "closed");
    }

    if (historyScope === "closed") {
      return filteredHistoryOrders.filter((order) => String(order?.status ?? "").toLowerCase() === "closed");
    }

    return filteredHistoryOrders;
  }, [filteredHistoryOrders, historyScope]);
  const aggregatedPortfolioHistory = useMemo(
    () =>
      buildAggregatedPortfolioHistory(scopedHistoryOrders, {
        granularity: historyGranularity,
        startDate: historyStartDate,
        endDate: historyEndDate
      }),
    [historyEndDate, historyGranularity, historyStartDate, scopedHistoryOrders]
  );
  const filteredClosedOrders = useMemo(
    () =>
      closedOrders.filter((order) => {
        if (!filteredHistoryOrders.some((candidate) => String(candidate.id) === String(order.id))) {
          return false;
        }

        const closedTimestamp = getClosedOrderTimestamp(order);
        if ((historyStartDate || historyEndDate) && !isTimestampWithinRange(closedTimestamp, historyStartDate, historyEndDate)) {
          return false;
        }

        return true;
      }),
    [closedOrders, filteredHistoryOrders, historyEndDate, historyStartDate]
  );

  useEffect(() => {
    setDrafts((current) =>
      Object.fromEntries(
        allOrders.map((order) => {
          const orderId = String(order.id);
          const existingDraft = current?.[orderId] ?? null;

          if (!existingDraft) {
            return [orderId, buildDefaultDraft(order)];
          }

          return [orderId, hasOrderDraftChanged(order, existingDraft) ? existingDraft : buildDefaultDraft(order)];
        })
      )
    );
  }, [openOrders, closedOrders]);

  useEffect(() => {
    setExpandedOrderKey((current) =>
      [...openOrders, ...closedOrders].some((order) => current === `order:${order.id}`) ? current : null
    );
  }, [openOrders, closedOrders]);

  useEffect(() => {
    const validOpenIds = new Set((openOrders ?? []).map((order) => String(order.id)));
    setExpandedTreeOrderIds((current) => current.filter((orderId) => validOpenIds.has(String(orderId))));
  }, [openOrders]);

  useEffect(() => {
    updatePaperTradingTabQuery(activeTab);
  }, [activeTab]);

  useEffect(() => {
    const handlePopState = () => {
      setActiveTab(getPaperTradingTabFromUrl());
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  useEffect(() => {
    if (historyStrategySource !== "all" && !historyFilterOptions.strategySources.includes(historyStrategySource)) {
      setHistoryStrategySource("all");
    }

    if (historyStrategyType !== "all" && !historyFilterOptions.strategyTypes.includes(historyStrategyType)) {
      setHistoryStrategyType("all");
    }

    if (historyAsset !== "all" && !historyFilterOptions.assets.includes(historyAsset)) {
      setHistoryAsset("all");
    }

    if (historyTag !== "all" && !historyFilterOptions.tags.includes(historyTag)) {
      setHistoryTag("all");
    }
  }, [historyAsset, historyFilterOptions, historyStrategySource, historyStrategyType, historyTag]);

  function updateDraft(orderId, updater) {
    setDrafts((current) => {
      const existing =
        current[String(orderId)] ??
        buildDefaultDraft(allOrders.find((order) => String(order.id) === String(orderId)));
      const nextDraft = updater(existing);

      return {
        ...current,
        [String(orderId)]: nextDraft
      };
    });
  }

  async function handleSave(order) {
    const draft = drafts[String(order.id)] ?? buildDefaultDraft(order);

    setBusyOrderId(String(order.id));
    setFeedbackByOrder((current) => ({
      ...current,
      [String(order.id)]: null
    }));

    try {
      await onUpdatePaperOrder(order.id, buildPatchFromDraft(order, draft));

      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "success",
          message: "Paper order updated."
        }
      }));
    } catch (error) {
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "error",
          message: error.message
        }
      }));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleClose(order) {
    const draft = drafts[String(order.id)] ?? buildDefaultDraft(order);

    if (!window.confirm(`Close open order "${order.combinationLabel}" and move it to history?`)) {
      return;
    }

    setBusyOrderId(String(order.id));
    setFeedbackByOrder((current) => ({
      ...current,
      [String(order.id)]: null
    }));

    try {
      const patch = buildPatchFromDraft(order, draft);
      await onClosePaperOrder(order.id, patch);
    } catch (error) {
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "error",
          message: error.message
        }
      }));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleReviveLeg(order, leg) {
    if (typeof onRevivePaperOrderLeg !== "function") {
      return;
    }

    if (
      !window.confirm(
        `Revive "${getLegTitle(order, leg)}" (${renderLegDescriptor(leg)}) from "${order.combinationLabel}"? This reopens the leg and removes its close price (record only).`
      )
    ) {
      return;
    }

    setBusyOrderId(String(order.id));
    setFeedbackByOrder((current) => ({
      ...current,
      [String(order.id)]: null
    }));

    try {
      const payload = await onRevivePaperOrderLeg(order.id, leg.id, {});
      updateDraft(order.id, (current) => ({
        ...current,
        legs: {
          ...current.legs,
          [String(leg.id)]: {
            ...(current.legs?.[String(leg.id)] ?? {}),
            closedPrice: ""
          }
        }
      }));
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "success",
          message: payload?.message || "Leg revived."
        }
      }));
    } catch (error) {
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "error",
          message: error.message
        }
      }));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleCloseLeg(order, leg, closePriceInput = null) {
    const legStatus = String(leg?.status ?? "open").trim().toLowerCase();
    if (legStatus === "closed") {
      await handleReviveLeg(order, leg);
      return;
    }

    if (typeof onClosePaperOrderLeg !== "function") {
      return;
    }

    const closePriceDigits = leg.kind === "binary" ? 4 : 2;
    const normalizedInput = String(closePriceInput ?? "").trim();
    const requestedPrice = normalizedInput ? Number(normalizedInput) : null;
    const fallbackPrice = Number(leg.currentPrice ?? NaN);
    const closePrice = Number.isFinite(requestedPrice) ? requestedPrice : fallbackPrice;
    const closePriceLabel = Number.isFinite(closePrice) ? formatCurrency(closePrice, closePriceDigits) : "n/a";

    if (
      !window.confirm(
        `Close "${getLegTitle(order, leg)}" (${renderLegDescriptor(leg)}) from "${order.combinationLabel}" at ${closePriceLabel}? This is record only.`
      )
    ) {
      return;
    }

    setBusyOrderId(String(order.id));
    setFeedbackByOrder((current) => ({
      ...current,
      [String(order.id)]: null
    }));

    try {
      const payload = await onClosePaperOrderLeg(
        order.id,
        leg.id,
        Number.isFinite(closePrice) ? { closedPrice: closePrice } : {}
      );
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "success",
          message: payload?.message || "Leg closed."
        }
      }));
    } catch (error) {
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "error",
          message: error.message
        }
      }));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleAddHedge(order, shares) {
    if (typeof onAddPaperHedge !== "function") {
      return;
    }

    const normalizedShares = Math.round(Number(shares ?? 0) || 0);
    if (!normalizedShares) {
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "warning",
          message: "No hedge shares were suggested for this order."
        }
      }));
      return;
    }

    if (
      !window.confirm(
        `Add a hedge leg to "${order.combinationLabel}" by ${normalizedShares > 0 ? "buying" : "shorting"} ${formatWholeNumber(Math.abs(normalizedShares))} shares?`
      )
    ) {
      return;
    }

    setBusyOrderId(String(order.id));
    setFeedbackByOrder((current) => ({
      ...current,
      [String(order.id)]: null
    }));

    try {
      const payload = await onAddPaperHedge(order.id, {
        shares: normalizedShares
      });
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "success",
          message: payload?.message ?? "Hedge order added."
        }
      }));
    } catch (error) {
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "error",
          message: error.message
        }
      }));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleDelete(order, label = "paper order") {
    if (!window.confirm(`Remove ${label} "${order.combinationLabel}"?`)) {
      return;
    }

    setBusyOrderId(String(order.id));
    setFeedbackByOrder((current) => ({
      ...current,
      [String(order.id)]: null
    }));

    try {
      await onDeletePaperOrder(order.id);
    } catch (error) {
      setFeedbackByOrder((current) => ({
        ...current,
        [String(order.id)]: {
          tone: "error",
          message: error.message
        }
      }));
    } finally {
      setBusyOrderId(null);
    }
  }

  const groupedOpenOrders = groupOrdersByStrategy(openOrders);
  const groupedClosedOrders = groupOrdersByStrategy(filteredClosedOrders);

  return (
    <main className="workspace workspace--paper-trading">
      <header className="topbar">
        <div>
          <span className="brand__eyebrow">Paper trading</span>
          <h2>Holding combinations</h2>
        </div>
        <div className="status-block">
          <div className="status-block__actions">
            <span className="pill pill--ghost">{summary.openOrderCount ?? 0} open</span>
            <span className="pill pill--ghost">{summary.closedOrderCount ?? 0} closed</span>
          </div>
          <span className="timestamp">
            Manage open paper orders, then close them into history with realized P&amp;L snapshots.
          </span>
        </div>
      </header>

      <section className="paper-summary-grid">
        <article className="metric-card metric-card--amber">
          <span>Initial purchase value</span>
          <strong>{formatCurrency(summary.initialPurchaseValue)}</strong>
        </article>
        <article className="metric-card metric-card--sky">
          <span>Current holding value</span>
          <strong>{formatCurrency(summary.currentHoldingValue)}</strong>
        </article>
        <article className="metric-card metric-card--teal">
          <span>Profit / loss value</span>
          <strong className={Number(summary.profitLossValue) >= 0 ? "positive" : "negative"}>
            {formatCurrency(summary.profitLossValue)}
          </strong>
        </article>
        <article className="metric-card metric-card--rose">
          <span>Profit / loss %</span>
          <strong className={Number(summary.profitLossValue) >= 0 ? "positive" : "negative"}>
            {formatPercent(summary.profitLossPercent)}
          </strong>
        </article>
        <article className="metric-card metric-card--emerald">
          <span>Total P&amp;L for all closed orders</span>
          <strong className={Number(summary.totalClosedProfitLossValue) >= 0 ? "positive" : "negative"}>
            {formatCurrency(summary.totalClosedProfitLossValue)}
          </strong>
        </article>
      </section>

      <section className="paper-tab-bar">
        <button
          type="button"
          className={`chart-toggle ${activeTab === "open" ? "chart-toggle--active" : ""}`}
          onClick={() => setActiveTab("open")}
        >
          Open Orders
        </button>
        <button
          type="button"
          className={`chart-toggle ${activeTab === "history" ? "chart-toggle--active" : ""}`}
          onClick={() => setActiveTab("history")}
        >
          History &amp; P&amp;L
        </button>
      </section>

      {openOrders.length === 0 && closedOrders.length === 0 ? (
        <section className="paper-empty-state">
          <span className="brand__eyebrow">No paper trades yet</span>
          <h3>Start a new order from the strategy calculator.</h3>
          <p>
            Save a configured hedge combination from the strategy page and it will appear here with live mark-to-market tracking.
          </p>
        </section>
      ) : null}

      {activeTab === "open" && openOrders.length > 0 ? (
        <section className="paper-group paper-portfolio-risk">
          <div className="section-heading">
            <span>Portfolio risk</span>
            <span className="pill pill--ghost">options as delta shares</span>
          </div>
          <PortfolioRiskView
            data={portfolioRisk.data}
            error={portfolioRisk.error}
            loading={portfolioRisk.loading}
            emptyHint="No open orders hold stock or live options."
            showTrade={false}
          />
          <small className="subtle">
            To see how a new trade would change this, select it in Main (Builder) and open the Portfolio risk panel.
          </small>
        </section>
      ) : null}

      {activeTab === "open" && (openOrders.length > 0 || closedOrders.length > 0) ? (
        <section className="paper-group">
          <div className="section-heading">
            <span>Open orders</span>
            <span className="pill pill--ghost">{summary.openOrderCount ?? 0}</span>
          </div>

          {openOrders.length === 0 ? (
            <div className="paper-subempty-state">
              <strong>No open orders right now.</strong>
              <span>Closed orders stay below in history, and new paper trades can still be started from the strategy page.</span>
            </div>
          ) : (
            <div className="paper-groups">
              {groupedOpenOrders.map((group) => (
                <section key={group.id} className="paper-subgroup">
                  <div className="section-heading">
                    <span>{group.strategyName}</span>
                    <span className="pill pill--ghost">{group.orders.length} combinations</span>
                  </div>

                  <div className="paper-open-table-wrap">
                    <table className="paper-open-table">
                      <thead>
                        <tr>
                          {OPEN_ORDER_TABLE_COLUMNS.map((column) => (
                            <th key={column.key} scope="col">
                              <SortableTableHeader
                                column={column}
                                sortConfig={openSortConfig}
                                onToggle={(key) =>
                                  setOpenSortConfig((current) => getNextSortConfig(current, key))
                                }
                              />
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sortOrders(group.orders, openSortConfig, (order, key) =>
                          getOpenOrderSortValue(order, key, openOrderHeatmapBenchmarks)
                        ).map((order) => {
                          const draft = drafts[String(order.id)] ?? buildDefaultDraft(order);
                          const isDirty = hasOrderDraftChanged(order, draft);
                          const feedback = feedbackByOrder[String(order.id)];
                          const orderBusy = busyOrderId === String(order.id);
                          const orderKey = `order:${order.id}`;
                          const isExpanded = expandedOrderKey === orderKey;
                          const isTreeExpanded = expandedTreeOrderIds.includes(String(order.id));

                          return (
                            <OpenOrderTableRows
                              key={order.id}
                              order={order}
                              heatmapBenchmark={openOrderHeatmapBenchmarks[String(order.id)]}
                              draft={draft}
                              isDirty={isDirty}
                              feedback={feedback}
                              orderBusy={orderBusy}
                              isExpanded={isExpanded}
                              isTreeExpanded={isTreeExpanded}
                              lastUpdated={lastUpdated}
                              onToggle={() =>
                                setExpandedOrderKey((current) =>
                                  current === orderKey ? null : orderKey
                                )
                              }
                              onToggleTree={() =>
                                setExpandedTreeOrderIds((current) =>
                                  current.includes(String(order.id))
                                    ? current.filter((orderId) => orderId !== String(order.id))
                                    : [...current, String(order.id)]
                                )
                              }
                              onResetDraft={() =>
                                setDrafts((current) => ({
                                  ...current,
                                  [String(order.id)]: buildDefaultDraft(order)
                                }))
                              }
                              onSave={() => handleSave(order)}
                              onClose={() => handleClose(order)}
                              onCloseLeg={handleCloseLeg}
                              onDelete={() => handleDelete(order, "open order")}
                              onAddHedge={(shares) => handleAddHedge(order, shares)}
                              onUpdateDraft={updateDraft}
                              onSaveCalculatorSnapshot={onSaveCalculatorSnapshot}
                              theme={theme}
                            />
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {activeTab === "history" && (openOrders.length > 0 || closedOrders.length > 0) ? (
        <section className="paper-group paper-group--history">
          <div className="paper-history-toolbar">
            <div className="paper-history-toolbar__intro">
              <div className="section-heading">
                <span>History &amp; P&amp;L</span>
                <span className="pill pill--ghost">{filteredClosedOrders.length} closed matches</span>
              </div>
              <p className="paper-history-toolbar__copy">
                Filter the archived paper book by source, structure, asset, and time window, then review the
                aggregated portfolio P&amp;L and matching closed trades together.
              </p>
            </div>

            <div className="paper-history-filters">
              <label>
                <span>Range start</span>
                <input
                  type="date"
                  value={historyStartDate}
                  onChange={(event) => setHistoryStartDate(event.target.value)}
                />
              </label>
              <label>
                <span>Range end</span>
                <input
                  type="date"
                  value={historyEndDate}
                  onChange={(event) => setHistoryEndDate(event.target.value)}
                />
              </label>
              <label>
                <span>Granularity</span>
                <select value={historyGranularity} onChange={(event) => setHistoryGranularity(event.target.value)}>
                  <option value="hour">Hour</option>
                  <option value="day">Day</option>
                  <option value="week">Week</option>
                  <option value="month">Month</option>
                </select>
              </label>
              <label>
                <span>Scope</span>
                <select value={historyScope} onChange={(event) => setHistoryScope(event.target.value)}>
                  <option value="combined">Combined</option>
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                </select>
              </label>
              <label>
                <span>Strategy source</span>
                <select value={historyStrategySource} onChange={(event) => setHistoryStrategySource(event.target.value)}>
                  <option value="all">All sources</option>
                  {historyFilterOptions.strategySources.map((source) => (
                    <option key={source} value={source}>
                      {source}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Strategy type</span>
                <select value={historyStrategyType} onChange={(event) => setHistoryStrategyType(event.target.value)}>
                  <option value="all">All types</option>
                  {historyFilterOptions.strategyTypes.map((strategyType) => (
                    <option key={strategyType} value={strategyType}>
                      {strategyType}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Asset / symbol</span>
                <select value={historyAsset} onChange={(event) => setHistoryAsset(event.target.value)}>
                  <option value="all">All assets</option>
                  {historyFilterOptions.assets.map((asset) => (
                    <option key={asset} value={asset}>
                      {asset}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Tag</span>
                <select value={historyTag} onChange={(event) => setHistoryTag(event.target.value)}>
                  <option value="all">All tags</option>
                  {historyFilterOptions.tags.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <section className="paper-subgroup paper-subgroup--history-chart">
            <PaperPortfolioHistoryChart
              data={aggregatedPortfolioHistory}
              theme={theme}
              granularity={historyGranularity}
              scopeLabel={HISTORY_SCOPE_LABELS[historyScope] ?? HISTORY_SCOPE_LABELS.combined}
              rangeLabel={
                historyStartDate || historyEndDate
                  ? `${historyStartDate || "Beginning"} to ${historyEndDate || "Latest"}`
                  : "All history"
              }
            />
          </section>

          {filteredClosedOrders.length ? (
            <div className="paper-groups">
              {groupedClosedOrders.map((group) => (
                <section key={group.id} className="paper-subgroup">
                  <div className="section-heading">
                    <span>{group.strategyName}</span>
                    <span className="pill pill--ghost">{group.orders.length} closed</span>
                  </div>

                  <div className="paper-open-table-wrap">
                    <table className="paper-open-table">
                      <thead>
                        <tr>
                          {CLOSED_ORDER_TABLE_COLUMNS.map((column) => (
                            <th key={column.key} scope="col">
                              <SortableTableHeader
                                column={column}
                                sortConfig={closedSortConfig}
                                onToggle={(key) =>
                                  setClosedSortConfig((current) => getNextSortConfig(current, key))
                                }
                              />
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sortOrders(group.orders, closedSortConfig, getClosedOrderSortValue).map((order) => {
                          const draft = drafts[String(order.id)] ?? buildDefaultDraft(order);
                          const isDirty = hasOrderDraftChanged(order, draft);
                          const orderBusy = busyOrderId === String(order.id);

                          return (
                            <ClosedOrderTableRows
                              key={order.id}
                              order={order}
                              draft={draft}
                              isDirty={isDirty}
                              orderBusy={orderBusy}
                              isExpanded={expandedOrderKey === `order:${order.id}`}
                              lastUpdated={lastUpdated}
                              onToggle={() =>
                                setExpandedOrderKey((current) =>
                                  current === `order:${order.id}` ? null : `order:${order.id}`
                                )
                              }
                              onResetDraft={() =>
                                setDrafts((current) => ({
                                  ...current,
                                  [String(order.id)]: buildDefaultDraft(order)
                                }))
                              }
                              onSave={() => handleSave(order)}
                              onDelete={() => handleDelete(order, "closed order")}
                              onUpdateDraft={updateDraft}
                              onSaveCalculatorSnapshot={onSaveCalculatorSnapshot}
                              feedback={feedbackByOrder[String(order.id)]}
                              theme={theme}
                            />
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="paper-subempty-state">
              <strong>No closed orders match these filters.</strong>
              <span>Try widening the date range or resetting the source, type, asset, or tag filters.</span>
            </div>
          )}
        </section>
      ) : null}
    </main>
  );
}
