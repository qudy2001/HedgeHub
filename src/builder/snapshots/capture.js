import { createElement, useCallback, useRef } from "react";

// Page snapshots (shared/pageSnapshots.js), browser side.
//
// A snapshot is the page as shown: its HTML with every control frozen at the value it had, plus, for each "live"
// chart on it, the display data that chart was drawn from. The Snapshots page puts the HTML back and draws those
// charts again from their saved data (see replay.jsx), so they can still be hovered while nothing can be refiltered.
//
// A chart takes part by putting the ref from useSnapshotChart(name, getProps) on its outer element. getProps returns
// JSON-safe props, already reduced to what is on screen, for the component registered under `name` in replay.jsx.

const sources = new WeakMap();

export function useSnapshotChart(name, getProps) {
  const latest = useRef(getProps);
  latest.current = getProps;
  return useCallback(
    (el) => {
      if (!el) return;
      el.setAttribute("data-snap-chart", name);
      sources.set(el, () => latest.current());
    },
    [name],
  );
}

// For a chart that is drawn entirely from its props: <SnapshotSlot name="..." props={...}><Chart {...props} /></SnapshotSlot>.
// The wrapper takes no space in the layout (display: contents).
export function SnapshotSlot({ name, props, children }) {
  const ref = useSnapshotChart(name, () => props);
  return createElement("div", { ref, style: { display: "contents" } }, children);
}

// Both refs on one element: a component's own ref plus the snapshot one.
export function mergeRefs(...refs) {
  return (el) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    }
  };
}

// Round trip through JSON: drops functions and undefined, turns Sets into arrays, and fails on cycles.
function plain(value) {
  return JSON.parse(JSON.stringify(value, (_key, v) => (v instanceof Set ? [...v] : v instanceof Map ? Object.fromEntries(v) : v)));
}

function freezeField(original, copy) {
  const tag = original.tagName;
  if (tag === "INPUT") {
    if (original.type === "checkbox" || original.type === "radio") {
      if (original.checked) copy.setAttribute("checked", "");
      else copy.removeAttribute("checked");
    } else if (original.type !== "file" && original.type !== "password") copy.setAttribute("value", original.value);
  } else if (tag === "TEXTAREA") copy.textContent = original.value;
  else if (tag === "SELECT") {
    [...copy.options].forEach((option, i) => {
      if (original.options[i]?.selected) option.setAttribute("selected", "");
      else option.removeAttribute("selected");
    });
  }
  copy.setAttribute("disabled", "");
}

// Captures `root` (a page's content or one panel). Returns { html, charts }.
// `outer`: keep the root element itself (a panel) rather than only what is inside it (a page).
export function captureElement(root, { outer = false } = {}) {
  const copy = root.cloneNode(true);
  const originals = [root, ...root.querySelectorAll("*")],
    copies = [copy, ...copy.querySelectorAll("*")];
  const charts = [],
    liveSlots = [],
    drop = [];
  originals.forEach((original, i) => {
    const el = copies[i];
    if (!el) return;
    if (original.hasAttribute?.("data-snap-skip")) return drop.push(el);
    const tag = original.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON") freezeField(original, el);
    else if (tag === "CANVAS") {
      try {
        const img = document.createElement("img");
        img.src = original.toDataURL("image/png");
        img.width = original.width;
        img.height = original.height;
        img.className = original.className;
        img.alt = original.getAttribute("aria-label") ?? "";
        liveSlots.push([el, img]);
      } catch {
        /* a tainted canvas stays blank */
      }
    } else if (tag === "IFRAME" || tag === "SCRIPT") drop.push(el);
    const getProps = sources.get(original);
    if (getProps) {
      try {
        const props = plain(getProps());
        const slot = document.createElement("div");
        slot.className = "snap-live-chart";
        slot.setAttribute("data-snap-chart", original.getAttribute("data-snap-chart"));
        slot.setAttribute("data-snap-index", String(charts.length));
        charts.push({ name: original.getAttribute("data-snap-chart"), props });
        liveSlots.push([el, slot]);
      } catch (error) {
        // The chart could not give its data: it stays in the snapshot as a still picture.
        console.warn("[snapshot] chart kept as a picture:", error.message);
      }
    }
  });
  // Charts nested in a live chart are drawn by it, so only the outermost slot is replaced.
  for (const [el, replacement] of liveSlots) if (el !== copy && copy.contains(el)) el.replaceWith(replacement);
  for (const el of drop) el.remove();
  copy.querySelectorAll("[data-snap-chart]:not(.snap-live-chart)").forEach((el) => el.removeAttribute("data-snap-chart"));
  // Indexes are positions in `charts`; a slot dropped with its parent leaves a hole, which replay ignores.
  return { html: outer ? copy.outerHTML : copy.innerHTML, charts };
}

// What the Snapshots page may put back: the saved markup without anything that runs or loads on its own.
export function cleanSnapshotHtml(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  doc.querySelectorAll("script,iframe,object,embed,link,meta,base,form,style").forEach((el) => el.remove());
  for (const el of doc.body.querySelectorAll("*")) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase(),
        value = attr.value.trim().toLowerCase();
      if (name.startsWith("on")) el.removeAttribute(attr.name);
      else if (/(^|:)(href|src|action|formaction)$/.test(name) && (value.startsWith("javascript:") || value.startsWith("data:text"))) el.removeAttribute(attr.name);
    }
    if (el.tagName === "A") {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
  }
  return doc.body.innerHTML;
}

export async function saveSnapshot(body) {
  const response = await fetch("/api/builder/page-snapshots", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Snapshot not saved (${response.status})`);
  return data;
}
