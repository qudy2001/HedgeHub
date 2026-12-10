// Live broad-money (M2) levels for the Money Supply heatmap, converted to USD.
// Every series comes from an official publisher; nothing here is simulated.
//   US     FRED M2SL (Federal Reserve), monthly, USD billions
//   Euro   ECB BSI M2 outstanding via DBnomics, monthly, EUR millions
//   Japan  Bank of Japan time-series API (MD02 M2 average), monthly, 100 million yen
//   China  PBoC M2 via NBS on DBnomics, monthly, 100 million yuan (the mirror keeps ~13 months)
//   UK     Bank of England LPMVWYH, the UK estimate of the euro-area M2 definition, monthly, GBP millions
//          (the UK's own headline measure is M4; this series is the one comparable with the Euro tile)
//   India  IMF depository corporations survey broad money (compiled from RBI returns), monthly, rupees.
//          India's headline measure is M3; the IMF figure is the same idea on the IMF's standard definition.
//   Other Asia  Hong Kong (HKMA M2), Taiwan (CBC M2, daily average), Thailand and Malaysia (IMF broad money),
//          summed over the months all four have reported. Korea, Singapore and Indonesia are not included:
//          no keyless official feed is current for them.
// Rest of World has no measurable source and stays a labelled estimate.
// FX is FRED daily H.10 (DEXUSEU, DEXJPUS, DEXCHUS, DEXUSUK, DEXINUS, DEXHKUS, DEXTAUS, DEXTHUS, DEXMAUS).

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
      return { date, value: Number(raw) };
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
    const [levels, fx] = await Promise.all([fetchDbnomicsSeries("NBS/M_A0D01/A0D0101"), fetchDailyFx("DEXCHUS")]);
    return finish("m2-china", "PBoC M2 via NBS, FX FRED", buildUsdMonthly(levels, fx, (hundredMillionCny, cnyPerUsd) => (hundredMillionCny * 1e8) / cnyPerUsd));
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
    const [hk, tw, imf, hkd, twd, thb, myr] = await Promise.all([
      fetchHkmaM2(),
      fetchCbcM2(),
      fetchImfBroadMoney(["THA", "MYS"]),
      fetchDailyFx("DEXHKUS"),
      fetchDailyFx("DEXTAUS"),
      fetchDailyFx("DEXTHUS"),
      fetchDailyFx("DEXMAUS")
    ]);
    const monthly = sumCommonMonths([
      buildUsdMonthly(hk, hkd, perUsd(1e6)),
      buildUsdMonthly(tw, twd, perUsd(1e6)),
      buildUsdMonthly(imf.THA, thb, perUsd(1)),
      buildUsdMonthly(imf.MYS, myr, perUsd(1))
    ]);
    return finish(
      "m2-other-asia",
      "HKMA, CBC Taiwan and IMF (Thailand, Malaysia), FX FRED",
      monthly,
      "Hong Kong, Taiwan, Thailand and Malaysia combined, in USD. Korea, Singapore and Indonesia are not included."
    );
  }
};

// Resolves to { tiles: { [tileId]: {...} }, errors: { [tileId]: message } }.
// A failing source drops only its own tile back to the static estimate.
export async function fetchLiveM2() {
  const ids = Object.keys(loaders);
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
// series is long enough, so short sources (China) show n/a rather than a guess.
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
