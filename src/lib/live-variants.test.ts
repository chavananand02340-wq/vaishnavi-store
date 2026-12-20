import { describe, expect, it } from "vitest";
import { applyLive, toLiveMap, type LiveRow } from "@/lib/live-variants";
import type { CardProduct } from "@/types/catalog";

const card: CardProduct = {
  id: "p1", name: "Toor Dal", nameLocal: null, image: null, categoryId: "c1", featured: false,
  variants: [
    { id: "v1", label: "500 g", price: 8900, compare: 9900, stock: 20 },
    { id: "v2", label: "1 kg", price: 17200, compare: 19000, stock: 8 },
  ],
};
const row = (id: string, x: Partial<LiveRow> = {}): LiveRow => ({ id, price_paise: 8900, mrp_paise: 9900, sale_price_paise: null, sale_ends_at: null, stock_qty: 20, is_active: true, archived_at: null, ...x });

describe("applyLive", () => {
  it("returns the same card when nothing changed (no re-render work)", () => {
    expect(applyLive(card, new Map([["v1", row("v1")]]))).toBe(card);
  });
  it("lays live stock and price over the cached card", () => {
    const r = applyLive(card, new Map([["v1", row("v1", { stock_qty: 2, price_paise: 8500 })]]));
    expect(r.variants[0]).toEqual({ id: "v1", label: "500 g", price: 8500, compare: 9900, stock: 2 });
    expect(r.variants[1]).toBe(card.variants[1]);
  });
  it("uses a running sale and ignores an ended one", () => {
    const now = Date.parse("2026-12-20T10:00:00Z");
    const on = applyLive(card, new Map([["v1", row("v1", { sale_price_paise: 7900, sale_ends_at: "2026-12-21T00:00:00Z" })]]), now);
    expect(on.variants[0]).toMatchObject({ price: 7900, compare: 9900 });
    const off = applyLive(card, new Map([["v1", row("v1", { sale_price_paise: 7900, sale_ends_at: "2026-12-19T00:00:00Z" })]]), now);
    expect(off.variants[0]).toMatchObject({ price: 8900 });
  });
  it("shows sizes that are no longer sold as out of stock", () => {
    const r = applyLive(card, toLiveMap(["v1", "v2"], [row("v1", { archived_at: "2026-12-01" })]));
    expect(r.variants.map((v) => v.stock)).toEqual([0, 0]);
  });
  it("never shows negative stock", () => {
    expect(applyLive(card, new Map([["v1", row("v1", { stock_qty: -3 })]])).variants[0].stock).toBe(0);
  });
});
