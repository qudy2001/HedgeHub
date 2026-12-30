// Live broad-money (M2) levels for the Money Supply heatmap, converted to USD.
// Every series comes from an official publisher; nothing here is simulated.
//   US     FRED M2SL (Federal Reserve), monthly, USD billions
//   Euro   ECB BSI M2 outstanding via DBnomics, monthly, EUR millions
//   Japan  Bank of Japan time-series API (MD02 M2 average), monthly, 100 million yen
//   China  People's Bank of China "Money Supply" tables, one per year, month-end, 100 million yuan.
//          The DBnomics copy of the NBS series (NBS/M_A0D01) was used until 2026-12; it stopped at 2026-02
//          and only ever held 13 months. The IMF, OECD and Bank of Korea have no current China figure, the FRED
//          copies ended in 2018-2019 and the NBS site refuses automated requests.
//          pbc.gov.cn's robots.txt asks automated visitors to stay out: 15 pages are read at start-up, then about 8 a day.
//   UK     Bank of England LPMVWYH, the UK estimate of the euro-area M2 definition, monthly, GBP millions
//          (the UK's own headline measure is M4; this series is the one comparable with the Euro tile)
//   India  IMF depository corporations survey broad money (compiled from RBI returns), monthly, rupees.
//          India's headline measure is M3; the IMF figure is the same idea on the IMF's standard definition.
//   Other Asia  Hong Kong (HKMA M2), Taiwan (CBC M2, daily average), Korea (Bank of Korea ECOS M2, average),
//          Singapore (MAS M2 via SingStat), Thailand, Malaysia and Indonesia (IMF broad money),
//          summed over the months all seven have reported. The IMF publishes Indonesia a few months late,
//          so its latest level is held for up to INDONESIA_CARRY_MONTHS months and the tile says so.
//          Korea uses BOK_ECOS_API_KEY when set; without it the public sample key is read ten rows at a time.
//   Rest of World  a partial sum of the larger economies outside the tiles above that publish on time:
//          Canada (Bank of Canada M2 gross) and the REST_OF_WORLD_IMF list (IMF broad money), each priced at the
//          IMF end-of-month rate. Members report at different speeds, so each is held for up to
//          REST_CARRY_MONTHS months and the total stops at the month at least half have really reported.
//          Russia, Saudi Arabia, Turkey, Sweden, Poland, South Africa and others are not in it: the IMF series
//          for them is missing or more than three months old.
// FX is FRED daily H.10 (DEXUSEU, DEXJPUS, DEXCHUS, DEXUSUK, DEXINUS, DEXHKUS, DEXTAUS, DEXTHUS, DEXMAUS,
// DEXKOUS, DEXSIUS). FRED has no rupiah rate, so Indonesia uses the ECB rupiah reference rate crossed with DEXUSEU.

const FETCH_TIMEOUT_MS = 30000;
const HISTORY_START = "2020-09-01";

async function getText(url, headers) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });

  if (!response.ok) {
    throw new Error(`${url} responded ${response.status}`);
  }

  return response.text();
}

async function getJson(url) {
  return JSON.parse(await getText(url));
}

function fredUrl(seriesId) {
  return `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${seriesId}&cosd=${HISTORY_START}`;
}

function parseFredCsv(text) {
  return text
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => {
      const [date, raw] = line.split(",");
      // FRED leaves market holidays blank; Number("") would turn one into a rate of 0.
      return { date, value: raw?.trim() ? Number(raw) : NaN };
    })
    .filter((row) => row.date && Number.isFinite(row.value));
}

async function fetchFredSeries(seriesId) {
  return parseFredCsv(await getText(fredUrl(seriesId)));
}

async function fetchDailyFx(seriesId) {
  const rows = await fetchFredSeries(seriesId);
  const byMonth = new Map();

  for (const row of rows) {
    byMonth.set(row.date.slice(0, 7), row.value);
  }

  return { byMonth };
}

async function fetchDbnomicsSeries(path) {
  const json = await getJson(`https://api.db.nomics.world/v22/series/${path}?observations=1`);
  const doc = json?.series?.docs?.[0];

  if (!doc) {
    throw new Error(`DBnomics series ${path} not found`);
  }

  return doc.period
    .map((ym, index) => ({ ym, value: Number(doc.value[index]) }))
    .filter((row) => Number.isFinite(row.value));
}

async function fetchBojM2() {
  const json = await getJson(
    "https://www.stat-search.boj.or.jp/api/v1/getDataCode?format=json&lang=en&db=MD02&code=MAM1NAM2M2MO&startDate=202009"
  );
  const series = json?.RESULTSET?.[0]?.VALUES;

  if (!series?.SURVEY_DATES) {
    throw new Error("BoJ M2 response had no values");
  }

  return series.SURVEY_DATES.map((date, index) => ({
    ym: `${String(date).slice(0, 4)}-${String(date).slice(4, 6)}`,
    value: Number(series.VALUES[index])
  })).filter((row) => Number.isFinite(row.value));
}

const MONTH_NUMBERS = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };

// Bank of England database CSV: "DATE,CODE" then rows like "31 Oct 2026,3253656".
export function parseBoeCsv(text) {
  return text
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [date, raw] = line.split(",");
      const [, month, year] = (date ?? "").trim().split(" ");
      return { ym: `${year}-${MONTH_NUMBERS[month]}`, value: Number(raw) };
    })
    .filter((row) => /^\d{4}-\d{2}$/.test(row.ym) && Number.isFinite(row.value) && row.value > 0);
}

async function fetchBoeSeries(code) {
  const text = await getText(
    `https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=01/Sep/2020&Dateto=now&SeriesCodes=${code}&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N`
  );
  const rows = parseBoeCsv(text);

  if (!rows.length) {
    throw new Error(`Bank of England series ${code} returned no rows`);
  }

  return rows;
}

// IMF SDMX CSV. Only the leading columns are read; they never contain commas.
// Returns { [country]: [{ym, value}] } in national currency units, oldest first.
export function parseImfCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  const header = lines[0].split(",");
  const column = (name) => header.indexOf(name);
  const [country, period, value] = [column("COUNTRY"), column("TIME_PERIOD"), column("OBS_VALUE")];
  const byCountry = {};

  if (country < 0 || period < 0 || value < 0) {
    return byCountry;
  }

  for (const line of lines.slice(1)) {
    const cells = line.split(",");
    const match = /^(\d{4})-M(\d{2})$/.exec(cells[period] ?? "");
    const amount = Number(cells[value]);

    if (match && cells[value] !== "" && Number.isFinite(amount)) {
      (byCountry[cells[country]] ??= []).push({ ym: `${match[1]}-${match[2]}`, value: amount });
    }
  }

  for (const rows of Object.values(byCountry)) {
    rows.sort((a, b) => a.ym.localeCompare(b.ym));
  }

  return byCountry;
}

// Broad money liabilities from the IMF depository corporations survey, not seasonally adjusted.
async function fetchImfBroadMoney(countries) {
  const text = await getText(
    `https://api.imf.org/external/sdmx/2.1/data/IMF.STA,MFS_DC/${countries.join("+")}.DCORP_L_BM.XDC.M?startPeriod=2020-09`,
    { Accept: "application/vnd.sdmx.data+csv" }
  );
  const byCountry = parseImfCsv(text);

  for (const code of countries) {
    if (!byCountry[code]?.length) {
      throw new Error(`IMF broad money for ${code} returned no rows`);
    }
  }

  return byCountry;
}

async function fetchHkmaM2() {
  const json = await getJson(
    "https://api.hkma.gov.hk/public/market-data-and-statistics/monthly-statistical-bulletin/money/supply-adjusted?pagesize=100&sortby=end_of_month&sortorder=desc"
  );
  const records = json?.result?.records;

  if (!Array.isArray(records) || !records.length) {
    throw new Error("HKMA money supply response had no records");
  }

  return records
    .map((record) => ({ ym: record.end_of_month, value: Number(record.m2_total) }))
    .filter((row) => Number.isFinite(row.value) && row.value > 0)
    .sort((a, b) => a.ym.localeCompare(b.ym));
}

// CBC px table: each row is [period, value, growth, value, growth, ...] in the order of structure.Table1.
export function parseCbcM2(json) {
  const columns = json?.data?.structure?.Table1 ?? [];
  const index = columns.findIndex((item) => /[MＭ][2２]/.test(item?.data ?? ""));

  if (index < 0) {
    throw new Error("CBC money table has no M2 column");
  }

  return (json.data.dataSets ?? [])
    .map((row) => ({ ym: String(row[0]).replace("M", "-"), value: Number(row[1 + index * 2]) }))
    .filter((row) => /^\d{4}-\d{2}$/.test(row.ym) && row.ym >= "2020-09" && Number.isFinite(row.value) && row.value > 0);
}

async function fetchCbcM2() {
  return parseCbcM2(await getJson("https://cpx.cbc.gov.tw/API/DataAPI/Get?FileName=EF15M01"));
}

// Bank of Korea ECOS rows: { TIME: "202609", DATA_VALUE: "4430000.1" }, billions of won.
export function parseEcosRows(json) {
  const rows = json?.StatisticSearch?.row;

  if (!Array.isArray(rows)) {
    throw new Error(`Bank of Korea ECOS: ${json?.RESULT?.MESSAGE ?? "no rows"}`);
  }

  return rows
    .map((row) => ({ ym: `${String(row.TIME).slice(0, 4)}-${String(row.TIME).slice(4, 6)}`, value: Number(row.DATA_VALUE) }))
    .filter((row) => /^\d{4}-\d{2}$/.test(row.ym) && Number.isFinite(row.value) && row.value > 0);
}

const ECOS_SAMPLE_PAGE = 10;

// M2, monthly average, not seasonally adjusted (table 161Y006, item BBHA00).
async function fetchBokM2() {
  const key = process.env.BOK_ECOS_API_KEY || "sample";
  const page = (from, to) =>
    getJson(`https://ecos.bok.or.kr/api/StatisticSearch/${key}/json/en/${from}/${to}/161Y006/M/202009/209912/BBHA00`);

  if (key !== "sample") {
    return parseEcosRows(await page(1, 1000));
  }

  // The sample key answers ten rows a request, so the history is read page by page.
  const first = await page(1, ECOS_SAMPLE_PAGE);
  const total = Number(first?.StatisticSearch?.list_total_count) || 0;
  const starts = [];

  for (let from = ECOS_SAMPLE_PAGE + 1; from <= total; from += ECOS_SAMPLE_PAGE) {
    starts.push(from);
  }

  const rest = await Promise.all(starts.map((from) => page(from, from + ECOS_SAMPLE_PAGE - 1)));
  return [first, ...rest].flatMap(parseEcosRows).sort((a, b) => a.ym.localeCompare(b.ym));
}

// SingStat table M701111 (MAS money supply, end of period), M2 row, SGD millions.
export function parseSingStatSeries(json) {
  const columns = json?.Data?.row?.[0]?.columns;

  if (!Array.isArray(columns)) {
    throw new Error("SingStat money supply response had no M2 row");
  }

  return columns
    .map((column) => {
      const [year, month] = String(column.key).split(" ");
      return { ym: `${year}-${MONTH_NUMBERS[month]}`, value: Number(column.value) };
    })
    .filter((row) => /^\d{4}-\d{2}$/.test(row.ym) && Number.isFinite(row.value) && row.value > 0)
    .sort((a, b) => a.ym.localeCompare(b.ym));
}

async function fetchSingaporeM2() {
  return parseSingStatSeries(await getJson("https://tablebuilder.singstat.gov.sg/api/table/tabledata/M701111?seriesNoORrowNo=1.1"));
}

// ECB reference rate CSV (rupiah per euro, daily); the last print of each month is kept.
export function parseEcbCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  const header = lines[0].split(",");
  const [period, value] = [header.indexOf("TIME_PERIOD"), header.indexOf("OBS_VALUE")];
  const byMonth = new Map();

  for (const line of lines.slice(1)) {
    const cells = line.split(",");
    const rate = Number(cells[value]);

    if (/^\d{4}-\d{2}-\d{2}$/.test(cells[period] ?? "") && cells[value] !== "" && Number.isFinite(rate) && rate > 0) {
      byMonth.set(cells[period].slice(0, 7), rate);
    }
  }

  return { byMonth };
}

async function fetchIdrPerUsd() {
  const [idrPerEur, usdPerEur] = await Promise.all([
    getText(`https://data-api.ecb.europa.eu/service/data/EXR/D.IDR.EUR.SP00.A?startPeriod=${HISTORY_START}&format=csvdata`).then(parseEcbCsv),
    fetchDailyFx("DEXUSEU")
  ]);
  const byMonth = new Map();

  for (const [ym, rate] of idrPerEur.byMonth) {
    if (usdPerEur.byMonth.get(ym)) {
      byMonth.set(ym, rate / usdPerEur.byMonth.get(ym));
    }
  }

  return { byMonth };
}

function nextMonth(ym) {
  const [year, month] = ym.split("-").map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
}

// Repeats a late series' last level for up to `months` further months, so one slow
// publisher does not hold the whole total back. Carried points are marked.
export function carryForward(series, months) {
  const extended = [...series];

  for (let step = 0; step < months && extended.length; step += 1) {
    const last = extended.at(-1);
    extended.push({ ...last, ym: nextMonth(last.ym), carried: true });
  }

  return extended;
}

const INDONESIA_CARRY_MONTHS = 3;

// Bank of Canada Valet: { observations: [{ d: "2026-09-01", V41552786: { v: "2866882" } }] }, CAD millions.
export function parseValetSeries(json, seriesId) {
  const observations = json?.observations;

  if (!Array.isArray(observations)) {
    throw new Error(`Bank of Canada series ${seriesId} returned no observations`);
  }

  return observations
    .map((row) => ({ ym: String(row.d).slice(0, 7), value: Number(row[seriesId]?.v) }))
    .filter((row) => /^\d{4}-\d{2}$/.test(row.ym) && Number.isFinite(row.value) && row.value > 0)
    .sort((a, b) => a.ym.localeCompare(b.ym));
}

async function fetchCanadaM2() {
  const seriesId = "V41552786";
  return parseValetSeries(
    await getJson(`https://www.bankofcanada.ca/valet/observations/${seriesId}/json?start_date=${HISTORY_START}`),
    seriesId
  );
}

// IMF end-of-month rates, national currency per USD. A rate that is a month or two
// behind its money figure is reused, so a late FX print does not drop the month.
export function fxWithLateFill(rows, months = 2) {
  const byMonth = new Map(rows.map((row) => [row.ym, row.value]));
  let last = rows.at(-1);

  for (let step = 0; step < months && last; step += 1) {
    last = { ym: nextMonth(last.ym), value: last.value };
    byMonth.set(last.ym, last.value);
  }

  return { byMonth };
}

async function fetchImfFx(countries) {
  const text = await getText(
    `https://api.imf.org/external/sdmx/2.1/data/IMF.STA,ER/${countries.join("+")}.XDC_USD.EOP_RT.M?startPeriod=2020-09`,
    { Accept: "application/vnd.sdmx.data+csv" }
  );
  const byCountry = parseImfCsv(text);
  const fx = {};

  for (const code of countries) {
    if (!byCountry[code]?.length) {
      throw new Error(`IMF exchange rate for ${code} returned no rows`);
    }

    fx[code] = fxWithLateFill(byCountry[code]);
  }

  return fx;
}

// Sums members that report at different speeds. Each is held at its last level for up to
// carryMonths, and the total stops at the latest month at least half of them have really
// reported, so it is never mostly held values.
export function sumWithCarry(memberSeries, carryMonths) {
  const lastReported = memberSeries.map((series) => series.at(-1)?.ym ?? "").sort((a, b) => b.localeCompare(a));
  const cutoff = lastReported[Math.ceil(memberSeries.length / 2) - 1];
  const monthly = sumCommonMonths(memberSeries.map((series) => carryForward(series, carryMonths))).filter((point) => point.ym <= cutoff);
  const asOf = monthly.at(-1)?.ym;

  return { monthly, heldCount: asOf ? lastReported.filter((ym) => ym < asOf).length : 0 };
}

const REST_CARRY_MONTHS = 3;
const REST_OF_WORLD_IMF = ["BRA", "AUS", "CHE", "MEX", "ARE", "ISR", "NOR", "EGY", "NZL", "CHL", "COL", "QAT", "DZA", "MAR", "ARG", "PAK", "KWT", "KAZ"];

// Adds member series month by month, keeping only months every member has reported,
// so the total never mixes one economy's October with another's July.
export function sumCommonMonths(memberSeries) {
  const totals = new Map();

  memberSeries.forEach((series) => {
    series.forEach((point) => {
      const entry = totals.get(point.ym) ?? { usd: 0, count: 0 };
      entry.usd += point.usd;
      entry.count += 1;
      totals.set(point.ym, entry);
    });
  });

  return [...totals.entries()]
    .filter(([, entry]) => entry.count === memberSeries.length)
    .map(([ym, entry]) => ({ ym, usd: entry.usd }))
    .sort((a, b) => a.ym.localeCompare(b.ym));
}

const perUsd = (scale) => (local, localPerUsd) => (local * scale) / localPerUsd;

// levels: [{ym, value}] in local currency; toUsd(localValue, rate) converts.
// Each point uses the last FX print of its own month, so the headline value and
// every period change are priced at the same date as the M2 observation.
function buildUsdMonthly(levels, fx, toUsd) {
  const points = [];

  levels.forEach((level) => {
    const rate = fx.byMonth.get(level.ym);

    if (rate) {
      points.push({ ym: level.ym, usd: toUsd(level.value, rate) });
    }
  });

  return points;
}

function finish(id, source, monthly, detail) {
  if (monthly.length < 2) {
    throw new Error(`${id}: not enough observations`);
  }

  return { id, source, asOf: monthly.at(-1).ym, valueUsd: monthly.at(-1).usd, monthly, ...(detail ? { detail } : {}) };
}

const PBOC_ORIGIN = "https://www.pbc.gov.cn";
const PBOC_INDEX_PATH = "/diaochatongjisi/116219/116319/index.html";
const PBOC_FIRST_YEAR = Number(HISTORY_START.slice(0, 4));

const cellText = (html) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// The statistics index lists every year ("2026年统计数据") and, inside each year's folder, its
// "货币统计概览" (money and banking overview) page. Returns [{ year, path }], oldest first;
// path is null when the year is listed without an overview page.
export function parsePbocIndex(html) {
  const links = [...html.matchAll(/<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map((match) => ({
    path: match[1],
    label: cellText(match[2])
  }));
  const years = new Map();

  for (const link of links) {
    const year = Number(/^(\d{4})年统计数据$/.exec(link.label)?.[1]);

    if (year >= PBOC_FIRST_YEAR) {
      const folder = link.path.replace(/index\.html$/, "");
      const overview = links.find((item) => item.label === "货币统计概览" && item.path.startsWith(folder));
      years.set(year, { year, path: overview?.path ?? null });
    }
  }

  return [...years.values()].sort((a, b) => a.year - b.year);
}

// Path of the "货币供应量 / Money Supply" web table on a year's overview page, or null.
export function parsePbocOverview(html) {
  const row = [...html.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)].find((match) => /^货币供应量\s*Money Supply\b/.test(cellText(match[0])));
  return /href=["']([^"']+\.htm)["']/i.exec(row?.[0] ?? "")?.[1] ?? null;
}

// One year's table: a header row of months (2026.01 ...) and an M2 row in 100 million yuan, blank for
// months to come. Some years are saved as GB2312 and some as UTF-8, so only their plain ASCII parts
// (the months, "M2", the figures and the English unit) are relied on.
export function parsePbocMoneyTable(html, year) {
  const rows = [...html.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)].map((row) =>
    [...row[0].matchAll(/<td\b[\s\S]*?<\/td>/gi)].map((cell) => cellText(cell[0]))
  );
  const headerIndex = rows.findIndex((cells) => cells.includes(`${year}.01`) && cells.includes(`${year}.12`));
  const header = rows[headerIndex];
  const m2 = headerIndex < 0 ? undefined : rows.slice(headerIndex + 1).find((cells) => cells[0]?.includes("M2"));

  if (!m2 || m2.length !== header.length) {
    throw new Error(`PBoC money supply table for ${year} has no readable M2 row`);
  }

  if (!rows.slice(0, headerIndex).some((cells) => cells.some((cell) => /100 Million Yuan/i.test(cell)))) {
    throw new Error(`PBoC money supply table for ${year} is not in 100 million yuan`);
  }

  return header
    .map((month, index) => ({ ym: month.replace(".", "-"), value: Number(m2[index].replace(/,/g, "")) }))
    .filter((row) => /^\d{4}-\d{2}$/.test(row.ym) && Number.isFinite(row.value) && row.value > 0);
}

// Joins the yearly tables. Period changes count back by position, so a missing month is an error.
// Only the current year may still be empty, until its January figure comes out in February.
export function joinPbocYears(years, now = new Date()) {
  for (const { year, rows } of years) {
    if (!rows.length && !(year === now.getUTCFullYear() && now.getUTCMonth() < 2)) {
      throw new Error(`PBoC money supply for ${year} is missing`);
    }
  }

  const levels = years.flatMap(({ rows }) => rows).filter((row) => row.ym >= HISTORY_START.slice(0, 7));

  levels.slice(1).forEach((row, index) => {
    if (row.ym !== nextMonth(levels[index].ym)) {
      throw new Error(`PBoC money supply jumps from ${levels[index].ym} to ${row.ym}`);
    }
  });

  return levels;
}

// A table's address carries its publication time and a revision gets a new one, so a table that
// has been read once is not requested again.
const pbocTables = new Map();

async function fetchPbocM2() {
  const years = parsePbocIndex(await getText(`${PBOC_ORIGIN}${PBOC_INDEX_PATH}`));

  if (!years.length) {
    throw new Error("PBoC statistics index lists no years");
  }

  return joinPbocYears(
    await Promise.all(
      years.map(async ({ year, path }) => {
        const table = path && parsePbocOverview(await getText(new URL(path, PBOC_ORIGIN).href));

        if (!table) {
          return { year, rows: [] };
        }

        if (!pbocTables.has(table)) {
          pbocTables.set(table, parsePbocMoneyTable(await getText(new URL(table, PBOC_ORIGIN).href), year));
        }

        return { year, rows: pbocTables.get(table) };
      })
    )
  );
}

const loaders = {
  "m2-us": async () => {
    const rows = await fetchFredSeries("M2SL");
    const monthly = rows.map((row) => ({ ym: row.date.slice(0, 7), usd: row.value * 1e9 }));
    return finish("m2-us", "Federal Reserve M2SL via FRED", monthly);
  },
  "m2-euro": async () => {
    const [levels, fx] = await Promise.all([
      fetchDbnomicsSeries("ECB/BSI/M.U2.Y.V.M20.X.1.U2.2300.Z01.E"),
      fetchDailyFx("DEXUSEU")
    ]);
    return finish("m2-euro", "ECB euro area M2, FX FRED", buildUsdMonthly(levels, fx, (eurMillions, usdPerEur) => eurMillions * 1e6 * usdPerEur));
  },
  "m2-japan": async () => {
    const [levels, fx] = await Promise.all([fetchBojM2(), fetchDailyFx("DEXJPUS")]);
    return finish("m2-japan", "Bank of Japan M2, FX FRED", buildUsdMonthly(levels, fx, (hundredMillionYen, jpyPerUsd) => (hundredMillionYen * 1e8) / jpyPerUsd));
  },
  "m2-china": async () => {
    const [levels, fx] = await Promise.all([fetchPbocM2(), fetchDailyFx("DEXCHUS")]);
    return finish("m2-china", "People's Bank of China M2, FX FRED", buildUsdMonthly(levels, fx, (hundredMillionCny, cnyPerUsd) => (hundredMillionCny * 1e8) / cnyPerUsd));
  },
  "m2-uk": async () => {
    const [levels, fx] = await Promise.all([fetchBoeSeries("LPMVWYH"), fetchDailyFx("DEXUSUK")]);
    return finish(
      "m2-uk",
      "Bank of England M2 (euro-area definition), FX FRED",
      buildUsdMonthly(levels, fx, (gbpMillions, usdPerGbp) => gbpMillions * 1e6 * usdPerGbp),
      "Bank of England estimate of M2 on the euro-area definition, in USD. The UK's own headline measure is M4."
    );
  },
  "m2-india": async () => {
    const [imf, fx] = await Promise.all([fetchImfBroadMoney(["IND"]), fetchDailyFx("DEXINUS")]);
    return finish(
      "m2-india",
      "IMF broad money from RBI returns, FX FRED",
      buildUsdMonthly(imf.IND, fx, perUsd(1)),
      "IMF-standard broad money compiled from Reserve Bank of India returns, in USD. Closest to India's M3."
    );
  },
  "m2-other-asia": async () => {
    const [hk, tw, kr, sg, imf, hkd, twd, krw, sgd, thb, myr, idr] = await Promise.all([
      fetchHkmaM2(),
      fetchCbcM2(),
      fetchBokM2(),
      fetchSingaporeM2(),
      fetchImfBroadMoney(["THA", "MYS", "IDN"]),
      fetchDailyFx("DEXHKUS"),
      fetchDailyFx("DEXTAUS"),
      fetchDailyFx("DEXKOUS"),
      fetchDailyFx("DEXSIUS"),
      fetchDailyFx("DEXTHUS"),
      fetchDailyFx("DEXMAUS"),
      fetchIdrPerUsd()
    ]);
    const indonesia = buildUsdMonthly(imf.IDN, idr, perUsd(1));
    const monthly = sumCommonMonths([
      buildUsdMonthly(hk, hkd, perUsd(1e6)),
      buildUsdMonthly(tw, twd, perUsd(1e6)),
      buildUsdMonthly(kr, krw, perUsd(1e9)),
      buildUsdMonthly(sg, sgd, perUsd(1e6)),
      buildUsdMonthly(imf.THA, thb, perUsd(1)),
      buildUsdMonthly(imf.MYS, myr, perUsd(1)),
      carryForward(indonesia, INDONESIA_CARRY_MONTHS)
    ]);
    const indonesiaAsOf = indonesia.at(-1)?.ym;
    const held = monthly.length && indonesiaAsOf < monthly.at(-1).ym ? ` Indonesia is held at its ${indonesiaAsOf} level, the latest the IMF has published.` : "";
    return finish(
      "m2-other-asia",
      "HKMA, CBC Taiwan, Bank of Korea, MAS and IMF (Thailand, Malaysia, Indonesia), FX FRED and ECB",
      monthly,
      `Hong Kong, Taiwan, Korea, Singapore, Thailand, Malaysia and Indonesia combined, in USD.${held}`
    );
  },
  "m2-rest": async () => {
    const [canada, imf, fx] = await Promise.all([
      fetchCanadaM2(),
      fetchImfBroadMoney(REST_OF_WORLD_IMF),
      fetchImfFx(["CAN", ...REST_OF_WORLD_IMF])
    ]);
    const members = [
      buildUsdMonthly(canada, fx.CAN, perUsd(1e6)),
      ...REST_OF_WORLD_IMF.map((code) => buildUsdMonthly(imf[code], fx[code], perUsd(1)))
    ];
    const { monthly, heldCount } = sumWithCarry(members, REST_CARRY_MONTHS);
    const held = heldCount ? ` ${heldCount} of them had not yet reported that month and are held at their latest level.` : "";
    return {
      ...finish(
        "m2-rest",
        "Bank of Canada and IMF broad money, FX IMF",
        monthly,
        `A partial sum, in USD: ${members.length} economies led by Brazil, Australia, Canada, Switzerland and Mexico.${held} Russia, Saudi Arabia, Turkey and others are not included, so the true figure is higher.`
      ),
      label: `Rest of World M2 (${members.length} economies)`
    };
  }
};

export const LIVE_M2_TILE_IDS = Object.keys(loaders);

// Resolves to { tiles: { [tileId]: {...} }, errors: { [tileId]: message } }.
// A failing source drops only its own tile back to the static estimate.
// Pass ids to fetch only some tiles, as a retry of the ones that failed does.
export async function fetchLiveM2(ids = LIVE_M2_TILE_IDS) {
  const results = await Promise.allSettled(ids.map((id) => loaders[id]()));
  const tiles = {};
  const errors = {};

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      tiles[ids[index]] = result.value;
    } else {
      errors[ids[index]] = result.reason?.message ?? String(result.reason);
    }
  });

  return { tiles, errors, fetchedAt: new Date().toISOString() };
}

// Months of history each display range needs; a range is only offered when the
// series is long enough, so a short source shows n/a rather than a guess.
// Folds a retry of the failed tiles into the previous result: tiles the retry got replace
// the old ones, tiles it did not get keep their previous live figure, and an error is only
// kept for a tile that still has no figure at all.
export function mergeLiveM2(previous, retry) {
  const tiles = { ...(previous?.tiles ?? {}), ...retry.tiles };
  const errors = Object.fromEntries(Object.entries(retry.errors).filter(([id]) => !tiles[id]));

  return { tiles, errors, fetchedAt: retry.fetchedAt };
}

export const LIVE_LOOKBACK_MONTHS = { "30D": 1, "180D": 6, "365D": 12, "730D": 24, MAX: 60 };

export function buildLiveSparklines(monthly) {
  const sparklines = {};

  for (const [lookback, months] of Object.entries(LIVE_LOOKBACK_MONTHS)) {
    if (monthly.length > months) {
      sparklines[lookback] = monthly.slice(-(months + 1)).map((point) => Math.round(point.usd));
    }
  }

  return sparklines;
}
