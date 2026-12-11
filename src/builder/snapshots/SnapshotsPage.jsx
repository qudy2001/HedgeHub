import { useEffect, useMemo, useState } from "react";
import { snapshotDay } from "../../../shared/pageSnapshots.js";
import SnapshotContent from "./replay.jsx";
import "./snapshots.css";

// The Snapshots page: every page or panel saved with the Snapshot button, by day, module and stock. A snapshot shows
// what was on screen when it was saved; it is never deleted on its own.
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dayTitle = (day) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const clock = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const stamp = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const size = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

async function call(path, options = {}) {
  const response = await fetch(`/api/builder/page-snapshots${path}`, {
    credentials: "same-origin",
    ...options,
    headers: options.body ? { "content-type": "application/json" } : undefined,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

export default function SnapshotsPage({ demo = false, initialId = "", onOpenId = () => {} }) {
  const [list, setList] = useState(null),
    [error, setError] = useState(""),
    [moduleFilter, setModuleFilter] = useState("all"),
    [symbolFilter, setSymbolFilter] = useState("all"),
    [openId, setOpenId] = useState(initialId),
    [open, setOpen] = useState(null),
    [openError, setOpenError] = useState(""),
    [editing, setEditing] = useState(null);

  useEffect(() => {
    if (demo) return setList([]);
    call("")
      .then((body) => setList(body.snapshots))
      .catch((failure) => setError(failure.message));
  }, [demo]);

  useEffect(() => {
    onOpenId(openId);
    if (!openId) return setOpen(null);
    let current = true;
    setOpen(null);
    setOpenError("");
    call(`/${encodeURIComponent(openId)}`)
      .then((body) => current && setOpen(body))
      .catch((failure) => current && setOpenError(failure.message));
    return () => {
      current = false;
    };
  }, [openId]);

  const modules = useMemo(
    () => [...new Map((list ?? []).map((s) => [s.module, s.moduleLabel])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [list],
  );
  const symbols = useMemo(() => [...new Set((list ?? []).map((s) => s.symbol).filter(Boolean))].sort(), [list]);
  const days = useMemo(() => {
    const shown = (list ?? []).filter(
      (s) =>
        (moduleFilter === "all" || s.module === moduleFilter) &&
        (symbolFilter === "all" || (symbolFilter === "none" ? !s.symbol : s.symbol === symbolFilter)),
    );
    const byDay = new Map();
    for (const s of shown) {
      const day = snapshotDay(s.createdAt, zone);
      byDay.set(day, [...(byDay.get(day) ?? []), s]);
    }
    return [...byDay.entries()];
  }, [list, moduleFilter, symbolFilter]);

  async function remove(snapshot) {
    if (!window.confirm(`Delete the snapshot "${snapshot.title}"? It cannot be recovered.`)) return;
    try {
      await call(`/${encodeURIComponent(snapshot.id)}`, { method: "DELETE" });
      setList((old) => old.filter((s) => s.id !== snapshot.id));
      if (openId === snapshot.id) setOpenId("");
    } catch (failure) {
      setError(failure.message);
    }
  }
  async function rename(snapshot, title) {
    setEditing(null);
    if (!title.trim() || title.trim() === snapshot.title) return;
    try {
      const saved = await call(`/${encodeURIComponent(snapshot.id)}`, { method: "PATCH", body: JSON.stringify({ title }) });
      setList((old) => old.map((s) => (s.id === saved.id ? { ...s, title: saved.title } : s)));
      setOpen((old) => (old?.id === saved.id ? { ...old, title: saved.title } : old));
    } catch (failure) {
      setError(failure.message);
    }
  }

  const summary = list?.find((s) => s.id === openId);
  return (
    <div className="snap-page">
      <div className="page-title">
        <div>
          <span className="eyebrow">SAVED VIEWS</span>
          <h1>Snapshots</h1>
          <p>
            Pages and panels saved with the Snapshot button, exactly as they were shown. Charts still respond to the pointer, but filters and
            settings are locked and nothing is reloaded. Snapshots are kept until you delete them.
          </p>
        </div>
      </div>
      {error && (
        <div className="notice error" role="alert">
          {error}
          <button aria-label="Dismiss error" onClick={() => setError("")}>
            ×
          </button>
        </div>
      )}
      {demo && <div className="notice">Snapshots are not saved in the demo.</div>}
      <div className={`snap-layout ${openId ? "has-open" : ""}`}>
        <aside className="snap-list panel">
          <div className="snap-filters">
            <label>
              Module
              <select value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)}>
                <option value="all">All modules</option>
                {modules.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Stock
              <select value={symbolFilter} onChange={(e) => setSymbolFilter(e.target.value)}>
                <option value="all">All stocks</option>
                <option value="none">No stock</option>
                {symbols.map((symbol) => (
                  <option key={symbol} value={symbol}>
                    {symbol}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {list === null && !error ? <p className="subtle">Loading…</p> : null}
          {list?.length === 0 ? (
            <p className="subtle">No snapshots yet. Press Snapshot at the top of any page, or the camera on a panel, to save what it shows.</p>
          ) : list && !days.length ? (
            <p className="subtle">No snapshot matches these filters.</p>
          ) : null}
          {days.map(([day, items]) => (
            <section key={day} className="snap-day">
              <h3>{dayTitle(day)}</h3>
              <ul>
                {items.map((s) => (
                  <li key={s.id} className={s.id === openId ? "active" : ""}>
                    <button className="snap-item" onClick={() => setOpenId(s.id)}>
                      <b>{s.title}</b>
                      <span>
                        {clock(s.createdAt)} · {s.moduleLabel}
                        {s.symbol ? <em>{s.symbol}</em> : null}
                      </span>
                    </button>
                    <button className="quiet snap-delete" aria-label={`Delete ${s.title}`} title="Delete" onClick={() => remove(s)}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </aside>
        <section className="snap-viewer">
          {!openId ? (
            <div className="snap-placeholder panel">
              <p className="subtle">Pick a snapshot on the left to open it.</p>
            </div>
          ) : (
            <>
              <header className="snap-viewer-head panel">
                <button className="quiet snap-back" onClick={() => setOpenId("")}>
                  ← All snapshots
                </button>
                <div className="snap-viewer-title">
                  {editing === openId ? (
                    <input
                      autoFocus
                      defaultValue={summary?.title ?? open?.title ?? ""}
                      aria-label="Snapshot title"
                      onBlur={(e) => rename(summary ?? open, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                        if (e.key === "Escape") setEditing(null);
                      }}
                    />
                  ) : (
                    <h2>{summary?.title ?? open?.title ?? "Snapshot"}</h2>
                  )}
                  {(summary ?? open) && (
                    <p className="subtle">
                      Saved {stamp((summary ?? open).createdAt)} · {(summary ?? open).moduleLabel}
                      {(summary ?? open).symbol ? ` · ${(summary ?? open).symbol}` : ""} · {size((summary ?? open).bytes)} ·{" "}
                      {(summary ?? open).charts} live chart{(summary ?? open).charts === 1 ? "" : "s"}
                    </p>
                  )}
                </div>
                <span className="snap-badge">Snapshot · read only</span>
                <button className="quiet" onClick={() => setEditing(openId)} disabled={!summary && !open}>
                  Rename
                </button>
                <button className="quiet danger" onClick={() => remove(summary ?? open)} disabled={!summary && !open}>
                  Delete
                </button>
              </header>
              {openError ? (
                <div className="notice error">{openError}</div>
              ) : !open ? (
                <div className="studio-loading">Loading snapshot…</div>
              ) : (
                <div className="snap-view">
                  <SnapshotContent key={open.id} snapshot={open} />
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
