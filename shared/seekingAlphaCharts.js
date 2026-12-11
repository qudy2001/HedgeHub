// The Charts tab of the Seeking Alpha page: counts worked out from the tags an AI put on each alert email when it
// filed a brief (shared/seekingAlphaBrief.js). Nothing here is a model's output except those tags; an email that
// has not been tagged yet is counted as "untagged" and left out of the lean.
import { EMAIL_STANCES } from "./seekingAlphaBrief.js";

export const CHART_RANGES = [14, 30, 90];
export const CHART_LIMITS = { themes: 8, tickers: 10, mentionDays: 7 };
const DAY = 86_400_000;
const dayOf = (value) => new Date(value).toISOString().slice(0, 10);
const lean = () => ({ bullish: 0, neutral: 0, bearish: 0 });

// rows: stored emails, one per article ({ receivedAt, kind, symbols, tags }). `symbols` narrows every chart to the
// emails naming one of them (the viewer's own stocks); null = all. Days are UTC calendar days, oldest first.
export function buildCharts(rows = [], { days = 14, now = Date.now(), symbols = null } = {}) {
  const span = CHART_RANGES.includes(Number(days)) ? Number(days) : 14;
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  const dayList = Array.from({ length: span }, (_, index) => dayOf(today - (span - 1 - index) * DAY));
  const at = new Map(dayList.map((day, index) => [day, index]));
  const own = symbols ? new Set(symbols.map((symbol) => String(symbol).toUpperCase())) : null;
  const recent = new Set(dayList.slice(-CHART_LIMITS.mentionDays));

  const stance = dayList.map((day) => ({ day, ...lean() }));
  const themes = new Map();
  const tickers = new Map();
  const totals = { emails: 0, tagged: 0, analysis: 0, untaggedAnalysis: 0 };

  for (const row of rows) {
    if (!row?.receivedAt) continue;
    const day = dayOf(row.receivedAt);
    if (!at.has(day)) continue;
    const named = Array.isArray(row.symbols) ? row.symbols.map((symbol) => String(symbol).toUpperCase()) : [];
    if (own && !named.some((symbol) => own.has(symbol))) continue;
    const tags = row.tags && typeof row.tags === "object" ? row.tags : null;
    const side = tags && EMAIL_STANCES.includes(tags.stance) ? tags.stance : null;
    totals.emails += 1;
    if (side) totals.tagged += 1;

    if (row.kind === "analysis") {
      totals.analysis += 1;
      if (side) stance[at.get(day)][side] += 1;
      else totals.untaggedAnalysis += 1;
    }
    for (const name of Array.isArray(tags?.themes) ? tags.themes : []) {
      if (!themes.has(name)) themes.set(name, { name, total: 0, counts: dayList.map(() => 0) });
      const theme = themes.get(name);
      theme.total += 1;
      theme.counts[at.get(day)] += 1;
    }
    if (recent.has(day)) {
      for (const symbol of named) {
        if (own && !own.has(symbol)) continue;
        if (!tickers.has(symbol)) tickers.set(symbol, { symbol, total: 0, untagged: 0, ...lean() });
        const ticker = tickers.get(symbol);
        ticker.total += 1;
        if (side) ticker[side] += 1;
        else ticker.untagged += 1;
      }
    }
  }

  return {
    days: dayList,
    totals,
    stance,
    themes: [...themes.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)).slice(0, CHART_LIMITS.themes),
    tickers: [...tickers.values()].sort((a, b) => b.total - a.total || a.symbol.localeCompare(b.symbol)).slice(0, CHART_LIMITS.tickers),
    mentionDays: Math.min(CHART_LIMITS.mentionDays, span)
  };
}

// Which bin of the heatmap a count falls in (0 = none ... 4 = the most).
export const HEAT_BINS = [
  [0, "0"],
  [1, "1–2"],
  [3, "3–4"],
  [5, "5–7"],
  [8, "8+"]
];
export const heatBin = (count) => HEAT_BINS.reduce((bin, [from], index) => (count >= from ? index : bin), 0);

// Invented emails for the demo mode: a fixed pattern, so the sample looks the same on every load.
export function sampleChartRows(now = Date.now()) {
  const themes = ["Chip supply", "Data centre build-out", "Services growth", "Rates"];
  const symbols = ["AAPL", "NVDA", "TSLA", "MSFT", "AMD"];
  const rows = [];
  for (let day = 0; day < 14; day += 1) {
    for (let slot = 0; slot < 4 + ((day * 5) % 9); slot += 1) {
      const seed = day * 7 + slot * 3;
      rows.push({
        receivedAt: new Date(now - day * DAY - slot * 3_600_000).toISOString(),
        kind: slot % 4 === 3 ? "news" : "analysis",
        symbols: [symbols[(seed + slot * slot) % symbols.length]],
        tags: { stance: EMAIL_STANCES[(day + slot * slot + (slot >> 1)) % 3], themes: [themes[(slot * slot + (day >> 1)) % themes.length]], importance: 1 + (seed % 3) }
      });
    }
  }
  return rows;
}
