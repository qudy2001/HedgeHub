import { MODES, modeOf, switchHref } from "../appMode.js";
import "./modeSwitcher.css";

// Main | Flex | Legacy, shown in the header of all three. Each interface is its own page
// load, so these are plain links and none of them keeps another's data polling running.
// Narrow screens get the same choice as a menu, which fits where three segments would not.
export default function ModeSwitcher() {
  const { pathname, search } = window.location;
  const current = modeOf(pathname);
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
      <select
        className="mode-switch__select"
        aria-label="Interface"
        value={current ?? ""}
        onChange={(event) => window.location.assign(switchHref(event.target.value, pathname, search))}
      >
        {/* The admin pages belong to none of the three. */}
        {current ? null : <option value="" disabled>Switch to…</option>}
        {MODES.map((mode) => (
          <option key={mode.id} value={mode.id}>
            {mode.label}
          </option>
        ))}
      </select>
    </div>
  );
}
