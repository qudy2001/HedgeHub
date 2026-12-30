import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeRiskInput,
  riskView,
  freshness,
  calendarFromRisk,
  eventValue,
  aiToleranceNote,
  NO_AI_TEXT,
} from "../shared/riskAssessment.js";
import { suggestTolerance } from "../shared/scoreV2.js";
import { riskAdjustment } from "../shared/builderEngine.js";
import { outcomeEntry } from "../shared/scoreOutcomes.js";

const DAY = 86400000;
const NOW = Date.parse("2026-12-14T14:00:00Z");
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const source = [{ url: "https://example.com/a", title: "Source" }];
const event = (extra = {}) => ({ date: "2026-12-17", kind: "company", title: "Investor day", direction: "bearish", size: "large", conviction: "high", reason: "Guide-down risk", sources: source, ...extra });
const stored = (extra = {}) => ({
  id: 1,
  recordedAt: ago(1),
  platform: "claude",
  symbol: "TSLA",
  tailRisk: 4,
  conviction: "high",
  reason: "Delivery miss risk",
  detail: { events: [event()], sources: [] },
  ...extra,
});

test("sanitizeRiskInput accepts a full submission and names the field to fix otherwise", () => {
  const ok = sanitizeRiskInput(
    { platform: "claude", assessments: [{ symbol: "tsla", tailRisk: 4, conviction: "medium", reason: "  Delivery   miss risk ", events: [event({ date: "2026-12-20" }), event()] }] },
    { today: "2026-12-14" },
  );
  assert.equal(ok.language, "en");
  assert.equal(ok.assessments[0].symbol, "TSLA");
  assert.equal(ok.assessments[0].reason, "Delivery miss risk");
  assert.deepEqual(ok.assessments[0].events.map((e) => e.date), ["2026-12-17", "2026-12-20"]);
  const bad = (patch, message) =>
    assert.throws(() => sanitizeRiskInput({ assessments: [{ symbol: "TSLA", tailRisk: 3, conviction: "low", reason: "x", ...patch }] }, { today: "2026-12-14" }), message);
  bad({ tailRisk: 6 }, /tailRisk must be a whole number from 1 to 5/);
  bad({ conviction: "certain" }, /conviction must be one of/);
  bad({ reason: "" }, /reason is required/);
  bad({ events: [event({ sources: [] })] }, /sources needs at least 1/);
  bad({ events: [event({ sources: [{ url: "ftp://x" }] })] }, /web address/);
  bad({ events: [event({ date: "2026-02-30" })] }, /YYYY-MM-DD/);
  bad({ events: [event({ date: "2026-12-01" })] }, /outside/);
  bad({ events: [event({ direction: "up" })] }, /direction must be one of/);
  assert.throws(() => sanitizeRiskInput({ assessments: [] }), /needs at least 1/);
  assert.throws(
    () => sanitizeRiskInput({ assessments: [{ symbol: "A", tailRisk: 1, conviction: "low", reason: "x" }, { symbol: "a", tailRisk: 1, conviction: "low", reason: "y" }] }),
    /appears twice/,
  );
});

test("freshness is full for 3 days, half until day 7, then zero", () => {
  assert.equal(freshness(ago(0.5), NOW), 1);
  assert.equal(freshness(ago(3), NOW), 1);
  assert.equal(freshness(ago(4), NOW), 0.5);
  assert.equal(freshness(ago(7), NOW), 0.5);
  assert.equal(freshness(ago(7.1), NOW), 0);
  assert.equal(freshness(ago(-1), NOW), 0);
});

test("riskView: grade step × conviction × freshness, newest fresh assessment per platform, weighted average", () => {
  assert.equal(riskView([stored()], { symbol: "TSLA", now: NOW }).tolerancePoints, -6);
  assert.equal(riskView([stored({ conviction: "low" })], { now: NOW }).tolerancePoints, -3);
  assert.equal(riskView([stored({ tailRisk: 5, recordedAt: ago(5) })], { now: NOW }).tolerancePoints, -5);
  assert.equal(riskView([stored({ tailRisk: 2 })], { now: NOW }).tolerancePoints, 0);
  // Only the newest claude assessment counts; the grok one joins it, weighted by conviction × freshness.
  const view = riskView(
    [
      stored({ id: 1, recordedAt: ago(2), tailRisk: 5 }),
      stored({ id: 2, recordedAt: ago(1), tailRisk: 3 }),
      stored({ id: 3, platform: "grok", recordedAt: ago(1), tailRisk: 5, conviction: "medium" }),
      stored({ id: 4, platform: "gemini", recordedAt: ago(9), tailRisk: 5 }),
      stored({ id: 5, symbol: "NVDA", platform: "chatgpt", tailRisk: 5 }),
    ],
    { symbol: "TSLA", now: NOW },
  );
  assert.deepEqual(view.used.map((u) => u.id).sort(), [2, 3]);
  // claude: −3 × 1 at weight 1; grok: −10 × 0.75 at weight 0.75 → (−3 − 5.625) / 1.75 = −4.93
  assert.equal(view.tolerancePoints, -5);
  assert.equal(view.used.find((u) => u.id === 2).expiresAt, new Date(NOW + 6 * DAY).toISOString());
  const none = riskView([stored({ recordedAt: ago(8) })], { now: NOW });
  assert.equal(none.tolerancePoints, null);
  assert.equal(none.text, NO_AI_TEXT);
  assert.equal(aiToleranceNote(none), null);
});

test("suggestTolerance adds an AI line that only tightens, keeps the rules-only value and the floor", () => {
  const view = riskView([stored({ tailRisk: 5 })], { now: NOW });
  const s = suggestTolerance({ earningsBeforeExpiry: true, risk: view });
  assert.equal(s.rulesOnly, 25);
  assert.equal(s.pct, 15);
  assert.deepEqual(s.notes.at(-1), { label: "AI risk assessment", points: -10, source: "ai" });
  assert.equal(s.ai.assessments[0].id, 1);
  const calm = suggestTolerance({ risk: riskView([stored({ tailRisk: 1 })], { now: NOW }) });
  assert.equal(calm.pct, 30);
  assert.equal(calm.ai.points, 0);
  assert.equal(calm.notes.length, 0);
  const floor = suggestTolerance({ lean: -1, earningsBeforeExpiry: true, shapeKind: "down", risk: view });
  assert.equal(floor.pct, 10);
  const plain = suggestTolerance({});
  assert.equal(plain.ai, null);
  assert.equal(plain.pct, plain.rulesOnly);
});

test("calendar points: −15 × net for harm, +10 × net for help, macro × HV sensitivity, two-sided ignored", () => {
  assert.equal(eventValue(event(), 1.4), -1);
  assert.equal(eventValue(event({ kind: "macro" }), 1.4), -1.4);
  assert.equal(eventValue(event({ direction: "two-sided" })), 0);
  assert.equal(eventValue(event({ size: "medium", conviction: "medium", direction: "bullish" })), 0.66 * 0.75);
  const view = riskView([stored()], { now: NOW });
  const at = { asOf: NOW, expiry: "2027-01-15", volSensitivity: 1.2 };
  assert.equal(calendarFromRisk(view, { ...at, exposure: 1 }).points, -15);
  assert.equal(calendarFromRisk(view, { ...at, exposure: 0.4 }).points, -6);
  assert.equal(calendarFromRisk(view, { ...at, exposure: -0.5 }).points, 5); // a short-biased row is helped
  const up = riskView([stored({ detail: { events: [event({ direction: "bullish" }), event({ direction: "bullish", date: "2026-12-18" })] } })], { now: NOW });
  assert.equal(calendarFromRisk(up, { ...at, exposure: 1 }).points, 10);
  // Events after the expiry or already past do not count.
  const late = calendarFromRisk(view, { ...at, expiry: "2026-12-16", exposure: 1 });
  assert.equal(late.points, 0);
  assert.equal(late.status, "scored");
  assert.equal(late.events.length, 0);
  // Stale assessment (days 4–7) counts at half.
  const half = calendarFromRisk(riskView([stored({ recordedAt: ago(5) })], { now: NOW }), { ...at, exposure: 1 });
  assert.equal(half.points, -7); // −7.5 rounds toward zero
  assert.equal(calendarFromRisk(riskView([], { now: NOW }), { ...at, exposure: 1 }), null);
});

test("riskAdjustment carries the AI calendar points; the total range is −25..+18", () => {
  const cal = calendarFromRisk(riskView([stored({ detail: { events: [event({ direction: "bullish" })] } })], { now: NOW }), { asOf: NOW, expiry: "2027-01-15", exposure: 1 });
  const r = riskAdjustment({ legs: [], hv: 0.3 }, { calendar: cal });
  assert.equal(r.calendar.status, "scored");
  assert.equal(r.calendar.points, 10);
  assert.equal(r.total, 10);
  assert.equal(riskAdjustment({ legs: [], hv: 0.3 }).calendar.status, "awaiting-ai");
});

test("the outcome ledger records the AI tolerance line and the calendar slot", () => {
  const row = {
    id: "r1",
    symbol: "TSLA",
    expiry: "2027-01-15",
    spot: 400,
    lots: 1,
    legs: [],
    version: "studio-v2",
    overall: 60,
    baseScore: 55,
    scoreRange: [55, 55],
    loss: { badCase: -4000, basis: {} },
    tolerance: { pct: 20, suggested: 20, custom: false, rulesOnly: 26, ai: { points: -6, tailRisk: 4, assessments: [{ id: 7, platform: "claude" }] } },
    riskAdjustment: { total: -4, calendar: { points: -4, status: "scored", source: "ai", net: -0.27, assessmentIds: [7], events: [{ date: "2026-12-17" }] } },
  };
  const f = outcomeEntry(row, { owner: 1, day: "2026-12-14", capturedAt: ago(0) }).features;
  assert.deepEqual(f.tolerance, { pct: 20, suggested: 20, custom: false, rulesOnly: 26 });
  assert.deepEqual(f.aiRisk, { points: -6, tailRisk: 4, ids: [7], platforms: ["claude"] });
  assert.deepEqual(f.calendar, { points: -4, status: "scored", net: -0.27, ids: [7], events: 1 });
  const bare = outcomeEntry({ ...row, tolerance: { pct: 30, suggested: 30, custom: false }, riskAdjustment: { total: 0, calendar: { points: 0, status: "awaiting-ai" } } }, { owner: 1, day: "2026-12-14", capturedAt: ago(0) }).features;
  assert.equal(bare.aiRisk, null);
  assert.deepEqual(bare.calendar, { points: 0, status: "awaiting-ai", net: null, ids: [], events: 0 });
});

test("rotation: each platform takes never-assessed stocks first, then the oldest, skipping the last 12 hours", async () => {
  const { rotationOrder, cleanTickers } = await import("../shared/riskAssessment.js");
  const stocks = ["A", "B", "C", "D", "E"].map((symbol) => ({ symbol }));
  const at = (symbol, platform, hours) => ({ symbol, platform, recordedAt: new Date(NOW - hours * 3600000).toISOString() });
  const history = [at("A", "claude", 50), at("B", "claude", 2), at("C", "claude", 80), at("D", "grok", 1), at("A", "claude", 100)];
  const claude = rotationOrder(stocks, history, { platform: "claude", batch: 3, now: NOW });
  assert.deepEqual(claude.due.map((d) => d.symbol), ["D", "E", "C"]);
  assert.equal(claude.due[2].lastAssessedAt, new Date(NOW - 80 * 3600000).toISOString());
  assert.deepEqual([claude.waiting, claude.coolingDown, claude.listSize], [1, 1, 5]);
  // Grok's own turn: only D is cooling down for it.
  assert.deepEqual(rotationOrder(stocks, history, { platform: "grok", batch: 10, now: NOW }).due.map((d) => d.symbol), ["A", "B", "C", "E"]);
  assert.equal(rotationOrder(stocks, [], { batch: 99, now: NOW }).due.length, 5);
  assert.equal(rotationOrder([], history, { now: NOW }).due.length, 0);
  assert.deepEqual(cleanTickers(" tsla, nvda;brk.b  TSLA"), ["TSLA", "NVDA", "BRK.B"]);
  assert.throws(() => cleanTickers("TSLA, $$$"), /is not a ticker/);
});

test("the optional probability fields are checked, kept as sent and never required", () => {
  const body = (eventExtra = {}, extra = {}) => ({ platform: "grok", assessments: [{ symbol: "nvda", tailRisk: 2, conviction: "medium", reason: "Normal", events: [event({ direction: "bullish", ...eventExtra })], ...extra }] });
  const today = { today: "2026-12-14" };
  const plain = sanitizeRiskInput(body(), today).assessments[0];
  assert.equal("upProbability" in plain, false);
  assert.equal("probability" in plain.events[0], false, "an old-style event is stored exactly as before");
  const full = sanitizeRiskInput(body({ probability: 0.6004, moveIfYes: 6.127, role: "supporting", market: "https://polymarket.com/event/ndaa-signed-by/ndaa-signed-by-december-31?tid=9" }, { upProbability: "0.58" }), today).assessments[0];
  assert.equal(full.upProbability, 0.58);
  assert.deepEqual(
    (({ probability, moveIfYes, role, market }) => ({ probability, moveIfYes, role, market }))(full.events[0]),
    { probability: 0.6, moveIfYes: 6.13, role: "supporting", market: "ndaa-signed-by/ndaa-signed-by-december-31" },
  );
  assert.equal(sanitizeRiskInput(body({ probability: 0.4, market: "ndaa-signed-by" }), today).assessments[0].events[0].market, "ndaa-signed-by");
  assert.throws(() => sanitizeRiskInput(body({ probability: 60 }), today), /probability must be a probability from 0.01 to 0.99/);
  assert.throws(() => sanitizeRiskInput(body({ moveIfYes: 6 }), today), /moveIfYes needs .*probability as well/);
  assert.throws(() => sanitizeRiskInput(body({ probability: 0.6, moveIfYes: -6 }), today), /contradicts direction "bullish"/);
  assert.throws(() => sanitizeRiskInput(body({ probability: 0.6, moveIfYes: 0 }), today), /moveIfYes must be/);
  assert.throws(() => sanitizeRiskInput(body({ probability: 0.6, role: "macro" }), today), /role must be one of: company, supporting/);
  assert.throws(() => sanitizeRiskInput(body({ probability: 0.6, market: "https://example.com/some page" }), today), /must be a Polymarket market/);
  assert.throws(() => sanitizeRiskInput(body({}, { upProbability: 1 }), today), /upProbability must be a probability/);
  assert.equal(sanitizeRiskInput(body({ direction: "two-sided", probability: 0.5, moveIfYes: -4 }), today).assessments[0].events[0].moveIfYes, -4);
  const view = riskView([stored({ detail: { events: [], sources: [], upProbability: 0.58 } })], { symbol: "TSLA", now: NOW });
  assert.equal(view.used[0].upProbability, 0.58);
  assert.equal(riskView([stored()], { symbol: "TSLA", now: NOW }).used[0].upProbability, null);
});
