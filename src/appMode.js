// HedgeHub has three interfaces over the same account: Main (the home page), Flex and Legacy.
// This is the one place that knows which address belongs to which, so the entry point, the
// switcher in each header and the tests agree. Main is the Builder: it keeps the /builder
// address its bookmarks, home-screen icon and API were built on.

export const MODES = [
  { id: "builder", label: "Main", base: "/builder" },
  { id: "flex", label: "Flex", base: "/flex" },
  { id: "legacy", label: "Legacy", base: "/legacy" },
];

// TradingAgents is a separate app on the same machine, published on its own port, so its link is
// built from whatever host this page was opened on (localhost, or the machine's LAN address).
// VITE_TRADINGAGENTS_LINK replaces it at build time where the app is reached some other way.
export const AGENTS_PORT = 8000;
export function agentsHref({ protocol, hostname }, override = "") {
  return override || `${protocol}//${hostname}:${AGENTS_PORT}`;
}

const BASE = Object.fromEntries(MODES.map((mode) => [mode.id, mode.base]));
// Views that exist in both Main and Flex, so switching between the two stays on the same one.
const SHARED_VIEWS = ["tracker", "backtests", "economy", "radar", "seeking-alpha", "stock-analysis"];
// Where the Legacy pages lived before they moved under /legacy.
const OLD_LEGACY = /^\/(paper-trading|screening|watchlist|strategy-settings|strategies\/[^/]+)$/;

const clean = (pathname) => pathname.replace(/\/+$/, "") || "/";
const under = (path, base) => path === base || path.startsWith(`${base}/`);

// Which interface an address belongs to. The admin pages belong to none of the three.
export function modeOf(pathname) {
  const path = clean(pathname);
  return MODES.find((mode) => under(path, mode.base))?.id ?? null;
}

// The current address for any address ever handed out, so old bookmarks keep working:
// "/" opens Main, /momentum is now /flex, and the Legacy pages gained the /legacy prefix.
export function canonicalPath(pathname) {
  const path = clean(pathname);
  if (modeOf(path) || under(path, "/admin")) return path;
  if (under(path, "/momentum")) return `/flex${path.slice("/momentum".length)}`;
  if (OLD_LEGACY.test(path)) return `/legacy${path}`;
  return "/builder";
}

// Where the switcher sends you. Main and Flex share data and a demo mode, so moving between
// them keeps the view and the demo flag; Legacy has neither, so it opens at its dashboard.
export function switchHref(target, pathname, search = "") {
  const from = modeOf(pathname);
  if (target === "legacy" || from === "legacy" || from === null) return BASE[target];
  const tail = clean(pathname).split("/").pop();
  const view = SHARED_VIEWS.includes(tail) ? `/${tail}` : "";
  const demo = new URLSearchParams(search).get("demo") === "1" ? "?demo=1" : "";
  return `${BASE[target]}${view}${demo}`;
}

// A Legacy page's address without the /legacy prefix ("/watchlist"; "/" for the dashboard).
export function legacyRoute(pathname) {
  const path = clean(pathname);
  return under(path, "/legacy") ? path.slice("/legacy".length) || "/" : path;
}

export function legacyPath(route) {
  return route === "/" ? "/legacy" : `/legacy${route}`;
}
