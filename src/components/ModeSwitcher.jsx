import { MODES, agentsHref, modeOf, switchHref } from "../appMode.js";
import "./modeSwitcher.css";

// Main | Flex | Legacy, shown in the header of all three. Each interface is its own page
// load, so these are plain links and none of them keeps another's data polling running.
// Narrow screens get the same choice as a menu, which fits where three segments would not.
// TradingAgents, a separate app, opens in a new tab from a button beside the three (and from
// the last entry of the menu).
const AGENTS = "agents";

export default function ModeSwitcher() {
  const { pathname, search } = window.location;
  const current = modeOf(pathname);
  const agents = agentsHref(window.location, import.meta.env?.VITE_TRADINGAGENTS_LINK);
  return (
    <div className="mode-switch" role="group" aria-label="Interface">
      <div className="mode-switch__segments">
        {MODES.map((mode) => (
          <a
            key={mode.id}
            href={switchHref(mode.id, pathname, search)}
            aria-current={mode.id === current ? "page" : undefined}
          >
            {mode.label}
          </a>
        ))}
      </div>
      <a
        className="mode-switch__agents"
        href={agents}
        target="_blank"
        rel="noreferrer"
        title="Open TradingAgents in a new tab"
      >
        TradingAgents ↗
      </a>
      <select
        className="mode-switch__select"
        aria-label="Interface"
        value={current ?? ""}
        onChange={(event) => {
          // The menu keeps showing the current interface: React puts its value back after this.
          if (event.target.value === AGENTS) window.open(agents, "_blank", "noreferrer");
          else window.location.assign(switchHref(event.target.value, pathname, search));
        }}
      >
        {/* The admin pages belong to none of the three. */}
        {current ? null : <option value="" disabled>Switch to…</option>}
        {MODES.map((mode) => (
          <option key={mode.id} value={mode.id}>
            {mode.label}
          </option>
        ))}
        <option value={AGENTS}>TradingAgents ↗</option>
      </select>
    </div>
  );
}
