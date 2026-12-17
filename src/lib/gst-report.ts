import type { Cell, Sheet } from "@/lib/xlsx";
import { TIME_ZONE } from "@/config/site";
import type { GstRegisters, GstReport, HsnRow, ProfitReport, RateRow } from "@/types/reports";

/**
 * Owner reports → Excel sheets for the CA (GSTR-1 / GSTR-3B work).
 * Pure: takes the report data, returns sheets for buildXlsx(). Money in rupees.
 * Tax split: IGST where the row says so (inter-state purchases), the rest half CGST, half SGST.
 */

const rs = (p: number | null | undefined) => (p == null ? null : Math.round(Number(p)) / 100);
const money = (p: number | null | undefined): Cell => ({ v: rs(p), style: "money" });
const total = (p: number | null | undefined): Cell => ({ v: rs(p), style: "total" });
const head = (...h: string[]): Cell[] => h.map((v) => ({ v, style: "head" as const }));
const n = (x: unknown) => Number(x ?? 0);

/** Splits a tax amount: { cgst, sgst, igst } (CGST gets the odd paisa rounded down). */
export function splitTax(tax: number, igst = 0) {
  const local = n(tax) - n(igst);
  const cgst = Math.floor(local / 2);
  return { cgst, sgst: local - cgst, igst: n(igst) };
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TIME_ZONE }) : "");

const RATE_HEAD = head("GST", "Taxable", "CGST", "SGST", "IGST", "Total tax", "Value");
function rateRows(rows: RateRow[]): Cell[][] {
  const out: Cell[][] = rows.map((r) => {
    const t = splitTax(n(r.tax_paise), n(r.igst_paise));
    return [`${n(r.rate)}%`, money(r.taxable_paise), money(t.cgst), money(t.sgst), money(t.igst), money(r.tax_paise), money(n(r.taxable_paise) + n(r.tax_paise))];
  });
  const sum = rows.reduce(
    (a, r) => {
      const t = splitTax(n(r.tax_paise), n(r.igst_paise));
      return { taxable: a.taxable + n(r.taxable_paise), cgst: a.cgst + t.cgst, sgst: a.sgst + t.sgst, igst: a.igst + t.igst, tax: a.tax + n(r.tax_paise) };
    },
    { taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 },
  );
  out.push([{ v: "Total", style: "bold" }, total(sum.taxable), total(sum.cgst), total(sum.sgst), total(sum.igst), total(sum.tax), total(sum.taxable + sum.tax)]);
  return out;
}

const HSN_HEAD = head("HSN", "GST", "Qty", "Taxable", "CGST", "SGST", "Total tax");
const hsnRows = (rows: HsnRow[]): Cell[][] =>
  rows.map((h) => {
    const t = splitTax(n(h.tax_paise));
    return [h.hsn || "(none)", `${n(h.rate)}%`, n(h.qty), money(h.taxable_paise), money(t.cgst), money(t.sgst), money(h.tax_paise)];
  });

export function buildReportSheets(g: GstReport, p: ProfitReport | null, shopName: string, reg?: GstRegisters | null): Sheet[] {
  const period = `${g.from} to ${g.to}`;
  const c = g.counter;
  const outTax = g.sales_by_rate.reduce((a, r) => a + n(r.tax_paise), 0);
  const onlineTax = g.online_by_rate.reduce((a, r) => a + n(r.tax_paise), 0);
  const estimated = g.online_by_rate.reduce((a, r) => a + n(r.estimated_lines), 0);
  const inTax = n(g.purchases.tax_paise);

  const summary: Sheet = {
    name: "Summary",
    widths: [48, 18],
    rows: [
      head(`${shopName}: ${period}`, ""),
      [{ v: "SALES (output GST)", style: "bold" }, ""],
      ["Counter bills", c.bills],
      ["Counter sales (with GST)", money(c.total_paise)],
      ["  Cash", money(c.cash_paise)],
      ["  UPI", money(c.upi_paise)],
      ["  Card", money(c.card_paise)],
      ["  Udhaar (credit bills)", money(c.credit_paise ?? 0)],
      ["  Discount given", money(c.discount_paise)],
      ["  Round off", money(c.round_off_paise)],
      ["Cancelled bills (not counted)", c.cancelled],
      ["Counter GST (from each bill line)", money(outTax)],
      ["Website orders delivered", g.online.orders],
      ["Website items value (with GST)", money(g.online.items_paise)],
      ["  Coupon discounts (shared over lines before GST)", money(g.online.discount_paise)],
      ["  Delivery charges (NOT in GST above: ask CA)", money(g.online.delivery_paise)],
      ["Website GST (GST % saved on each order line)", money(onlineTax)],
      ...(estimated ? [[`  ${estimated} older order lines use the item GST % at upgrade time`, ""] as Cell[]] : []),
      [{ v: "PURCHASES (input GST)", style: "bold" }, ""],
      ["Supplier bills", g.purchases.docs],
      ["Purchases without GST", money(g.purchases.taxable_paise)],
      ["GST paid on purchases", money(inTax)],
      ["  of which IGST (other-state suppliers)", money(g.purchases.igst_paise)],
      [{ v: "Approx. GST payable (output − input)", style: "bold" }, total(outTax + onlineTax - inTax)],
      ["Sales are within the state (CGST + SGST). Check every figure with your CA before filing.", ""],
    ],
  };
  const widths = [10, 16, 14, 14, 14, 14, 16];
  const sheets: Sheet[] = [
    summary,
    { name: "Counter GST by rate", widths, rows: [RATE_HEAD, ...rateRows(g.sales_by_rate)] },
    { name: "Website GST by rate", widths, rows: [RATE_HEAD, ...rateRows(g.online_by_rate)] },
    { name: "HSN counter", widths: [12, 8, 10, 16, 14, 14, 14], rows: [HSN_HEAD, ...hsnRows(g.hsn)] },
    { name: "HSN website", widths: [12, 8, 10, 16, 14, 14, 14], rows: [HSN_HEAD, ...hsnRows(g.online_hsn)] },
    { name: "Purchase GST by rate", widths, rows: [RATE_HEAD, ...rateRows(g.purchases_by_rate)] },
  ];

  if (reg) {
    sheets.push(
      {
        name: "Counter bill register",
        widths: [10, 12, 22, 13, 8, 11, 14, 14, 14, 12, 14],
        rows: [
          head("Bill", "Date", "Customer", "Mobile", "Pay", "Status", "Taxable", "CGST", "SGST", "Discount", "Total"),
          ...reg.bills.map((b): Cell[] => {
            const t = splitTax(n(b.tax_paise));
            return [`C-${b.no}`, day(b.at), b.customer ?? "", b.phone ?? "", b.payment.toUpperCase(), b.status, money(b.taxable_paise), money(t.cgst), money(t.sgst), money(b.discount_paise), money(b.total_paise)];
          }),
        ],
      },
      {
        name: "Website order register",
        widths: [10, 12, 22, 13, 8, 12, 12, 14],
        rows: [
          head("Order", "Delivered", "Customer", "Mobile", "Pay", "Coupon", "Delivery", "Total"),
          ...reg.orders.map((o): Cell[] => [`VS-${o.no}`, day(o.at), o.customer, o.phone, o.payment.toUpperCase(), money(o.discount_paise), money(o.delivery_paise), money(o.total_paise)]),
        ],
      },
      {
        name: "Purchase register",
        widths: [8, 12, 24, 18, 12, 12, 11, 14, 12, 12, 12, 14],
        rows: [
          head("No", "Entered", "Supplier", "GSTIN", "Bill no", "Bill date", "Status", "Taxable", "CGST", "SGST", "IGST", "Total"),
          ...reg.purchases.map((d): Cell[] => {
            const t = splitTax(n(d.tax_paise), d.igst ? n(d.tax_paise) : 0);
            return [d.no, day(d.at), d.supplier ?? "", d.gstin ?? "", d.bill_no ?? "", d.bill_date ? day(d.bill_date) : "", d.status, money(d.taxable_paise), money(t.cgst), money(t.sgst), money(t.igst), money(d.total_paise)];
          }),
        ],
      },
    );
  }

  if (p) {
    sheets.push({
      name: "Item profit",
      widths: [40, 10, 8, 16, 16, 16, 10],
      rows: [
        head("Item", "Size", "Qty", "Sales (no GST)", "Cost", "Profit", "Margin %"),
        ...p.rows.map((r): Cell[] => {
          const profit = r.cost_paise != null && r.costed_sales_paise != null ? n(r.costed_sales_paise) - n(r.cost_paise) : null;
          const margin = profit != null && n(r.costed_sales_paise) > 0 ? Math.round((1000 * profit) / n(r.costed_sales_paise)) / 10 : null;
          return [r.name, r.label ?? "", n(r.qty), money(r.sales_paise), r.cost_paise == null ? "no rate" : money(r.cost_paise), profit == null ? "" : money(profit), margin ?? ""];
        }),
      ],
    });
  }
  return sheets;
}
