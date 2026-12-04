import { useEffect, useState } from "react";
import { describeAiBilling } from "./aiBilling.js";

const REFRESH_MS = 10 * 60_000;

// Sidebar block: remaining credit or this month's spend for the AI provider keys TradingAgents runs on.
// Renders nothing unless TradingAgents is connected and holds at least one key it can look up.
export default function AiBilling({ demo }) {
  const [state, setState] = useState(null); // null = hidden, { providers } or { error }

  useEffect(() => {
    if (demo) return undefined;
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/builder/agents/billing", { credentials: "same-origin" });
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
        if (cancelled) return;
        setState(data?.configured ? { providers: data.providers ?? [] } : null);
      } catch (e) {
        // A failed refresh keeps the last figures on screen; only a first load with nothing to show reports the error.
        if (!cancelled) setState((prev) => (prev?.providers ? prev : { error: e.message }));
      }
    }
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [demo]);

  if (!state) return null;
  const rows = describeAiBilling(state.providers);
  if (!state.error && rows.length === 0) return null;
  return (
    <div className="sidebar-subscriptions">
      <span className="eyebrow">AI AGENT KEYS</span>
      {state.error ? (
        <p className="sub-note" title={state.error}>Could not read AI billing</p>
      ) : (
        <ul>
          {rows.map((row) => (
            <li key={row.name} className={`sub-${row.status}`} title={row.currency ?? row.name}>
              <strong>{row.label}</strong>
              <span>{row.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
