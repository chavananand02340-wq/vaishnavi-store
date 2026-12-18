import { describe, expect, it } from "vitest";
import { matchItems, parseName, similarity, type Candidate } from "@/lib/item-match";
import type { ImportRow } from "@/lib/pos-import";

const row = (code: string | null, name: string, extra: Partial<ImportRow> = {}): ImportRow => ({
  code, name, barcode: null, hsn: null, gst: 5, mrp: null, price: 1000, purchase: null, stock: 0, group: null, label: null, ...extra,
});
const item = (v: string, n: string, l: string, extra: Partial<Candidate> = {}): Candidate => ({ v, n, l, b: null, m: null, p: 1000, on: true, ...extra });

describe("parseName", () => {
  it("pulls out the size in g / ml / pc", () => {
    expect(parseName("TATA SALT 1KG")).toEqual({ words: ["tata", "salt"], size: "g:1000" });
    expect(parseName("Tata Salt 1000 gm").size).toBe("g:1000");
    expect(parseName("Fortune Oil 1 Ltr").size).toBe("ml:1000");
    expect(parseName("Fortune Oil 500ml").size).toBe("ml:500");
    expect(parseName("Surf Excel 1.5 kg").size).toBe("g:1500");
    expect(parseName("Eggs 6 pcs").size).toBe("pc:6");
  });
  it("keeps brand words like Parle-G intact enough", () => {
    expect(parseName("PARLE-G 100G").words).toEqual(["parle"]);
    expect(parseName("Parle G Biscuit 100 g").words).toEqual(["parle", "biscuit"]);
  });
  it("treats & as and and drops filler words", () => {
    expect(parseName("Salt & Pepper NEW PACK").words).toEqual(["salt", "pepper"]);
  });
});

describe("similarity", () => {
  it("is 1 for the same words in any order", () => {
    expect(similarity(["tata", "salt"], ["salt", "tata"])).toBe(1);
  });
  it("gives part credit for short forms", () => {
    expect(similarity(["dairy", "milk", "choc"], ["dairy", "milk", "chocolate"])).toBeGreaterThan(0.9);
  });
  it("is 0 for nothing in common", () => {
    expect(similarity(["tata", "salt"], ["amul", "butter"])).toBe(0);
  });
});

describe("matchItems", () => {
  const web = [
    item("v1", "Tata Salt", "1 kg", { m: 2800 }),
    item("v2", "Tata Salt", "500 g", { m: 1500 }),
    item("v3", "Amul Butter", "100 g", { b: "8901262150125" }),
    item("v4", "Fortune Sunflower Oil", "1 L"),
    item("v5", "Maggi Noodles", "70 g"),
    item("v6", "Maggi Masala Noodles", "70 g"),
  ];

  it("matches the right size and barcode as sure", () => {
    const r = matchItems(
      [row("T1", "TATA SALT 1KG", { mrp: 2800 }), row("T2", "AMUL BTR", { barcode: "8901262150125" }), row("T3", "TATA SALT 500GM")],
      web,
      [],
    );
    expect(r.sure.map((p) => [p.code, p.item.v, p.why])).toEqual([
      ["T2", "v3", "barcode"],
      ["T1", "v1", "name"],
      ["T3", "v2", "name"],
    ]);
    expect(r.maybe).toEqual([]);
  });

  it("never pairs different sizes", () => {
    const r = matchItems([row("T1", "TATA SALT 2KG")], web, []);
    expect(r.sure).toEqual([]);
    expect(r.maybe).toEqual([]);
    expect(r.fresh).toBe(1);
  });

  it("puts a different MRP or missing size into maybe, not sure", () => {
    const r = matchItems([row("T1", "TATA SALT 1KG", { mrp: 3000 }), row("T4", "FORTUNE SUNFLOWER OIL")], web, []);
    expect(r.sure).toEqual([]);
    expect(r.maybe.map((p) => [p.code, p.item.v])).toEqual([
      ["T4", "v4"],
      ["T1", "v1"],
    ]);
  });

  it("does not guess between two equally good items", () => {
    const r = matchItems([row("T5", "MAGGI NOODLES 70G")], [...web, item("v7", "Maggi Noodles", "70gm")], []);
    expect(r.sure).toEqual([]);
    expect(r.maybe).toHaveLength(1);
  });

  it("uses each website item once", () => {
    const r = matchItems([row("T1", "TATA SALT 1KG"), row("T9", "TATA SALT 1 KG")], web, []);
    expect([...r.sure, ...r.maybe].filter((p) => p.item.v === "v1")).toHaveLength(1);
  });

  it("skips rows already in the system and rows without a code", () => {
    const r = matchItems([row("T1", "TATA SALT 1KG"), row(null, "TATA SALT 500G"), row("T8", "Something Else 1kg")], web, ["T1"]);
    expect(r.known).toBe(1);
    expect(r.noCode).toBe(1);
    expect(r.sure).toEqual([]);
    expect(r.fresh).toBe(1);
  });

  it("handles thousands of rows quickly", () => {
    const many = Array.from({ length: 28000 }, (_, i) => row(`C${i}`, `Brand${i % 900} Product ${i % 50} ${(i % 9) + 1}00G`));
    const items = Array.from({ length: 703 }, (_, i) => item(`w${i}`, `Brand${i} Product ${i % 50}`, `${(i % 9) + 1}00 g`));
    const t = performance.now();
    const r = matchItems(many, items, []);
    expect(performance.now() - t).toBeLessThan(5000);
    expect(r.sure.length + r.maybe.length).toBeGreaterThan(0);
  });
});
