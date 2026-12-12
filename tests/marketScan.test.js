import test from "node:test";
import assert from "node:assert/strict";
import { SCAN_TAGS, activityScore, closeLocation, dueScanSlot, flowLean, historyStats, marketClock, normalizeScanRow, scanSummary, scanTags } from "../shared/marketScan.js";

const raw = (extra = {}) => ({
  symbol: "abc",
  CurPrice: 100,
  PreClosePrice: 100,
  OpenPrice: 100,
  HighPrice: 101,
  LowPrice: 99.5,
  Volume: 5_000_000,
  Amount: 500_000_000,
  MarketValue: 20e9,
  VolumeRatio: 1,
  current_ChangeRate: 0,
  Amplitude: 0.015,
  TurnoverRate: 0.01,
  Week52High: 140,
  Week52Low: 70,
  LargeInflowAmountToday: 0,
  ...extra,
});
const row = (extra) => normalizeScanRow(raw(extra));
const ids = (...args) => scanTags(...args).map((t) => t.id);
// 30 quiet days at 1M shares around 100, then the given last days.
const bars = (last = []) => [
  ...Array.from({ length: 30 }, (_, i) => ({ day: `d${String(i).padStart(2, "0")}`, close: 100, high: 101, low: 99, volume: 1_000_000 })),
  ...last.map((b, i) => ({ day: `e${i}`, close: 100, high: (b.close ?? 100) * 1.01, low: (b.close ?? 100) * 0.99, volume: 1_000_000, ...b })),
];

test("a screener item becomes a row; items without a price are dropped; ETFs are marked from the ETF list", () => {
  const r = normalizeScanRow(raw({ current_ChangeRate: -0.012 }), { etfs: new Set(["ABC"]) });
  assert.equal(r.symbol, "ABC");
  assert.equal(r.change, -0.012);
  assert.equal(r.etf, true);
  assert.equal(row().etf, false);
  assert.equal(normalizeScanRow(raw({ CurPrice: null })), null);
  assert.equal(normalizeScanRow({ symbol: "" }), null);
  assert.equal(closeLocation(row({ CurPrice: 100.25 })), 0.5);
  assert.equal(closeLocation(row({ HighPrice: 100, LowPrice: 100 })), null);
});

test("volume surge with a flat price is tagged, with the lean of large orders in the note", () => {
  assert.deepEqual(ids(row({ VolumeRatio: 9.2, current_ChangeRate: 0.0005, Amplitude: 0.02 })), ["surge-flat"]);
  assert.deepEqual(ids(row({ VolumeRatio: 1.9, current_ChangeRate: 0 })), []);
  assert.deepEqual(ids(row({ VolumeRatio: 9, current_ChangeRate: 0.02 })), []);
  assert.deepEqual(ids(row({ VolumeRatio: 9, current_ChangeRate: 0, Amplitude: 0.05 })), []);
  const [buying] = scanTags(row({ VolumeRatio: 4, LargeInflowAmountToday: 40_000_000 }));
  assert.match(buying.note, /Volume 4\.0× normal, price \+0\.0%, large orders net buying \(\+8\.0% of turnover\)/);
  assert.equal(flowLean(row({ LargeInflowAmountToday: -30_000_000 })).lean, "selling");
  assert.equal(flowLean(row({ LargeInflowAmountToday: 1_000_000 })).lean, "balanced");
  assert.equal(flowLean(row({ LargeInflowAmountToday: null })), null);
});

test("moves on heavy volume: breakout, reversal, up and down", () => {
  assert.deepEqual(ids(row({ VolumeRatio: 3, CurPrice: 140, current_ChangeRate: 0.05, HighPrice: 141, LowPrice: 133 })), ["surge-breakout", "surge-up"]);
  // No 52-week high, but above the 20-day closing high from history.
  assert.deepEqual(ids(row({ VolumeRatio: 3, CurPrice: 102, current_ChangeRate: 0.02, HighPrice: 102.5 }), historyStats(bars())), ["surge-breakout"]);
  const washout = row({ VolumeRatio: 3, CurPrice: 99.5, LowPrice: 95, HighPrice: 100, current_ChangeRate: -0.005, Amplitude: 0.05 });
  assert.deepEqual(ids(washout), ["surge-reversal"]);
  assert.deepEqual(ids(row({ VolumeRatio: 3, CurPrice: 95, LowPrice: 94.5, HighPrice: 100, current_ChangeRate: -0.05 })), ["surge-down"]);
});

test("falling volume: today's dry-up and the pullback inside a rising month", () => {
  assert.deepEqual(ids(row({ VolumeRatio: 0.4 })), ["dry-up"]);
  const rising = historyStats(bars().map((b, i) => (i < 12 ? { ...b, close: 90, high: 91, low: 89 } : b)));
  assert.deepEqual(ids(row({ VolumeRatio: 0.6, CurPrice: 99, current_ChangeRate: -0.01, LowPrice: 98.8 }), rising), ["quiet-pullback"]);
  assert.deepEqual(ids(row({ VolumeRatio: 0.6, CurPrice: 99, current_ChangeRate: -0.01, LowPrice: 98.8 }), historyStats(bars())), []);
});

test("multi-day patterns come from completed bars and need 25 of them", () => {
  assert.equal(historyStats(bars().slice(0, 24)), null);
  assert.equal(historyStats(null), null);
  const quiet = row();
  const heavy = historyStats(bars([{ volume: 2_000_000 }, { volume: 1_800_000, close: 100.5 }, { volume: 2_200_000, close: 100.8 }]));
  assert.deepEqual(ids(quiet, heavy), ["multi-day-surge-flat"]);
  const tight = historyStats(bars(Array.from({ length: 5 }, () => ({ volume: 600_000, high: 100.3, low: 99.9 }))));
  assert.deepEqual(ids(quiet, tight), ["quiet-range"]);
  const fading = historyStats(bars([{ close: 101 }, { close: 102 }, { close: 103, volume: 700_000 }, { close: 104, volume: 700_000 }, { close: 105, volume: 700_000 }]));
  assert.deepEqual(ids(row({ CurPrice: 105, HighPrice: 105.5, LowPrice: 104.5 }), fading), ["rise-fading-volume"]);
  const drift = historyStats(bars([{ close: 99, volume: 700_000 }, { close: 98, volume: 600_000 }, { close: 97, volume: 500_000 }]));
  assert.deepEqual(ids(row({ CurPrice: 97, HighPrice: 97.5, LowPrice: 96.8 }), drift), ["quiet-decline"]);
  assert.equal(drift.lastDay, "e2");
  assert.ok(Math.abs(drift.move3 + 0.03) < 1e-9);
});

test("context patterns: holding up on a down day, and an hour far above its usual volume", () => {
  assert.deepEqual(ids(row({ current_ChangeRate: 0.01 }), null, { marketChange: -0.015 }), ["holds-up"]);
  assert.deepEqual(ids(row({ current_ChangeRate: 0.01 }), null, { marketChange: -0.005 }), []);
  const hour = { hourVolume: 900_000, hourBaseline: 200_000, hourBaselineDays: 6 };
  assert.deepEqual(ids(row(), null, hour), ["hour-surge"]);
  assert.deepEqual(ids(row(), null, { ...hour, hourBaselineDays: 3 }), []);
  assert.deepEqual(ids(row(), null, { ...hour, hourVolume: 500_000 }), []);
});

test("the activity score rises with volume, move and pattern, and stays within 0 to 100", () => {
  const calm = row();
  assert.equal(activityScore(calm, []), 0);
  const flat = row({ VolumeRatio: 8, current_ChangeRate: 0.001 });
  assert.equal(activityScore(flat, scanTags(flat)), 75); // 50 volume + 0 move + 25 pattern
  const wild = row({ VolumeRatio: 40, CurPrice: 140, current_ChangeRate: 0.3 });
  assert.equal(activityScore(wild, scanTags(wild)), 100);
  const dry = row({ VolumeRatio: 0.25 });
  assert.equal(activityScore(dry, scanTags(dry)), 40); // 30 volume + 10 pattern
  for (const tag of SCAN_TAGS) assert.ok(tag.label && tag.reading && tag.weight > 0, tag.id);
});

test("the summary counts risers, fallers and patterns", () => {
  const rows = [row({ current_ChangeRate: 0.02 }), row({ current_ChangeRate: -0.01 }), row({ VolumeRatio: 5, current_ChangeRate: 0 })].map((r) => ({ ...r, tags: scanTags(r) }));
  const s = scanSummary(rows);
  assert.deepEqual([s.count, s.advancers, s.decliners, s.surging, s.medianChange], [3, 1, 1, 1, 0]);
  assert.deepEqual(s.tagCounts, { "surge-flat": 1 });
});

test("scans are due on the hour from 10:00 to 15:00 New York, then one closing scan from 16:10", () => {
  // 2026-12-14 is a Monday; New York is UTC-5 in December.
  assert.deepEqual(marketClock(Date.parse("2026-12-14T15:05:00Z")), { day: "2026-12-14", hour: 10, minute: 5, weekend: false });
  assert.equal(dueScanSlot(Date.parse("2026-12-14T14:45:00Z")), null); // 09:45
  assert.deepEqual(dueScanSlot(Date.parse("2026-12-14T15:05:00Z")), { day: "2026-12-14", slot: 10, key: "2026-12-14T10", final: false });
  assert.equal(dueScanSlot(Date.parse("2026-12-14T20:59:00Z")).slot, 15);
  assert.equal(dueScanSlot(Date.parse("2026-12-14T21:05:00Z")), null); // 16:05: wait for the closing scan
  assert.deepEqual(dueScanSlot(Date.parse("2026-12-14T21:10:00Z")), { day: "2026-12-14", slot: 16, key: "2026-12-14T16", final: true });
  assert.equal(dueScanSlot(Date.parse("2026-12-15T00:30:00Z")).key, "2026-12-14T16"); // 19:30, still due if missed
  assert.equal(dueScanSlot(Date.parse("2026-12-15T01:30:00Z")), null); // 20:30
  assert.equal(dueScanSlot(Date.parse("2026-12-12T16:00:00Z")), null); // Saturday
  // In July New York is UTC-4.
  assert.equal(dueScanSlot(Date.parse("2026-07-06T14:00:00Z")).slot, 10);
});
