import test from "node:test";
import assert from "node:assert/strict";
import { canonicalPath, legacyPath, legacyRoute, modeOf, switchHref } from "../src/appMode.js";

test("each address belongs to one interface, and admin pages to none", () => {
  assert.equal(modeOf("/builder"), "builder");
  assert.equal(modeOf("/builder/tracker/"), "builder");
  assert.equal(modeOf("/flex/scanner"), "flex");
  assert.equal(modeOf("/legacy/watchlist"), "legacy");
  assert.equal(modeOf("/admin/users"), null);
  // A longer name that only starts the same is not that interface.
  assert.equal(modeOf("/builders"), null);
});

test("the home address opens Builder and old addresses land on their new ones", () => {
  assert.equal(canonicalPath("/"), "/builder");
  assert.equal(canonicalPath("/momentum"), "/flex");
  assert.equal(canonicalPath("/momentum/tracker"), "/flex/tracker");
  assert.equal(canonicalPath("/watchlist"), "/legacy/watchlist");
  assert.equal(canonicalPath("/paper-trading/"), "/legacy/paper-trading");
  assert.equal(canonicalPath("/strategies/strategy-2"), "/legacy/strategies/strategy-2");
  assert.equal(canonicalPath("/no-such-page"), "/builder");
});

test("current addresses are left alone", () => {
  for (const path of ["/builder", "/builder/backtests", "/flex/events", "/legacy", "/legacy/screening", "/admin/analysis-tasks"])
    assert.equal(canonicalPath(path), path);
});

test("switching between Builder and Flex keeps a shared view and the demo flag", () => {
  assert.equal(switchHref("flex", "/builder/tracker", "?demo=1"), "/flex/tracker?demo=1");
  assert.equal(switchHref("builder", "/flex/backtests", ""), "/builder/backtests");
  assert.equal(switchHref("flex", "/builder/stock-analysis", ""), "/flex/stock-analysis");
  // Flex's scanner has no page of its own in Main.
  assert.equal(switchHref("builder", "/flex/scanner", ""), "/builder");
});

test("switching to or from Legacy opens the other interface at its start", () => {
  assert.equal(switchHref("legacy", "/builder/tracker", "?demo=1"), "/legacy");
  assert.equal(switchHref("builder", "/legacy/watchlist", "?tab=open"), "/builder");
  assert.equal(switchHref("flex", "/admin/users", ""), "/flex");
});

test("Legacy pages read and write their address under /legacy", () => {
  assert.equal(legacyRoute("/legacy"), "/");
  assert.equal(legacyRoute("/legacy/watchlist/"), "/watchlist");
  assert.equal(legacyRoute("/admin/users"), "/admin/users");
  assert.equal(legacyPath("/"), "/legacy");
  assert.equal(legacyPath("/strategies/strategy-2"), "/legacy/strategies/strategy-2");
});

test("the TradingAgents link follows the host the page was opened on", async () => {
  const { agentsHref } = await import("../src/appMode.js");
  assert.equal(agentsHref({ protocol: "http:", hostname: "localhost" }), "http://localhost:8000");
  assert.equal(agentsHref({ protocol: "http:", hostname: "192.168.1.20" }), "http://192.168.1.20:8000");
  assert.equal(agentsHref({ protocol: "http:", hostname: "localhost" }, "https://agents.example"), "https://agents.example");
});

test("the topic radar page is kept when switching between Main and Flex", () => {
  assert.equal(switchHref("flex", "/builder/radar", ""), "/flex/radar");
  assert.equal(switchHref("flex", "/builder/seeking-alpha", ""), "/flex/seeking-alpha");
  assert.equal(switchHref("builder", "/flex/radar", "?demo=1"), "/builder/radar?demo=1");
});
