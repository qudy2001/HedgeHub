import { tradeImpact } from "../../shared/quantStats.js";
import "../styles/portfolio-risk.css";

// Portfolio risk of the open paper orders (quant engine item 3), shared by the Builder panel and the paper
// trading page. `data` is GET /api/builder/portfolio-risk; `trade` = { label, exposures, binaryLegs } is the
// position being considered.
const usd = (v, d = 0) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d })}`;
const signedUsd = (v) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : "±"}${usd(Math.abs(v))}`);
const pct = (v) => (v == null || !Number.isFinite(v) ? "—" : `${Math.round(v * 100)}%`);
const shares = (v) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(Math.abs(v) < 10 ? 1 : 0)}`);

function corrColor(c) {
  // Blue for moving together, orange for moving apart; white at zero.
  const a = Math.min(Math.abs(c), 1);
  return c >= 0 ? `rgba(47, 128, 237, ${0.12 + a * 0.75})` : `rgba(235, 122, 47, ${0.12 + a * 0.75})`;
}

export function CorrelationHeatmap({ matrix, symbols }) {
  const idx = symbols.map((s) => matrix.symbols.indexOf(s)).filter((i) => i >= 0);
  if (idx.length < 2) return null;
  return (
    <div className="pr-heatmap" role="table" aria-label="Correlation of daily returns">
      <div className="pr-heat-row" role="row">
        <span role="columnheader" />
        {idx.map((j) => (
          <span key={j} role="columnheader" className="pr-heat-head">
            {matrix.symbols[j]}
          </span>
        ))}
      </div>
      {idx.map((i) => (
        <div key={i} className="pr-heat-row" role="row">
          <span role="rowheader" className="pr-heat-head">
            {matrix.symbols[i]}
          </span>
          {idx.map((j) => {
            const c = matrix.corr[i][j];
            return (
              <span
                key={j}
                role="cell"
                className="pr-heat-cell"
                style={{ background: corrColor(c), color: Math.abs(c) > 0.6 ? "#fff" : undefined }}
                title={`${matrix.symbols[i]} / ${matrix.symbols[j]}: correlation ${c.toFixed(2)}`}
              >
                {c.toFixed(2)}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export default function PortfolioRiskView({ data, error, loading, trade = null, action = null, emptyHint = null, sample = false, showTrade = true }) {
  if (error && !data) return <p className="subtle">Portfolio risk unavailable: {error}</p>;
  if (!data) return <p className="subtle">{loading ? "Loading portfolio risk…" : "No portfolio data yet."}</p>;
  if (!data.matrix?.available)
    return <p className="subtle">Not enough shared price history to measure portfolio risk.</p>;
  const risk = data.risk,
    holdings = data.holdings ?? [],
    held = holdings.filter((h) => Number.isFinite(h.dollars) && h.dollars !== 0),
    impact = trade ? tradeImpact(data.exposures ?? {}, trade.exposures ?? {}, data.matrix) : null,
    share = new Map((risk?.contributions ?? []).map((c) => [c.symbol, c])),
    heatSymbols = [
      ...new Set([...held.map((h) => h.symbol), ...Object.keys(trade?.exposures ?? {}), "SPY"].filter((s) => data.matrix.symbols.includes(s))),
    ],
    m = data.matrix;
  const tradeShares = trade?.deltaShares;
  return (
    <div className="portfolio-risk">
      <div className="metrics">
        <div>
          <span>Daily 1σ</span>
          <strong>{usd(risk?.dailyVol)}</strong>
        </div>
        <div>
          <span>Annual 1σ</span>
          <strong>{usd(risk?.annualVol)}</strong>
        </div>
        <div>
          <span>Net exposure</span>
          <strong>{usd(risk?.net)}</strong>
        </div>
        <div>
          <span>Gross exposure</span>
          <strong>{usd(risk?.gross)}</strong>
        </div>
        <div>
          <span>Market part</span>
          <strong>{pct(risk?.marketShare)}</strong>
        </div>
      </div>

      <div className={`pr-columns${showTrade ? "" : " pr-columns--single"}`}>
        <div className="pr-holdings">
          <h3>{sample ? "Sample holdings" : "Open paper orders"}</h3>
          {holdings.length ? (
            <table className="pr-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Symbol</th>
                  <th title="Stock legs plus option legs converted to shares by delta">Shares (Δ)</th>
                  <th>Exposure</th>
                  <th title="Share of the portfolio's variance">Risk share</th>
                </tr>
              </thead>
              <tbody>
                {holdings.map((h, i) => (
                  <tr key={h.orderId ?? i}>
                    <td>
                      {h.label}
                      {h.expiredLegs > 0 && (
                        <small className="pr-flag" title="Options past expiry add nothing; close them in paper trading">
                          {" "}
                          · {h.expiredLegs} expired leg{h.expiredLegs === 1 ? "" : "s"}
                        </small>
                      )}
                      {h.binaryLegs > 0 && (
                        <small className="pr-flag" title="Polymarket legs are not converted to shares">
                          {" "}
                          · Polymarket not counted
                        </small>
                      )}
                    </td>
                    <td>{h.symbol}</td>
                    <td>{shares(h.deltaShares)}</td>
                    <td>{usd(h.dollars)}</td>
                    <td>{h.dollars ? pct(share.get(h.symbol)?.share) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="subtle">{emptyHint ?? "No open paper orders."}</p>
          )}
          {held.length > 0 && holdings.some((h, i) => holdings.findIndex((x) => x.symbol === h.symbol) !== i) && (
            <small className="subtle">Risk share is per symbol: orders on the same symbol share one figure.</small>
          )}
        </div>

        {showTrade && (
        <div className="pr-trade">
          <h3>{trade ? `If you add: ${trade.label}` : "Trade impact"}</h3>
          {trade && impact ? (
            <>
              <p className="pr-trade-exposure">
                {shares(tradeShares)} shares equivalent · {usd(Object.values(trade.exposures).reduce((t, v) => t + v, 0))} exposure
                {trade.binaryLegs > 0 ? " · Polymarket leg not counted" : ""}
              </p>
              {impact.missing.length ? (
                <p className="subtle">No price history for {impact.missing.join(", ")} yet.</p>
              ) : (
                <>
                  <div className="pr-before-after">
                    <span>
                      Daily 1σ now<b>{usd(impact.before.dailyVol)}</b>
                    </span>
                    <span className="pr-arrow">→</span>
                    <span>
                      after<b>{usd(impact.after.dailyVol)}</b>
                    </span>
                    <span className={`pr-change ${impact.dailyChange < -0.5 ? "lower" : impact.dailyChange > 0.5 ? "higher" : ""}`}>
                      {signedUsd(impact.dailyChange)} a day
                    </span>
                  </div>
                  <p className="pr-verdict">
                    {impact.before.dailyVol < 1
                      ? "With no current holdings, this is the trade's own daily risk."
                      : impact.dailyChange < -0.5
                        ? "This trade lowers the portfolio's risk: it offsets what you already hold."
                        : impact.dailyChange > 0.5
                          ? "This trade adds risk to the portfolio."
                          : "This trade leaves the portfolio's risk about the same."}
                  </p>
                </>
              )}
            </>
          ) : (
            <p className="subtle">Select a scan result to see how it would change the portfolio's risk.</p>
          )}
          {action}
        </div>
        )}
      </div>

      {heatSymbols.length >= 2 && (
        <div className="pr-heat-wrap">
          <h3>Correlation of daily returns</h3>
          <CorrelationHeatmap matrix={m} symbols={heatSymbols} />
        </div>
      )}

      <small className="subtle">
        Option legs are converted to shares by Black-Scholes delta (a straight-line view: it misses how option
        exposure changes on large moves). 1σ is one standard deviation of the dollar change, from{" "}
        {m.observations} daily log returns {m.from} to {m.to}.
        {data.binaryLegs > 0 ? ` ${data.binaryLegs} Polymarket leg${data.binaryLegs === 1 ? " is" : "s are"} not counted.` : ""}
        {data.expiredLegs > 0 ? ` ${data.expiredLegs} expired option leg${data.expiredLegs === 1 ? " is" : "s are"} still open in paper trading.` : ""}
        {m.excluded?.length ? ` Left out for short history: ${m.excluded.map((e) => e.symbol).join(", ")}.` : ""}
      </small>
    </div>
  );
}
