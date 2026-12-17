import { unzipSync, strFromU8 } from "fflate";
import { GST_RATES, parseRupees } from "@/lib/pos";

/**
 * Item import from Trade Soft (or any billing software): read an Excel (.xlsx) or
 * CSV export, guess which column is which, and turn rows into what pos_import_items
 * expects. Pure (no React, no database), so it is unit-tested.
 */

export type ImportField = "code" | "name" | "barcode" | "hsn" | "gst" | "mrp" | "price" | "purchase" | "stock" | "group" | "label";

export const IMPORT_FIELDS: { id: ImportField; label: string; required?: boolean; aliases: string[] }[] = [
  { id: "code", label: "Item code", aliases: ["item code", "itemcode", "code", "item id", "item no", "sku", "product code", "icode"] },
  { id: "name", label: "Item name", required: true, aliases: ["item name", "itemname", "name", "product name", "product", "item", "description", "particulars", "item description"] },
  { id: "barcode", label: "Barcode", aliases: ["barcode", "bar code", "ean", "ean code", "upc"] },
  { id: "hsn", label: "HSN", aliases: ["hsn", "hsn code", "hsn sac", "hsnsac", "hsn/sac", "hsn no"] },
  { id: "gst", label: "GST %", aliases: ["gst", "gst %", "gst%", "gst rate", "tax %", "tax", "tax rate", "igst", "igst %", "gst per"] },
  { id: "mrp", label: "MRP", aliases: ["mrp", "m r p", "mrp rate"] },
  { id: "price", label: "Sale rate", aliases: ["sale rate", "sales rate", "selling rate", "selling price", "sale price", "rate", "s rate", "retail rate", "retail price", "srate"] },
  { id: "purchase", label: "Purchase rate", aliases: ["purchase rate", "purch rate", "purchase price", "p rate", "prate", "cost", "cost price", "landing cost", "pur rate"] },
  { id: "stock", label: "Stock", aliases: ["stock", "closing stock", "cl stock", "current stock", "balance", "closing qty", "qty", "quantity", "stock qty", "bal qty"] },
  { id: "group", label: "Group / category", aliases: ["group", "item group", "group name", "category", "department", "section"] },
  { id: "label", label: "Unit / size", aliases: ["unit", "uom", "size", "pack", "packing", "unit name"] },
];

export type Table = { headers: string[]; rows: string[][] };
export type Mapping = Partial<Record<ImportField, number>>;

const clean = (s: string) => s.toLowerCase().replace(/[._\-:()]+/g, " ").replace(/\s+/g, " ").trim();

/** Picks a column for each field from the header names (exact alias first, then "contains"). */
export function guessMapping(headers: string[]): Mapping {
  const h = headers.map(clean);
  const used = new Set<number>();
  const map: Mapping = {};
  for (const pass of ["exact", "contains"] as const) {
    for (const f of IMPORT_FIELDS) {
      if (map[f.id] != null) continue;
      for (const a of f.aliases) {
        const i = h.findIndex((x, k) => !used.has(k) && (pass === "exact" ? x === a : a.length > 3 && x.includes(a)));
        if (i >= 0) {
          map[f.id] = i;
          used.add(i);
          break;
        }
      }
    }
  }
  return map;
}

/** Finds the header row: the first of the top 15 rows with an item-name column. */
export function findHeaderRow(rows: string[][]): number {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    if (guessMapping(rows[i]).name != null) return i;
  }
  return 0;
}

export function toTable(raw: string[][]): Table {
  const rows = raw.filter((r) => r.some((c) => c.trim() !== ""));
  const at = findHeaderRow(rows);
  return { headers: (rows[at] ?? []).map((c) => c.trim()), rows: rows.slice(at + 1) };
}

// ---------- CSV ----------

/** RFC-4180 CSV (quotes, commas/newlines inside quotes). Also reads ; or tab separated files. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const first = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out;
}

// ---------- XLSX (first sheet) ----------

const unxml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, "&");

/** Text of every <t> inside a fragment (rich text has several runs). */
const texts = (frag: string) => [...frag.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join("");

function colIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Reads the first worksheet of an .xlsx file into rows of text. Old .xls files are not supported. */
export function readXlsx(bytes: Uint8Array): string[][] {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new Error("This is an old .xls file. Open it in Excel and use Save As → Excel Workbook (.xlsx) or CSV.");
  }
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name.startsWith("xl/") });
  } catch {
    throw new Error("Couldn't open this file. Save it as .xlsx or .csv and try again.");
  }
  const shared = files["xl/sharedStrings.xml"] ? [...strFromU8(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1])) : [];
  const sheetName = firstSheetPath(files);
  if (!sheetName) throw new Error("No sheet found in this Excel file.");
  const xml = strFromU8(files[sheetName]);
  const out: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const body = cm[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const type = /\bt="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let val = "";
      if (type === "s" && v != null) val = shared[Number(v)] ?? "";
      else if (type === "inlineStr") val = texts(body);
      else if (v != null) val = unxml(v);
      const at = ref ? colIndex(ref) : row.length;
      while (row.length < at) row.push("");
      row[at] = val;
    }
    out.push(row);
  }
  return out;
}

function firstSheetPath(files: Record<string, Uint8Array>): string | null {
  const wb = files["xl/workbook.xml"] && strFromU8(files["xl/workbook.xml"]);
  const rels = files["xl/_rels/workbook.xml.rels"] && strFromU8(files["xl/_rels/workbook.xml.rels"]);
  const rid = wb && /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb)?.[1];
  const target = rid && rels && new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1];
  const byRel = target ? `xl/${target.replace(/^\/?xl\//, "").replace(/^\//, "")}` : null;
  if (byRel && files[byRel]) return byRel;
  return Object.keys(files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0] ?? null;
}

// ---------- Rows → import ----------

export type ImportRow = {
  code: string | null;
  name: string;
  barcode: string | null;
  hsn: string | null;
  gst: number;
  mrp: number | null;
  price: number | null;
  purchase: number | null;
  stock: number;
  group: string | null;
  label: string | null;
};
export type Problem = { row: number; reason: string };

/** Numbers Excel wrote as 1.905E+3 or 1905.0 → "1905" (item codes, HSN). */
function plainNumberText(s: string): string {
  const t = s.trim();
  if (/^\d+(\.\d+)?e\+\d+$/i.test(t)) return BigInt(Math.round(Number(t))).toString();
  return t.replace(/\.0+$/, "");
}

function gstOf(s: string): number | null {
  const n = Number(s.replace(/%/g, "").trim() || "0");
  if (!Number.isFinite(n)) return null;
  // Some exports write 0.18 for 18%.
  const v = n > 0 && n < 1 && GST_RATES.includes((n * 100) as never) ? n * 100 : n;
  return GST_RATES.includes(v as (typeof GST_RATES)[number]) ? v : null;
}

/** Applies the column mapping. Rows with problems are reported, not sent. */
export function buildImportRows(t: Table, map: Mapping): { rows: ImportRow[]; problems: Problem[]; barcodesLost: number } {
  const rows: ImportRow[] = [];
  const problems: Problem[] = [];
  let barcodesLost = 0;
  const get = (r: string[], f: ImportField) => (map[f] != null ? String(r[map[f]!] ?? "").trim() : "");
  const seen = new Set<string>();
  t.rows.forEach((r, i) => {
    const rowNo = i + 2; // as Excel shows it (header is row 1)
    const name = get(r, "name").replace(/\s+/g, " ");
    if (!name) return; // blank / total lines
    if (/^(grand\s*)?total\b/i.test(name)) return;
    const code = plainNumberText(get(r, "code")) || null;
    if (code && seen.has(code)) {
      problems.push({ row: rowNo, reason: `Item code ${code} appears twice, kept the first` });
      return;
    }
    if (code) seen.add(code);
    const gstRaw = get(r, "gst");
    const gst = gstOf(gstRaw);
    if (gst == null) {
      problems.push({ row: rowNo, reason: `${name}: GST "${gstRaw}" is not a valid rate` });
      return;
    }
    const price = parseRupees(get(r, "price"));
    const mrp = parseRupees(get(r, "mrp"));
    if (!price && !mrp) {
      problems.push({ row: rowNo, reason: `${name}: no sale rate or MRP` });
      return;
    }
    // Excel shows long barcodes as 8.90172E+12 and loses digits: better empty than wrong.
    const rawBarcode = get(r, "barcode");
    const barcodeBroken = /e\+/i.test(rawBarcode);
    if (barcodeBroken) barcodesLost++;
    const stockNum = Number(get(r, "stock").replace(/,/g, "") || "0");
    rows.push({
      code,
      name: name.slice(0, 120),
      barcode: barcodeBroken ? null : rawBarcode.replace(/\.0+$/, "").replace(/[^A-Za-z0-9-]/g, "") || null,
      hsn: plainNumberText(get(r, "hsn")).replace(/\D/g, "") || null,
      gst,
      mrp,
      price,
      purchase: parseRupees(get(r, "purchase")),
      stock: Number.isFinite(stockNum) ? Math.max(Math.floor(stockNum), 0) : 0,
      group: get(r, "group") || null,
      label: get(r, "label") || null,
    });
  });
  return { rows, problems, barcodesLost };
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
