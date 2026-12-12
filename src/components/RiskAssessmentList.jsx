import { useCallback, useEffect, useState } from "react";

// The admin's risk assessment list (server/riskAssessment.js): the stocks the "Stock risk assessment" scheduled task
// works through in turn. Shows each stock's newest assessment and what the Builder counts from it now.

const when = (value) => (value ? new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "never");
const signed = (v) => (v == null ? "—" : v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : "0");

export default function RiskAssessmentList({ onAuthRequired = null }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [input, setInput] = useState("");

  const call = useCallback(
    async (url, options) => {
      const response = await fetch(url, options);
      if (response.status === 401) {
        onAuthRequired?.("Session expired");
        throw new Error("Authentication required");
      }
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || `Request failed (${response.status})`);
      return payload;
    },
    [onAuthRequired]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await call("/api/admin/risk-assessment-stocks"));
      setError("");
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [call]);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async (body) => {
    setBusy(true);
    setNotice("");
    try {
      const { added } = await call("/api/admin/risk-assessment-stocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      setNotice(added.length ? `Added ${added.join(", ")}.` : "Those stocks are already on the list.");
      setInput("");
      setError("");
      await load();
    } catch (addError) {
      setError(addError.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (symbol) => {
    setBusy(true);
    setNotice("");
    try {
      await call(`/api/admin/risk-assessment-stocks/${encodeURIComponent(symbol)}`, { method: "DELETE" });
      setNotice(`Removed ${symbol}. Its stored assessments are kept.`);
      setError("");
      await load();
    } catch (removeError) {
      setError(removeError.message);
    } finally {
      setBusy(false);
    }
  };

  const stocks = data?.stocks ?? [];
  const next = Object.entries(data?.nextByPlatform ?? {});
  const rules = data?.rules;
  const suggestions = (data?.monitored ?? []).filter((m) => !m.onList);

  return (
    <article className="insight-card admin-users__panel">
      <section className="admin-users__section risk-list">
        <div className="admin-tasks__runs-header">
          <div>
            <h3>Risk assessment list</h3>
            <p className="admin-tasks__note">
              The stocks the &quot;Stock risk assessment&quot; scheduled task works through in turn. Each run takes the next stocks due
              for its platform: ones it never assessed first, then the one it assessed longest ago
              {rules ? `, skipping any it assessed in the last ${rules.cooldownHours} hours` : ""}. An assessment counts in full for{" "}
              {rules?.freshDays ?? 3} days and at half weight until day {rules?.maxAgeDays ?? 7}.
            </p>
          </div>
          <div className="admin-tasks__runs-actions">
            <span className="pill pill--ghost">
              {stocks.length} {stocks.length === 1 ? "stock" : "stocks"}
            </span>
            <button type="button" className="macro-layout-button" onClick={() => void load()} disabled={loading || busy}>
              {loading ? "Loading…" : "Refresh"}
            </button>
          </div>
        </div>

        <form
          className="admin-users__form risk-list__form"
          onSubmit={(event) => {
            event.preventDefault();
            void add({ symbols: input });
          }}
        >
          <label>
            <span>Add stocks</span>
            <input value={input} onChange={(event) => setInput(event.target.value)} placeholder="TSLA, NVDA" disabled={busy} />
          </label>
          <div className="admin-users__actions">
            <button type="submit" className="macro-layout-button macro-layout-button--primary" disabled={busy || !input.trim()}>
              {busy ? "Working…" : "Add"}
            </button>

          </div>
        </form>
        {suggestions.length ? (
          <div className="risk-list__suggest">
            <span className="admin-tasks__note">
              Monitored by users, not on the list yet ({suggestions.length}). Click one to add it:
            </span>
            <div className="risk-list__chips">
              {suggestions.map((m) => (
                <button
                  key={m.symbol}
                  type="button"
                  className="risk-list__chip"
                  disabled={busy}
                  title={`Monitored by ${m.users} ${m.users === 1 ? "user" : "users"}`}
                  onClick={() => void add({ symbols: m.symbol })}
                >
                  {m.symbol} <small>{m.users}</small>
                </button>
              ))}
              <button type="button" className="macro-layout-button" disabled={busy} onClick={() => void add({ fromMonitored: true })}>
                Add all {suggestions.length}
              </button>
            </div>
          </div>
        ) : data?.monitored?.length ? (
          <p className="admin-tasks__note">Every ticker users monitor is on the list.</p>
        ) : null}
        {error ? <div className="refresh-feedback refresh-feedback--error">{error}</div> : null}
        {notice ? <p className="admin-tasks__note">{notice}</p> : null}

        {next.length ? (
          <p className="admin-tasks__note">
            Next up:{" "}
            {next.map(([platform, symbols], i) => (
              <span key={platform}>
                {i ? " · " : ""}
                {platform} {symbols.length ? symbols.join(", ") : "nothing due"}
              </span>
            ))}
          </p>
        ) : null}

        {stocks.length ? (
          <table className="risk-list__table">
            <thead>
              <tr>
                <th>Stock</th>
                <th>Latest assessment</th>
                <th>Grade</th>
                <th>Tolerance now</th>
                <th>Reason</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {stocks.map((s) => (
                <tr key={s.symbol}>
                  <td>
                    <strong>{s.symbol}</strong>
                  </td>
                  <td>{s.latest ? `${when(s.latest.recordedAt)} · ${s.latest.platform}` : "never"}</td>
                  <td>{s.latest ? `${s.latest.tailRisk} of 5 (${s.latest.conviction})` : "—"}</td>
                  <td title={s.countedPlatforms.length ? `Counted from ${s.countedPlatforms.join(", ")}` : "No fresh assessment: rules only"}>
                    {s.countedPlatforms.length ? signed(s.tolerancePoints) : "rules only"}
                  </td>
                  <td className="risk-list__reason">{s.latest?.reason ?? ""}</td>
                  <td>
                    <button type="button" className="macro-layout-button" disabled={busy} onClick={() => void remove(s.symbol)}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : loading ? null : (
          <div className="app-state app-state--inline">
            The list is empty, so the scheduled task has nothing to assess. Add the stocks you hedge in the Builder.
          </div>
        )}
      </section>
    </article>
  );
}
