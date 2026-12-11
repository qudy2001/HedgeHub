import { useEffect, useState } from "react";
import PortfolioRiskView from "../components/PortfolioRiskView.jsx";
import { money, num } from "./format.js";
import { payoffStrip, pnlColor } from "../../shared/payoffStrip.js";

// Main's Portfolio page: what is held, how risky it is together, and closing orders. Orders are placed from
// the Workspace ("+ Portfolio" on the selected position). Hedging plans, broker executions and leg-by-leg edits
// stay on the full Legacy page.
const signedMoney = (v) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${money(v, 2)}`);
const tone = (v) => (v > 0 ? "positive" : v < 0 ? "negative" : "");
const shortDate = (v) => (v ? String(v).slice(0, 10) : "—");

function legText(l) {
  const side = l.action === "SHORT" ? "Sell" : "Buy";
  if (l.kind === "stock") return `${side} ${num(l.quantity, 0)} shares`;
  if (l.kind === "binary") return `${side} ${num(l.quantity, 0)} PM ${l.outcome ?? "YES"}`;
  return `${side} ${num(l.quantity, 0)} ${l.strike} ${l.optionType ?? ""} ${shortDate(l.expiry)}`;
}

// Return at expiry across prices of the stock: lower prices on the left, higher on the right, in the payoff
// heatmap's colours (yellow to red for losses, light to deep green for gains). The small arrow above the bar is today's price, thin ticks are breakevens; the figure above is the return if the price stays there.
function PayoffBar({ order, spot, theme }) {
  const s = payoffStrip(order, spot);
  if (!s) return <span className="subtle">—</span>;
  const pos = (price) => ((price - s.lo) / (s.hi - s.lo)) * 100;
  const stops = s.curve.map((p) => `${pnlColor(p.pnl, s.maxAbs, theme)} ${pos(p.price).toFixed(2)}%`).join(", ");
  const cost = Math.abs(Number(order.initialPurchaseValue)) || null;
  const pct = (v) => (cost ? ` (${v > 0 ? "+" : ""}${num((v / cost) * 100, 1)}%)` : "");
  const when = s.horizon ? `at expiry ${s.horizon}` : "now";
  const title = [
    `Return ${when}, by price of the stock`,
    `If the price stays at ${money(spot, 2)}: ${signedMoney(s.pnlAtSpot)}${pct(s.pnlAtSpot)}`,
    `At ${money(s.lo, 2)}: ${signedMoney(s.curve[0].pnl)}`,
    `At ${money(s.hi, 2)}: ${signedMoney(s.curve.at(-1).pnl)}`,
    s.breakevens.length ? `Breakeven ${s.breakevens.map((b) => money(b, 2)).join(", ")}` : "No breakeven in this range",
    s.binaryLegs ? `${s.binaryLegs} Polymarket leg${s.binaryLegs === 1 ? "" : "s"} not included` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const now = pos(spot);
  return (
    <div className="payoff-bar" title={title}>
      <div className="payoff-bar-value" style={{ left: `${now}%`, transform: `translateX(-${now}%)` }}>
        <b className={tone(s.pnlAtSpot)}>{signedMoney(s.pnlAtSpot)}</b>
        {cost && <span>{pct(s.pnlAtSpot).replace(/[() ]/g, "")}</span>}
      </div>
      <div className="payoff-bar-track" style={{ background: `linear-gradient(to right, ${stops})` }}>
        {s.breakevens.map((b, i) => (
          <i key={i} className="payoff-bar-even" style={{ left: `${pos(b)}%` }} />
        ))}
        <b className={`payoff-bar-now ${tone(s.pnlAtSpot)}`} style={{ left: `${now}%` }} />
      </div>
      <div className="payoff-bar-scale">
        <span>{money(s.lo, 0)}</span>
        <span>{money(s.hi, 0)}</span>
      </div>
    </div>
  );
}

function orderSymbol(o) {
  return o.valuationContext?.proxySymbol || o.assetLabel || o.legs?.find((l) => l.rootSymbol)?.rootSymbol || "—";
}

export default function PaperPage({ demo, theme, sampleOrders = [], portfolio, portfolioError, portfolioLoading, onChanged, onOpenWorkspace }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busyId, setBusyId] = useState(null),
    [tick, setTick] = useState(0);
  useEffect(() => {
    if (demo) return;
    let live = true;
    fetch("/api/paper-portfolio", { credentials: "same-origin" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
        return body.paperPortfolio ?? {};
      })
      .then((p) => live && (setData(p), setError("")))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, tick]);

  const open = demo ? sampleOrders : (data?.openOrders ?? []),
    closed = demo ? [] : (data?.closedOrders ?? []),
    summary = demo
      ? {
          initialPurchaseValue: sampleOrders.reduce((t, o) => t + o.initialPurchaseValue, 0),
          currentHoldingValue: sampleOrders.reduce((t, o) => t + o.currentHoldingValue, 0),
          profitLossValue: sampleOrders.reduce((t, o) => t + o.profitLossValue, 0),
        }
      : (data?.summary ?? {}),
    holdingById = new Map((portfolio?.holdings ?? []).map((h) => [h.orderId, h])),
    shareBySymbol = new Map((portfolio?.risk?.contributions ?? []).map((c) => [c.symbol, c.share])),
    closedPnl = closed.reduce((t, o) => t + (Number(o.profitLossValue) || 0), 0);

  async function close(o) {
    if (demo) return;
    if (!window.confirm(`Close “${o.combinationLabel}” at today's marks? It moves to history with its realized P&L.`)) return;
    setBusyId(o.id);
    try {
      const r = await fetch(`/api/paper-orders/${encodeURIComponent(o.id)}/close`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
      setTick((n) => n + 1);
      onChanged?.();
    } catch (e) {
      setError(`Not closed: ${e.message}`);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="paper-page">
      <header className="paper-page-head">
        <div>
          <h1>Portfolio</h1>
          <p className="subtle">
            Trades you hold on paper. Add one from the Workspace with <b>+ Portfolio</b> on the selected position.
          </p>
        </div>
        <div className="paper-page-actions">
          <button className="secondary" onClick={onOpenWorkspace}>
            Find a trade
          </button>
          <a className="button secondary" href="/legacy/paper-trading">
            Full paper trading (Legacy)
          </a>
        </div>
      </header>

      {error && <p className="negative">{error}</p>}
      {demo && <p className="subtle">Demo: two sample holdings; orders cannot be placed or closed.</p>}

      <div className="metrics paper-page-metrics">
        <div>
          <span>Open orders</span>
          <strong>{open.length}</strong>
        </div>
        <div>
          <span>Cost</span>
          <strong>{money(summary.initialPurchaseValue, 2)}</strong>
        </div>
        <div>
          <span>Value now</span>
          <strong>{money(summary.currentHoldingValue, 2)}</strong>
        </div>
        <div>
          <span>Open P&amp;L</span>
          <strong className={tone(summary.profitLossValue)}>{signedMoney(summary.profitLossValue)}</strong>
        </div>
        <div>
          <span>Closed P&amp;L</span>
          <strong className={tone(closedPnl)}>{demo ? "—" : signedMoney(closedPnl)}</strong>
        </div>
      </div>

      <section className="studio-panel paper-page-section">
        <h2>Open orders</h2>
        {open.length ? (
          <div className="results-scroll">
            <table className="results-table paper-orders-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Symbol</th>
                  <th>Legs</th>
                  <th>Opened</th>
                  <th>Cost</th>
                  <th>Value now</th>
                  <th>P&amp;L</th>
                  <th title="Return at the first expiry across prices of the stock: lower prices left, higher right; red loss, green gain; the arrow above the bar is today's price, thin ticks are breakevens">
                    Return at expiry, by price
                  </th>
                  <th title="Stock legs plus option legs converted to shares by delta">Shares (Δ)</th>
                  <th title="Share of the portfolio's daily risk, per symbol">Risk share</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {open.map((o) => {
                  const h = holdingById.get(Number(o.id)),
                    legs = (o.legs ?? []).filter((l) => l.status !== "closed");
                  return (
                    <tr key={o.id}>
                      <td>
                        <b>{o.combinationLabel || o.strategyName}</b>
                        <br />
                        <small className="subtle">{o.strategyName}</small>
                      </td>
                      <td>{h?.symbol ?? orderSymbol(o)}</td>
                      <td className="paper-legs">
                        {legs.map((l, i) => (
                          <div key={l.id ?? i} className={l.expiry && shortDate(l.expiry) < new Date().toISOString().slice(0, 10) ? "expired" : ""}>
                            {legText(l)}
                          </div>
                        ))}
                        {h?.expiredLegs > 0 && <small className="pr-flag">Expired option: close this order</small>}
                      </td>
                      <td>{shortDate(o.purchaseDate)}</td>
                      <td>{money(o.initialPurchaseValue, 2)}</td>
                      <td>{money(o.currentHoldingValue, 2)}</td>
                      <td className={tone(o.profitLossValue)}>
                        {signedMoney(o.profitLossValue)}
                        {Number.isFinite(o.profitLossPercent) && <small> ({num(o.profitLossPercent, 1)}%)</small>}
                      </td>
                      <td>
                        <PayoffBar
                          order={o}
                          theme={theme}
                          spot={
                            Number(o.valuationContext?.currentProxySpot) ||
                            h?.spot ||
                            Number(o.marketContext?.currentProxySpot) ||
                            null
                          }
                        />
                      </td>
                      <td>{h?.deltaShares == null ? "—" : num(h.deltaShares, 1)}</td>
                      <td>{h?.dollars ? `${Math.round((shareBySymbol.get(h.symbol) ?? 0) * 100)}%` : "—"}</td>
                      <td>
                        <button className="secondary" disabled={demo || busyId === o.id} onClick={() => close(o)}>
                          {busyId === o.id ? "Closing…" : "Close"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="subtle">{data || demo ? "No open paper orders." : "Loading…"}</p>
        )}
      </section>

      <section className="studio-panel paper-page-section">
        <h2>Portfolio risk</h2>
        <PortfolioRiskView
          data={portfolio}
          error={portfolioError}
          loading={portfolioLoading}
          sample={demo}
          showTrade={false}
          emptyHint="No open orders hold stock or live options."
        />
      </section>

      {closed.length > 0 && (
        <section className="studio-panel paper-page-section">
          <h2>Recently closed</h2>
          <div className="results-scroll">
            <table className="results-table paper-orders-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Opened</th>
                  <th>Closed</th>
                  <th>Cost</th>
                  <th>Realized P&amp;L</th>
                </tr>
              </thead>
              <tbody>
                {[...closed]
                  .sort((a, b) => String(b.closedAt || b.closedDate).localeCompare(String(a.closedAt || a.closedDate)))
                  .slice(0, 20)
                  .map((o) => (
                    <tr key={o.id}>
                      <td>{o.combinationLabel || o.strategyName}</td>
                      <td>{shortDate(o.purchaseDate)}</td>
                      <td>{shortDate(o.closedAt || o.closedDate)}</td>
                      <td>{money(o.initialPurchaseValue, 2)}</td>
                      <td className={tone(o.profitLossValue)}>{signedMoney(o.profitLossValue)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
