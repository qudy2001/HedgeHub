// Seeking Alpha's three ratings per stock (Quant, SA Analysts, Wall Street): reading them out of a table the user
// exported or copied from their Seeking Alpha portfolio, checking what is stored, and the shape the app shows.
// No email carries the scores, and HedgeHub never fetches them from the Seeking Alpha site.

// [key in the app, name shown, what its column header looks like]
export const RATING_SOURCES = [
  ["quant", "Quant", /quant/i],
  ["saAnalysts", "SA Analysts", /\bsa\b.*(analyst|author)|seeking\s*alpha.*(analyst|author)/i],
  ["wallStreet", "Wall Street", /wall\s*st/i]
];
export const RATING_KEYS = RATING_SOURCES.map(([key]) => key);
export const RATING_LABELS = ["Strong Sell", "Sell", "Hold", "Buy", "Strong Buy"];
export const RATING_LIMITS = { symbols: 500, filename: 120, staleDays: 7 };

// Seeking Alpha's own bands for a 1-5 score.
export function ratingLabel(score) {
  if (score === null || score === undefined || !Number.isFinite(Number(score))) return null;
  const value = Number(score);
  if (value >= 4.5) return "Strong Buy";
  if (value >= 3.5) return "Buy";
  if (value >= 2.5) return "Hold";
  if (value >= 1.5) return "Sell";
  return "Strong Sell";
}
// "good", "mid" or "bad": which way a score leans, for the colour of its badge (the label is always beside it).
export function ratingTone(score, label = null) {
  const name = ratingLabel(score) ?? label;
  if (!name) return "none";
  return /buy/i.test(name) ? "good" : /sell/i.test(name) ? "bad" : "mid";
}

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const SYMBOL = /^[A-Z0-9][A-Z0-9.\-=^]{0,11}$/;

// One cell of a rating column -> { score, label }. A cell may hold a score ("3.17"), a label ("Hold"), both
// ("Hold 3.17") or nothing ("-", "NR").
export function readRatingCell(value) {
  const text = clean(value);
  const number = /(?:^|[^\d.])([1-5](?:\.\d{1,2})?)(?![\d.])/.exec(` ${text}`);
  const word = /strong\s*buy|strong\s*sell|buy|sell|hold/i.exec(text);
  const score = number ? Math.round(Number(number[1]) * 100) / 100 : null;
  const given = word ? RATING_LABELS.find((label) => label.toLowerCase() === word[0].toLowerCase().replace(/\s+/g, " ")) : null;
  return { score: score !== null && score >= 1 && score <= 5 ? score : null, label: score !== null ? ratingLabel(score) : given ?? null };
}

// Text copied from a page or read from a .csv -> rows of cells. Tabs when the text has them (a copied table),
// otherwise commas or semicolons, with double quotes around a cell that holds the separator.
export function splitTable(text) {
  const raw = String(text ?? "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const first = raw.split("\n").find((line) => line.trim()) ?? "";
  const separator = first.includes("\t") ? "\t" : (first.match(/;/g) ?? []).length > (first.match(/,/g) ?? []).length ? ";" : ",";
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (quoted) {
      if (char === '"' && raw[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "" && separator !== "\t") quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => clean(value)));
}

// Finds the header row (a Symbol column and at least one rating column) and reads the rows under it.
// Returns { entries, columns, problems }: `columns` says which header was taken for what, so the user can check it.
export function readRatingsRows(rows = []) {
  let header = -1;
  let found = null;
  for (let index = 0; index < Math.min(rows.length, 25) && header < 0; index += 1) {
    const cells = rows[index].map(clean);
    const symbol = cells.findIndex((cell) => /^(symbol|ticker)s?$/i.test(cell));
    if (symbol < 0) continue;
    const columns = {};
    for (const [key, , pattern] of RATING_SOURCES) {
      const at = cells.findIndex((cell, column) => column !== symbol && pattern.test(cell) && !Object.values(columns).includes(column));
      if (at >= 0) columns[key] = at;
    }
    if (Object.keys(columns).length) {
      header = index;
      found = { symbol, columns, names: cells };
    }
  }
  if (!found) {
    const seen = (rows[0] ?? []).map(clean).filter(Boolean).slice(0, 12);
    return {
      entries: [],
      columns: {},
      problems: [`No header row with a Symbol column and a Quant, SA Analysts or Wall Street rating column was found.${seen.length ? ` First row: ${seen.join(" | ")}` : ""}`]
    };
  }

  const entries = [];
  const problems = [];
  const seen = new Set();
  for (const cells of rows.slice(header + 1)) {
    const symbol = clean(cells[found.symbol]).toUpperCase();
    if (!symbol) continue;
    if (!SYMBOL.test(symbol)) {
      if (problems.length < 5) problems.push(`Skipped "${symbol.slice(0, 20)}": not a ticker`);
      continue;
    }
    if (seen.has(symbol)) continue;
    const entry = { symbol };
    let any = false;
    for (const key of RATING_KEYS) {
      const cell = key in found.columns ? readRatingCell(cells[found.columns[key]]) : { score: null, label: null };
      entry[key] = cell.score;
      entry[`${key}Label`] = cell.label;
      any ||= cell.score !== null || cell.label !== null;
    }
    if (!any) continue;
    seen.add(symbol);
    entries.push(entry);
  }
  if (!entries.length) problems.push("The header row was found, but no row under it holds a rating.");
  return {
    entries: entries.slice(0, RATING_LIMITS.symbols),
    columns: Object.fromEntries(Object.entries(found.columns).map(([key, at]) => [key, found.names[at]])),
    problems
  };
}

// A workbook has several sheets and the ratings are on one of them: the sheet that yields the most stocks wins.
export function readRatingsSheets(sheets = []) {
  let best = null;
  for (const sheet of sheets) {
    const read = { ...readRatingsRows(sheet.rows), sheet: sheet.name };
    if (!best || read.entries.length > best.entries.length) best = read;
  }
  return best ?? { entries: [], columns: {}, problems: ["The file holds no sheet."] };
}
export const readRatingsText = (text) => readRatingsRows(splitTable(text));

// Checks what the page sends to be stored. Throws an Error that says what is wrong.
export function sanitizeRatingsImport(body = {}) {
  const list = Array.isArray(body.entries) ? body.entries : null;
  if (!list || !list.length) throw new Error("entries must be a list with at least one stock");
  if (list.length > RATING_LIMITS.symbols) throw new Error(`entries holds ${list.length} stocks, the limit is ${RATING_LIMITS.symbols}`);
  const seen = new Set();
  const entries = list.map((item, index) => {
    const symbol = clean(item?.symbol).toUpperCase();
    if (!SYMBOL.test(symbol)) throw new Error(`entries[${index}].symbol is not a ticker`);
    if (seen.has(symbol)) throw new Error(`${symbol} appears twice`);
    seen.add(symbol);
    const entry = { symbol };
    let any = false;
    for (const key of RATING_KEYS) {
      const raw = item?.[key];
      const score = raw === null || raw === undefined || raw === "" ? null : Number(raw);
      if (score !== null && !(Number.isFinite(score) && score >= 1 && score <= 5)) throw new Error(`${symbol}: ${key} must be a score from 1 to 5`);
      const given = clean(item?.[`${key}Label`]);
      const label = score !== null ? ratingLabel(score) : RATING_LABELS.find((name) => name.toLowerCase() === given.toLowerCase()) ?? null;
      entry[key] = score === null ? null : Math.round(score * 100) / 100;
      entry[`${key}Label`] = label;
      any ||= entry[key] !== null || label !== null;
    }
    if (!any) throw new Error(`${symbol} has no rating`);
    return entry;
  });
  return { filename: clean(body.filename).slice(0, RATING_LIMITS.filename), entries };
}

// A stored row and the one from the import before it -> what the app shows for a stock.
export function ratingCard(row, previous = null, now = Date.now()) {
  if (!row) return null;
  const number = (value) => (value === null || value === undefined ? null : Number(value));
  const sources = RATING_SOURCES.map(([key, name]) => {
    const score = number(row[key]);
    const before = previous ? number(previous[key]) : null;
    const label = ratingLabel(score) ?? row[`${key}Label`] ?? null;
    return {
      key,
      name,
      score,
      label,
      tone: ratingTone(score, label),
      change: score !== null && before !== null ? Math.round((score - before) * 100) / 100 : null
    };
  });
  const age = row.asOf ? (now - new Date(row.asOf).getTime()) / 86_400_000 : null;
  return { symbol: row.symbol, asOf: row.asOf ?? null, stale: age !== null && age > RATING_LIMITS.staleDays, sources };
}

// Invented ratings for the demo mode.
export function sampleRatings(now = Date.now()) {
  const asOf = new Date(now - 26 * 3_600_000).toISOString();
  const make = (symbol, quant, saAnalysts, wallStreet, was = {}) =>
    ratingCard({ symbol, asOf, quant, saAnalysts, wallStreet }, { quant, saAnalysts, wallStreet, ...was }, now);
  const ratings = [
    make("AAPL", 3.42, 3.61, 4.12, { quant: 3.6 }),
    make("NVDA", 4.71, 3.95, 4.58),
    make("TSLA", 2.38, 2.9, 3.22, { saAnalysts: 3.15 }),
    make("MSFT", 3.55, 4.2, 4.66),
    make("AMD", 3.12, 3.48, 4.05)
  ];
  return { available: true, sample: true, lastImport: { createdAt: asOf, symbols: ratings.length, filename: "sample.xlsx" }, ratings, changes: [] };
}
