import { useEffect, useRef, useState } from "react";

// Playback bar of one Builder panel: it steps or plays through the saved scans of the selected stock in that panel
// only, starting from the scan the user picks. Every other panel keeps showing live data.
// `scans`: the list entries (oldest first) that hold this panel's data. `load(id)` resolves to the saved scan.
// `onFrame(scan)` hands the scan to show to the panel; the parent drops it when the bar is closed.
export default function PanelPlayback({
  title,
  scans,
  load,
  onFrame,
  onClose,
  speed,
  speeds,
  onSpeed,
  label,
  holdScale = null,
  onHoldScale = null,
}) {
  // Positions are kept as scan ids, so an hourly scan added to the list does not move what is on screen.
  const [at, setAt] = useState(() => scans[0]?.id ?? null),
    [start, setStart] = useState(() => scans[0]?.id ?? null),
    [shown, setShown] = useState(null),
    [playing, setPlaying] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const index = Math.max(0, scans.findIndex((s) => s.id === at)),
    current = scans[index],
    last = scans.length - 1;
  const frameRef = useRef(onFrame);
  frameRef.current = onFrame;

  // Show the scan at the current position once it has loaded; a newer request wins over an older one.
  useEffect(() => {
    if (!current) return;
    let live = true;
    setBusy(true);
    setError("");
    load(current.id)
      .then((scan) => {
        if (!live) return;
        frameRef.current(scan);
        setShown(current.id);
      })
      .catch((e) => {
        if (!live) return;
        setError(e.message);
        setPlaying(false);
      })
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);
  // The next two scans are fetched ahead, so a scan a second does not wait on the network.
  useEffect(() => {
    if (shown == null) return;
    for (const s of scans.slice(index + 1, index + 3)) load(s.id).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  // While playing, the next scan follows once the interval has passed and it has arrived, whichever is later.
  useEffect(() => {
    if (!playing || shown !== current?.id) return;
    const next = scans[index + 1];
    if (!next) {
      setPlaying(false);
      return;
    }
    let live = true;
    const ready = load(next.id);
    const t = setTimeout(() => ready.then(() => live && setAt(next.id), () => {}), speed);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, shown, current?.id, speed, scans]);

  const step = (to) => {
    setPlaying(false);
    const s = scans[Math.max(0, Math.min(last, to))];
    if (s) setAt(s.id);
  };
  const toggle = () => {
    if (playing) return setPlaying(false);
    // At the newest scan, Play starts again from the scan picked as the start.
    if (index >= last) {
      const from = scans.some((s) => s.id === start) ? start : scans[0]?.id;
      if (from == null || from === current?.id) return;
      setAt(from);
    }
    setPlaying(true);
  };

  if (!scans.length)
    return (
      <div className="panel-playback" role="group" aria-label={`Play saved scans in ${title}`}>
        <span className="panel-playback-label">No saved scan holds this panel's data yet.</span>
        <button className="quiet" onClick={onClose}>
          Back to live
        </button>
      </div>
    );
  return (
    <div
      className="panel-playback"
      role="group"
      aria-label={`Play saved scans in ${title}`}
      onKeyDown={(e) => {
        if (e.target.tagName === "SELECT" || e.target.tagName === "INPUT") return;
        if (e.key === "ArrowLeft") (e.preventDefault(), step(index - 1));
        if (e.key === "ArrowRight") (e.preventDefault(), step(index + 1));
      }}
    >
      <div className="panel-playback-controls">
        <button onClick={() => step(index - 1)} disabled={index === 0} aria-label="Previous scan" title="Previous scan (←)">
          ◀
        </button>
        <button className="primary panel-playback-toggle" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
          {playing ? "⏸ Pause" : index >= last ? "↻ Replay" : "▶ Play"}
        </button>
        <button onClick={() => step(index + 1)} disabled={index >= last} aria-label="Next scan" title="Next scan (→)">
          ▶
        </button>
        <select
          className="panel-playback-scan"
          aria-label="Saved scan to show, and to play from"
          title="Pick the saved scan to show; Play goes forward from it"
          value={current?.id ?? ""}
          onChange={(e) => {
            setPlaying(false);
            setAt(e.target.value);
            setStart(e.target.value);
          }}
        >
          {[...scans].reverse().map((s) => (
            <option key={s.id} value={s.id}>
              {label(s)}
            </option>
          ))}
        </select>
        <span className="panel-playback-count">
          {index + 1} / {scans.length}
          {busy && " · loading…"}
        </span>
      </div>
      <div className="panel-playback-options">
        <select aria-label="Playback speed" value={speed} onChange={(e) => onSpeed(Number(e.target.value))}>
          {speeds.map((x) => (
            <option key={x.ms} value={x.ms}>
              {x.label}
            </option>
          ))}
        </select>
        {onHoldScale && (
          <label title="Keep this chart on one scale while you move between scans, so bars grow and shrink instead of the axis rescaling.">
            <input type="checkbox" checked={holdScale} onChange={(e) => onHoldScale(e.target.checked)} />
            Hold scale
          </label>
        )}
        <button className="quiet panel-playback-close" onClick={onClose} title="Show live data in this panel again">
          ✕ Back to live
        </button>
      </div>
      {error && <small className="negative">Saved scan not loaded: {error}</small>}
    </div>
  );
}
