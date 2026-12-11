import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLiveSparklines,
  carryForward,
  fxWithLateFill,
  mergeLiveM2,
  parseBoeCsv,
  parseCbcM2,
  parseEcbCsv,
  parseEcosRows,
  parseImfCsv,
  parseSingStatSeries,
  parseValetSeries,
  sumCommonMonths,
  sumWithCarry
} from "../server/macroM2.js";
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

test("Bank of Korea rows become months, and an error reply is reported", () => {
  const rows = parseEcosRows({
    StatisticSearch: { list_total_count: 2, row: [{ TIME: "202608", DATA_VALUE: "4400000.5" }, { TIME: "202609", DATA_VALUE: "4430000.1" }] }
  });

  assert.deepEqual(rows, [
    { ym: "2026-08", value: 4400000.5 },
    { ym: "2026-09", value: 4430000.1 }
  ]);
  assert.throws(() => parseEcosRows({ RESULT: { CODE: "ERROR-301", MESSAGE: "You can search sample data maximum 10 rows." } }), /maximum 10 rows/);
});

test("the SingStat M2 row is read oldest first whatever order it arrives in", () => {
  const rows = parseSingStatSeries({
    Data: { row: [{ seriesNo: "1.1", rowText: "M2", columns: [{ key: "2026 Oct", value: "901171.6" }, { key: "2026 Sep", value: "895000.0" }, { key: "2026 Nov", value: "na" }] }] }
  });

  assert.deepEqual(rows, [
    { ym: "2026-09", value: 895000 },
    { ym: "2026-10", value: 901171.6 }
  ]);
  assert.throws(() => parseSingStatSeries({ Data: { row: [] } }), /no M2 row/);
});

test("the ECB rate file keeps the last print of each month", () => {
  const fx = parseEcbCsv(
    [
      "KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,OBS_STATUS,TITLE",
      'EXR.D.IDR.EUR.SP00.A,D,IDR,EUR,SP00,A,2026-09-29,20100.5,A,"Indonesian rupiah/Euro, 2.15 pm"',
      'EXR.D.IDR.EUR.SP00.A,D,IDR,EUR,SP00,A,2026-09-30,20150.25,A,"Indonesian rupiah/Euro, 2.15 pm"',
      'EXR.D.IDR.EUR.SP00.A,D,IDR,EUR,SP00,A,2026-10-01,,H,"Indonesian rupiah/Euro, 2.15 pm"',
      'EXR.D.IDR.EUR.SP00.A,D,IDR,EUR,SP00,A,2026-10-02,20170,A,"Indonesian rupiah/Euro, 2.15 pm"'
    ].join("\n")
  );

  assert.deepEqual([...fx.byMonth.entries()], [["2026-09", 20150.25], ["2026-10", 20170]]);
});

test("a late member is held at its last level for a limited number of months", () => {
  const late = [{ ym: "2026-11", usd: 5 }, { ym: "2026-12", usd: 6 }];
  const held = carryForward(late, 2);

  assert.deepEqual(held.map((point) => [point.ym, point.usd, Boolean(point.carried)]), [
    ["2026-11", 5, false],
    ["2026-12", 6, false],
    ["2027-01", 6, true],
    ["2027-02", 6, true]
  ]);
  assert.equal(late.length, 2);

  // The total reaches the months the hold covers and no further.
  const prompt = ["2026-12", "2027-01", "2027-02", "2027-03"].map((ym) => ({ ym, usd: 10 }));
  assert.deepEqual(sumCommonMonths([prompt, held]).map((point) => [point.ym, point.usd]), [
    ["2026-12", 16],
    ["2027-01", 16],
    ["2027-02", 16]
  ]);
});

test("Bank of Canada observations are read oldest first", () => {
  const rows = parseValetSeries(
    {
      observations: [
        { d: "2026-09-01", V41552786: { v: "2866882" } },
        { d: "2026-08-01", V41552786: { v: "2862201" } },
        { d: "2026-07-01", V41552786: {} }
      ]
    },
    "V41552786"
  );

  assert.deepEqual(rows, [
    { ym: "2026-08", value: 2862201 },
    { ym: "2026-09", value: 2866882 }
  ]);
  assert.throws(() => parseValetSeries({ message: "Series not found" }, "V1"), /no observations/);
});

test("a late exchange rate is reused for at most two months", () => {
  const fx = fxWithLateFill([{ ym: "2026-08", value: 5.4 }, { ym: "2026-09", value: 5.5 }]);

  assert.deepEqual([...fx.byMonth.entries()], [
    ["2026-08", 5.4],
    ["2026-09", 5.5],
    ["2026-10", 5.5],
    ["2026-11", 5.5]
  ]);
});

test("a partial sum stops where half the members have really reported and counts the held ones", () => {
  const series = (last, usd) => ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].filter((ym) => ym <= last).map((ym) => ({ ym, usd }));
  const { monthly, heldCount } = sumWithCarry([series("2026-10", 1), series("2026-09", 10), series("2026-08", 100), series("2026-07", 1000)], 3);

  // Two of four have reported September, so the total ends there; two are held.
  assert.equal(monthly.at(-1).ym, "2026-09");
  assert.equal(monthly.at(-1).usd, 1111);
  assert.equal(heldCount, 2);

  // A member older than the hold window takes the total back to its last month plus the hold.
  const stale = sumWithCarry([series("2026-10", 1), series("2026-06", 10)], 1);
  assert.equal(stale.monthly.at(-1).ym, "2026-07");
});

test("a retry of failed tiles keeps the figures that worked and only the errors still unresolved", () => {
  const previous = {
    tiles: { "m2-us": { id: "m2-us", valueUsd: 1 }, "m2-euro": { id: "m2-euro", valueUsd: 2 } },
    errors: { "m2-china": "429", "m2-rest": "429" },
    fetchedAt: "t0"
  };
  const merged = mergeLiveM2(previous, {
    tiles: { "m2-china": { id: "m2-china", valueUsd: 3 } },
    errors: { "m2-rest": "429 again" },
    fetchedAt: "t1"
  });

  assert.deepEqual(Object.keys(merged.tiles).sort(), ["m2-china", "m2-euro", "m2-us"]);
  assert.deepEqual(merged.errors, { "m2-rest": "429 again" });
  assert.equal(merged.fetchedAt, "t1");

  // A retry that fails for a tile which still has an older live figure keeps that figure and drops the error.
  const kept = mergeLiveM2(merged, { tiles: {}, errors: { "m2-china": "timeout" }, fetchedAt: "t2" });
  assert.equal(kept.tiles["m2-china"].valueUsd, 3);
  assert.deepEqual(kept.errors, {});

  // Nothing before (a cold start that failed completely) is handled too.
  assert.deepEqual(mergeLiveM2(null, { tiles: {}, errors: { "m2-us": "down" }, fetchedAt: "t3" }).errors, { "m2-us": "down" });
});

test("a live tile can carry its own label, such as how many economies a partial sum covers", () => {
  setLiveM2({
    tiles: {
      "m2-rest": { id: "m2-rest", source: "test", asOf: "2026-09", valueUsd: 14e12, monthly: growthSeries(13, 14e12), label: "Rest of World M2 (19 economies)", detail: "A partial sum." }
    }
  });

  const rest = m2Tiles().find((tile) => tile.id === "m2-rest");

  assert.equal(rest.quality, "live");
  assert.equal(rest.label, "Rest of World M2 (19 economies)");
  assert.equal(rest.detail, "A partial sum.");

  setLiveM2(null);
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
