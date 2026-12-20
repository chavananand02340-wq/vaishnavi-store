"use client";

import { supabase } from "@/services/supabase/browser";
import { AppError, unwrap } from "@/lib/errors";
import { idbGet, idbSet } from "@/lib/idb";
import { readJson, write } from "@/lib/browser-storage";
import { chunk, type ImportRow } from "@/lib/pos-import";
import type { Candidate } from "@/lib/item-match";
import { billBreakup, mergeItems, type BillLine, type MoneyMode, type PaymentMode, type PosItem } from "@/lib/pos";
import type { PrintBill, PrintShop } from "@/lib/receipt";
import { FALLBACK_STORE_NAME, IMAGE_BUCKET } from "@/config/site";

/**
 * Counter billing (POS): catalogue sync, bills (with an offline queue), reports, import.
 * The item list is cached on the billing computer so search and billing keep
 * working when the internet drops; bills made offline are sent when it returns.
 */

const IDB = { catalog: "catalog-v1", queue: "queue-v1" } as const;
const SHOP_KEY = "vs-pos-shop";
const PAGE = 2000;
const FULL_SYNC_EVERY_MS = 12 * 60 * 60 * 1000; // also catches deleted items
const SAVE_TIMEOUT_MS = 12_000;

// ---------- Catalogue ----------

export type Catalog = { items: PosItem[]; since: string | null; after: string | null; fullAt: number; syncedAt: number };

export const loadCachedCatalog = () => idbGet<Catalog>(IDB.catalog).then((c) => c ?? null);

async function page(since: string | null, after: string | null) {
  const res = await supabase().rpc("pos_catalog", { p_since: since, p_after: after, p_limit: PAGE });
  const data = unwrap(res, "Couldn't load items. Check your internet.") as { rows: PosItem[] };
  return data.rows ?? [];
}

/**
 * Brings the cached catalogue up to date: only what changed since the last sync,
 * or everything again every 12 hours. `onProgress` gets the number of items loaded.
 */
export async function syncCatalog(current: Catalog | null, onProgress?: (n: number) => void): Promise<Catalog> {
  const full = !current || Date.now() - current.fullAt > FULL_SYNC_EVERY_MS;
  let items = full ? [] : current.items;
  let since = full ? null : current.since;
  let after = full ? null : current.after;
  const fresh: PosItem[] = [];
  for (let guard = 0; guard < 100; guard++) {
    const rows = await page(since, after);
    if (full) fresh.push(...rows);
    else items = mergeItems(items, rows);
    if (rows.length) {
      since = rows[rows.length - 1].t;
      after = rows[rows.length - 1].id;
    }
    onProgress?.(full ? fresh.length : items.length);
    if (rows.length < PAGE) break;
  }
  const next: Catalog = {
    items: full ? fresh : items,
    since,
    after,
    fullAt: full ? Date.now() : current!.fullAt,
    syncedAt: Date.now(),
  };
  await idbSet(IDB.catalog, next);
  return next;
}

/** After a sale, lower stock in the cached list right away (the next sync corrects it). */
export async function applySaleToCache(cat: Catalog, lines: BillLine[]): Promise<Catalog> {
  const sold = new Map<string, number>();
  for (const l of lines) if (l.variantId) sold.set(l.variantId, (sold.get(l.variantId) ?? 0) + l.qty);
  if (!sold.size) return cat;
  const next = { ...cat, items: cat.items.map((it) => (sold.has(it.id) ? { ...it, s: Math.max(it.s - sold.get(it.id)!, 0) } : it)) };
  await idbSet(IDB.catalog, next);
  return next;
}

// ---------- Shop details for the printed bill ----------

export type ShopInfo = {
  store_name: string;
  legal_name: string | null;
  address: string | null;
  phone_primary: string | null;
  gstin: string | null;
  fssai_number: string | null;
};

export function cachedShopInfo(): ShopInfo | null {
  return readJson<ShopInfo | null>(SHOP_KEY, null);
}

export async function loadShopInfo(): Promise<ShopInfo | null> {
  const res = await supabase().from("store_settings").select("store_name, legal_name, address, phone_primary, gstin, fssai_number").eq("id", 1).maybeSingle();
  if (res.error || !res.data) return cachedShopInfo();
  write(SHOP_KEY, res.data);
  return res.data as ShopInfo;
}

// ---------- Bills ----------

export type BillItemRow = {
  id: number;
  variant_id: string | null;
  product_name: string;
  variant_label: string | null;
  hsn_code: string | null;
  gst_rate: number;
  mrp_paise: number | null;
  unit_price_paise: number;
  qty: number;
  line_total_paise: number;
  discount_paise: number;
  taxable_paise: number;
  tax_paise: number;
};

export type BillRow = {
  id: string;
  bill_no: number;
  idempotency_key: string;
  customer_name: string | null;
  phone: string | null;
  payment_mode: PaymentMode;
  item_count: number;
  subtotal_paise: number;
  discount_paise: number;
  round_off_paise: number;
  total_paise: number;
  taxable_paise: number;
  tax_paise: number;
  status: "done" | "cancelled";
  cancel_reason: string | null;
  billed_at: string;
  offline: boolean;
  items: BillItemRow[];
};

/** A bill made on this computer, before (or while waiting to be) saved. */
export type DraftBill = {
  key: string;
  ref: string; // short reference printed while offline
  billedAt: string;
  lines: BillLine[];
  payment: PaymentMode;
  discount: number;
  customerName: string;
  phone: string;
  /** Udhaar bill: part paid at the counter, and how. */
  paidNow?: number;
  paidMode?: MoneyMode;
  /** Set when the server refused it (e.g. an item was deleted): needs a person. */
  error?: string;
};

export type Short = { variant_id: string; name: string; had: number; sold: number };
export type SaveResult =
  | { status: "saved"; bill: BillRow; short: Short[] }
  | { status: "queued" }
  | { status: "refused"; message: string };

function itemsPayload(lines: BillLine[]) {
  return lines.map((l) =>
    l.variantId
      ? { variant_id: l.variantId, qty: l.qty, price_paise: l.unit }
      : { name: l.name, qty: l.qty, price_paise: l.unit, gst_rate: l.gst },
  );
}

const isNetworkProblem = (e: { message?: string; code?: string } | null | undefined) =>
  !e?.code || /fetch|network|abort|timeout|load failed/i.test(e.message ?? "");

async function send(d: DraftBill): Promise<SaveResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { status: "queued" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SAVE_TIMEOUT_MS);
  try {
    const res = await supabase()
      .rpc("pos_create_bill", {
        p_key: d.key,
        p_items: itemsPayload(d.lines),
        p_payment_mode: d.payment,
        p_discount_paise: d.discount,
        p_customer_name: d.customerName || null,
        p_phone: d.phone || null,
        p_billed_at: d.billedAt,
        ...(d.payment === "credit" ? { p_paid_now_paise: d.paidNow ?? 0, p_paid_mode: d.paidMode ?? "cash" } : {}),
      })
      .abortSignal(ctrl.signal);
    if (res.error) {
      if (isNetworkProblem(res.error)) return { status: "queued" };
      if (res.error.code === "42501") return { status: "refused", message: "Your login has expired. Log in again, then save." };
      return { status: "refused", message: res.error.message || "Couldn't save the bill." };
    }
    const r = res.data as { ok: boolean; message?: string; bill?: BillRow; short?: Short[] };
    if (!r.ok || !r.bill) return { status: "refused", message: r.message ?? "Couldn't save the bill." };
    return { status: "saved", bill: r.bill, short: r.short ?? [] };
  } catch {
    return { status: "queued" };
  } finally {
    clearTimeout(timer);
  }
}

export const pendingBills = () => idbGet<DraftBill[]>(IDB.queue).then((q) => q ?? []);
const setPending = (q: DraftBill[]) => idbSet(IDB.queue, q);

/**
 * Saves a bill. If the internet is down it is kept on this computer and sent later
 * (same key, so it can never be saved twice).
 */
export async function saveBill(d: DraftBill): Promise<SaveResult> {
  // Keep it on disk first: a power cut while saving must not lose the bill.
  const q = await pendingBills();
  await setPending([...q.filter((x) => x.key !== d.key), d]);
  const r = await send(d);
  if (r.status !== "queued") await setPending((await pendingBills()).filter((x) => x.key !== d.key));
  return r;
}

/** Sends bills made while offline. Returns how many were sent and how many still wait. */
export async function flushPending(): Promise<{ sent: number; left: DraftBill[] }> {
  let sent = 0;
  for (const d of await pendingBills()) {
    const r = await send(d);
    if (r.status === "queued") break; // still offline: try again later
    const rest = (await pendingBills()).filter((x) => x.key !== d.key);
    if (r.status === "saved") {
      sent++;
      await setPending(rest);
    } else {
      await setPending([...rest, { ...d, error: r.message }]);
    }
  }
  return { sent, left: await pendingBills() };
}

/** For a waiting bill the server refused: send its lines as loose items (no stock change). */
export async function retryAsLoose(key: string): Promise<SaveResult> {
  const d = (await pendingBills()).find((x) => x.key === key);
  if (!d) throw new AppError("not_found", "That bill is no longer waiting.");
  return saveBill({ ...d, error: undefined, lines: d.lines.map((l) => ({ ...l, variantId: null })) });
}

export async function discardPending(key: string) {
  await setPending((await pendingBills()).filter((x) => x.key !== key));
}

/** Bills of a day (India time), newest first. Staff: today only. */
export async function listBills(day?: string): Promise<BillRow[]> {
  const rows = (unwrap(await supabase().rpc("pos_list_bills", { p_day: day ?? null }), "Couldn't load bills.") ?? []) as BillRow[];
  for (const b of rows) (b.items ?? []).sort((a, c) => a.id - c.id);
  return rows;
}

export type CustomerHint = { name: string | null; bills: number; total_paise: number; last_at: string | null; customer_id?: string; balance_paise?: number; credit_limit_paise?: number | null };

/** Name last used with this mobile number (counter bills, then website orders). Never throws. */
export async function findCustomer(phone: string): Promise<CustomerHint | null> {
  try {
    const res = await supabase().rpc("pos_customer_by_phone", { p_phone: phone });
    return res.error ? null : ((res.data as CustomerHint | null) ?? null);
  } catch {
    return null;
  }
}

export async function cancelBill(id: string, reason: string): Promise<BillRow> {
  const r = unwrap(await supabase().rpc("pos_cancel_bill", { p_id: id, p_reason: reason }), "Couldn't cancel the bill.") as { ok: boolean; message?: string; bill: BillRow };
  if (!r.ok) throw new AppError("invalid", r.message ?? "Couldn't cancel the bill.");
  return r.bill;
}

export type DaySummary = {
  day: string;
  bills: number;
  cancelled: number;
  total_paise: number;
  discount_paise: number;
  tax_paise: number;
  cash_paise: number;
  upi_paise: number;
  card_paise: number;
  credit_paise?: number;
  received_cash_paise?: number;
  received_upi_paise?: number;
  received_card_paise?: number;
  gst: { rate: number; taxable_paise: number; tax_paise: number }[];
};

export async function daySummary(day?: string): Promise<DaySummary> {
  return unwrap(await supabase().rpc("pos_day_summary", { p_day: day ?? null }), "Couldn't load today's total.") as DaySummary;
}

// ---------- Owner: stock and import ----------

export type StockRow = {
  id: string;
  product_id: string;
  name: string;
  label: string;
  sku: string | null;
  barcode: string | null;
  stock_qty: number;
  price_paise: number;
  mrp_paise: number | null;
  purchase_price_paise: number | null;
  gst_rate: number;
  online: boolean;
  category: string;
  archived_at?: string | null;
};
export type StockFilter = "all" | "low" | "out" | "online" | "offline" | "archived";
export type StockReport = {
  total: number;
  low_at: number;
  summary: { units: number; value_at_cost_paise: number; value_at_sale_paise: number };
  rows: StockRow[];
};

export async function stockReport(query: string, filter: StockFilter, offset: number, limit = 50): Promise<StockReport> {
  return unwrap(
    await supabase().rpc("pos_stock_report", { p_query: query || null, p_filter: filter, p_offset: offset, p_limit: limit }),
    "Couldn't load stock.",
  ) as StockReport;
}

export async function setCountedStock(variantId: string, qty: number) {
  if (!Number.isInteger(qty) || qty < 0) throw new AppError("invalid", "Stock must be 0 or more.");
  unwrap(await supabase().rpc("pos_set_stock", { p_variant_id: variantId, p_qty: qty }), "Couldn't save stock.");
}

export type ImportResult = { added: number; updated: number; unchanged: number; skipped: number; errors: { row: number; code?: string; name?: string; reason: string }[] };

/** Sends rows 1,000 at a time. A failed batch stops the import; batches already sent stay saved. */
export async function importItems(
  rows: ImportRow[],
  opts: { showOnline: boolean; setStock: boolean },
  onProgress: (done: number) => void,
): Promise<ImportResult> {
  const total: ImportResult = { added: 0, updated: 0, unchanged: 0, skipped: 0, errors: [] };
  let done = 0;
  for (const batch of chunk(rows, 1000)) {
    const r = unwrap(
      await supabase().rpc("pos_import_items", { p_rows: batch, p_show_online: opts.showOnline, p_set_stock: opts.setStock }),
      `Import stopped after ${done} items. Check internet and import the same file again (nothing is doubled).`,
    ) as ImportResult;
    total.added += r.added;
    total.updated += r.updated;
    total.unchanged += r.unchanged;
    total.skipped += r.skipped;
    total.errors.push(...r.errors.map((e) => ({ ...e, row: e.row + done })));
    done += batch.length;
    onProgress(done);
  }
  return total;
}

// ---------- New item from the counter ----------

export type NewItem = {
  name: string;
  label: string;
  code: string;
  barcode: string;
  hsn: string;
  gst: number;
  mrp: number | null; // paise
  price: number; // paise
  purchase: number | null; // paise
  stock: number;
  group: string;
  online: boolean;
};
export type AddItemResult = { ok: true; duplicate: boolean; item: PosItem } | { ok: false; code: string; message: string; item?: PosItem | null };

/** Adds an item that isn't in the system yet. The same key twice adds it once. */
export async function addNewItem(key: string, it: NewItem): Promise<AddItemResult> {
  const payload = {
    name: it.name,
    label: it.label,
    code: it.code,
    barcode: it.barcode,
    hsn: it.hsn,
    gst: String(it.gst),
    mrp: it.mrp ? String(it.mrp) : "0",
    price: String(it.price),
    purchase: it.purchase ? String(it.purchase) : "0",
    stock: String(it.stock),
    group: it.group,
    online: it.online,
  };
  return unwrap(await supabase().rpc("pos_add_item", { p_key: key, p_item: payload }), "Couldn't add the item. Check internet and try again.") as AddItemResult;
}

// ---------- Put away dead items, free photo space (owner) ----------

export type ArchivePreview = { days: number; count: number; items: { id: string; name: string; label: string; sku: string | null; online: boolean }[] };

export async function archivePreview(days = 365): Promise<ArchivePreview> {
  return unwrap(await supabase().rpc("pos_archive_preview", { p_days: days }), "Couldn't check old items.") as ArchivePreview;
}

export async function archiveItems(days = 365): Promise<{ archived: number; off_website: number }> {
  return unwrap(await supabase().rpc("pos_archive_items", { p_days: days }), "Couldn't put the items away.") as { archived: number; off_website: number };
}

/** Runs the yearly clean-up at most once a day. Quiet: never bothers the owner if it fails. */
export async function autoArchive(): Promise<number> {
  try {
    const { data } = await supabase().rpc("pos_auto_archive");
    return (data as { archived?: number } | null)?.archived ?? 0;
  } catch {
    return 0;
  }
}

export async function restoreItem(variantId: string) {
  unwrap(await supabase().rpc("pos_restore_item", { p_variant_id: variantId }), "Couldn't bring the item back.");
}

export type PhotoCleanup = { days: number; photos: number; products: number; bytes: number; items: { id: string; path: string; product: string; product_id: string }[] };

export async function photoCleanupList(days = 365): Promise<PhotoCleanup> {
  return unwrap(await supabase().rpc("pos_photo_cleanup_list", { p_days: days }), "Couldn't check photos.") as PhotoCleanup;
}

/** Deletes the files first, then forgets them, 200 at a time. Returns how many were removed. */
export async function removeIdlePhotos(list: PhotoCleanup["items"], days = 365, onProgress?: (n: number) => void): Promise<number> {
  let removed = 0;
  for (const batch of chunk(list, 200)) {
    const { error } = await supabase().storage.from(IMAGE_BUCKET).remove(batch.map((p) => p.path));
    if (error) throw new AppError("upstream", `Couldn't delete photos: ${error.message}`, { cause: error });
    const r = unwrap(await supabase().rpc("pos_photo_cleanup_done", { p_ids: batch.map((p) => p.id), p_days: days }), "Photos deleted, but the list couldn't be updated. Run it again.") as { removed: number };
    removed += r.removed;
    onProgress?.(removed);
  }
  return removed;
}

// ---------- Linking website items to Trade Soft codes ----------

/** Codes from the file that already exist, and every item with no code yet. */
export async function matchCandidates(codes: string[]): Promise<{ known: string[]; items: Candidate[] }> {
  return unwrap(
    await supabase().rpc("pos_match_candidates", { p_codes: [...new Set(codes)] }),
    "Couldn't load the website items. Check internet and try again.",
  ) as { known: string[]; items: Candidate[] };
}

export type LinkResult = { linked: number; already: number; refused: number; errors: { row: number; code?: string; reason: string }[] };

/** Gives website items their Trade Soft code, 1,000 at a time. Safe to repeat. */
export async function linkItems(pairs: { variant_id: string; code: string; barcode: string | null }[]): Promise<LinkResult> {
  const total: LinkResult = { linked: 0, already: 0, refused: 0, errors: [] };
  let done = 0;
  for (const batch of chunk(pairs, 1000)) {
    const r = unwrap(await supabase().rpc("pos_link_items", { p_links: batch }), "Couldn't link the items. Check internet and try again.") as LinkResult;
    total.linked += r.linked;
    total.already += r.already;
    total.refused += r.refused;
    total.errors.push(...r.errors.map((e) => ({ ...e, row: e.row + done })));
    done += batch.length;
  }
  return total;
}

/** Undo a wrong link: the item keeps everything except the Trade Soft code. */
export async function unlinkItem(variantId: string) {
  unwrap(await supabase().rpc("pos_unlink_item", { p_variant_id: variantId }), "Couldn't remove the code.");
}

// ---------- Printing ----------

/** Saved bill → printable data. */
export type PrintExtra = { copy?: boolean; cashGiven?: number | null; credit?: PrintBill["credit"] };

export function printFromBill(b: BillRow, extra: PrintExtra = {}): PrintBill {
  const gst = new Map<number, { taxable: number; tax: number }>();
  for (const i of b.items) {
    const r = gst.get(Number(i.gst_rate)) ?? { taxable: 0, tax: 0 };
    r.taxable += i.taxable_paise;
    r.tax += i.tax_paise;
    gst.set(Number(i.gst_rate), r);
  }
  return {
    billNo: b.bill_no,
    billedAt: b.billed_at,
    customerName: b.customer_name,
    phone: b.phone,
    payment: b.payment_mode,
    lines: b.items.map((i) => ({ name: i.product_name, label: i.variant_label, hsn: i.hsn_code, qty: i.qty, unit: i.unit_price_paise, amount: i.line_total_paise, mrp: i.mrp_paise })),
    items: b.item_count,
    subtotal: b.subtotal_paise,
    discount: b.discount_paise,
    roundOff: b.round_off_paise,
    total: b.total_paise,
    gst: [...gst.entries()].sort((a, c) => a[0] - c[0]).map(([rate, v]) => ({ rate, ...v })),
    cancelled: b.status === "cancelled",
    ...extra,
  };
}

/** Bill waiting to be sent → printable data (same maths as the server). */
export function printFromDraft(d: DraftBill, extra: PrintExtra = {}): PrintBill {
  const br = billBreakup(d.lines, d.discount);
  return {
    billNo: null,
    offlineRef: d.ref,
    billedAt: d.billedAt,
    customerName: d.customerName || null,
    phone: d.phone || null,
    payment: d.payment,
    lines: d.lines.map((l) => ({ name: l.name, label: l.label, hsn: l.hsn, qty: l.qty, unit: l.unit, amount: l.unit * l.qty, mrp: l.mrp })),
    items: br.items,
    subtotal: br.subtotal,
    discount: br.discount,
    roundOff: br.roundOff,
    total: br.total,
    gst: br.gst,
    ...extra,
  };
}

export function printShop(s: ShopInfo | null): PrintShop {
  return {
    name: s?.store_name ?? FALLBACK_STORE_NAME,
    legalName: s?.legal_name ?? null,
    address: s?.address ?? null,
    phone: s?.phone_primary ?? null,
    gstin: s?.gstin ?? null,
    fssai: s?.fssai_number ?? null,
  };
}
