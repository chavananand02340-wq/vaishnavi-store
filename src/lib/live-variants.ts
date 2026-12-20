import { comparePrice, effectivePrice } from "@/lib/catalog";
import type { CardProduct, Variant } from "@/types/catalog";

/**
 * Store pages are cached for hours (so Cloudflare's free page cache lasts), but stock
 * and price change all day at the counter. The browser asks the database for the live
 * values of the sizes on screen and lays them over the cached card. Pure (unit-tested).
 */
export type LiveRow = Pick<Variant, "id" | "price_paise" | "mrp_paise" | "sale_price_paise" | "sale_ends_at" | "stock_qty" | "is_active"> & { archived_at?: string | null };

/** Live database row per size id; `null` = not sold any more (hidden, put away or deleted). */
export type LiveMap = ReadonlyMap<string, LiveRow | null>;

export const LIVE_SELECT = "id, price_paise, mrp_paise, sale_price_paise, sale_ends_at, stock_qty, is_active, archived_at";

export function applyLive(p: CardProduct, live: LiveMap, now = Date.now()): CardProduct {
  let changed = false;
  const variants = p.variants.map((v) => {
    if (!live.has(v.id)) return v;
    const row = live.get(v.id);
    if (!row || !row.is_active || row.archived_at) {
      if (v.stock === 0) return v;
      changed = true;
      return { ...v, stock: 0 };
    }
    const full = { ...row, label: v.label, product_id: p.id, sort_order: 0 } as Variant;
    const next = { ...v, price: effectivePrice(full, now), compare: comparePrice(full, now), stock: Math.max(0, row.stock_qty) };
    if (next.price !== v.price || next.compare !== v.compare || next.stock !== v.stock) changed = true;
    return next;
  });
  return changed ? { ...p, variants } : p;
}

/** Ids asked for but not returned by the database are no longer sold. */
export function toLiveMap(asked: string[], rows: LiveRow[]): Map<string, LiveRow | null> {
  const m = new Map<string, LiveRow | null>(asked.map((id) => [id, null]));
  for (const r of rows) m.set(r.id, r);
  return m;
}
