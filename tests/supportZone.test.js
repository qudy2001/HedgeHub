import test from "node:test";
import assert from "node:assert/strict";
import { supportZone, againstZone } from "../shared/supportZone.js";

const day = (i) => new Date(Date.parse("2026-06-01") + i * 86400000).toISOString().slice(0, 10);
// 130 sessions: most of the volume trades around 92, the last sessions climb to 100.
const bars = Array.from({ length: 130 }, (_, i) => {
  const close = i < 100 ? 92 + (i % 3) * 0.3 : 92 + ((i - 99) * 8) / 30;
  return { date: day(i), high: close + 0.5, low: close - 0.5, close, volume: i < 100 ? 5_000_000 : 1_000_000 };
});
const put = (strike, openInterest, expiration = "2027-01-15") => ({ optionType: "put", strike, openInterest, expiration });

test("the zone is the narrowest range holding three of four kinds of evidence", () => {
  const zone = supportZone({
    spot: 100,
    zones: { supportPrice: 95.5, supportConfidenceScore: 60 },
    bars,
    chain: [put(90, 4000), put(95, 2500), put(85, 500), put(105, 9000), { optionType: "call", strike: 90, openInterest: 99999, expiration: "2027-01-15" }],
    flowSessions: [
      { day: day(125), largeIn: 9e6, largeOut: 4e6 }, // net buying, close about 98.9
      { day: day(110), largeIn: 6e6, largeOut: 5e6 }, // net buying, close about 94.9
      { day: day(120), largeIn: 1e6, largeOut: 8e6 }, // net selling: not counted
    ],
  });
  assert.deepEqual(zone.sources.map((s) => s.key), ["technical", "optionWall", "volume", "largeOrders"]);
  assert.deepEqual(zone.missing, []);
  const wall = zone.sources[1];
  assert.equal(wall.low, 90);
  assert.equal(wall.high, 95);
  // Shares are of all put open interest in the chain, calls left out.
  assert.ok(Math.abs(wall.strikes[0].share - 4000 / 16000) < 1e-12);
  const shelf = zone.sources[2];
  assert.equal(shelf.low, 92);
  assert.equal(shelf.high, 94);
  const large = zone.sources[3];
  assert.equal(large.buyingSessions, 2);
  assert.equal(large.sessions, 3);
  assert.ok(large.average > large.low && large.average < large.high);
  // Levels: technical 95.5, put strikes 90 and 95, most-traded range 92-94 (middle 93), large-order average about
  // 97.6. Three kinds fit in 93-95.5; the zone covers the whole most-traded range, and large orders stay outside.
  assert.equal(zone.needed, 3);
  assert.equal(zone.low, 92);
  assert.equal(zone.high, 95.5);
  assert.deepEqual(zone.sources.map((s) => s.inZone), [true, true, true, false]);
  assert.equal(againstZone(zone, 80), "below");
  assert.equal(againstZone(zone, 93), "inside");
  assert.equal(againstZone(zone, 99.9), "above");
});

test("levels above the price or far below it are not support", () => {
  const zone = supportZone({
    spot: 100,
    zones: { supportPrice: 104 }, // above the price after a fall: not a level
    bars: [],
    chain: [put(60, 9000), put(120, 9000)],
  });
  assert.equal(zone, null);
  assert.equal(supportZone({ spot: 0 }), null);
  assert.equal(againstZone(null, 50), null);
});

test("a zone with one kind of evidence lists what is missing", () => {
  const zone = supportZone({ spot: 100, zones: { supportPrice: 96 } });
  assert.equal(zone.low, 96);
  assert.equal(zone.high, 96);
  assert.deepEqual(zone.missing, ["optionWall", "volume", "largeOrders"]);
});

test("one far-off level does not stretch the zone", () => {
  // Price support 96 and the most-traded range 92-94 agree; the put wall sits at 76.
  const zone = supportZone({ spot: 100, zones: { supportPrice: 96 }, bars, chain: [put(76, 9000)] });
  assert.equal(zone.needed, 2);
  assert.equal(zone.low, 92);
  assert.equal(zone.high, 96);
  assert.deepEqual(zone.sources.map((s) => [s.key, s.inZone]), [["technical", true], ["optionWall", false], ["volume", true]]);
  // With two kinds only, the zone has to hold both.
  const two = supportZone({ spot: 100, zones: { supportPrice: 96 }, chain: [put(76, 9000)] });
  assert.equal(two.low, 76);
  assert.equal(two.high, 96);
});
