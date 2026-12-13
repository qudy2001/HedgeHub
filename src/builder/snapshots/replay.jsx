import { Component, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import InteractiveChart from "../InteractiveChart.jsx";
import Sparkline from "../Sparkline.jsx";
import OptionDistribution from "../OptionDistribution.jsx";
import SeekingAlphaCharts from "../SeekingAlphaCharts.jsx";
import { NetworkChart, QuadrantChart, StreamChart, TimelineChart } from "../TopicRadar.jsx";
import { FocusNetwork, LinkFlow, SentimentLadder, SplitScatter, TickerMatrix } from "../TopicRadarViews.jsx";
import { cleanSnapshotHtml } from "./capture.js";

// Draws a saved snapshot again: the frozen HTML as saved, and each live chart (capture.js) mounted into its slot
// from its saved display data. Charts answer hover; nothing on the page can be refiltered or reloaded.
const noop = () => {};
const REPLAY = {
  "interactive-chart": (props) => <InteractiveChart {...props} frozen />,
  sparkline: (props) => <Sparkline {...props} />,
  "option-distribution": (props) => <OptionDistribution {...props} onDays={noop} onStockSettings={noop} />,
  "sa-charts": (props) => <SeekingAlphaCharts {...props} />,
  "tr-stream": (props) => <StreamChart {...props} onSelect={noop} />,
  "tr-quadrant": (props) => <QuadrantChart {...props} onSelect={noop} />,
  "tr-network": (props) => <NetworkChart {...props} onSelect={noop} />,
  "tr-timeline": (props) => <TimelineChart {...props} onSelect={noop} />,
  "tr-ladder": (props) => <SentimentLadder {...props} onSelect={noop} />,
  "tr-scatter": (props) => <SplitScatter {...props} onSelect={noop} />,
  "tr-matrix": (props) => <TickerMatrix {...props} />,
  "tr-flow": (props) => <LinkFlow {...props} />,
  "tr-focus": (props) => <FocusNetwork {...props} />,
};

class ChartBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error) {
    console.warn("[snapshot] chart could not be drawn:", error.message);
  }
  render() {
    return this.state.failed ? <div className="empty-chart">This chart could not be drawn from the snapshot.</div> : this.props.children;
  }
}

// Inside the frozen HTML only links to other sites and <summary> (open/close a section) still respond.
function holdClicks(event) {
  const target = event.target;
  if (!(target instanceof Element) || target.closest(".snap-live-chart") || target.closest("summary")) return;
  const link = target.closest("a[href]");
  if (link && /^https?:/i.test(link.getAttribute("href"))) return;
  event.preventDefault();
  event.stopPropagation();
}

export default function SnapshotContent({ snapshot }) {
  const host = useRef(null);
  const html = useMemo(() => cleanSnapshotHtml(snapshot.html ?? ""), [snapshot.html]);
  const [slots, setSlots] = useState([]);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    el.innerHTML = html;
    // Anything still focusable in the frozen part is taken out of the tab order.
    el.querySelectorAll("input,select,textarea,button").forEach((field) => {
      if (!field.closest(".snap-live-chart")) {
        field.setAttribute("disabled", "");
        field.setAttribute("tabindex", "-1");
      }
    });
    setSlots(
      [...el.querySelectorAll(".snap-live-chart[data-snap-index]")]
        .map((node) => ({ node, chart: snapshot.charts?.[Number(node.getAttribute("data-snap-index"))] }))
        .filter(({ chart }) => chart && REPLAY[chart.name]),
    );
    return () => setSlots([]);
  }, [html, snapshot.charts]);
  return (
    <>
      <div ref={host} className={`snap-frozen ${snapshot.meta?.wrapper ?? ""}`} onClickCapture={holdClicks} />
      {slots.map(({ node, chart }, i) =>
        createPortal(<ChartBoundary>{REPLAY[chart.name](chart.props ?? {})}</ChartBoundary>, node, `${snapshot.id}-${i}`),
      )}
    </>
  );
}
