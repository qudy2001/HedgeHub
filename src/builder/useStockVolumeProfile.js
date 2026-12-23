import { useEffect, useRef, useState } from "react";
import { validateStockProfile, STOCK_INTERVAL_LABELS } from "../../shared/stockVolumeProfile.js";
async function request(path, body) {
  const r = await fetch("/api/builder/stock-volume" + path, {
    credentials: "same-origin",
    ...(body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Could not load stock volume");
  return data;
}
const sameBuckets = (a, b) =>
  a?.length === b.length &&
  a.every((x, i) => x.lowStrike === b[i].lowStrike && x.highStrike === b[i].highStrike);
// `saved` (a snapshot's stored results, or null for live) switches the hook to read-only: no request is ever made.
export default function useStockVolumeProfile({
  active,
  symbol,
  buckets,
  interval,
  days,
  demo,
  dailyBars,
  refresh,
  saved = null,
}) {
  const [state, setState] = useState({});
  const bucketKey = JSON.stringify(
      buckets.map((b, i) => ({
        key: String(i),
        lowStrike: b.lowStrike,
        highStrike: b.highStrike,
      })),
    ),
    // A result stays on screen while a newer one for the same settings loads.
    key = JSON.stringify([symbol, bucketKey, interval, days, demo]),
    refreshSeen = useRef(refresh);
  useEffect(() => {
    if (saved || !active || !symbol || !buckets.length) {
      setState({});
      return;
    }
    let disposed = false,
      timer,
      jobId,
      worker;
    const update = (patch) => {
      if (!disposed) setState((s) => ({ ...s, ...patch, key }));
    };
    const force = refresh !== refreshSeen.current;
    refreshSeen.current = refresh;
    setState((s) => ({ key, loading: true, progress: 0, result: s.key === key ? s.result : undefined }));
    const cancel = () => {
      if (jobId) request("/" + jobId + "/cancel", {}).catch(() => {});
    };
    try {
      const settings = validateStockProfile({
        symbol,
        interval,
        days,
        buckets: JSON.parse(bucketKey),
      });
      if (demo) {
        worker = new Worker(
          new URL("./stockVolumeWorker.js", import.meta.url),
          { type: "module" },
        );
        worker.onmessage = ({ data }) => {
          update(
            data.error
              ? { error: data.error, loading: false }
              : { result: data.result, loading: false },
          );
          worker.terminate();
        };
        worker.onerror = () => {
          update({
            error: "Could not calculate sample volume",
            loading: false,
          });
          worker.terminate();
        };
        worker.postMessage({ settings, bars: dailyBars ?? [] });
      } else {
        const poll = async () => {
          try {
            const j = await request("/" + jobId);
            if (disposed) return;
            if (j.status === "completed") {
              update({ loading: false, result: j.result });
              return;
            }
            if (["failed", "cancelled"].includes(j.status)) {
              update({
                loading: false,
                error: j.error || "History request cancelled",
              });
              return;
            }
            update({
              progress: j.progress,
              processed: j.processed,
              total: j.total,
              cacheHits: j.cacheHits,
              waiting: j.waiting,
              processing: j.status === "processing",
            });
            timer = setTimeout(poll, 1000);
          } catch (e) {
            update({ loading: false, error: e.message });
          }
        };
        // The server answers with the prebuilt result when it has one; if that is out of date, show it and ask again.
        const begin = async (fresh) => {
          const j = await request("", { ...settings, refresh: fresh });
          if (j.status !== "completed") return j;
          update({ result: j.result, loading: Boolean(j.stale) });
          return j.stale ? begin(true) : null;
        };
        begin(force)
          .then((j) => {
            if (!j) return;
            jobId = j.id;
            if (disposed) {
              cancel();
              return;
            }
            void poll();
          })
          .catch((e) => update({ loading: false, error: e.message }));
      }
    } catch (e) {
      update({ loading: false, error: e.message });
    }
    return () => {
      disposed = true;
      clearTimeout(timer);
      worker?.terminate();
      cancel();
    };
  }, [active, symbol, bucketKey, interval, days, demo, dailyBars, refresh, Boolean(saved)]);
  if (saved) {
    if (!active || !symbol || !buckets.length) return {};
    const match = saved.find(
      (v) => v.interval === interval && v.days === days && sameBuckets(v.buckets, buckets),
    );
    if (match) return { result: match.result };
    const others = [...new Set(saved.map((v) => `${STOCK_INTERVAL_LABELS[v.interval] ?? v.interval} bars over ${v.days} day${v.days === 1 ? "" : "s"}`))];
    return {
      error: others.length
        ? `Not saved in this snapshot for these settings. Saved: ${others.join("; ")} (strike view, as scanned).`
        : "No stock volume was saved in this snapshot.",
    };
  }
  return state.key === key && active ? state : {};
}
