import {
  DEFAULT_STRATEGY,
  buildCandidates,
  applyCatalysts,
  addDays,
  dateOnly,
  DAY,
} from "../../shared/builderEngine.js";
import { scoreRows } from "../../shared/scoreV2.js";
import { optionPrice } from "../../shared/optionMath.js";
// expiry index : strike index : option type
const SAMPLE_UNUSUAL = new Set(["1:26:call", "2:30:call", "4:8:put"]);
export function demoWorkspace(settings = {}) {
  const today = dateOnly(Date.now()),
    definition = { ...DEFAULT_STRATEGY, ...settings, pricingMode: "modeled" },
    datasets = {};
  for (const [symbol, spot, own] of [
    ["AAPL", 220, 0.007],
    ["MSFT", 420, 0.0015],
    ["SPY", 590, 0],
  ]) {
    const bars = [];
    for (let i = 560; i >= 0; i--) {
      const date = addDays(today, -i);
      if ([0, 6].includes(new Date(date).getUTCDay())) continue;
      const close =
        spot *
        (1 -
          0.00025 * i +
          0.028 * Math.sin(i * 0.19) +
          0.008 * Math.cos(i * 0.47) +
          // Each sample stock's own wiggle, so the Market vs specific risk panel shows a split.
          own * Math.sin(i * 1.3 + spot));
      // Open at the previous close so sample candles alternate between up and down days.
      const open = bars.length ? bars[bars.length - 1].close : close * 0.997;
      bars.push({
        date,
        open,
        high: Math.max(open, close) * 1.006,
        low: Math.min(open, close) * 0.994,
        close,
        volume: 20000000 + Math.round(5000000 * Math.sin(i)),
      });
    }
    const expiries = [
      ...new Set(
        [
          ...Array.from({ length: 22 }, (_, i) => 7 + i * 7),
          ...Array.from({ length: 18 }, (_, i) => 180 + i * 30),
        ].map((offset) => {
          const date = addDays(today, offset);
          return addDays(date, (5 - new Date(date).getUTCDay() + 7) % 7);
        }),
      ),
    ];
    const distributionContracts = expiries.flatMap((expiration, e) =>
      Array.from({ length: 37 }, (_, i) => {
        const strike = Math.round(spot * 0.55 + i * spot * 0.025),
          distance = (strike - spot) / spot;
        return ["call", "put"].map((optionType, t) => {
          // Illustrative quotes so the sample option chain is populated: a volatility smile with put skew
          // priced by the European model, with a ~2% spread. Not market data.
          const iv = 0.28 + 0.4 * Math.abs(distance) + (t ? 0.03 : 0),
            mid = optionPrice({
              type: optionType,
              spot,
              strike,
              timeYears: (Date.parse(expiration) - Date.parse(today)) / DAY / 365,
              volatility: iv,
            }),
            half = Math.max(0.005, mid * 0.01),
            bid = Math.max(0, Math.round((mid - half) * 100) / 100);
          return {
            contractSymbol: `SAMPLE:${symbol}:${expiration}:${strike}:${optionType}`,
            symbol,
            expiration,
            strike,
            optionType,
            bid,
            ask: Math.round((mid + half) * 100) / 100,
            bidSize: 5 + Math.round(40 * (0.5 + 0.5 * Math.sin(i * 3 + e + t))),
            askSize: 5 + Math.round(40 * (0.5 + 0.5 * Math.cos(i * 2 + e + t))),
            impliedVolatility: iv,
            hasRealBidAsk: bid > 0,
            isLive: false,
            openInterest: Math.round(
              (500 +
                8500 *
                  Math.exp(-(((distance - (t ? -0.08 : 0.08)) / 0.15) ** 2))) *
                (0.3 + Math.exp(-e / 7) + 0.6 * (e % 5 === 0)) *
                (0.75 + 0.25 * Math.sin(i + e + t)),
            ),
            volume: Math.round(
              (60 + 2400 * Math.exp(-((distance / 0.08) ** 2))) *
                Math.exp(-e / 5) *
                (0.7 + 0.3 * Math.cos(i * 2 + e + t)) +
                // A few sample contracts trade far above their open interest
                // so the unusual-volume highlight has something to show.
                (SAMPLE_UNUSUAL.has(`${e}:${i}:${optionType}`) ? 9000 : 0),
            ),
          };
        });
      }).flat(),
    );
    datasets[symbol] = {
      symbol,
      spot,
      asOf: new Date().toISOString(),
      source: "Illustrative sample",
      hv: 0.28,
      bars,
      chain: [],
      distribution: {
        sample: true,
        complete: true,
        source: "Illustrative sample",
        asOf: new Date().toISOString(),
        contracts: distributionContracts,
        warnings: [],
      },
      warnings: [],
      quoteTimestamp: new Date().toISOString(),
    };
  }
  const items = [
    ["Shipping disruption eases", 2, "Bullish", "resolved"],
    ["El Niño outlook", 0, "Neutral", "monitoring"],
    ["Russia-related biological outbreak", 0, "Neutral", "monitoring"],
    ["US 10Y yield above 6%", -5, "Strong bearish", "monitoring"],
    ["Shipping disruption worsens", -3, "Bearish", "monitoring"],
    ["Oil price pressure", -2, "Bearish", "monitoring"],
  ].map(([title, points, sentiment, status], i) => ({
    id: "demo-" + i,
    title,
    eventKey: title,
    points,
    sentiment,
    status,
    verified: i !== 2,
    symbol: "AAPL",
    template: "collar",
    sources: i === 2 ? [] : ["https://example.com/illustrative-evidence"],
    condition:
      i === 3
        ? "Official daily US 10Y yield closes above 6%."
        : "Review a documented change in this topic.",
    resolution: "A source confirms the tracking condition has ended.",
    rationale: "Illustrative impact, not a current market assessment.",
    checkedAt: new Date().toISOString(),
    impactUntil: addDays(today, 30),
    history: [
      { at: new Date().toISOString(), note: "Illustrative item added" },
    ],
  }));
  const rows = definition.symbols
    .filter((s) => datasets[s])
    .flatMap((s) => scoreRows(buildCandidates(datasets[s], definition), { snapshot: datasets[s] }))
    .map((r) => applyCatalysts(r, items));
  return {
    definition,
    datasets,
    rows,
    items,
    marketTopics: demoTopics(),
    agent: {
      status: "completed",
      suggestions: demoSuggestions(),
      valuations: [
        {
          symbol: "AAPL",
          priceTarget: 235,
          rating: "Bullish",
          report:
            "**Rating**: Overweight\n\n**Keywords**: Services growth, Staged accumulation, Tariff headwind, Valuation stretch, Event discipline\n\n**Executive Summary**: Illustrative research only. No current AI recommendation has been generated.",
          asOf: new Date().toISOString(),
        },
      ],
    },
  };
}

// Illustrative AI suggestions for the demo's catalyst tracker: weighted items with a description and a link,
// plus two written the old way (no weight or description of their own) so the fallback is visible too.
function demoSuggestions() {
  const checkedAt = new Date().toISOString();
  const month = checkedAt.slice(0, 7);
  return [
    ["Bullish", "news_report", "Services revenue grows above 12% for a second quarter", 80, "Illustrative only. Services carry the highest margin in the mix, so a second quarter above 12% growth would support the multiple. A print below 10% would break the point.", true],
    ["Bullish", "fundamentals_report", "Gross margin holds above 46% despite tariff costs", 55, "Illustrative only. Margin above 46% would show pricing is absorbing tariff costs; two quarters below 45% would say it is not.", false],
    ["Bullish", "sentiment_report", "Buyback pace maintained through the quarter", 25, "Illustrative only. A steady buyback supports the share price on weak days, but it does not change the growth story.", false],
    ["Neutral", "news_report", "Rate decision leaves long-duration growth multiples unchanged", 45, "Illustrative only. A hold keeps the valuation debate where it is. A surprise in either direction would move every large-cap growth name together.", true],
    ["Neutral", "sentiment_report", "Retail and institutional positioning stay close together", null, "", false],
    ["Bearish", "news_report", "New tariff round covers the main assembly region", 75, "Illustrative only. A tariff on the main assembly region would hit hardware margin within a quarter. An exemption or delay would retire the risk.", true],
    ["Bearish", "fundamentals_report", "Valuation above the five-year average with slowing unit growth", 50, "Illustrative only. A premium multiple needs growth to hold; a miss on units leaves little room before the multiple compresses.", false],
    ["Bearish", "sentiment_report", "Regulatory ruling on app store fees goes against the company", null, "", false],
  ].map(([sentiment, sourceSection, title, weight, detail, linked], i) => ({
    id: "demo-suggestion-" + i,
    eventKey: title.toLowerCase(),
    title,
    symbol: "AAPL",
    template: "",
    condition: title,
    resolution: "Review the cited evidence against this condition.",
    sentiment,
    points: sentiment === "Bullish" ? 2 : sentiment === "Bearish" ? -2 : 0,
    status: "monitoring",
    verified: false,
    sources: linked ? ["https://example.com/illustrative-article"] : [],
    links: linked ? ["https://example.com/illustrative-article"] : [],
    weight,
    detail,
    targetDate: month,
    sourceSection,
    sourceRun: "demo",
    checkedAt,
    agentStatus: "pending",
    agentResolved: false,
    rationale: "Illustrative section view, not a current market assessment.",
    confidence: sentiment === "Neutral" ? 60 : 45,
    history: [],
    impactUntil: null,
  }));
}

// Illustrative AI market topics for the demo's tracker page (the live ones are written through the MCP connector).
function demoTopics() {
  const updatedAt = new Date().toISOString();
  return [
    ["US market risk regime", 90, 40, 72, "general", [], "Illustrative only. Regime: cautious. High long-end yields keep pressure on growth multiples while earnings hold up.\nVerified: nothing in this demo is current market data.\nNext: rate decision and inflation print."],
    ["AAPL: overall outlook", 80, 66, 48, "ticker", ["AAPL"], "As of today by Claude. Stage: standing. Next check: tomorrow.\nStatus: neutral to bullish. Services growth offsets a soft hardware cycle; tariffs are the main open risk.\nSources: illustrative, see https://example.com/illustrative-article"],
    ["Oil and gold", 60, 45, 60, "commodity", [], "Illustrative only. Oil eases on supply; gold steady. Lower energy helps the inflation path but is not proof of it."],
    ["Social: retail mood on large-cap tech", 35, 58, 40, "social", ["AAPL", "MSFT"], "Illustrative only. Retail discussion leans constructive after a calm week; no sample was taken for this demo."],
  ].map(([title, weight, bullishScore, bearishScore, category, symbols, summary], i) => ({
    id: 900 + i,
    title,
    weight,
    bullishScore,
    bearishScore,
    category,
    symbols,
    summary,
    status: "active",
    updatedAt,
  }));
}
