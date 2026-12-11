// Sample data for the Topic Radar page, in the shape GET /api/builder/topic-radar returns. It is shown in demo
// mode and when a signed-in user asks for a preview before any real analysis has been filed, always under a
// "Sample data" label. Every topic, account, figure and source below is invented.
import { suggestTopicMerges } from "./topicSimilarity.js";

const DAY = 86_400_000;
const bump = (day, centre, width, height) => height * Math.exp(-((day - centre) ** 2) / (2 * width * width));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Each topic: when it was analysed (days before today), its attention and sentiment as functions of the day
// (0 = oldest, 45 = today), its versions, its links (each from the day the AI first reported it) and its history.
const TOPICS = [
  {
    id: 9001, title: "Social: FSD v12 rollout", category: "social", symbols: ["TSLA"], source: "social", platform: "grok", from: 0, to: 21, risk: () => "low",
    attention: (d) => 16 + bump(d, 8, 5, 30), sentiment: (d) => 34 - d * 0.8,
    versions: [[0, "Wide release", "Initial version."], [14, "Absorbed by the launch debate", "Discussion moved from the software release to its role in unsupervised rides."]],
    stage: (d) => (d < 12 ? "active" : "fading"),
    relations: [[0, "TSLA", "ticker", "supports", 45, "Owner footage of the release is cited as evidence for the autonomy thesis."]]
  },
  {
    id: 9002, title: "News: FSD regulatory probe", category: "ticker", symbols: ["TSLA"], source: "news", platform: "gemini", from: 9, to: 45, risk: () => "low",
    attention: (d) => 18 + bump(d, 20, 5, 16) + bump(d, 36, 6, 14), sentiment: (d) => -22 - bump(d, 34, 6, 14),
    versions: [[9, "Information request", "Initial version."], [27, "Formal investigation", "The regulator upgraded the inquiry; its scope now includes unsupervised operation."]],
    stage: (d) => (d < 14 ? "new" : d < 27 ? "active" : "developing"),
    relations: [[9, "TSLA", "ticker", "opposes", 50, "A formal finding could delay or restrict the launch."]],
    events: [[27, "Inquiry upgraded to a formal investigation"]]
  },
  {
    id: 9003, title: "Social: TSLA robotaxi launch", category: "social", symbols: ["TSLA"], source: "social", platform: "grok", from: 6, to: 45, risk: () => "low",
    attention: (d) => 14 + bump(d, 26, 4, 18) + bump(d, 43, 5, 46), sentiment: (d) => 4 + bump(d, 30, 8, 16) + bump(d, 44, 5, 22),
    versions: [
      [6, "Launch timing speculation", "Created from the FSD rollout discussion."],
      [24, "Launch date confirmed", "A company statement gave the city and the date."],
      [39, "Commercial rides live", "The launch happened; evidence moved from statements to observations."]
    ],
    stage: (d) => (d < 10 ? "new" : d < 24 ? "developing" : "active"),
    predecessors: [[22, "Social: FSD v12 rollout", "merged", 9001]],
    relations: [
      [6, "TSLA", "ticker", "supports", 80, "The launch is the main near-term catalyst cited for the stock."],
      [12, "News: FSD regulatory probe", "topic", "opposes", 55, "The inquiry is the principal counter-argument raised in launch discussion."],
      [30, "Social: Humanoid robot demo", "topic", "supports", 35, "The same accounts promote both as parts of one autonomy story."],
      [38, "Robotaxi unit economics", "topic", "supports", 40, "Analyst notes on per-mile pricing are starting to circulate."],
      [40, "Social: Robotaxi safety incidents", "topic", "opposes", 45, "Intervention footage is used to question the pace of expansion."]
    ],
    events: [[24, "Launch date confirmed"], [39, "First paid rides"], [50, "Second city expected"]],
    outlook: ["rising", "steady", "medium", "A second city is expected within the week."]
  },
  {
    id: 9004, title: "News: NVDA earnings beat", category: "ticker", symbols: ["NVDA"], source: "news", platform: "gemini", from: 14, to: 45, risk: () => "low",
    attention: (d) => 8 + bump(d, 24, 3.5, 56), sentiment: (d) => 30 + bump(d, 24, 5, 18) - Math.max(0, d - 30) * 0.5,
    versions: [[14, "Run-up to results", "Initial version."], [24, "Results above consensus", "The results were published."]],
    stage: (d) => (d < 22 ? "developing" : d < 32 ? "active" : "fading"),
    relations: [[14, "NVDA", "ticker", "supports", 85, "Results and guidance above consensus."]],
    events: [[24, "NVDA results"]],
    outlook: ["fading", "steady", "high", "No further scheduled catalyst."]
  },
  {
    id: 9005, title: "News: Chip export controls", category: "general", symbols: [], source: "news", platform: "gemini", from: 4, to: 45, risk: () => "low",
    attention: (d) => 16 + bump(d, 16, 6, 26) + bump(d, 33, 4, 12), sentiment: (d) => -30 + bump(d, 40, 8, 10),
    versions: [[4, "Draft rule reported", "Initial version."]],
    stage: (d) => (d < 10 ? "developing" : d < 30 ? "active" : "fading"),
    relations: [[4, "NVDA", "ticker", "opposes", 60, "The draft rule would limit shipments of the highest-margin parts."]],
    outlook: ["fading", "improving", "low", "Coverage is thinning ahead of the comment deadline."]
  },
  {
    id: 9006, title: "News: Fed rate-cut odds", category: "general", symbols: [], source: "news", platform: "chatgpt", from: 0, to: 45, risk: () => "low",
    attention: (d) => 24 + bump(d, 10, 5, 18) + bump(d, 34, 6, 12), sentiment: (d) => 6 + bump(d, 12, 6, 14) - bump(d, 36, 6, 10),
    versions: [[0, "December cut priced in", "Initial version."]],
    stage: () => "standing",
    relations: [[0, "Social: Retail short squeeze", "topic", "supports", 30, "Easier policy expectations are cited by accounts promoting squeeze candidates."]],
    events: [[52, "FOMC decision"]],
    outlook: ["rising", "steady", "medium", "The decision is a week away."]
  },
  {
    id: 9007, title: "Social: Retail short squeeze", category: "social", symbols: ["GME"], source: "social", platform: "grok", from: 0, to: 45, risk: (d) => (d < 20 ? "high" : "medium"),
    attention: (d) => 8 + bump(d, 7, 4, 40), sentiment: (d) => 40 - d * 1.1,
    versions: [[0, "Squeeze candidates circulating", "Initial version."]],
    stage: (d) => (d < 12 ? "active" : "fading"),
    relations: [[0, "GME", "ticker", "supports", 50, "The most-mentioned candidate."]],
    outlook: ["fading", "worsening", "medium", "Posting volume has fallen for three weeks."]
  },
  {
    id: 9008, title: "Social: AI capex scepticism", category: "social", symbols: ["NVDA", "MSFT"], source: "social", platform: "grok", from: 18, to: 45, risk: () => "high",
    attention: (d) => 8 + bump(d, 44, 6, 52), sentiment: (d) => -8 - bump(d, 44, 8, 30),
    versions: [[18, "Spending questioned", "Initial version."], [38, "Guidance cut cited", "A supplier's lower capital-spending guidance became the central claim."]],
    stage: (d) => (d < 26 ? "new" : d < 38 ? "developing" : "active"),
    relations: [
      [18, "NVDA", "ticker", "opposes", 70, "The thesis is a direct challenge to demand for accelerators."],
      [26, "News: NVDA earnings beat", "topic", "opposes", 50, "Cited as the bull case the sceptics are arguing against."],
      [34, "News: Chip export controls", "topic", "supports", 45, "Both are used as reasons to expect lower orders."]
    ],
    events: [[38, "Supplier cuts capital-spending guidance"]],
    outlook: ["rising", "worsening", "medium", "Several large accounts picked the theme up this week."]
  },
  {
    id: 9009, title: "Social: Humanoid robot demo", category: "social", symbols: ["TSLA"], source: "social", platform: "grok", from: 28, to: 45, risk: () => "high",
    referenceName: "Tesla humanoid robot demo",
    attention: (d) => 10 + bump(d, 42, 5, 24), sentiment: (d) => -4 + (d - 28) * 1.3,
    versions: [[28, "Demo clip circulating", "Initial version."]],
    stage: (d) => (d < 36 ? "new" : "developing"),
    events: [[43, "Robot demo livestream"]],
    relations: [[28, "TSLA", "ticker", "supports", 45, "Presented as an additional product line."]],
    outlook: ["rising", "steady", "low", "The clip is still spreading, with no independent confirmation."]
  },
  {
    id: 9010, title: "Social: Robotaxi safety incidents", category: "social", symbols: ["TSLA"], source: "social", platform: "grok", from: 38, to: 45, risk: () => "medium",
    attention: (d) => 12 + (d - 38) * 2.4, sentiment: (d) => -18 - (d - 38) * 1.4,
    versions: [[38, "Early incident reports", "Split from the launch topic once rides began."]],
    stage: () => "new",
    predecessors: [[38, "Social: TSLA robotaxi launch", "split", 9003]],
    relations: [[38, "News: FSD regulatory probe", "topic", "supports", 60, "Footage is being forwarded to the regulator's account."]],
    outlook: ["rising", "worsening", "low", "Isolated clips so far, none verified."]
  },
  {
    // The same story as 9009, opened by a news run under another title: the page offers the two as possible duplicates.
    id: 9011, title: "News: Optimus robot showcase", category: "ticker", symbols: ["TSLA"], source: "news", platform: "gemini", from: 36, to: 45, risk: () => "low",
    referenceName: "Tesla Optimus humanoid robot showcase",
    attention: (d) => 8 + (d - 36) * 1.2, sentiment: (d) => 4 + (d - 36) * 0.6,
    versions: [[36, "Showcase covered by the trade press", "Initial version."]],
    stage: () => "new",
    events: [[43, "Robot demo livestream"]],
    relations: [[36, "TSLA", "ticker", "supports", 35, "Covered as a possible second product line."]],
    outlook: ["steady", "steady", "low", "Coverage repeats the company's own footage."]
  }
];

// Decisions already taken on pairs of sample topics, by the day they were taken.
const DECISIONS = [
  { id: 1, a: 9001, b: 9003, decision: "merged", into: 9003, decidedBy: "ai", decider: "grok", score: 0.58, day: 22, reason: "The rollout discussion became part of the launch story." },
  { id: 2, a: 9002, b: 9010, decision: "separate", into: null, decidedBy: "ai", decider: "grok", score: 0.41, day: 40, reason: "The probe is the regulator's process; the incidents are individual events." }
];

const DETAIL = {
  9009: {
    analysis:
      "A clip of the humanoid robot folding laundry at the demo is spreading quickly. Accounts close to the company present the robot as a second product line; sceptics point out that the demo may have been remotely operated and that no independent observer was present. No production date or price has been confirmed."
  },
  9011: {
    analysis:
      "Trade press covered the humanoid robot showcase using the company's own footage of the robot folding laundry. Reports note that the demo was not independently observed and that remote operation has not been ruled out. The company gave no production date or price."
  },
  9003: {
    analysis:
      "Discussion has moved from whether the launch would happen to how fast it can expand. The first paid rides drew broadly positive first-hand accounts; the most-shared critical posts concern interventions at unprotected left turns. The company has confirmed the first city and fare structure. Claims of a 500-vehicle fleet at launch are unverified. Compared with the previous run, attention is higher and sentiment is little changed. A regulatory restriction, or a verified injury incident, would change the view.",
    confirmed: [
      { text: "The company confirmed the first city and the date of commercial service.", source: "Company statement", date: -21, url: "https://example.com/sample-statement" },
      { text: "Paid rides began on the confirmed date.", source: "Newswire report", date: -6 }
    ],
    unconfirmed: [
      { text: "A fleet of 500 vehicles at launch.", source: "Widely shared post", date: -5 },
      { text: "A second city within two weeks." }
    ],
    voices: [
      { name: "@sample_ev_analyst", kind: "account", note: "First detailed ride report; high reach." },
      { name: "@sample_safety_watch", kind: "account", note: "Collects intervention footage." },
      { name: "Sample Newswire", kind: "outlet", note: "Confirmed the fare structure." }
    ]
  }
};

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export function sampleTopicRadar(now = Date.now()) {
  const today = Math.floor(now / DAY) * DAY;
  const dayMs = (day) => today - (45 - day) * DAY;
  let nextId = 1;
  const topics = TOPICS.map((topic, topicIndex) => {
    const snapshots = [];
    for (let day = topic.from; day <= Math.min(topic.to, 45); day += 1) {
      const weekday = new Date(dayMs(day)).getUTCDay();
      if ((weekday === 0 || weekday === 6) && day !== topic.to) continue;
      const wobble = Math.sin(day * 1.7 + topicIndex * 2.1) * 2.2;
      const versionIndex = topic.versions.findLastIndex(([start]) => start <= day);
      const [, versionTitle, versionReason] = topic.versions[versionIndex];
      const opening = !snapshots.some((snapshot) => snapshot.version === versionIndex + 1);
      const last = day === Math.min(topic.to, 45);
      const extra = last ? DETAIL[topic.id] : null;
      const dated = (items = []) => items.map((item) => ({ ...item, ...(item.date != null ? { date: isoDay(today + item.date * DAY) } : {}) }));
      const [attentionOutlook, sentimentOutlook, outlookConviction, outlookReason] = topic.outlook ?? [];
      snapshots.push({
        id: nextId++,
        topicId: topic.id,
        recordedAt: new Date(dayMs(day) + 12.25 * 3_600_000 > now ? now - 60_000 : dayMs(day) + 12.25 * 3_600_000).toISOString(),
        platform: topic.platform,
        sourceType: topic.source,
        attention: Math.round(clamp(topic.attention(day) + wobble, 0, 100)),
        attentionBasis: "estimated",
        netSentiment: Math.round(clamp(topic.sentiment(day) + wobble * 1.4, -100, 100)),
        manipulationRisk: topic.risk(day),
        stage: topic.stage(day),
        version: versionIndex + 1,
        versionTitle,
        versionReason: opening ? versionReason : null,
        attentionOutlook: attentionOutlook ?? null,
        sentimentOutlook: sentimentOutlook ?? null,
        outlookConviction: outlookConviction ?? null,
        outlookReason: outlookReason ?? null,
        analysis: last ? extra?.analysis ?? `Sample analysis for ${topic.title}. A real run replaces this with the AI's detailed read.` : undefined,
        detail: {
          ...(last ? { confirmed: dated(extra?.confirmed), unconfirmed: dated(extra?.unconfirmed), voices: extra?.voices ?? [] } : {}),
          events: (topic.events ?? []).filter(([eventDay]) => eventDay <= day + 14).map(([eventDay, label]) => ({ date: isoDay(dayMs(eventDay)), label })),
          relations: (topic.relations ?? [])
            .filter(([since]) => since <= day)
            .map(([since, target, targetType, direction, strength, reason]) => {
              const grown = Math.round(strength * Math.min(1, 0.6 + 0.04 * (day - since)));
              const known = TOPICS.find((other) => other.title === target);
              return {
                target,
                targetType,
                ...(targetType === "topic" ? { targetId: known?.id ?? null } : {}),
                direction,
                strength: grown,
                value: Number(((direction === "supports" ? 1 : -1) * (grown / 100)).toFixed(2)),
                reason,
                sources: last ? [`Sample source, ${isoDay(dayMs(day - 2))}`] : []
              };
            }),
          predecessors: (topic.predecessors ?? []).filter(([since]) => since <= day).map(([, title, relation, topicId]) => ({ title, relation, topicId })),
          ...(topic.referenceName ? { referenceName: topic.referenceName } : {})
        }
      });
    }
    return {
      id: topic.id,
      title: topic.title,
      category: topic.category,
      symbols: topic.symbols,
      status: topic.to >= 45 ? "active" : "archived",
      weight: 50,
      bullishScore: 50,
      bearishScore: 50,
      updatedAt: snapshots.at(-1).recordedAt,
      snapshots
    };
  });
  const mergeDecisions = DECISIONS.map((item) => ({
    id: item.id,
    topicAId: item.a,
    topicBId: item.b,
    decision: item.decision,
    intoTopicId: item.into,
    decidedBy: item.decidedBy,
    decider: item.decider,
    score: item.score,
    reason: item.reason,
    decidedAt: new Date(dayMs(item.day) + 12.5 * 3_600_000).toISOString()
  }));
  return {
    available: true,
    sample: true,
    generatedAt: new Date(now).toISOString(),
    days: 100,
    topics,
    topicIndex: topics.map((topic) => ({ id: topic.id, title: topic.title, status: topic.status })),
    similar: suggestTopicMerges(topics, { decisions: mergeDecisions, now }),
    mergeDecisions
  };
}
