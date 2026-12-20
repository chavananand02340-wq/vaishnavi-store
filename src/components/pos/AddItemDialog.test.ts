import { describe, expect, it } from "vitest";
import { checkNewItem } from "@/components/pos/AddItemDialog";

const base = { name: "Lizol Floral", label: "500 ml", price: "105", mrp: "109", gst: 18, hsn: "3808", barcode: "8901396393500", code: "", purchase: "", stock: "6", group: "Cleaning", online: false };

describe("checkNewItem", () => {
  it("turns the form into paise", () => {
    expect(checkNewItem(base)).toEqual({
      item: { name: "Lizol Floral", label: "500 ml", price: 10500, mrp: 10900, gst: 18, hsn: "3808", barcode: "8901396393500", code: "", purchase: null, stock: 6, group: "Cleaning", online: false },
    });
  });
  it("fills sensible defaults", () => {
    const r = checkNewItem({ ...base, label: "", mrp: "", stock: "", hsn: "", barcode: "" });
    expect(r).toMatchObject({ item: { label: "1 pc", mrp: null, stock: 0, hsn: "" } });
  });
  it.each([
    [{ name: "x" }, "item name"],
    [{ price: "" }, "sale rate"],
    [{ price: "abc" }, "sale rate"],
    [{ mrp: "100" }, "more than MRP"],
    [{ stock: "2.5" }, "Stock"],
    [{ hsn: "1" }, "HSN"],
    [{ barcode: "12" }, "Barcode"],
  ])("refuses %j", (patch, msg) => {
    const r = checkNewItem({ ...base, ...patch });
    expect("error" in r && r.error).toContain(msg);
  });
});
