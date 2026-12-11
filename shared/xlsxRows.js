// Reads the cell values of an .xlsx workbook into rows, with what the browser (and Node) already has: an .xlsx is a
// zip of XML files, and DecompressionStream inflates its entries. Only what a table import needs: every sheet's
// rows as text. No formulas, styles or dates; a number comes back as the text the file holds.
const text = (bytes) => new TextDecoder("utf-8").decode(bytes);
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// name -> bytes for the entries `wanted` accepts, read from the zip's central directory.
async function unzip(buffer, wanted) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 66_000); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error("This is not an .xlsx file (no zip directory found)");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map();
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new Error("The .xlsx file is damaged (bad zip directory)");
    const method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const skip = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = text(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + skip;
    if (!wanted(name)) continue;
    if (size > MAX_ENTRY_BYTES) throw new Error(`${name} is too large to read`);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + packed);
    if (method === 0) files.set(name, data);
    else if (method === 8) files.set(name, await inflate(data));
    else throw new Error(`${name} uses a compression this reader does not know`);
  }
  return files;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (value) =>
  value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) =>
    code[0] === "#" ? String.fromCodePoint(code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1))) : ENTITIES[code] ?? whole
  );
// The text inside every <t> of a fragment (a shared string or an inline string may be split into several runs).
const runs = (fragment) => [...fragment.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decode(match[1])).join("");
const attribute = (attributes, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1] ?? null;
const columnOf = (reference) => {
  let column = 0;
  for (const letter of /^[A-Z]+/.exec(reference)?.[0] ?? "") column = column * 26 + (letter.charCodeAt(0) - 64);
  return column - 1;
};

// buffer (ArrayBuffer or Uint8Array) -> [{ name, rows: [[cell, ...], ...] }], sheets in workbook order.
export async function xlsxRows(buffer) {
  const files = await unzip(buffer, (name) => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name));
  const shared = files.has("xl/sharedStrings.xml")
    ? [...text(files.get("xl/sharedStrings.xml")).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => runs(match[1]))
    : [];

  // Sheet names and their order come from the workbook; a workbook this cannot follow still yields its sheets.
  const targets = new Map();
  for (const match of text(files.get("xl/_rels/workbook.xml.rels") ?? new Uint8Array()).matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    targets.set(attribute(match[1], "Id"), attribute(match[1], "Target"));
  }
  const listed = [...text(files.get("xl/workbook.xml") ?? new Uint8Array()).matchAll(/<sheet\b([^>]*)\/?>/g)]
    .map((match) => {
      const target = targets.get(attribute(match[1], "r:id")) ?? "";
      return { name: decode(attribute(match[1], "name") ?? ""), path: target.startsWith("/") ? target.slice(1) : `xl/${target}` };
    })
    .filter((sheet) => files.has(sheet.path));
  const sheets = listed.length
    ? listed
    : [...files.keys()].filter((name) => name.startsWith("xl/worksheets/")).sort().map((path) => ({ name: path.replace(/^.*\/|\.xml$/g, ""), path }));

  return sheets.map(({ name, path }) => {
    const rows = [];
    for (const rowMatch of text(files.get(path)).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row = [];
      let next = 0;
      for (const cell of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const reference = attribute(cell[1], "r");
        const column = reference ? columnOf(reference) : next;
        next = column + 1;
        const type = attribute(cell[1], "t");
        const inner = cell[2] ?? "";
        const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        row[column] = type === "s" ? shared[Number(value)] ?? "" : type === "inlineStr" ? runs(inner) : value === undefined ? "" : decode(value);
      }
      rows.push(Array.from(row, (value) => value ?? ""));
    }
    return { name, rows };
  });
}
