// Saved page snapshots: what a Builder page (or one of its panels) showed when someone pressed "Snapshot".
// A snapshot keeps the rendered result only: the page's HTML with its controls frozen, plus the display data of each
// chart on it so the chart can be drawn again and hovered. It never keeps the history a chart was computed from, and
// it is never deleted on its own (only by the person who saved it).
export const PAGE_SNAPSHOT_MAX_HTML = 12 * 1024 * 1024;
export const PAGE_SNAPSHOT_MAX_CHARTS = 200;
export const PAGE_SNAPSHOT_MAX_CHART_BYTES = 6 * 1024 * 1024;
// The body limit of the save route: the HTML and the charts together, as JSON.
export const PAGE_SNAPSHOT_BODY_LIMIT = "24mb";

const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const fail = (message) => {
  throw Object.assign(new Error(message), { status: 400 });
};

export function normalizeSnapshotSymbol(value) {
  const symbol = String(value ?? "").trim().toUpperCase();
  return /^[A-Z0-9.^=\-]{1,15}$/.test(symbol) ? symbol : null;
}

// Checks what the page sends. Returns { title, module, moduleLabel, view, symbol, html, charts, meta }.
export function sanitizePageSnapshotInput(body = {}) {
  const module = String(body.module ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9:-]{0,59}$/.test(module)) fail("A snapshot needs a module (letters, digits, '-' or ':').");
  const html = typeof body.html === "string" ? body.html : "";
  if (!html.trim()) fail("A snapshot needs the page's content.");
  if (html.length > PAGE_SNAPSHOT_MAX_HTML) fail("This page is too large to save as a snapshot.");
  const charts = Array.isArray(body.charts) ? body.charts : [];
  if (charts.length > PAGE_SNAPSHOT_MAX_CHARTS) fail(`A snapshot can keep at most ${PAGE_SNAPSHOT_MAX_CHARTS} charts.`);
  const cleanCharts = charts.map((chart, i) => {
    const name = String(chart?.name ?? "");
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) fail(`Chart ${i + 1} has no valid name.`);
    const props = chart?.props && typeof chart.props === "object" && !Array.isArray(chart.props) ? chart.props : {};
    return { name, props };
  });
  if (JSON.stringify(cleanCharts).length > PAGE_SNAPSHOT_MAX_CHART_BYTES) fail("The charts on this page are too large to save.");
  const meta = body.meta && typeof body.meta === "object" && !Array.isArray(body.meta) ? body.meta : {};
  const moduleLabel = text(body.moduleLabel, 80) || module;
  const symbol = normalizeSnapshotSymbol(body.symbol);
  return {
    title: text(body.title, 200) || [moduleLabel, symbol].filter(Boolean).join(" · "),
    module,
    moduleLabel,
    view: text(body.view, 40),
    symbol,
    html,
    charts: cleanCharts,
    meta: {
      path: text(meta.path, 300),
      theme: meta.theme === "dark" ? "dark" : "light",
      width: Number.isFinite(meta.width) ? Math.round(Math.min(Math.max(meta.width, 200), 8000)) : null,
      wrapper: text(meta.wrapper, 300),
    },
  };
}

// The list's grouping key for a snapshot: the day it was saved, in the viewer's time zone.
export function snapshotDay(createdAt, timeZone) {
  const at = new Date(createdAt);
  return Number.isNaN(at.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
