import test from "node:test";
import assert from "node:assert/strict";
import { buildLiveSparklines, parseBoeCsv, parseCbcM2, parseImfCsv, sumCommonMonths } from "../server/macroM2.js";
import { buildMacroDashboardPayload, setLiveM2 } from "../server/macroDashboard.js";

// 73 months of steady 1% monthly growth ending at 100T.
function growthSeries(months, endUsd = 100e12) {
  return Array.from({ length: months }, (_value, index) => ({
    ym: `m${index}`,
    usd: endUsd / Math.pow(1.01, months - 1 - index)
  }));
}

function m2Tiles() {
  const payload = buildMacroDashboardPayload();
  const section = payload.sections.find((item) => item.id === "money-and-reserves");
  return section.groups.find((group) => group.id === "m2").tiles;
}

test("sparklines only exist for ranges the series is long enough to cover", () => {
  const long = buildLiveSparklines(growthSeries(73));
  assert.deepEqual(Object.keys(long).sort(), ["180D", "30D", "365D", "730D", "MAX"]);
  assert.equal(long["365D"].length, 13);
  assert.equal(long.MAX.length, 61);

  const short = buildLiveSparklines(growthSeries(13));
  assert.deepEqual(Object.keys(short).sort(), ["180D", "30D", "365D"]);
  assert.equal(short["24H"], undefined);
});

test("period changes come from the real series, so 1Y, 2Y and 5Y differ and are not capped", () => {
  setLiveM2({
    tiles: {
      "m2-china": { id: "m2-china", source: "test", asOf: "2026-02", valueUsd: 100e12, monthly: growthSeries(73) }
    }
  });

  const china = m2Tiles().find((tile) => tile.id === "m2-china");
  const pct = (key) => {
    const series = china.sparklines[key];
    return ((series.at(-1) - series[0]) / series[0]) * 100;
  };

  assert.equal(china.quality, "live");
  assert.equal(china.dataAsOf, "2026-02");
  assert.ok(Math.abs(pct("365D") - (Math.pow(1.01, 12) - 1) * 100) < 0.01);
  assert.ok(pct("730D") > pct("365D"));
  assert.ok(pct("MAX") > pct("730D"));
  assert.ok(pct("MAX") > 36, "5Y change is no longer clamped at 36%");
  assert.ok(Math.abs(china.changePct - 1) < 0.01, "headline change is the 1-month change");

  setLiveM2(null);
});

test("tiles without a live source are flagged estimates with no invented change", () => {
  setLiveM2(null);

  for (const tile of m2Tiles()) {
    assert.equal(tile.quality, "estimate", tile.id);
    assert.equal(tile.changePct, null, tile.id);
    assert.deepEqual(tile.sparklines, {}, tile.id);
  }
});

test("estimate tiles do not dilute the weighted change of the group", () => {
  setLiveM2({
    tiles: {
      "m2-us": { id: "m2-us", source: "test", asOf: "2026-09", valueUsd: 20e12, monthly: growthSeries(13, 20e12) }
    }
  });

  const payload = buildMacroDashboardPayload();
  const group = payload.sections
    .find((item) => item.id === "money-and-reserves")
    .groups.find((item) => item.id === "m2");
  const us = group.tiles.find((tile) => tile.id === "m2-us");

  assert.equal(group.weightedChangePct, us.changePct);

  setLiveM2(null);
});

test("Bank of England CSV rows become month-keyed levels", () => {
  const rows = parseBoeCsv("DATE,LPMVWYH\r\n30 Sep 2026,3233312\r\n31 Oct 2026,3253656\r\n30 Nov 2026,\r\n");

  assert.deepEqual(rows, [
    { ym: "2026-09", value: 3233312 },
    { ym: "2026-10", value: 3253656 }
  ]);
});

test("IMF CSV is split by country, sorted, and ignores empty observations and quoted trailing fields", () => {
  const text = [
    "DATAFLOW,COUNTRY,INDICATOR,TYPE_OF_TRANSFORMATION,FREQUENCY,TIME_PERIOD,OBS_VALUE,SCALE,TOPIC",
    'IMF.STA:MFS_DC(8.0.0),THA,DCORP_L_BM,XDC,M,2026-M09,28094637101818.45,6,"G00,IFS"',
    'IMF.STA:MFS_DC(8.0.0),THA,DCORP_L_BM,XDC,M,2026-M08,27900000000000,6,"G00,IFS"',
    'IMF.STA:MFS_DC(8.0.0),MYS,DCORP_L_BM,XDC,M,2026-M10,2530000000000,6,"G00,IFS"',
    'IMF.STA:MFS_DC(8.0.0),MYS,DCORP_L_BM,XDC,M,2026-M11,,6,"G00,IFS"'
  ].join("\n");
  const parsed = parseImfCsv(text);

  assert.deepEqual(parsed.THA.map((row) => row.ym), ["2026-08", "2026-09"]);
  assert.equal(parsed.THA[1].value, 28094637101818.45);
  assert.deepEqual(parsed.MYS, [{ ym: "2026-10", value: 2530000000000 }]);
});

test("Taiwan M2 is read from the column the table itself names, not a fixed position", () => {
  const json = {
    data: {
      structure: { Table1: [{ data: "貨幣總計數 -Ｍ１Ｂ" }, { data: "貨幣總計數 -Ｍ２" }] },
      dataSets: [
        ["2019M12", "1", "-", "2", "-"],
        ["2026M09", "30900000", "7.0", "71000000", "7.0"],
        ["2026M10", "30982521", "7.08", "71313849", "7.11"]
      ]
    }
  };

  assert.deepEqual(parseCbcM2(json), [
    { ym: "2026-09", value: 71000000 },
    { ym: "2026-10", value: 71313849 }
  ]);
  assert.throws(() => parseCbcM2({ data: { structure: { Table1: [{ data: "M1B" }] }, dataSets: [] } }));
});

test("a regional total only covers months every member has reported", () => {
  const total = sumCommonMonths([
    [{ ym: "2026-08", usd: 1 }, { ym: "2026-09", usd: 2 }, { ym: "2026-10", usd: 3 }],
    [{ ym: "2026-09", usd: 10 }, { ym: "2026-08", usd: 20 }]
  ]);

  assert.deepEqual(total, [
    { ym: "2026-08", usd: 21 },
    { ym: "2026-09", usd: 12 }
  ]);
});

test("a live tile can replace the static description with what the figure actually is", () => {
  setLiveM2({
    tiles: {
      "m2-other-asia": {
        id: "m2-other-asia",
        source: "test",
        asOf: "2026-09",
        valueUsd: 6.5e12,
        monthly: growthSeries(13, 6.5e12),
        detail: "Hong Kong, Taiwan, Thailand and Malaysia combined."
      }
    }
  });

  const tiles = m2Tiles();
  const asia = tiles.find((tile) => tile.id === "m2-other-asia");
  const rest = tiles.find((tile) => tile.id === "m2-rest");

  assert.equal(asia.quality, "live");
  assert.equal(asia.valueUsd, 6.5e12);
  assert.equal(asia.detail, "Hong Kong, Taiwan, Thailand and Malaysia combined.");
  assert.equal(rest.quality, "estimate");

  setLiveM2(null);
});
