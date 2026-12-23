import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AI_SCHEDULE_TEMPLATES,
  DESK_LANES,
  HEDGEHUB_MCP_TOOLS,
  TEMPLATE_GROUPS,
  defaultTemplateValues,
  describeSchedule,
  deskAnchors,
  deskLane,
  getTemplate,
  renderTemplate,
  resolveTemplateValues,
  scheduleHint,
  templateVariables
} from "../shared/aiScheduleTemplates.js";
import { MARKET_TOPIC_CATEGORIES, MARKET_TOPIC_STATUS_FILTERS, topicSentiment } from "../shared/marketTopics.js";

// Templates whose required fields have no sensible default need a sample to render.
const SAMPLES = {
  "position-risk": { positions: "Short put TSLA exp 2026-11-21 strike 350\nCovered call AAPL exp 2026-11-14 strike 240" },
  "trigger-watchdog": { triggers: "TSLA: closes below its 200-day moving average\nMarket: VIX closes above 30" }
};
const render = (template, overrides = {}, options) =>
  renderTemplate(template, { ...SAMPLES[template.id], ...overrides }, options);
// Every template keeps AI topics except the standalone ones (the Seeking Alpha brief), which have their own tests.
const TOPIC_TEMPLATES = AI_SCHEDULE_TEMPLATES.filter((template) => !template.standalone);

test("templates have unique ids, known groups and complete definitions", () => {
  const ids = AI_SCHEDULE_TEMPLATES.map((template) => template.id);
  assert.equal(new Set(ids).size, ids.length);
  const groups = new Set(TEMPLATE_GROUPS.map((group) => group.id));
  for (const template of AI_SCHEDULE_TEMPLATES) {
    assert.ok(groups.has(template.group), `${template.id}: unknown group`);
    assert.ok(template.title && template.summary, `${template.id}: needs a title and summary`);
    assert.equal(typeof template.body, "function");
    assert.equal(typeof template.cap, "function");
    assert.equal(typeof template.schedule, "function");
    const keys = templateVariables(template).map((variable) => variable.key);
    assert.equal(new Set(keys).size, keys.length, `${template.id}: duplicate variable keys`);
    if (template.queueable) assert.ok(template.taskCadence, `${template.id}: queueable templates need a taskCadence`);
  }
  assert.ok(getTemplate("queue-runner"));
  assert.equal(getTemplate("nope"), null);
});

test("every template renders with its defaults and produces clean, pasteable ASCII", () => {
  for (const template of AI_SCHEDULE_TEMPLATES) {
    for (const mode of ["schedule", "task"]) {
      const result = render(template, {}, { mode });
      assert.ok(result.ok, `${template.id} (${mode}): ${JSON.stringify(result.errors)}`);
      assert.doesNotMatch(result.text, /undefined|NaN|\[object|\$\{|\{\{/, `${template.id} (${mode}) has a template leftover`);
      assert.match(result.text, /^[\x09\x0a\x20-\x7e]+$/, `${template.id} (${mode}) has non-ASCII characters`);
      // The desk prompts carry the lane map and the lifecycle rules, and the radar prompt the snapshot field guide,
      // so they are allowed to run longer.
      const limit = ["desk", "radar"].includes(template.group) && mode === "schedule" ? 9500 : 7000;
      assert.ok(result.text.length < limit, `${template.id} (${mode}) is ${result.text.length} characters`);
    }
  }
});

test("prompts only name real connector tools, and those tools exist in the MCP server", () => {
  const server = readFileSync(new URL("../mcp-server/src/server.js", import.meta.url), "utf8");
  for (const tool of HEDGEHUB_MCP_TOOLS) {
    assert.match(server, new RegExp(`registerTool\\(\\s*"${tool}"`), `${tool} is not registered by the MCP server`);
  }
  const known = new Set(HEDGEHUB_MCP_TOOLS);
  for (const template of AI_SCHEDULE_TEMPLATES) {
    for (const includeQueue of [false, true]) {
      if (template.queueRunner && includeQueue) continue;
      const { text } = render(template, { includeQueue });
      for (const [name] of text.matchAll(/\b(?:list|upsert|get|complete|create|delete|update)_[a-z_]+\b/g)) {
        assert.ok(known.has(name), `${template.id} mentions unknown tool ${name}`);
      }
      if (!template.standalone) assert.match(text, /upsert_market_topic/);
    }
  }
});

test("every prompt loads only the active topics, and the connector offers that filter", () => {
  const server = readFileSync(new URL("../mcp-server/src/server.js", import.meta.url), "utf8");
  const listTool = server.slice(server.indexOf('"list_market_topics"'), server.indexOf('"upsert_market_topic"'));
  for (const filter of ["status", "category", "symbol"]) {
    assert.match(listTool, new RegExp(`\\b${filter}: z`), `list_market_topics has no ${filter} input`);
  }
  assert.ok(MARKET_TOPIC_STATUS_FILTERS.includes("active"));

  for (const template of TOPIC_TEMPLATES) {
    for (const includeQueue of [false, true]) {
      if (template.queueRunner && includeQueue) continue;
      const { text } = render(template, { includeQueue });
      assert.match(text, /Before anything else call list_market_topics with status "active" \(/, `${template.id} must ask for active topics`);
      for (const [, status] of text.matchAll(/list_market_topics with status "(\w+)"/g)) {
        assert.ok(MARKET_TOPIC_STATUS_FILTERS.includes(status), `${template.id}: "${status}" is not a status filter`);
      }
      assert.doesNotMatch(text, /status is "archived"|ignore archived/i, `${template.id} still talks about skipping archived topics`);
    }
  }

  // A queued task can point at a topic that has since been archived: the runner is told where to look for it.
  const runner = render(getTemplate("queue-runner")).text;
  assert.match(runner, /it was archived: call list_market_topics with status "archived"/);
  assert.match(render(getTemplate("weekly-sweep"), { includeQueue: true }).text, /it was archived, so call list_market_topics with status "archived"/);
  assert.match(render(getTemplate("weekly-sweep")).text, /holds active topics only; saving a title that matches an archived topic revives it/);
  assert.match(render(getTemplate("topic-review")).text, /list you loaded \(active ones only\)/);

  // Task mode is only instruction text: it never calls the list itself.
  assert.doesNotMatch(render(getTemplate("weekly-sweep"), {}, { mode: "task" }).text, /list_market_topics/);
});

test("categories named in prompts are valid HedgeHub categories, and the rules cover all of them", () => {
  for (const template of AI_SCHEDULE_TEMPLATES) {
    const { text } = render(template);
    for (const [, word] of text.matchAll(/category (\w+)/g)) {
      if (["and", "that"].includes(word)) continue;
      assert.ok(MARKET_TOPIC_CATEGORIES.includes(word), `${template.id}: "${word}" is not a topic category`);
    }
  }
  const { text } = render(getTemplate("weekly-sweep"));
  for (const category of MARKET_TOPIC_CATEGORIES) assert.match(text, new RegExp(`\\b${category}\\b`));
});

test("the scoring guidance in the rules matches how HedgeHub reads bullish and bearish scores", () => {
  const { text } = render(getTemplate("weekly-sweep"));
  assert.match(text, /\+15 reads Bullish, \+40 Strong bullish/);
  assert.equal(topicSentiment({ bullishScore: 15, bearishScore: 0 }), "Bullish");
  assert.equal(topicSentiment({ bullishScore: 14, bearishScore: 0 }), "Neutral");
  assert.equal(topicSentiment({ bullishScore: 40, bearishScore: 0 }), "Strong bullish");
  assert.equal(topicSentiment({ bullishScore: 0, bearishScore: 40 }), "Strong bearish");
});

test("the queue block and queue tools appear only when asked for (or for the runner itself)", () => {
  const sweep = getTemplate("weekly-sweep");
  const plain = render(sweep).text;
  assert.doesNotMatch(plain, /get_next_analysis_task|complete_analysis_task|HEDGEHUB TASK QUEUE/);

  const withQueue = render(sweep, { includeQueue: true }).text;
  assert.match(withQueue, /FIRST: HEDGEHUB TASK QUEUE/);
  assert.match(withQueue, /get_next_analysis_task/);
  assert.match(withQueue, /complete_analysis_task/);
  assert.ok(withQueue.indexOf("FIRST: HEDGEHUB TASK QUEUE") < withQueue.indexOf("WEEKLY TOPIC SWEEP"));

  const runner = render(getTemplate("queue-runner")).text;
  assert.match(runner, /get_next_analysis_task/);
  assert.doesNotMatch(runner, /FIRST: HEDGEHUB TASK QUEUE/);
  assert.ok(!templateVariables(getTemplate("queue-runner")).some((variable) => variable.key === "includeQueue"));
});

test("task mode is the instruction text plus compact rules, without the scheduled-run framing", () => {
  const result = render(getTemplate("stock-topic"), { includeQueue: true, extra: "Skip crypto." }, { mode: "task" });
  assert.ok(result.ok);
  assert.match(result.text, /^SINGLE-TOPIC TRACKER/);
  assert.match(result.text, /EXTRA INSTRUCTIONS FROM ME\nSkip crypto\./);
  assert.match(result.text, /Write at most 1 topic\./);
  assert.match(result.text, /TOPIC RULES \(upsert_market_topic, send every field\)/); // the compact version
  assert.doesNotMatch(result.text, /unattended scheduled run|HEDGEHUB TASK QUEUE|importance x certainty/);
  assert.ok(result.text.length < render(getTemplate("stock-topic")).text.length);
});

test("shorter rules keep the essentials and trim the prompt", () => {
  const sweep = getTemplate("weekly-sweep");
  const full = render(sweep).text;
  const short = render(sweep, { compact: true }).text;
  assert.ok(short.length < full.length - 800, `${short.length} vs ${full.length}`);
  assert.match(short, /TOPIC RULES \(upsert_market_topic, send every field\)/);
  assert.match(short, /weight 1-100/);
  assert.match(short, /bullishScore and bearishScore 0-100/);
  assert.match(short, /Write at most 20 topics\./);
  assert.doesNotMatch(short, /importance x certainty/);
  assert.match(short, /UNATTENDED|unattended scheduled run/i); // the framing stays
});

test("the connector name, extra instructions and the write cap flow into the prompt", () => {
  const result = render(getTemplate("stock-overview"), { connector: "Hedgehog", extra: "Write in Chinese.", tickers: "tsla, nvda", drivers: 2 });
  assert.match(result.text, /through my "Hedgehog" connector/);
  assert.match(result.text, /EXTRA INSTRUCTIONS FROM ME\nWrite in Chinese\./);
  assert.match(result.text, /PER-STOCK OVERALL TRACKING - TSLA, NVDA/);
  assert.match(result.text, /Write at most 6 topics in this run/); // 2 stocks x (1 anchor + 2 drivers)
});

test("tickers are normalised and validated, numbers clamped, required fields enforced", () => {
  const overview = getTemplate("stock-overview");
  assert.deepEqual(resolveTemplateValues(overview, { tickers: " tsla ,brk.b; TSLA" }).values.tickers, ["TSLA", "BRK.B"]);
  assert.match(resolveTemplateValues(overview, { tickers: "TSLA, $BAD" }).errors.tickers, /invalid symbol: \$BAD/i);
  assert.match(resolveTemplateValues(overview, { tickers: "" }).errors.tickers, /at least one/i);
  assert.match(resolveTemplateValues(overview, { tickers: "A,B,C,D,E,F,G,H,I" }).errors.tickers, /At most 8/);
  assert.equal(resolveTemplateValues(overview, { drivers: 99 }).values.drivers, 6);
  assert.equal(resolveTemplateValues(overview, { drivers: -3 }).values.drivers, 0);
  assert.match(resolveTemplateValues(overview, { drivers: "many" }).errors.drivers, /number/);
  assert.equal(resolveTemplateValues(overview, { horizon: "forever" }).values.horizon, "30 days");

  const single = getTemplate("stock-topic");
  assert.match(resolveTemplateValues(single, { ticker: "TSLA, NVDA" }).errors.ticker, /At most 1 ticker/);
  assert.equal(resolveTemplateValues(single, { theme: 'Robotaxi "FSD"\n rollout' }).values.theme, "Robotaxi 'FSD' rollout");
  assert.match(resolveTemplateValues(single, { theme: "  " }).errors.theme, /Required/);

  for (const id of ["position-risk", "trigger-watchdog"]) {
    const result = renderTemplate(getTemplate(id), {});
    assert.equal(result.ok, false);
    assert.equal(result.text, "");
    assert.ok(Object.keys(result.errors).length);
  }
  assert.ok(defaultTemplateValues(overview).tickers);
});

test("daily pulse: fixed, date-free titles; only the chosen topics; market and session change the wording", () => {
  const pulse = getTemplate("daily-market-pulse");
  const full = render(pulse).text;
  const titles = [...full.matchAll(/^- "([^"]+)" \(category (\w+)\)/gm)];
  assert.equal(titles.length, 7);
  for (const [, title, category] of titles) {
    assert.doesNotMatch(title, /\d/, `title "${title}" must not carry a date`);
    assert.ok(MARKET_TOPIC_CATEGORIES.includes(category));
  }
  assert.match(full, /US equities: trend and breadth/);
  assert.match(full, /pre-market/i);

  const some = render(pulse, { slots: ["fx", "oil"], breakingMax: 0, market: "europe", session: "close" }).text;
  assert.match(some, /"Dollar and FX" \(category forex\)/);
  assert.match(some, /"Oil and energy" \(category commodity\)/);
  assert.doesNotMatch(some, /Gold and metals|volatility regime|Breaking:/);
  assert.match(some, /After-close recap/);
  assert.match(some, /Write at most 2 topics in this run/);
  assert.match(render(pulse, { market: "europe" }).text, /UK\/Europe equities: trend and breadth/);
  assert.match(resolveTemplateValues(pulse, { slots: [] }).errors.slots, /Pick at least one/);
});

test("optional blocks follow their switches", () => {
  const overview = getTemplate("stock-overview");
  assert.match(render(overview, { includeOptions: true }).text, /For options traders/);
  assert.doesNotMatch(render(overview, { includeOptions: false }).text, /For options traders/);
  assert.doesNotMatch(render(overview, { drivers: 0 }).text, /Driver topics/);

  const single = getTemplate("stock-topic");
  assert.match(render(single).text, /pick the three most important/);
  assert.match(render(single, { triggers: "A regulator ruling" }).text, /Signals that should move the scores sharply \(check each one\):\n- A regulator ruling/);

  const social = getTemplate("social-pulse");
  assert.doesNotMatch(render(social).text, /Always check/);
  assert.match(render(social, { watch: "gme, amc" }).text, /Always check GME, AMC/);
});

test("schedule hints convert the market clock to the viewer's time zone, including DST gaps", () => {
  const weekdaysEt = { kind: "at", time: "08:00", days: [1, 2, 3, 4, 5], note: "before the US open", zone: "America/New_York" };
  const bst = new Date("2026-10-15T12:00:00Z"); // UK on BST, US on EDT: 5 hours apart
  const gmt = new Date("2026-10-28T12:00:00Z"); // UK back on GMT, US still on EDT: 4 hours apart

  const london = describeSchedule(weekdaysEt, { timeZone: "Europe/London", now: bst });
  assert.equal(london.cron, "0 13 * * 1-5");
  assert.match(london.text, /^Weekdays at 13:00 \(08:00 ET, before the US open\)$/);
  assert.equal(describeSchedule(weekdaysEt, { timeZone: "Europe/London", now: gmt }).cron, "0 12 * * 1-5");
  assert.equal(describeSchedule(weekdaysEt, { timeZone: "America/New_York", now: bst }).cron, "0 8 * * 1-5");

  // Sunday 18:00 ET is already Monday morning in Singapore: the day moves with the clock.
  const sunday = { kind: "at", time: "18:00", days: [0], note: "Sunday evening", zone: "America/New_York" };
  const singapore = describeSchedule(sunday, { timeZone: "Asia/Singapore", now: bst });
  assert.equal(singapore.cron, "0 6 * * 1");
  assert.match(singapore.text, /^Mondays at 06:00 \(18:00 ET, Sunday evening\)$/);

  const hourly = { kind: "hourly", fromHour: 10, toHour: 16, days: [1, 2, 3, 4, 5], note: "US market hours", zone: "America/New_York" };
  assert.equal(describeSchedule(hourly, { timeZone: "Europe/London", now: bst }).cron, "0 15-21 * * 1-5");
  assert.equal(describeSchedule(hourly, { timeZone: "Asia/Singapore", now: bst }).cron, null); // wraps past local midnight

  assert.equal(describeSchedule({ kind: "every", hours: 3 }).cron, "0 */3 * * *");
  assert.equal(describeSchedule({ kind: "once", note: "One time." }).cron, null);
  assert.equal(describeSchedule(weekdaysEt, { timeZone: "Not/AZone", now: bst }).cron, "0 12 * * 1-5"); // falls back to UTC
});

test("every template has a schedule hint, and the pulse follows its market", () => {
  for (const template of AI_SCHEDULE_TEMPLATES) {
    const { values } = resolveTemplateValues(template, SAMPLES[template.id]);
    const hint = scheduleHint(template, values, { timeZone: "Europe/London", now: new Date("2026-10-15T12:00:00Z") });
    assert.ok(hint.text, `${template.id} has no schedule text`);
  }
  const pulse = getTemplate("daily-market-pulse");
  const at = (raw) =>
    scheduleHint(pulse, resolveTemplateValues(pulse, raw).values, { timeZone: "Europe/London", now: new Date("2026-10-15T12:00:00Z") });
  assert.equal(at({ market: "us", session: "premarket" }).cron, "0 13 * * 1-5");
  assert.equal(at({ market: "us", session: "close" }).cron, "45 21 * * 1-5");
  assert.equal(at({ market: "europe", session: "premarket" }).cron, "0 7 * * 1-5");
});

// ---- daily desk: one lane per AI platform ----------------------------------------------------------------------
const DESK_IDS = ["desk-chatgpt", "desk-grok", "desk-claude", "desk-gemini"];
const desk = (id) => getTemplate(id);

test("daily desk: one template per platform, each speaking for its own lane", () => {
  assert.deepEqual(
    AI_SCHEDULE_TEMPLATES.filter((template) => template.group === "desk").map((template) => template.id),
    DESK_IDS
  );
  assert.equal(TEMPLATE_GROUPS[0].id, "desk");
  for (const [laneId, lane] of Object.entries(DESK_LANES)) {
    const template = desk(`desk-${laneId}`);
    assert.equal(template.platform, lane.name);
    assert.equal(template.queueable, false, "a lane needs its own platform's clock");
    assert.ok(!templateVariables(template).some((variable) => variable.key === "compact"));
    const { text } = render(template);
    assert.match(text, new RegExp(`You are ${lane.name}\\.`));
    assert.match(text, new RegExp(`Write only in your lane \\(${lane.duty}\\)`));
    assert.match(text, new RegExp(`by ${lane.name}\\. Stage: <stage>\\. Next check:`));
    // Every prompt carries the same lane map, so no platform has to guess who owns a topic.
    for (const other of Object.values(DESK_LANES)) {
      assert.match(text, new RegExp(`^- ${other.name}, ${other.duty}: `, "m"), `${template.id} does not list ${other.name}`);
    }
    for (const anchor of Object.values(deskAnchors())) assert.ok(text.includes(`Anchor "${anchor}".`), `${template.id}: no anchor ${anchor}`);
    assert.ok(text.includes(`YOUR ANCHOR: "${deskAnchors()[laneId]}"`), `${template.id} does not describe its own anchor`);
  }
});

test("daily desk: the lane map in the prompts matches deskLane, and no topic has two owners", () => {
  const owner = (title, category) => deskLane({ title, category });
  // The topics in the list today.
  assert.equal(owner("US 10Y Treasury yield", "general"), "chatgpt");
  assert.equal(owner("Oil and gold", "commodity"), "chatgpt");
  assert.equal(owner("US dollar and USD/JPY", "forex"), "chatgpt");
  assert.equal(owner("TSLA and NVDA", "ticker"), "claude");
  assert.equal(owner("Retail sentiment on TSLA and NVDA", "social"), "grok");
  // The prefix wins over the category.
  assert.equal(owner("Event: TSLA earnings", "ticker"), "gemini");
  assert.equal(owner("Event: US CPI", "general"), "gemini");
  assert.equal(owner("News: chip export rules", "general"), "gemini");
  assert.equal(owner("Thesis: AI capex payback", "general"), "claude");
  assert.equal(owner("social: meme squeeze", "ticker"), "grok");
  assert.equal(owner("TSLA: overall outlook", "ticker"), "claude");
  // Every anchor belongs to the lane that writes it.
  const anchors = deskAnchors({ hubAnchor: "US market risk regime" });
  assert.equal(owner(anchors.chatgpt, "general"), "chatgpt");
  assert.equal(owner(anchors.grok, "social"), "grok");
  assert.equal(owner(anchors.gemini, "general"), "gemini");
  assert.equal(owner(anchors.claude, "general"), "claude");
  // The prefixes deskLane knows are the ones the prompts name.
  const { text } = render(desk("desk-chatgpt"));
  for (const prefix of ["Social:", "News:", "Event:", "Thesis:", "Research:"]) assert.ok(text.includes(`"${prefix}"`), prefix);
});

test("daily desk: every lane adds topics, follows them through the lifecycle and proves its writes", () => {
  for (const id of DESK_IDS) {
    const { text } = render(desk(id));
    for (const stage of ["standing", "new", "developing", "active", "fading", "resolved"]) {
      assert.match(text, new RegExp(`^- ${stage}: `, "m"), `${id}: no ${stage} stage`);
    }
    assert.match(text, /handle each unresolved topic of yours whose Next check is today or earlier/);
    // A resolved topic is saved once and then left to archive: a dated Next check would bring it back every run.
    assert.ok(text.includes('the outcome and "Next check: none", then never save it again'));
    assert.match(text, /skip resolved topics whatever their Next check says/);
    assert.ok(text.includes("Next check: <YYYY-MM-DD, or none when resolved>"));
    assert.match(text, /re-save any unresolved topic whose updatedAt is over 10 days old/);
    assert.match(text, /HedgeHub archives a topic 30 days after its last update/);
    assert.match(text, /call list_market_topics with status "archived" once: if it ever existed, reuse that exact title/);
    assert.match(text, /Then call list_market_topics with status "active" again and confirm each topic you wrote/);
    assert.match(text, /^STEP 1: TRIAGE/m);
    assert.match(text, /collect the flags addressed to (ChatGPT|Grok|Claude|Gemini) from the other three anchors/);
    assert.match(text, /Flags raised, Flags handled/);
    assert.match(text, /\+15 reads Bullish, \+40 Strong bullish/);
    assert.doesNotMatch(text, /DRY RUN/);
    assert.match(render(desk(id), { runMode: "dry" }).text, /DRY RUN: do every step, but do not call upsert_market_topic/);
  }
  // Each lane has its own way of adding topics.
  assert.match(render(desk("desk-chatgpt")).text, /- NEW \(at most 2\): a market-wide driver/);
  assert.match(render(desk("desk-grok")).text, /- NEW \(at most 3\): nothing covers it.*Title "Social: <theme>", category social/);
  assert.match(render(desk("desk-claude")).text, /- NEW \(at most 2, drivers and theses together\)/);
  assert.match(render(desk("desk-gemini")).text, /becomes "News: <story>" \(at most 2 new per run\)/);
  assert.match(render(desk("desk-gemini")).text, /save the same title again as new/);
  // The overall view watches the other lanes.
  assert.match(render(desk("desk-chatgpt")).text, /Lane health: read the "As of" date of the other three anchors/);
});

test("daily desk: fields flow into the prompts, and the four prompts stay in step", () => {
  for (const id of DESK_IDS) {
    const { text } = render(desk(id), { hubAnchor: "UK market regime", connector: "Hedgehub-mcp", refreshDays: 7 });
    assert.match(text, /Anchor "UK market regime"\./, `${id} must know the overall-view anchor`);
    assert.match(text, /through the "Hedgehub-mcp" connector/);
    assert.match(text, /updatedAt is over 7 days old/);
  }
  assert.match(render(desk("desk-chatgpt"), { session: "close" }).text, /After-close recap/);
  assert.doesNotMatch(render(desk("desk-chatgpt"), { tickers: "" }).text, /I trade/);
  assert.match(render(desk("desk-grok"), { tickers: "gme, amc" }).text, /Always check GME, AMC, even when quiet/);
  assert.match(render(desk("desk-claude"), { tickers: "aapl", deepDives: 1 }).text, /CLAUDE DAILY DESK - DEEP RESEARCH - AAPL\n.*1 subject researched properly/);
  assert.doesNotMatch(render(desk("desk-claude"), { drivers: 0 }).text, /- Drivers:/);
  assert.match(resolveTemplateValues(desk("desk-claude"), { tickers: "" }).errors.tickers, /at least one/i);
  assert.doesNotMatch(render(desk("desk-gemini"), { factChecks: 0 }).text, /Fact check: take the/);
  assert.match(render(desk("desk-gemini"), { market: "europe" }).text, /what moved UK\/Europe markets/);
  // Claude can also work the research questions queued in HedgeHub.
  const queued = render(desk("desk-claude"), { includeQueue: true }).text;
  assert.match(queued, /tools: list_market_topics, upsert_market_topic, get_next_analysis_task and complete_analysis_task/);
  assert.ok(queued.indexOf("FIRST: HEDGEHUB TASK QUEUE") < queued.indexOf("CLAUDE DAILY DESK"));
});

test("daily desk: the lanes run in order, the overall view last", () => {
  const now = new Date("2026-10-15T12:00:00Z");
  const minutes = (id, raw = {}) => {
    const template = desk(id);
    const [minute, hour] = scheduleHint(template, resolveTemplateValues(template, raw).values, { timeZone: "America/New_York", now }).cron.split(" ");
    return Number(hour) * 60 + Number(minute);
  };
  for (const market of ["us", "europe", "asia", "global"]) {
    const order = ["desk-gemini", "desk-grok", "desk-claude", "desk-chatgpt"].map((id) => {
      const template = desk(id);
      const { values } = resolveTemplateValues(template, { market });
      return template.schedule(values).time;
    });
    assert.deepEqual([...order].sort(), order, `${market}: ${order.join(" ")}`);
  }
  assert.equal(minutes("desk-gemini"), 6 * 60 + 30);
  assert.equal(minutes("desk-chatgpt"), 8 * 60 + 30);
  assert.equal(minutes("desk-chatgpt", { session: "close" }), 16 * 60 + 45);
  const london = scheduleHint(desk("desk-chatgpt"), resolveTemplateValues(desk("desk-chatgpt")).values, { timeZone: "Europe/London", now });
  assert.match(london.text, /^Weekdays at 13:30 \(08:30 ET, last, so it reads the other three lanes\)$/);
});

// ---- topic radar: the deep run that files analysis snapshots ---------------------------------------------------
test("topic radar: both readings name only values HedgeHub accepts, in English and in Chinese", async () => {
  const snapshots = await import("../shared/topicSnapshots.js");
  assert.deepEqual(AI_SCHEDULE_TEMPLATES.filter((template) => template.group === "radar").map((template) => template.id), ["topic-radar"]);

  // Every value the AI has to choose itself is spelled out, and every lowercase word in quotes is a real value.
  const spelledOut = [
    ...snapshots.SNAPSHOT_ATTENTION_BASES,
    ...snapshots.SNAPSHOT_RISK_LEVELS,
    ...snapshots.SNAPSHOT_STAGES,
    ...snapshots.ATTENTION_OUTLOOKS,
    ...snapshots.SENTIMENT_OUTLOOKS,
    ...snapshots.OUTLOOK_CONVICTIONS,
    ...snapshots.VOICE_KINDS,
    ...snapshots.RELATION_TARGET_TYPES,
    ...snapshots.RELATION_DIRECTIONS,
    ...snapshots.LINEAGE_RELATIONS
  ];
  const accepted = new Set([...spelledOut, ...snapshots.SNAPSHOT_PLATFORMS, ...snapshots.SNAPSHOT_SOURCE_TYPES, "active"]);
  const fields = ["title", "platform", "sourceType", "attention", "attentionBasis", "netSentiment", "manipulationRisk", "stage", "outlook", "analysis"];
  const lists = ["confirmed", "unconfirmed", "voices", "events", "relations", "predecessors", "newVersion", "versionTitle", "versionReason"];

  for (const language of ["en", "zh"]) {
    const template = getTemplate("topic-radar", language);
    for (const focus of ["social", "news"]) {
      for (const platform of snapshots.SNAPSHOT_PLATFORMS) {
        const { ok, text } = renderTemplate(template, { ...defaultTemplateValues(template), focus, platform });
        const at = `${language}/${focus}/${platform}`;
        assert.equal(ok, true, at);
        assert.match(text, /submit_topic_analysis/, at);
        assert.match(text, /list_topic_analysis/, at);
        assert.ok(text.includes(`"${platform}"`) && text.includes(`"${focus}"`), `${at}: platform and sourceType are given`);
        for (const word of [...fields, ...lists]) assert.match(text, new RegExp(`\\b${word}\\b`), `${at}: ${word}`);
        for (const value of spelledOut) assert.match(text, new RegExp(`\\b${value}\\b`), `${at}: ${value}`);
        const quotedWords = [...text.matchAll(/"([a-z]+)"/g)].map((match) => match[1]);
        assert.deepEqual(quotedWords.filter((word) => !accepted.has(word)), [], at);
      }
    }
    const social = renderTemplate(template, { ...defaultTemplateValues(template), focus: "social" }).text;
    const news = renderTemplate(template, { ...defaultTemplateValues(template), focus: "news" }).text;
    assert.match(social, /X search|X 搜索/);
    assert.doesNotMatch(news, /X search|X 搜索/);
    assert.match(news, /newswires|通讯社/);
  }

  // The prompt's own limits stay inside what the validation allows, and the write cap is the new-topic cap.
  const radar = getTemplate("topic-radar");
  const text = render(radar, { maxNew: 3, maxTopics: 4, tickers: "tsla" }).text;
  assert.match(text, /at most 4 topics\./);
  assert.match(text, /Always include the topics covering TSLA\./);
  assert.match(text, /Write at most 3 topics in this run/);
  assert.ok(Number(text.match(/analysis \(max (\d+) characters\)/)[1]) <= snapshots.SNAPSHOT_LIMITS.analysis);
  assert.ok(Number(text.match(/versionTitle \(max (\d+) characters\)/)[1]) <= snapshots.SNAPSHOT_LIMITS.versionTitle);
  assert.ok(Number(text.match(/relations: up to (\d+) links/)[1]) <= snapshots.SNAPSHOT_LIMITS.relations);
  assert.doesNotMatch(render(radar, { tickers: "" }).text, /Always include the topics covering/);
  // Versions are the AI's call, from the first snapshot on.
  assert.match(text, /Versions are yours to decide and name; HedgeHub only numbers them\./);
  assert.match(text, /On a topic's first snapshot send versionTitle/);
  // Themes linked without a topic: marked only by default, created and analysed when switched on.
  assert.match(text, /A theme that is not in HedgeHub yet may be linked too/);
  assert.match(text, /Do not create a topic just because you linked to it\./);
  const researched = render(radar, { linkedTopics: "research" }).text;
  assert.match(researched, /Themes you linked in relations that are not in HedgeHub yet come first/);
  assert.doesNotMatch(researched, /Do not create a topic just because/);
  assert.equal(resolveTemplateValues(radar, { linkedTopics: "everything" }).values.linkedTopics, "mark");
  // A snapshot run must not rewrite the summaries the daily runs own.
  assert.match(text, /Do not upsert topics that already exist/);
});

// ---- Seeking Alpha brief: the one template that keeps no AI topics -----------------------------------------------
test("Seeking Alpha brief: reads the emails and files a brief, with only values HedgeHub accepts, in both languages", async () => {
  const brief = await import("../shared/seekingAlphaBrief.js");
  const server = readFileSync(new URL("../mcp-server/src/server.js", import.meta.url), "utf8");
  assert.deepEqual(AI_SCHEDULE_TEMPLATES.filter((template) => template.standalone).map((template) => template.id), ["seeking-alpha-brief", "stock-risk-assessment"]);
  const english = getTemplate("seeking-alpha-brief");
  assert.equal(english.group, "seeking-alpha");
  assert.deepEqual(templateVariables(english).map((variable) => variable.key), ["session", "platform", "connector", "extra"]);

  const accepted = new Set([...brief.BRIEF_PLATFORMS, ...brief.BRIEF_SESSIONS, ...brief.BRIEF_LANGUAGES, ...brief.EMAIL_STANCES, ...brief.VIEW_STANCES]);
  const fields = ["sinceEmailId", "throughEmailId", "platform", "session", "language", "mood", "moodLabel", "paragraphs", "themes", "tickers", "missed", "tags", "emailIds", "stance", "importance"];
  for (const language of ["en", "zh"]) {
    const template = getTemplate("seeking-alpha-brief", language);
    for (const session of ["premarket", "close"]) {
      for (const platform of brief.BRIEF_PLATFORMS) {
        const at = `${language}/${session}/${platform}`;
        const { ok, text } = renderTemplate(template, { ...defaultTemplateValues(template), session, platform });
        assert.equal(ok, true, at);
        // It keeps no topics: no topic tool, no topic rules, and it never searches the web.
        assert.doesNotMatch(text, /list_market_topics|upsert_market_topic|submit_topic_analysis|TOPIC RULES|bullishScore/, at);
        assert.match(text, /list_seeking_alpha_emails/, at);
        assert.match(text, /submit_seeking_alpha_brief/, at);
        assert.match(text, /HedgeHub connector unavailable/, at);
        for (const field of fields) assert.ok(text.includes(field), `${at}: ${field}`);
        // Every lowercase word in quotes is a value the connector takes.
        for (const [, word] of text.matchAll(/"([a-z]+)"/g)) assert.ok(accepted.has(word), `${at}: "${word}" is not an accepted value`);
        for (const stance of [...brief.EMAIL_STANCES, ...brief.VIEW_STANCES]) assert.ok(text.includes(`"${stance}"`), `${at}: ${stance}`);
        assert.ok(text.includes(`platform ${language === "zh" ? "填 " : ""}"${platform}"`), at);
        assert.ok(text.includes(`session ${language === "zh" ? "填 " : ""}"${session}"`), at);
        assert.ok(text.includes(`language ${language === "zh" ? "填 " : ""}"${language}"`), at);
      }
    }
  }

  // The lengths the English prompt allows fit what HedgeHub stores.
  const text = renderTemplate(english, defaultTemplateValues(english)).text;
  const allowed = (pattern) => Number(pattern.exec(text)[1]);
  assert.ok(allowed(/max (\d+) characters, such as "Risk-off"/) <= brief.BRIEF_LIMITS.moodLabel);
  assert.ok(allowed(/paragraphs \(max (\d+) characters each\)/) <= brief.BRIEF_LIMITS.paragraph);
  assert.ok(allowed(/name: max (\d+) characters/) <= brief.BRIEF_LIMITS.themeName);
  assert.ok(allowed(/what the emails say \(max (\d+) characters\)/) <= brief.BRIEF_LIMITS.themeText);
  assert.ok(allowed(/what happened, max (\d+) characters/) <= brief.BRIEF_LIMITS.tickerText);
  assert.ok(allowed(/which stock it touches \(max (\d+) characters\)/) <= brief.BRIEF_LIMITS.missedNote);
  assert.ok(allowed(/key themes \((\d+) at most\)/) <= brief.BRIEF_LIMITS.themes);
  assert.ok(allowed(/up to (\d+) headlines/) <= brief.BRIEF_LIMITS.missed);
  assert.ok(allowed(/up to (\d+) names from this brief's themes/) <= brief.BRIEF_LIMITS.tagThemes);
  assert.ok(allowed(/at most (\d+) calls in all/) * brief.BRIEF_LIMITS.emailsPerCall <= brief.BRIEF_LIMITS.emailsPerBrief);
  assert.match(text, /SEEKING ALPHA BRIEF - PRE-MARKET/);
  assert.match(renderTemplate(english, { ...defaultTemplateValues(english), session: "close" }).text, /SEEKING ALPHA BRIEF - AFTER THE CLOSE/);

  // The connector offers the same values the server checks.
  const tool = server.slice(server.indexOf('"submit_seeking_alpha_brief"'));
  for (const values of [brief.BRIEF_PLATFORMS, brief.BRIEF_SESSIONS, brief.BRIEF_LANGUAGES, brief.EMAIL_STANCES, brief.VIEW_STANCES]) {
    assert.ok(tool.includes(`z.enum(${JSON.stringify(values).replaceAll(",", ", ")})`), values.join());
  }

  // Before the open and after the close, on the US clock.
  assert.equal(scheduleHint(english, { session: "premarket" }, { timeZone: "America/New_York", now: new Date("2026-12-11T12:00:00Z") }).cron, "15 8 * * 1-5");
  assert.equal(scheduleHint(english, { session: "close" }, { timeZone: "America/New_York", now: new Date("2026-12-11T12:00:00Z") }).cron, "45 16 * * 1-5");
});

test("Stock risk assessment: files graded assessments with only values HedgeHub accepts, in both languages", async () => {
  const risk = await import("../shared/riskAssessment.js");
  const english = getTemplate("stock-risk-assessment");
  assert.equal(english.group, "risk");
  assert.deepEqual(templateVariables(english).map((variable) => variable.key), ["batch", "platform", "connector", "extra"]);
  const accepted = new Set([...risk.RISK_PLATFORMS, ...risk.RISK_LANGUAGES, ...risk.RISK_CONVICTIONS, ...risk.EVENT_KINDS, ...risk.EVENT_DIRECTIONS, ...risk.EVENT_SIZES]);
  for (const language of ["en", "zh"]) {
    for (const platform of risk.RISK_PLATFORMS) {
      const at = `${language}/${platform}`;
      const template = getTemplate("stock-risk-assessment", language);
      const { ok, text } = renderTemplate(template, { ...defaultTemplateValues(template), batch: 3, platform });
      assert.equal(ok, true, at);
      assert.doesNotMatch(text, /list_market_topics|upsert_market_topic|submit_topic_analysis|TOPIC RULES|bullishScore/, at);
      assert.match(text, /list_risk_assessments/, at);
      assert.match(text, /submit_risk_assessment/, at);
      assert.match(text, /HedgeHub connector unavailable/, at);
      assert.match(text, /batch 填 3|batch 3/, at);
      assert.match(text, /No stocks due for a risk assessment/, at);
      assert.doesNotMatch(text, /TSLA/, at);
      for (const field of ["tailRisk", "conviction", "reason", "events", "date", "kind", "title", "direction", "size", "sources", "tolerancePointsNow"]) assert.ok(text.includes(field), `${at}: ${field}`);
      for (const [, word] of text.matchAll(/"([a-z-]+)"/g)) assert.ok(accepted.has(word), `${at}: "${word}" is not an accepted value`);
      for (const value of [...risk.RISK_CONVICTIONS, ...risk.EVENT_KINDS, ...risk.EVENT_DIRECTIONS, ...risk.EVENT_SIZES]) assert.ok(text.includes(`"${value}"`), `${at}: ${value}`);
      assert.ok(text.includes(`platform ${language === "zh" ? "填 " : ""}"${platform}"`), at);
      assert.ok(text.includes(`language ${language === "zh" ? "填 " : ""}"${language}"`), at);
    }
  }
  const text = renderTemplate(english, defaultTemplateValues(english)).text;
  assert.ok(Number(/up to (\d+) per stock/.exec(text)[1]) <= risk.RISK_LIMITS.events);
  assert.ok(Number(/sentences \(max (\d+) characters\)/.exec(text)[1]) <= risk.RISK_LIMITS.reason);
  assert.ok(Number(/title \(max (\d+) characters\)/.exec(text)[1]) <= risk.RISK_LIMITS.title);
  assert.equal(scheduleHint(english, {}, { timeZone: "America/New_York", now: new Date("2026-12-11T12:00:00Z") }).cron, "15 7 * * 1-5");
});

test("Portfolio stocks: each lane asks HedgeHub which stocks are due and names only values it accepts, in both languages", async () => {
  const snapshots = await import("../shared/topicSnapshots.js");
  const { LANE_IDS, LANES } = await import("../shared/alphaDesk.js");
  const english = getTemplate("portfolio-coverage");
  assert.equal(english.group, "stocks");
  const lane = templateVariables(english).find((variable) => variable.key === "lane");
  assert.deepEqual(lane.options.map(([value]) => value), LANE_IDS);
  assert.ok(HEDGEHUB_MCP_TOOLS.includes("list_portfolio_stocks"));
  const accepted = new Set([
    ...LANE_IDS, ...snapshots.SNAPSHOT_PLATFORMS, ...snapshots.SNAPSHOT_SOURCE_TYPES, ...snapshots.SNAPSHOT_ATTENTION_BASES, ...snapshots.SNAPSHOT_RISK_LEVELS, ...snapshots.SNAPSHOT_STAGES,
    ...snapshots.ATTENTION_OUTLOOKS, ...snapshots.SENTIMENT_OUTLOOKS, ...snapshots.OUTLOOK_CONVICTIONS, "long", "short", "active", "archived", "resolved"
  ]);
  for (const language of ["en", "zh"]) {
    const template = getTemplate("portfolio-coverage", language);
    for (const id of LANE_IDS) {
      const at = `${language}/${id}`;
      const { ok, text } = renderTemplate(template, { ...defaultTemplateValues(template), lane: id, platform: "grok", batch: 5 });
      assert.equal(ok, true, at);
      assert.ok(text.includes(`list_portfolio_stocks${language === "zh" ? "，lane 填" : " with lane"} "${id}"`), at);
      assert.match(text, /batch 填 5|batch 5/, at);
      assert.match(text, /No portfolio stocks due/, at);
      assert.match(text, /upsert_market_topic/, at);
      // Snapshots only in the two snapshot lanes; the research lane writes topics.
      assert.equal(text.includes("submit_topic_analysis"), id !== "research", at);
      if (id !== "research") {
        assert.ok(text.includes(`sourceType ${language === "zh" ? "填 " : ""}"${id}"`), at);
        for (const field of ["title", "platform", "referenceName", "attention", "attentionBasis", "netSentiment", "manipulationRisk", "stage", "outlook", "analysis"]) assert.ok(text.includes(field), `${at}: ${field}`);
        assert.ok(Number(/(?:max |)(\d+) (?:characters|字符)/.exec(text.slice(text.indexOf("analysis")))[1]) <= snapshots.SNAPSHOT_LIMITS.analysis, at);
      } else assert.match(text, /overall outlook|整体展望/, at);
      // Every lowercase word in quotes that the AI has to choose is a value HedgeHub accepts.
      const body = template.body({ ...defaultTemplateValues(template), lane: id, platform: "grok", batch: 5 });
      assert.doesNotMatch(body, /TSLA|NVDA/, `${at}: the stocks come from HedgeHub, not from the prompt`);
      for (const [, word] of body.matchAll(/"([a-z-]+)"/g)) assert.ok(accepted.has(word), `${at}: "${word}" is not an accepted value`);
    }
  }
  // Runs before the open, like the other morning tasks, and its batch default fits the lanes' own.
  assert.equal(scheduleHint(english, {}, { timeZone: "America/New_York", now: new Date("2026-12-11T12:00:00Z") }).cron, "20 7 * * 1-5");
  assert.ok(defaultTemplateValues(english).batch <= Math.max(...Object.values(LANES).map((l) => l.batch)));
});
