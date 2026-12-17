import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { addItem, billBreakup, buildIndex, financialYear, mergeItems, parseRupees, periodPreset, searchItems, stockTotals, whatsappLink, type PosItem } from "@/lib/pos";
import { receiptHtml } from "@/lib/receipt";
import { buildImportRows, guessMapping, parseCsv, readXlsx, toTable } from "@/lib/pos-import";
import { buildXlsx } from "@/lib/xlsx";
import { buildReportSheets, splitTax } from "@/lib/gst-report";

const item = (o: Partial<PosItem>): PosItem => ({
  id: "v1", pid: "p1", n: "Item", nl: null, l: "1 pc", b: null, c: null, p: 1000, m: null, s: 5, h: null, g: 0, w: false, t: "2026-01-01T00:00:00Z", ...o,
});

describe("billBreakup (same numbers as the database tests)", () => {
  it("cash bill: ₹23×2 at 18% + ₹60 at 12%", () => {
    const b = billBreakup([{ unit: 2300, qty: 2, gst: 18 }, { unit: 6000, qty: 1, gst: 12 }]);
    expect(b.total).toBe(10600);
    expect(b.roundOff).toBe(0);
    expect(b.lines[0].tax).toBe(4600 - Math.round((4600 * 100) / 118));
    expect(b.taxable + b.tax).toBe(10600);
  });

  it("discount spread exactly, total rounded to the rupee", () => {
    const b = billBreakup([{ unit: 13500, qty: 3, gst: 18 }, { unit: 999, qty: 2, gst: 5 }], 1050);
    expect(b.discount).toBe(1050);
    expect(b.lines.reduce((a, l) => a + l.discount, 0)).toBe(1050);
    expect(b.roundOff).toBe(-48);
    expect(b.total).toBe(41400);
    expect(b.items).toBe(5);
  });

  it("rounds ₹9.99 up to ₹10 and caps discount at the subtotal", () => {
    expect(billBreakup([{ unit: 999, qty: 1, gst: 0 }]).total).toBe(1000);
    expect(billBreakup([{ unit: 999, qty: 1, gst: 0 }], 5000).total).toBe(0);
  });

  it("GST summary groups by rate", () => {
    const b = billBreakup([{ unit: 100, qty: 1, gst: 5 }, { unit: 200, qty: 1, gst: 5 }, { unit: 300, qty: 1, gst: 0 }]);
    expect(b.gst.map((g) => g.rate)).toEqual([0, 5]);
    expect(b.gst[1].taxable + b.gst[1].tax).toBe(300);
  });
});

describe("addItem", () => {
  it("scanning the same item twice bumps the quantity", () => {
    const it1 = item({ id: "a" });
    let lines = addItem([], it1, "k1");
    lines = addItem(lines, item({ id: "b" }), "k2");
    lines = addItem(lines, it1, "k3");
    expect(lines.map((l) => [l.variantId, l.qty])).toEqual([["b", 1], ["a", 2]]);
  });
});

describe("search", () => {
  const ix = buildIndex([
    item({ id: "1", n: "Parle-G Biscuit", l: "250 g", b: "8901719101038", c: "1001", s: 10 }),
    item({ id: "2", n: "Good Day Biscuit", l: "100 g", s: 0 }),
    item({ id: "3", n: "Tata Salt", l: "1 kg", nl: "मीठ" }),
  ]);
  it("finds by barcode and item code", () => {
    expect(searchItems(ix, "8901719101038")[0].id).toBe("1");
    expect(searchItems(ix, "1001")[0].id).toBe("1");
  });
  it("all words must match, in any order", () => {
    expect(searchItems(ix, "250 parle").map((x) => x.id)).toEqual(["1"]);
    expect(searchItems(ix, "biscuit").map((x) => x.id)).toEqual(["1", "2"]);
    expect(searchItems(ix, "मीठ")[0].id).toBe("3");
  });
  it("merges synced changes by id", () => {
    const merged = mergeItems([item({ id: "1", s: 1 }), item({ id: "2" })], [item({ id: "1", s: 9 }), item({ id: "4" })]);
    expect(merged.find((x) => x.id === "1")?.s).toBe(9);
    expect(merged).toHaveLength(3);
  });
});

describe("small helpers", () => {
  it("financial year", () => {
    expect(financialYear(new Date("2026-12-17T10:00:00Z"))).toBe("26-27");
    expect(financialYear(new Date("2027-03-31T12:00:00Z"))).toBe("26-27");
    expect(financialYear(new Date("2027-03-31T19:00:00Z"))).toBe("27-28"); // 1 April in India
  });
  it("parseRupees", () => {
    expect(parseRupees("45")).toBe(4500);
    expect(parseRupees("₹1,200.5")).toBe(120050);
    expect(parseRupees("12.345")).toBe(1235);
    expect(parseRupees("abc")).toBeNull();
    expect(parseRupees(23.4)).toBe(2340);
  });
});

describe("item import", () => {
  const csv = `Vaishnavi Gift And General\nStock list\nItem Code,Item Name,Group,Barcode,HSN Code,GST %,MRP,Sale Rate,Purchase Rate,Closing Stock\n1001,"Parle-G Biscuit, 250g",Biscuits,8.90172E+12,1905,18,25,24,21,40\n1002,Tata Salt 1kg,Grocery,8904043901015,2501,0,28,,24,3.5\n1003,Bad,Misc,,,7,10,10,,1\n1001,Dup,Misc,,,0,10,10,,1\n,Grand Total,,,,,,,,44\n`;

  it("finds the header row below the title lines and maps columns", () => {
    const t = toTable(parseCsv(csv));
    expect(t.headers[1]).toBe("Item Name");
    const m = guessMapping(t.headers);
    expect(m).toMatchObject({ code: 0, name: 1, group: 2, barcode: 3, hsn: 4, gst: 5, mrp: 6, price: 7, purchase: 8, stock: 9 });
  });

  it("turns rows into import rows and reports problems", () => {
    const t = toTable(parseCsv(csv));
    const { rows, problems, barcodesLost } = buildImportRows(t, guessMapping(t.headers));
    expect(barcodesLost).toBe(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ code: "1001", name: "Parle-G Biscuit, 250g", barcode: null, gst: 18, mrp: 2500, price: 2400, purchase: 2100, stock: 40 });
    expect(rows[1]).toMatchObject({ price: null, mrp: 2800, stock: 3 });
    expect(problems.map((p) => p.row)).toEqual([4, 5]);
  });

  it("reads .xlsx (shared strings, inline strings and numbers)", () => {
    const bytes = buildXlsx([{ name: "Items", rows: [["Item Name", "MRP", "Closing Stock"], ["Tata Salt", 28, 5]] }]);
    expect(readXlsx(bytes)).toEqual([["Item Name", "MRP", "Closing Stock"], ["Tata Salt", "28", "5"]]);
    const shared = zipSync({
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      "xl/sharedStrings.xml": strToU8("<sst><si><t>Item Name</t></si><si><r><t>Amul </t></r><r><t>Butter &amp; Co</t></r></si></sst>"),
      "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="B2" t="s"><v>1</v></c></row></sheetData></worksheet>'),
    });
    expect(readXlsx(shared)).toEqual([["Item Name"], ["", "Amul Butter & Co"]]);
  });

  it("explains old .xls files", () => {
    expect(() => readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toThrow(/xlsx/);
  });
});

describe("purchases", () => {
  it("GST on top of rates without GST (same as the database test)", () => {
    const t = stockTotals([{ qty: 24, rate: 2000, gst: 18 }, { qty: 10, rate: 2300, gst: 0 }]);
    expect(t.taxable).toBe(71000);
    expect(t.tax).toBe(8640);
    expect(t.total).toBe(79640);
    expect(t.gst.map((g) => g.rate)).toEqual([0, 18]);
  });
  it("period presets in India time", () => {
    const now = new Date("2026-12-17T20:00:00Z"); // 18 Dec, 1:30 am in India
    expect(periodPreset("today", now)).toEqual({ from: "2026-12-18", to: "2026-12-18" });
    expect(periodPreset("month", now)).toEqual({ from: "2026-12-01", to: "2026-12-18" });
    expect(periodPreset("last_month", now)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodPreset("fy", now)).toEqual({ from: "2026-04-01", to: "2026-12-18" });
    expect(periodPreset("last_month", new Date("2027-01-10T06:00:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
});

describe("report Excel", () => {
  const g = {
    from: "2026-12-01", to: "2026-12-31",
    counter: { bills: 1, cancelled: 0, total_paise: 10000, discount_paise: 0, round_off_paise: 0, cash_paise: 10000, upi_paise: 0, card_paise: 0 },
    sales_by_rate: [{ rate: 18, taxable_paise: 8475, tax_paise: 1525 }],
    hsn: [{ hsn: "1905", rate: 18, qty: 4, taxable_paise: 8475, tax_paise: 1525 }],
    online: { orders: 1, items_paise: 11800, discount_paise: 1180, delivery_paise: 3000, total_paise: 13620 },
    online_by_rate: [{ rate: 18, taxable_paise: 9000, tax_paise: 1620, estimated_lines: 0 }],
    online_hsn: [{ hsn: "1905", rate: 18, qty: 4, taxable_paise: 9000, tax_paise: 1620 }],
    purchases: { docs: 2, taxable_paise: 81000, tax_paise: 9140, igst_paise: 500, total_paise: 90140 },
    purchases_by_rate: [{ rate: 5, taxable_paise: 10000, tax_paise: 500, igst_paise: 500 }, { rate: 18, taxable_paise: 48000, tax_paise: 8640, igst_paise: 0 }],
  };
  const reg = {
    bills: [{ no: 1, at: "2026-12-17T09:00:00Z", customer: "Ravi", phone: "9876543210", payment: "cash", status: "done", taxable_paise: 8475, tax_paise: 1525, discount_paise: 0, round_off_paise: 0, total_paise: 10000 }],
    orders: [{ no: 1013, at: "2026-12-17T10:00:00Z", customer: "Asha", phone: "9876543211", payment: "cod", discount_paise: 1180, delivery_paise: 3000, total_paise: 13620 }],
    purchases: [{ no: 1, at: "2026-12-17T08:00:00Z", supplier: "Indore Foods", gstin: "23ZZZZZ0000Z1Z5", bill_no: "IF/9", bill_date: "2026-12-16", igst: true, status: "done", taxable_paise: 10000, tax_paise: 500, total_paise: 10500 }],
  };
  const profit = { rows: [{ variant_id: "v", name: "Parle-G", label: "250 g", qty: 4, sales_paise: 8475, cost_paise: 8000, costed_sales_paise: 8475, missing_cost: false }], totals: { sales_paise: 8475, cost_paise: 8000, costed_sales_paise: 8475 } };

  it("sheets, GST payable and CGST/SGST/IGST split", () => {
    const sheets = buildReportSheets(g, profit, "Vaishnavi Store", reg);
    expect(sheets.map((s) => s.name)).toEqual([
      "Summary", "Counter GST by rate", "Website GST by rate", "HSN counter", "HSN website", "Purchase GST by rate",
      "Counter bill register", "Website order register", "Purchase register", "Item profit",
    ]);
    const payable = sheets[0].rows.find((r) => typeof r[0] === "object" && r[0] && "v" in r[0] && String(r[0].v).startsWith("Approx"))!;
    expect(payable[1]).toEqual({ v: (1525 + 1620 - 9140) / 100, style: "total" });
    expect(sheets[1].rows[1].slice(0, 6)).toEqual(["18%", { v: 84.75, style: "money" }, { v: 7.62, style: "money" }, { v: 7.63, style: "money" }, { v: 0, style: "money" }, { v: 15.25, style: "money" }]);
    // 5% purchase from another state: all IGST
    expect(sheets[5].rows[1].slice(2, 5)).toEqual([{ v: 0, style: "money" }, { v: 0, style: "money" }, { v: 5, style: "money" }]);
    expect(sheets[8].rows[1][10]).toEqual({ v: 5, style: "money" });
    expect(sheets[6].rows[1][0]).toBe("C-1");
    expect(sheets[9].rows[1][6]).toBe(5.6);
  });
  it("splitTax", () => {
    expect(splitTax(1525)).toEqual({ cgst: 762, sgst: 763, igst: 0 });
    expect(splitTax(500, 500)).toEqual({ cgst: 0, sgst: 0, igst: 500 });
  });
});

describe("udhaar helpers", () => {
  it("WhatsApp link uses the Indian number and encodes the message", () => {
    expect(whatsappLink("+91 98765-43210", "Baaki ₹350 & thanks")).toBe("https://wa.me/919876543210?text=Baaki%20%E2%82%B9350%20%26%20thanks");
  });
  it("udhaar receipt shows paid now, on udhaar and total due", () => {
    const html = receiptHtml(
      { billNo: 7, billedAt: "2026-12-17T10:00:00Z", customerName: "Ramesh", phone: "9876543210", payment: "credit", lines: [{ name: "Parle-G", label: "250 g", hsn: null, qty: 8, unit: 2500, amount: 20000, mrp: 2500 }], items: 8, subtotal: 20000, discount: 0, roundOff: 0, total: 20000, gst: [], credit: { paidNow: 5000, paidMode: "upi", previous: 50000 } },
      { name: "Vaishnavi Store", legalName: null, address: null, phone: null, gstin: null, fssai: null },
    );
    expect(html).toContain("UDHAAR");
    expect(html).toContain("Paid now (UPI)");
    expect(html).toMatch(/On udhaar<\/td><td class="r b">150\.00/);
    expect(html).toMatch(/Total udhaar now<\/td><td class="r b">650\.00/);
  });
});
