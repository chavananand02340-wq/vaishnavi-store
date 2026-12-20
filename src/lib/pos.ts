/**
 * Counter billing (POS): pure helpers, no React, no database. Unit-tested.
 * The database works out the final bill (pos_create_bill); billBreakup() uses the
 * same rules so a bill printed while offline matches what the server saves later.
 */

/** One item in the counter catalogue (short keys: it is cached for ~28,000 items). */
export type PosItem = {
  id: string; // variant id
  pid: string; // product id
  n: string; // name
  nl: string | null; // local-language name
  l: string; // size label
  b: string | null; // barcode
  c: string | null; // item code (Trade Soft)
  p: number; // price now, paise (GST inclusive)
  m: number | null; // MRP, paise
  s: number; // stock
  h: string | null; // HSN
  g: number; // GST %
  w: boolean; // shown on the website
  a?: boolean; // put away (no stock, no movement for a year): not offered at the counter
  t: string; // last changed (for sync)
};

export type PaymentMode = "cash" | "upi" | "card" | "credit";
/** How money actually changed hands (udhaar payments, paid-now on an udhaar bill). */
export type MoneyMode = Exclude<PaymentMode, "credit">;
export const PAYMENT_MODES: { id: PaymentMode; label: string; key: string }[] = [
  { id: "cash", label: "Cash", key: "F6" },
  { id: "upi", label: "UPI", key: "F7" },
  { id: "card", label: "Card", key: "F8" },
  { id: "credit", label: "Udhaar", key: "F4" },
];

/** WhatsApp link (India number) with a ready message. */
export function whatsappLink(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, "").slice(-10);
  return `https://wa.me/91${digits}?text=${encodeURIComponent(text)}`;
}

export const GST_RATES = [0, 0.25, 1.5, 3, 5, 12, 18, 28, 40] as const;
export const MAX_LINE_QTY = 9999;

/** A line on the bill being made. Loose items have no variantId. */
export type BillLine = {
  key: string;
  variantId: string | null;
  name: string;
  label: string | null;
  hsn: string | null;
  gst: number;
  mrp: number | null;
  listPrice: number | null;
  unit: number; // paise
  qty: number;
};

export function lineFromItem(it: PosItem, key: string): BillLine {
  return { key, variantId: it.id, name: it.n, label: it.l, hsn: it.h, gst: Number(it.g) || 0, mrp: it.m, listPrice: it.p, unit: it.p, qty: 1 };
}

/** Adds one of the item: bumps the quantity if it is already the last line, else a new line. */
export function addItem(lines: BillLine[], it: PosItem, key: string, qty = 1): BillLine[] {
  const i = lines.findIndex((l) => l.variantId === it.id && l.unit === it.p);
  if (i >= 0) {
    const next = [...lines];
    next[i] = { ...next[i], qty: Math.min(next[i].qty + qty, MAX_LINE_QTY) };
    // Move it to the bottom so the cashier sees the change.
    return [...next.slice(0, i), ...next.slice(i + 1), next[i]];
  }
  return [...lines, { ...lineFromItem(it, key), qty: Math.min(Math.max(qty, 1), MAX_LINE_QTY) }];
}

export type LineTax = { discount: number; net: number; taxable: number; tax: number };
export type Breakup = {
  subtotal: number;
  discount: number;
  roundOff: number;
  total: number;
  items: number;
  taxable: number;
  tax: number;
  lines: LineTax[];
  /** GST summary by rate (for the bill footer). */
  gst: { rate: number; taxable: number; tax: number }[];
};

/** Same maths as pos_create_bill in the database. Discount is clamped to the subtotal. */
export function billBreakup(lines: Pick<BillLine, "unit" | "qty" | "gst">[], discountPaise = 0): Breakup {
  const values = lines.map((l) => l.unit * l.qty);
  const subtotal = values.reduce((a, b) => a + b, 0);
  const discount = Math.min(Math.max(Math.round(discountPaise) || 0, 0), subtotal);
  const after = subtotal - discount;
  const roundOff = roundHalfAway(after / 100) * 100 - after;

  // Rounded-down share per line; leftover paise go to the biggest line.
  const shares = values.map((v) => (subtotal === 0 ? 0 : Math.floor((discount * v) / subtotal)));
  let big = -1;
  values.forEach((v, i) => {
    if (big < 0 || v > values[big]) big = i;
  });
  if (big >= 0) shares[big] += discount - shares.reduce((a, b) => a + b, 0);

  const byRate = new Map<number, { taxable: number; tax: number }>();
  const out = lines.map((l, i) => {
    const net = values[i] - shares[i];
    const taxable = roundHalfAway((net * 100) / (100 + l.gst));
    const r = byRate.get(l.gst) ?? { taxable: 0, tax: 0 };
    r.taxable += taxable;
    r.tax += net - taxable;
    byRate.set(l.gst, r);
    return { discount: shares[i], net, taxable, tax: net - taxable };
  });

  return {
    subtotal,
    discount,
    roundOff,
    total: after + roundOff,
    items: lines.reduce((a, l) => a + l.qty, 0),
    taxable: out.reduce((a, l) => a + l.taxable, 0),
    tax: out.reduce((a, l) => a + l.tax, 0),
    lines: out,
    gst: [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, v]) => ({ rate, ...v })),
  };
}

/** Postgres round(): halves go away from zero. */
export function roundHalfAway(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x) + 1e-9);
}

// ---------- Search ----------

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export type SearchIndex = { items: PosItem[]; text: string[]; byCode: Map<string, PosItem[]> };

export function buildIndex(all: PosItem[]): SearchIndex {
  const items = all.filter((it) => !it.a);
  const byCode = new Map<string, PosItem[]>();
  const put = (k: string | null, it: PosItem) => {
    if (!k) return;
    const key = k.trim().toLowerCase();
    const list = byCode.get(key);
    if (list) list.push(it);
    else byCode.set(key, [it]);
  };
  for (const it of items) {
    put(it.b, it);
    put(it.c, it);
  }
  return { items, text: items.map((it) => norm(`${it.n} ${it.nl ?? ""} ${it.l} ${it.c ?? ""}`)), byCode };
}

/** Exact barcode / item-code hits (a scanner types the code and presses Enter). */
export function findByCode(ix: SearchIndex, code: string): PosItem[] {
  return ix.byCode.get(code.trim().toLowerCase()) ?? [];
}

/**
 * Name search: every word must appear; names starting with the first word come first,
 * then items in stock, then shorter names. "parle 250" finds "Parle-G Biscuit 250g".
 */
export function searchItems(ix: SearchIndex, query: string, limit = 12): PosItem[] {
  const q = query.trim();
  if (!q) return [];
  const exact = findByCode(ix, q);
  const words = norm(q).split(" ").filter(Boolean);
  if (!words.length) return exact.slice(0, limit);
  const hits: { it: PosItem; score: number }[] = [];
  for (let i = 0; i < ix.items.length; i++) {
    const t = ix.text[i];
    let ok = true;
    for (const w of words) {
      if (!t.includes(w)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const it = ix.items[i];
    let score = 0;
    if (t.startsWith(words[0])) score += 100;
    else if (t.includes(` ${words[0]}`)) score += 50;
    if (it.s > 0) score += 20;
    score -= Math.min(t.length, 80) / 4;
    hits.push({ it, score });
  }
  hits.sort((a, b) => b.score - a.score);
  const seen = new Set(exact.map((e) => e.id));
  return [...exact, ...hits.map((h) => h.it).filter((it) => !seen.has(it.id))].slice(0, limit);
}

/** Merge a page of changed items into the cached list (by variant id). */
export function mergeItems(current: PosItem[], changed: PosItem[]): PosItem[] {
  if (!changed.length) return current;
  const map = new Map(current.map((it) => [it.id, it]));
  for (const it of changed) map.set(it.id, it);
  return [...map.values()];
}

// ---------- Bill number & text ----------

/** Indian financial year of a date: 2026-12-17 → "26-27". */
export function financialYear(d: Date): string {
  const ist = new Date(d.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear() % 100;
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${String(start).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export const billLabel = (no: number | null, offlineRef?: string) => (no != null ? `C-${no}` : `OFF-${offlineRef ?? "?"}`);

/** Rupees as typed at the counter ("45", "45.5", "₹1,200") → paise, or null. */
export function parseRupees(input: string | number | null | undefined): number | null {
  if (input == null) return null;
  if (typeof input === "number") return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) : null;
  const s = input.replace(/[₹,\s]|rs\.?/gi, "");
  if (!/^\d{0,8}(\.\d{0,3})?$/.test(s) || s === "" || s === ".") return null;
  return Math.round(Number(s) * 100);
}

// ---------- Purchases & challans ----------

export type StockKind = "purchase" | "challan_in" | "challan_out";
export const STOCK_KINDS: { id: StockKind; label: string; hint: string }[] = [
  { id: "purchase", label: "Purchase", hint: "Supplier bill: stock in, purchase rate and GST input saved" },
  { id: "challan_in", label: "Challan in", hint: "Goods received without a bill yet: stock in" },
  { id: "challan_out", label: "Challan out", hint: "Goods sent back, damaged or moved out: stock out" },
];

/** A line on a purchase / challan. Rates are WITHOUT GST, as on supplier invoices. */
export type StockLine = {
  key: string;
  variantId: string;
  name: string;
  label: string | null;
  qty: number;
  rate: number; // paise, without GST
  gst: number;
  mrp: number | null; // new MRP (optional)
  sale: number | null; // new selling rate (optional)
  stock: number; // stock before this entry (for display)
};

/** Same maths as pos_save_stock_doc: tax = taxable × GST%, rounded per line. */
export function stockTotals(lines: Pick<StockLine, "qty" | "rate" | "gst">[]) {
  let taxable = 0;
  let tax = 0;
  const byRate = new Map<number, { taxable: number; tax: number }>();
  for (const l of lines) {
    const t = l.rate * l.qty;
    const x = roundHalfAway((t * l.gst) / 100);
    taxable += t;
    tax += x;
    const r = byRate.get(l.gst) ?? { taxable: 0, tax: 0 };
    r.taxable += t;
    r.tax += x;
    byRate.set(l.gst, r);
  }
  return {
    items: lines.reduce((a, l) => a + l.qty, 0),
    taxable,
    tax,
    total: taxable + tax,
    gst: [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, v]) => ({ rate, ...v })),
  };
}

/** India date "YYYY-MM-DD" for today and for period presets. */
export function istDay(offsetDays = 0, from = new Date()): string {
  const d = new Date(from.getTime() + 330 * 60_000 + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function periodPreset(id: "today" | "yesterday" | "month" | "last_month" | "fy", now = new Date()): { from: string; to: string } {
  const today = istDay(0, now);
  const [y, m] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (id === "today") return { from: today, to: today };
  if (id === "yesterday") return { from: istDay(-1, now), to: istDay(-1, now) };
  if (id === "month") return { from: `${y}-${pad(m)}-01`, to: today };
  if (id === "last_month") {
    const ly = m === 1 ? y - 1 : y;
    const lm = m === 1 ? 12 : m - 1;
    const last = new Date(Date.UTC(ly, lm, 0)).getUTCDate();
    return { from: `${ly}-${pad(lm)}-01`, to: `${ly}-${pad(lm)}-${pad(last)}` };
  }
  const start = m >= 4 ? y : y - 1;
  return { from: `${start}-04-01`, to: today };
}
