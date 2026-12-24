// Loads one panel. The server answers at once from its prebuilt copy when it has one; when that copy is out of date
// it is shown first and replaced as soon as fresh data arrives.
//   onData(data, refreshing)   once or twice
//   onError(error, shown)      shown: a copy is already on screen, so the error is only a note
// `newerThan`: when the scan on screen was made. `refresh`: skip the prebuilt copy.
export async function loadPanel(request, path, { newerThan = null, refresh = false, onData, onError }) {
  const url = (query) => `${path}${path.includes("?") ? "&" : "?"}${query}`,
    fresh = url("refresh=1");
  let shown = false;
  try {
    const first = await request(refresh ? fresh : newerThan ? url(`newerThan=${encodeURIComponent(newerThan)}`) : path);
    const stale = first?.panel?.stale === true;
    onData(first, stale);
    shown = true;
    if (stale) onData(await request(fresh), false);
  } catch (e) {
    onError(e, shown);
  }
}
