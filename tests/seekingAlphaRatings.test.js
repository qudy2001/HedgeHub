import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { deflateRawSync } from "node:zlib";
import {
  RATING_LIMITS,
  ratingCard,
  ratingChangeList,
  ratingChangeNotes,
  readRatingChanges,
  ratingLabel,
  ratingTone,
  readRatingCell,
  readRatingsRows,
  readRatingsSheets,
  readRatingsText,
  sampleRatings,
  sanitizeRatingsImport,
  splitTable
} from "../shared/seekingAlphaRatings.js";
import { xlsxRows } from "../shared/xlsxRows.js";
import { CHART_LIMITS, buildCharts, heatBin, sampleChartRows } from "../shared/seekingAlphaCharts.js";
import { emailCard, filterCards, sampleSeekingAlpha } from "../shared/seekingAlpha.js";
import { describeSeekingAlphaEmail } from "../server/inboundEmail.js";

// A zip file with these entries, as a spreadsheet program writes one. `stored` names are kept without compression.
function zip(entries, stored = []) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const raw = Buffer.from(content, "utf8");
    const method = stored.includes(name) ? 0 : 8;
    const data = method ? deflateRawSync(raw) : raw;
    const file = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(file.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(method, 10);
    head.writeUInt32LE(crc(raw), 16);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(file.length, 28);
    head.writeUInt32LE(offset, 42);
    locals.push(local, file, data);
    central.push(head, file);
    offset += 30 + file.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const WORKBOOK = {
  "[Content_Types].xml": "<Types/>",
  "xl/workbook.xml": '<workbook><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="Ratings &amp; Scores" sheetId="2" r:id="rId2"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Target="sharedStrings.xml"/></Relationships>',
  "xl/sharedStrings.xml":
    "<sst><si><t>Symbol</t></si><si><t>Quant Rating</t></si><si><t>SA Analyst Ratings</t></si><si><t>Wall Street Ratings</t></si><si><t>NFLX</t></si><si><r><t>ME</t></r><r><t>TA</t></r></si><si><t>Price &amp; change</t></si><si><t>BRK.B</t></si></sst>",
  "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>6</v></c></row><row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>59.99</v></c></row></sheetData></worksheet>',
  "xl/worksheets/sheet2.xml":
    '<worksheet><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>3.17</v></c><c r="C2"><v>3.88</v></c><c r="D2"><v>4.05</v></c></row>' +
    '<row r="3"><c r="A3" t="s"><v>5</v></c><c r="B3"><v>3.4</v></c><c r="D3" t="inlineStr"><is><t>Strong Buy</t></is></c></row>' +
    '<row r="4"><c r="A4" t="s"><v>7</v></c><c r="B4" t="str"><v>-</v></c><c r="C4"/><c r="D4"><v>4.6</v></c></row>' +
    "</sheetData></worksheet>"
};

test("a rating cell is read as a score, a label, or nothing", () => {
  assert.deepEqual(readRatingCell("3.17"), { score: 3.17, label: "Hold" });
  assert.deepEqual(readRatingCell(4.5), { score: 4.5, label: "Strong Buy" });
  assert.deepEqual(readRatingCell("Hold 3.4"), { score: 3.4, label: "Hold" });
  assert.deepEqual(readRatingCell("strong  sell"), { score: null, label: "Strong Sell" });
  assert.deepEqual(readRatingCell("Buy"), { score: null, label: "Buy" });
  for (const empty of ["", "-", "NR", "N/A", null, undefined, "12.5", "0.8", "59.99"]) {
    assert.deepEqual(readRatingCell(empty), { score: null, label: null }, `"${empty}" is no rating`);
  }
  assert.deepEqual([1, 1.49, 1.5, 2.5, 3.49, 3.5, 4.49, 4.5, 5].map(ratingLabel), ["Strong Sell", "Strong Sell", "Sell", "Hold", "Hold", "Buy", "Buy", "Strong Buy", "Strong Buy"]);
  assert.equal(ratingLabel(null), null);
  assert.deepEqual([ratingTone(4.2), ratingTone(3), ratingTone(1.2), ratingTone(null, "Sell"), ratingTone(null)], ["good", "mid", "bad", "bad", "none"]);
});

test("a pasted or exported table is read by its headers, wherever the columns sit", () => {
  const pasted = ["Symbol\tPrice\tChange %\tQuant Rating\tSA Analyst Ratings\tWall St. Ratings", "NFLX\t59.99\t0.08%\t3.17\t3.88\t4.05", "meta\t610.10\t-1.2%\t3.40\t3.91\t4.60", "RBLX\t88.00\t-3%\t-\tSell\t3.69", "CASH\t1\t0%\t-\t-\t-", "NFLX\t1\t1\t1.00\t1.00\t1.00"].join("\n");
  const read = readRatingsText(pasted);
  assert.deepEqual(read.columns, { quant: "Quant Rating", saAnalysts: "SA Analyst Ratings", wallStreet: "Wall St. Ratings" });
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.entries, [
    { symbol: "NFLX", quant: 3.17, quantLabel: "Hold", saAnalysts: 3.88, saAnalystsLabel: "Buy", wallStreet: 4.05, wallStreetLabel: "Buy" },
    { symbol: "META", quant: 3.4, quantLabel: "Hold", saAnalysts: 3.91, saAnalystsLabel: "Buy", wallStreet: 4.6, wallStreetLabel: "Strong Buy" },
    { symbol: "RBLX", quant: null, quantLabel: null, saAnalysts: null, saAnalystsLabel: "Sell", wallStreet: 3.69, wallStreetLabel: "Buy" }
  ]);

  // A .csv with a title line above the header, quoted cells and a different column order and wording.
  const csv = '﻿"My portfolio, exported"\r\nTicker,"Wall Street Analysts Rating","Name, long","Seeking Alpha Authors Rating",Quant\r\nAAPL,4.12,"Apple, Inc.",3.61,3.42\r\n"this is not a ticker",1,x,1,1\r\n';
  const fromCsv = readRatingsText(csv);
  assert.deepEqual(fromCsv.columns, { quant: "Quant", saAnalysts: "Seeking Alpha Authors Rating", wallStreet: "Wall Street Analysts Rating" });
  assert.deepEqual(fromCsv.entries.map((entry) => [entry.symbol, entry.quant, entry.saAnalysts, entry.wallStreet]), [["AAPL", 3.42, 3.61, 4.12]]);
  assert.equal(fromCsv.problems.length, 1);
  assert.match(fromCsv.problems[0], /not a ticker/);
  assert.deepEqual(splitTable("a;b;c\n1;\"x;y\";3"), [["a", "b", "c"], ["1", "x;y", "3"]]);

  // Nothing usable: the message says what was looked for and what the first row holds.
  const none = readRatingsText("Symbol,Price\nAAPL,220");
  assert.deepEqual(none.entries, []);
  assert.match(none.problems[0], /Quant, SA Analysts or Wall Street/);
  assert.match(none.problems[0], /Symbol \| Price/);
  assert.match(readRatingsRows([["Symbol", "Quant Rating"], ["AAPL", "-"]]).problems[0], /no row under it holds a rating/);
});

test("an .xlsx export is read in place: shared strings, inline strings, gaps, and the sheet that holds the ratings", async () => {
  for (const stored of [[], Object.keys(WORKBOOK)]) {
    const sheets = await xlsxRows(zip(WORKBOOK, stored));
    assert.deepEqual(sheets.map((sheet) => sheet.name), ["Summary", "Ratings & Scores"]);
    assert.deepEqual(sheets[0].rows, [["Symbol", "Price & change"], ["NFLX", "59.99"]]);
    assert.deepEqual(sheets[1].rows[2], ["META", "3.4", "", "Strong Buy"]);
    const read = readRatingsSheets(sheets);
    assert.equal(read.sheet, "Ratings & Scores");
    assert.deepEqual(read.entries.map((entry) => [entry.symbol, entry.quant, entry.saAnalysts, entry.wallStreet, entry.wallStreetLabel]), [
      ["NFLX", 3.17, 3.88, 4.05, "Buy"],
      ["META", 3.4, null, null, "Strong Buy"],
      ["BRK.B", null, null, 4.6, "Strong Buy"]
    ]);
  }
  // A Uint8Array view into a larger buffer reads the same.
  const file = zip(WORKBOOK);
  const padded = new Uint8Array(file.length + 10);
  padded.set(file, 10);
  assert.equal((await xlsxRows(padded.subarray(10))).length, 2);
  await assert.rejects(() => xlsxRows(Buffer.from("Symbol,Quant\nAAPL,3")), /not an \.xlsx file/);
});

test("what the page sends to be stored is checked, and the message names the stock", () => {
  const good = sanitizeRatingsImport({ filename: `  ${"x".repeat(300)}`, entries: [{ symbol: " nflx ", quant: "3.174", saAnalysts: null, wallStreet: 4.05 }, { symbol: "RBLX", saAnalystsLabel: "sell" }] });
  assert.equal(good.filename.length, RATING_LIMITS.filename);
  assert.deepEqual(good.entries, [
    { symbol: "NFLX", quant: 3.17, quantLabel: "Hold", saAnalysts: null, saAnalystsLabel: null, wallStreet: 4.05, wallStreetLabel: "Buy" },
    { symbol: "RBLX", quant: null, quantLabel: null, saAnalysts: null, saAnalystsLabel: "Sell", wallStreet: null, wallStreetLabel: null }
  ]);
  assert.throws(() => sanitizeRatingsImport({}), /entries must be a list/);
  assert.throws(() => sanitizeRatingsImport({ entries: [] }), /at least one stock/);
  assert.throws(() => sanitizeRatingsImport({ entries: [{ symbol: "AAPL'; DROP TABLE x; --", quant: 3 }] }), /entries\[0\]\.symbol is not a ticker/);
  assert.throws(() => sanitizeRatingsImport({ entries: [{ symbol: "AAPL", quant: 5.5 }] }), /AAPL: quant must be a score from 1 to 5/);
  assert.throws(() => sanitizeRatingsImport({ entries: [{ symbol: "AAPL", quant: "abc" }] }), /AAPL: quant/);
  assert.throws(() => sanitizeRatingsImport({ entries: [{ symbol: "AAPL", quant: 3 }, { symbol: "aapl", quant: 4 }] }), /AAPL appears twice/);
  assert.throws(() => sanitizeRatingsImport({ entries: [{ symbol: "AAPL", quantLabel: "Great" }] }), /AAPL has no rating/);
  assert.throws(() => sanitizeRatingsImport({ entries: Array.from({ length: RATING_LIMITS.symbols + 1 }, (_, index) => ({ symbol: `T${index}`, quant: 3 })) }), /the limit is 500/);
});

test("a stock's card: scores, labels, the change since the import before, and whether it has gone stale", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const card = ratingCard(
    { symbol: "NFLX", asOf: "2026-12-10T09:00:00Z", quant: "3.17", saAnalysts: "3.88", wallStreet: null, wallStreetLabel: "Buy" },
    { symbol: "NFLX", quant: "3.48", saAnalysts: "3.88", wallStreet: "4.05" },
    now
  );
  assert.equal(card.stale, false);
  assert.deepEqual(card.sources, [
    { key: "quant", name: "Quant", score: 3.17, label: "Hold", tone: "mid", change: -0.31, outdated: null },
    { key: "saAnalysts", name: "SA Analysts", score: 3.88, label: "Buy", tone: "good", change: 0, outdated: null },
    { key: "wallStreet", name: "Wall Street", score: null, label: "Buy", tone: "good", change: null, outdated: null }
  ]);
  assert.equal(card.outdated, false);
  assert.equal(ratingCard({ symbol: "NFLX", asOf: "2026-12-01T09:00:00Z", quant: 3 }, null, now).stale, true);
  assert.equal(ratingCard(null), null);
  const sample = sampleRatings(now);
  assert.equal(sample.sample, true);
  assert.equal(sample.ratings.every((rating) => rating.sources.length === 3 && !rating.stale), true);
  assert.deepEqual(sample.ratings.filter((rating) => rating.outdated).map((rating) => rating.symbol), ["AAPL"], "the sample shows one outdated stock");
  assert.deepEqual(sample.changes.map((change) => [change.symbol, change.status]), [["CRM", "untracked"], ["AAPL", "pending"], ["NVDA", "imported"]]);
});

// The visible lines of a portfolio digest, as the email reader hands them over: every cell on its own line.
const DIGEST = [
  "Pre-market Portfolio Digest",
  "Pre-market summary on your portfolio: First",
  "Top Losers", "ZZA:", "-7.87%",
  "Rating Downgrades", "ZZA", "Quant Rating", "Buy", "to", "Hold",
  "See all ratings for stocks you follow in First »",
  "Breaking News", "Broker downgrades ZZB to Neutral", "SA News • ZZB",
  "Pre-market summary on your portfolio: Second",
  "Rating Upgrades", "ZZC", "Quant Rating", "Hold", "to", "Strong Buy", "BRK.B", "Wall Street Rating", "Sell", "to", "Hold",
  "Rating Downgrades", "ZZA", "Quant Rating", "Buy", "to", "Hold", "ZZD", "SA Author Rating", "Strong Buy", "to", "Buy", "ZZE", "Momentum Rating", "Buy", "to", "Sell",
  "See all ratings for stocks you follow in Second »",
  "Analysis", "ZZF: A Quant Rating Buy to Hold Would Be Wrong (Rating Downgrade)"
];

test("rating changes are read out of the portfolio digest: ticker, which rating, and the two labels", () => {
  assert.deepEqual(readRatingChanges(DIGEST), [
    { symbol: "ZZA", source: "quant", sourceName: "Quant Rating", from: "Buy", to: "Hold", direction: "downgrade" },
    { symbol: "ZZC", source: "quant", sourceName: "Quant Rating", from: "Hold", to: "Strong Buy", direction: "upgrade" },
    { symbol: "BRK.B", source: "wallStreet", sourceName: "Wall Street Rating", from: "Sell", to: "Hold", direction: "upgrade" },
    { symbol: "ZZD", source: "saAnalysts", sourceName: "SA Author Rating", from: "Strong Buy", to: "Buy", direction: "downgrade" },
    { symbol: "ZZE", source: null, sourceName: "Momentum Rating", from: "Buy", to: "Sell", direction: "downgrade" }
  ]);
  // The same cells on one line read the same; a headline that only talks about a rating is not a change.
  assert.deepEqual(readRatingChanges(["Rating Upgrades", "ZZC Quant Rating Hold to Buy"]).map((change) => [change.symbol, change.to]), [["ZZC", "Buy"]]);
  assert.deepEqual(readRatingChanges(["ZZF: Still A Buy (Rating Downgrade)", "ZZF Quant Rating Buy to Hold"]), []);
  assert.deepEqual(readRatingChanges([]), []);

  const html = (cells) => `<table>${cells.map((cell) => `<tr><td><p>${cell}</p></td></tr>`).join("")}</table><p>This email was sent to you because you signed up to receive Pre-Market Portfolio Digest. If you do not wish</p>`;
  const digest = describeSeekingAlphaEmail({ subject: "Pre-market summary on your portfolios", html: html(DIGEST) });
  assert.equal(digest.detail.alertName, "Pre-Market Portfolio Digest");
  assert.deepEqual(digest.detail.ratingChanges.map((change) => change.symbol), ["ZZA", "ZZC", "BRK.B", "ZZD", "ZZE"]);
  assert.equal("ratingChanges" in describeSeekingAlphaEmail({ subject: "An article", html: html(["ZZF: Still A Buy (Rating Downgrade)"]) }).detail, false);
});

test("a rating is outdated when an email reports a change after the import and the import shows another label", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const mail = (id, receivedAt, ...changes) => ({ id, receivedAt, changes: changes.map(([symbol, source, from, to]) => ({ symbol, source, sourceName: `${source} Rating`, from, to, direction: "downgrade" })) });
  const list = ratingChangeList([
    mail(7, "2026-12-11T13:00:00Z", ["ZZA", "quant", "Buy", "Hold"], ["ZZB", "quant", "Hold", "Buy"], ["ZZC", "wallStreet", "Buy", "Hold"]),
    mail(9, "2026-12-12T13:00:00Z", ["ZZA", "quant", "Buy", "Hold"], ["ZZD", "quant", "Buy", "Sell"]), // repeats ZZA's change
    mail(3, "2026-12-09T13:00:00Z", ["ZZA", "saAnalysts", "Hold", "Buy"]),
    mail(8, "2026-12-11T14:00:00Z", ["bad symbol", "quant", "Buy", "Hold"], ["ZZA", "quant", "Buy", "Great"])
  ]);
  assert.deepEqual(list.map((change) => [change.symbol, change.source, change.to, change.emailId]), [
    ["ZZD", "quant", "Sell", 9],
    ["ZZA", "quant", "Hold", 7],
    ["ZZB", "quant", "Buy", 7],
    ["ZZC", "wallStreet", "Hold", 7],
    ["ZZA", "saAnalysts", "Buy", 3]
  ]);
  assert.equal(list[1].name, "Quant");
  assert.equal(list[1].at, "2026-12-11T13:00:00.000Z");

  const imported = "2026-12-10T09:00:00Z";
  const card = (row) => ratingCard({ asOf: imported, ...row }, null, now, list);
  // ZZA: Quant still shows Buy and the change came after the import; the SA Analysts change came before it.
  const a = card({ symbol: "ZZA", quant: 3.9, saAnalysts: 3.2 });
  assert.equal(a.outdated, true);
  assert.deepEqual(a.sources.map((source) => source.outdated), [{ from: "Buy", to: "Hold", direction: "downgrade", at: "2026-12-11T13:00:00.000Z" }, null, null]);
  // ZZB: the import already shows the new label, so there is nothing to refresh.
  assert.equal(card({ symbol: "ZZB", quant: 3.6 }).outdated, false);
  // ZZC: a rating the import does not hold at all is outdated too: it now has a label.
  assert.equal(card({ symbol: "ZZC", quant: 3.6 }).sources[2].outdated.to, "Hold");
  // An import made after the email has the change in it.
  assert.equal(ratingCard({ symbol: "ZZA", asOf: "2026-12-11T15:00:00Z", quant: 3.9 }, null, now, list).outdated, false);
  assert.equal(ratingCard({ symbol: "ZZA", asOf: imported, quant: 3.9 }, null, now).outdated, false, "no emails, nothing outdated");

  const notes = ratingChangeNotes(list, [a, card({ symbol: "ZZB", quant: 3.6 })]);
  assert.deepEqual(notes.map((note) => [note.symbol, note.source, note.status]), [
    ["ZZD", "quant", "untracked"],
    ["ZZA", "quant", "pending"],
    ["ZZB", "quant", "imported"],
    ["ZZC", "wallStreet", "untracked"],
    ["ZZA", "saAnalysts", "imported"]
  ]);
});

test("the charts count tagged emails per day, per theme and per ticker, and say what is not tagged yet", () => {
  const now = Date.parse("2026-12-11T15:00:00Z");
  const row = (day, kind, symbols, tags) => ({ receivedAt: `2026-12-${day}T10:00:00Z`, kind, symbols, tags });
  const rows = [
    row("11", "analysis", ["NVDA"], { stance: "bearish", themes: ["Fed path", "Nvidia"] }),
    row("11", "analysis", ["NVDA", "MU"], { stance: "bullish", themes: ["Memory cycle"] }),
    row("11", "news", ["SPY"], { stance: "bearish", themes: ["Fed path"] }),
    row("10", "analysis", ["RBLX"], null),
    row("10", "analysis", ["nflx"], { stance: "sideways", themes: ["Fed path"] }),
    row("03", "analysis", ["NVDA"], { stance: "neutral", themes: ["Nvidia"] }),
    row("01", "transcript", ["CIEN"], { stance: "neutral", themes: [] }),
    { receivedAt: "2026-11-20T10:00:00Z", kind: "analysis", symbols: ["AAPL"], tags: { stance: "bullish", themes: ["Old"] } },
    { kind: "analysis", symbols: ["AAPL"], tags: { stance: "bullish" } }
  ];
  const charts = buildCharts(rows, { days: 14, now });
  assert.equal(charts.days.length, 14);
  assert.deepEqual([charts.days[0], charts.days.at(-1)], ["2026-11-28", "2026-12-11"]);
  assert.deepEqual(charts.totals, { emails: 7, tagged: 5, analysis: 5, untaggedAnalysis: 2 });
  assert.deepEqual(charts.stance.at(-1), { day: "2026-12-11", bullish: 1, neutral: 0, bearish: 1 });
  assert.deepEqual(charts.stance.at(-2), { day: "2026-12-10", bullish: 0, neutral: 0, bearish: 0 }, "untagged analysis is not given a lean");
  assert.deepEqual(charts.stance[5], { day: "2026-12-03", bullish: 0, neutral: 1, bearish: 0 });
  assert.deepEqual(charts.themes.map((theme) => [theme.name, theme.total]), [["Fed path", 3], ["Nvidia", 2], ["Memory cycle", 1]]);
  assert.deepEqual(charts.themes[0].counts.slice(-2), [1, 2]);
  // Mentions cover the last seven days only: Dec 5 to Dec 11.
  assert.equal(charts.mentionDays, 7);
  assert.deepEqual(charts.tickers.map((ticker) => ticker.symbol), ["NVDA", "MU", "NFLX", "RBLX", "SPY"]);
  assert.deepEqual(charts.tickers[0], { symbol: "NVDA", total: 2, untagged: 0, bullish: 1, neutral: 0, bearish: 1 });
  assert.deepEqual(charts.tickers.find((ticker) => ticker.symbol === "RBLX"), { symbol: "RBLX", total: 1, untagged: 1, bullish: 0, neutral: 0, bearish: 0 });

  // Narrowed to the viewer's own stocks: only emails naming one of them, and only those tickers listed.
  const own = buildCharts(rows, { days: 14, now, symbols: ["mu", "SPY"] });
  assert.deepEqual(own.totals, { emails: 2, tagged: 2, analysis: 1, untaggedAnalysis: 0 });
  assert.deepEqual(own.tickers.map((ticker) => ticker.symbol), ["MU", "SPY"]);
  assert.deepEqual(own.themes.map((theme) => theme.name), ["Fed path", "Memory cycle"]);
  assert.equal(buildCharts(rows, { days: 14, now, symbols: [] }).totals.emails, 0, "no stocks of your own = nothing to show");

  // A longer range reaches the older email; an unknown range falls back to 14 days.
  assert.equal(buildCharts(rows, { days: 30, now }).totals.emails, 8);
  assert.equal(buildCharts(rows, { days: 7777, now }).days.length, 14);
  const many = Array.from({ length: 30 }, (_, index) => row("11", "news", [`T${index}`], { stance: "neutral", themes: [`Theme ${index}`] }));
  const capped = buildCharts(many, { days: 14, now });
  assert.deepEqual([capped.themes.length, capped.tickers.length], [CHART_LIMITS.themes, CHART_LIMITS.tickers]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 7, 8, 40].map(heatBin), [0, 1, 1, 2, 2, 3, 3, 4, 4]);
  const sample = buildCharts(sampleChartRows(now), { days: 14, now });
  assert.equal(sample.stance.every((day) => day.bullish + day.neutral + day.bearish > 0), true);
});

test("an email card carries the AI's tags once it has them, and the inbox can keep your stocks or followed authors", () => {
  const base = { id: 7, receivedAt: "2026-12-11T10:00:00Z", kind: "analysis", title: "T", symbols: ["NVDA"], detail: { alertType: "author", bullets: [] } };
  const plain = emailCard(base);
  assert.deepEqual([plain.stance, plain.themes, plain.importance], [null, [], null]);
  const tagged = emailCard({ ...base, tags: { stance: "bearish", themes: ["Fed path", "Nvidia"], importance: 3, briefId: 1 } });
  assert.deepEqual([tagged.stance, tagged.themes, tagged.importance], ["bearish", ["Fed path", "Nvidia"], 3]);
  assert.equal("briefId" in tagged, false);
  assert.equal(emailCard({ ...base, tags: { stance: "moon", importance: 9 } }).stance, null);

  const sample = sampleSeekingAlpha();
  const own = filterCards(sample.emails, { anySymbols: sample.watchlist });
  assert.equal(own.length > 0 && own.length < sample.emails.length, true);
  assert.equal(own.every((card) => card.symbols.some((symbol) => sample.watchlist.includes(symbol))), true);
  const followed = filterCards(sample.emails, { followed: true });
  assert.equal(followed.length > 0 && followed.every((card) => card.alertType === "author"), true);
  assert.deepEqual(filterCards(sample.emails, { anySymbols: [] }), []);
});

const testUrl = process.env.HEDGEHUB_TEST_DATABASE_URL;
const hasPsql = spawnSync("psql", ["--version"]).status === 0;
const wired = process.env.DB_TYPE === "postgres" && process.env.DATABASE_URL === testUrl;
const skip = !testUrl || !hasPsql || !wired ? "set HEDGEHUB_TEST_DATABASE_URL, DATABASE_URL (same value) and DB_TYPE=postgres, and install psql" : false;

test("ratings are imported by an admin, shown with their change, and the charts and inbox filters read the database", { skip }, async () => {
  assert.match(new URL(testUrl).pathname, /test/i, "refusing to run against a database whose name does not contain 'test'");
  const db = await import("../server/db-postgres.js");
  const { default: express } = await import("express");
  const { createBuilderStore } = await import("../server/builder/store.js");
  const { registerBuilderRoutes } = await import("../server/builder/service.js");
  const psql = (sql) => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", testUrl, "-c", sql], { encoding: "utf8" });
  const tag = `ratings-${Date.now()}`;
  const user = `${tag}-user`;
  let role = "user";
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: user, role };
    next();
  });
  registerBuilderRoutes(app, { store: createBuilderStore(":memory:") });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/builder/seeking-alpha`;
  const get = async (path) => (await fetch(`${base}${path}`)).json();
  const post = async (body) => {
    const response = await fetch(`${base}/ratings`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return [response.status, await response.json()];
  };
  const SYM = `Z${String(Date.now()).slice(-6)}`; // tickers no other test or import uses
  const A = `${SYM}A`;
  const B = `${SYM}B`;
  const store = (name, over = {}) =>
    db.createInboundEmail({
      source: "seeking_alpha",
      messageId: `<${tag}-${name}@seekingalpha.com>`,
      sentAt: null,
      sender: "account@seekingalpha.com",
      subject: `Subject ${name}`,
      kind: "analysis",
      title: `${tag} headline ${name}`,
      author: "An Author",
      symbols: [A],
      articleUrl: `https://seekingalpha.com/article/${tag}-${name}`,
      detail: { alertType: "symbol", bullets: [] },
      html: "<p>body</p>",
      text: "",
      ...over
    });

  try {
    psql(`INSERT INTO users (id, username, password_hash, role) VALUES ('${user}', '${user}', 'x', 'user')`);
    db.insertMonitoredStock(user, A);

    // Only an admin imports, and a bad table stores nothing.
    const before = Number(psql("SELECT COUNT(*) FROM seeking_alpha_rating_imports").stdout.trim());
    assert.equal((await post({ entries: [{ symbol: A, quant: 3 }] }))[0], 403);
    role = "admin";
    const [badStatus, bad] = await post({ entries: [{ symbol: A, quant: 9 }] });
    assert.notEqual(badStatus, 201);
    assert.match(bad.error, /must be a score from 1 to 5/);
    assert.equal(Number(psql("SELECT COUNT(*) FROM seeking_alpha_rating_imports").stdout.trim()), before);

    const [status, saved] = await post({ filename: "first.xlsx", entries: [{ symbol: A, quant: 3.48, saAnalysts: 3.88, wallStreet: 4.05 }, { symbol: B, quantLabel: "Sell" }] });
    assert.equal(status, 201);
    assert.equal(saved.imported, 2);
    assert.deepEqual([saved.lastImport.filename, saved.lastImport.symbols], ["first.xlsx", 2]);
    const [, again] = await post({ filename: "second.csv", entries: [{ symbol: A, quant: 3.17, saAnalysts: 3.88 }] });
    assert.equal(again.imported, 1);

    role = "user";
    const one = await get(`/ratings?symbol=${A.toLowerCase()}`);
    assert.equal(one.available, true);
    assert.equal(one.lastImport.filename, "second.csv");
    assert.equal(one.ratings.length, 1);
    assert.deepEqual(one.ratings[0].sources.map((source) => [source.key, source.score, source.label, source.change]), [
      ["quant", 3.17, "Hold", -0.31],
      ["saAnalysts", 3.88, "Buy", 0],
      ["wallStreet", null, null, null]
    ]);
    assert.equal(one.ratings[0].stale, false);
    const all = await get("/ratings");
    const other = all.ratings.find((card) => card.symbol === B);
    assert.deepEqual(other.sources[0], { key: "quant", name: "Quant", score: null, label: "Sell", tone: "bad", change: null, outdated: null }, "a stock missing from the newest import keeps its last ratings");
    assert.deepEqual(all.changes.filter((change) => change.symbol === A || change.symbol === B), []);

    // Emails: two tagged, one not; the inbox filters and the charts see them.
    const first = store("a");
    const second = store("b", { kind: "news", symbols: [B], detail: { alertType: "author", bullets: [] } });
    const third = store("c", { symbols: [A, B] });
    db.tagInboundEmails([{ emailId: first.id, stance: "bullish", themes: [`${tag} theme`], importance: 2 }, { emailId: second.id, stance: "bearish", themes: [`${tag} theme`], importance: 1 }], null);

    const inbox = await get(`/emails?search=${encodeURIComponent(tag)}`);
    assert.deepEqual(inbox.watchlist, [A]);
    assert.deepEqual(inbox.emails.map((email) => [email.id, email.stance]), [[third.id, null], [second.id, "bearish"], [first.id, "bullish"]]);
    assert.deepEqual(inbox.emails[2].themes, [`${tag} theme`]);
    const mine = await get(`/emails?watch=1&search=${encodeURIComponent(tag)}`);
    assert.deepEqual(mine.emails.map((email) => email.id), [third.id, first.id]);
    const followed = await get(`/emails?followed=1&search=${encodeURIComponent(tag)}`);
    assert.deepEqual(followed.emails.map((email) => email.id), [second.id]);
    assert.equal((await get("/emails?watch=1")).counts.total >= 2, true);

    const charts = await get("/charts?days=14&scope=watch");
    assert.deepEqual([charts.available, charts.range, charts.scope, charts.watchlist], [true, 14, "watch", 1]);
    assert.deepEqual(charts.totals, { emails: 2, tagged: 1, analysis: 2, untaggedAnalysis: 1 });
    assert.deepEqual(charts.stance.at(-1), { day: new Date().toISOString().slice(0, 10), bullish: 1, neutral: 0, bearish: 0 });
    assert.deepEqual(charts.themes.map((theme) => [theme.name, theme.total]), [[`${tag} theme`, 1]]);
    assert.deepEqual(charts.tickers, [{ symbol: A, total: 2, untagged: 1, bullish: 1, neutral: 0, bearish: 0 }]);
    assert.deepEqual(charts.ratings.map((card) => card.symbol), [A]);
    const wide = await get("/charts?days=30");
    assert.deepEqual([wide.range, wide.scope], [30, "all"]);
    assert.equal(wide.days.length, 30);
    assert.equal(wide.tickers.some((ticker) => ticker.symbol === B) || wide.tickers.length === CHART_LIMITS.tickers, true);
    assert.equal((await get("/charts?days=5")).range, 14);

    // A portfolio digest reports that A's Quant rating went from Hold to Buy: the import still says Hold, so it is
    // outdated everywhere the rating is served, until a newer import shows the new label.
    const change = (symbol, source, from, to) => ({ symbol, source, sourceName: "Quant Rating", from, to, direction: "upgrade" });
    const digest = store("digest", { kind: "other", symbols: [], articleUrl: null, detail: { alertName: "Pre-Market Portfolio Digest", ratingChanges: [change(A, "quant", "Hold", "Buy"), change(`${SYM}C`, "quant", "Sell", "Hold")] } });
    const marked = await get(`/ratings?symbol=${A}`);
    assert.equal(marked.ratings[0].outdated, true);
    assert.deepEqual([marked.ratings[0].sources[0].outdated.from, marked.ratings[0].sources[0].outdated.to], ["Hold", "Buy"]);
    assert.deepEqual(marked.changes.map((entry) => [entry.symbol, entry.name, entry.to, entry.status, entry.emailId]), [[A, "Quant", "Buy", "pending", digest.id]]);
    const listed = (await get("/ratings")).changes.filter((entry) => entry.emailId === digest.id);
    assert.deepEqual(listed.map((entry) => [entry.symbol, entry.status]), [[A, "pending"], [`${SYM}C`, "untracked"]]);
    assert.equal((await get("/charts?days=14&scope=watch")).ratings[0].outdated, true);
    role = "admin";
    await post({ filename: "third.csv", entries: [{ symbol: A, quant: 3.9 }] });
    role = "user";
    const fresh = await get(`/ratings?symbol=${A}`);
    assert.equal(fresh.ratings[0].outdated, false);
    assert.deepEqual(fresh.changes.map((entry) => entry.status), ["imported"]);
  } finally {
    server.close();
    psql(`DELETE FROM seeking_alpha_rating_imports WHERE user_id = '${user}'`);
    psql(`DELETE FROM inbound_emails WHERE message_id LIKE '<${tag}-%'`);
    psql(`DELETE FROM monitored_stocks WHERE user_id = '${user}'`);
    psql(`DELETE FROM users WHERE id = '${user}'`);
  }
});
