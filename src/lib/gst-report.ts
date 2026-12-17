import type { Cell, Sheet } from "@/lib/xlsx";
import type { GstReport, ProfitReport, RateRow } from "@/types/reports";

/**
 * Owner reports → Excel sheets (for the CA / GSTR-1 / GSTR-3B work).
 * Pure: takes the report data, returns sheets for buildXlsx(). Money in rupees.
 */

const rs = (p: number | null | undefined) => (p == null ? null : Math.round(Number(p)) / 100);
const money = (p: number | null | undefined): Cell => ({ v: rs(p), style: "money" });
const total = (p: number | null | undefined): Cell => ({ v: rs(p), style: "total" });
const head = (...h: string[]): Cell[] => h.map((v) => ({ v, style: "head" as const }));
const half = (tax: number) => Math.floor(tax / 2);

function rateRows(rows: RateRow[]): Cell[][] {
  const out: Cell[][] = rows.map((r) => [`${Number(r.rate)}%`, money(r.taxable_paise), money(half(r.tax_paise)), money(r.tax_paise - half(r.tax_paise)), money(r.tax_paise), money(Number(r.taxable_paise) + Number(r.tax_paise))]);
  const t = rows.reduce((a, r) => ({ taxable: a.taxable + Number(r.taxable_paise), tax: a.tax + Number(r.tax_paise) }), { taxable: 0, tax: 0 });
  out.push([{ v: "Total", style: "bold" }, total(t.taxable), total(rows.reduce((a, r) => a + half(Number(r.tax_paise)), 0)), total(t.tax - rows.reduce((a, r) => a + half(Number(r.tax_paise)), 0)), total(t.tax), total(t.taxable + t.tax)]);
  return out;
}

export function buildReportSheets(g: GstReport, p: ProfitReport | null, shopName: string): Sheet[] {
  const period = `${g.from} to ${g.to}`;
  const c = g.counter;
  const outTax = g.sales_by_rate.reduce((a, r) => a + Number(r.tax_paise), 0);
  const onlineTax = g.online.by_rate.reduce((a, r) => a + Number(r.tax_paise), 0);
  const inTax = Number(g.purchases.tax_paise);

  const summary: Sheet = {
    name: "Summary",
    widths: [42, 18],
    rows: [
      head(`${shopName}: ${period}`, ""),
      ["Counter bills", c.bills],
      ["Counter sales (with GST)", money(c.total_paise)],
      ["  Cash", money(c.cash_paise)],
      ["  UPI", money(c.upi_paise)],
      ["  Card", money(c.card_paise)],
      ["  Discount given", money(c.discount_paise)],
      ["Cancelled bills (not counted)", c.cancelled],
      ["Counter GST collected (output)", money(outTax)],
      ["Website orders", g.online.orders],
      ["Website items value (with GST)", money(g.online.items_paise)],
      ["Website GST (estimate, current GST %)", money(onlineTax)],
      ["Purchases (supplier bills)", g.purchases.docs],
      ["Purchases value without GST", money(g.purchases.taxable_paise)],
      ["GST paid on purchases (input)", money(inTax)],
      [{ v: "Approx. GST payable (output − input)", style: "bold" }, total(outTax + onlineTax - inTax)],
      ["Check every figure with your CA before filing.", ""],
    ],
  };
  const sales: Sheet = { name: "Counter GST by rate", widths: [10, 16, 14, 14, 14, 16], rows: [head("GST", "Taxable", "CGST", "SGST", "Total tax", "Value"), ...rateRows(g.sales_by_rate)] };
  const hsn: Sheet = {
    name: "HSN summary",
    widths: [12, 8, 10, 16, 14, 14, 14],
    rows: [
      head("HSN", "GST", "Qty", "Taxable", "CGST", "SGST", "Total tax"),
      ...g.hsn.map((h): Cell[] => [h.hsn || "(none)", `${Number(h.rate)}%`, Number(h.qty), money(h.taxable_paise), money(half(h.tax_paise)), money(h.tax_paise - half(h.tax_paise)), money(h.tax_paise)]),
    ],
  };
  const online: Sheet = { name: "Website GST estimate", widths: [10, 16, 14, 14, 14, 16], rows: [head("GST", "Taxable", "CGST", "SGST", "Total tax", "Value"), ...rateRows(g.online.by_rate)] };
  const purchases: Sheet = { name: "Purchase GST by rate", widths: [10, 16, 14, 14, 14, 16], rows: [head("GST", "Taxable", "CGST", "SGST", "Total tax", "Value"), ...rateRows(g.purchases_by_rate)] };
  const sheets = [summary, sales, hsn, online, purchases];

  if (p) {
    sheets.push({
      name: "Item profit",
      widths: [40, 10, 8, 16, 16, 16, 10],
      rows: [
        head("Item", "Size", "Qty", "Sales (no GST)", "Cost", "Profit", "Margin %"),
        ...p.rows.map((r): Cell[] => {
          const profit = r.cost_paise != null && r.costed_sales_paise != null ? Number(r.costed_sales_paise) - Number(r.cost_paise) : null;
          const margin = profit != null && Number(r.costed_sales_paise) > 0 ? Math.round((1000 * profit) / Number(r.costed_sales_paise)) / 10 : null;
          return [r.name, r.label ?? "", Number(r.qty), money(r.sales_paise), r.cost_paise == null ? "no rate" : money(r.cost_paise), profit == null ? "" : money(profit), margin ?? ""];
        }),
      ],
    });
  }
  return sheets;
}
