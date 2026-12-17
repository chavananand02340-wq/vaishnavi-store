import { TIME_ZONE } from "@/config/site";
import { publicEnv } from "@/config/env";
import { billLabel, financialYear } from "@/lib/pos";

/**
 * Printed counter bill (thermal printer, 58 mm or 80 mm roll) as a small HTML page.
 * Pure: takes plain data, returns a string. Prices are GST-inclusive; the GST
 * table at the bottom shows the tax part by rate (CGST + SGST, half each).
 */

export type PrintLine = { name: string; label: string | null; hsn: string | null; qty: number; unit: number; amount: number; mrp: number | null };
export type PrintBill = {
  billNo: number | null;
  offlineRef?: string;
  billedAt: string;
  customerName: string | null;
  phone: string | null;
  payment: string;
  lines: PrintLine[];
  items: number;
  subtotal: number;
  discount: number;
  roundOff: number;
  total: number;
  gst: { rate: number; taxable: number; tax: number }[];
  cancelled?: boolean;
  copy?: boolean;
  cashGiven?: number | null;
  /** Udhaar bill: paid at the counter now, and the khata balance before this bill (if known). */
  credit?: { paidNow: number; paidMode: string; previous: number | null };
};
export type PrintShop = { name: string; legalName: string | null; address: string | null; phone: string | null; gstin: string | null; fssai: string | null };
export type PaperWidth = 58 | 80;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const rs = (p: number) => (p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function receiptHtml(b: PrintBill, shop: PrintShop, width: PaperWidth = 80): string {
  const when = new Date(b.billedAt);
  const date = when.toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TIME_ZONE });
  const time = when.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: TIME_ZONE });
  const narrow = width === 58;
  const saved = b.lines.reduce((a, l) => a + (l.mrp && l.mrp > l.unit ? (l.mrp - l.unit) * l.qty : 0), 0) + b.discount;
  const hasTax = !!shop.gstin;

  const rows = b.lines
    .map(
      (l, i) => `<tr><td colspan="4" class="n">${i + 1}. ${esc(l.name)}${l.label && l.label !== "1 pc" ? ` <span class="s">${esc(l.label)}</span>` : ""}${hasTax && l.hsn && !narrow ? ` <span class="s">HSN ${esc(l.hsn)}</span>` : ""}</td></tr>
<tr><td class="r">${l.mrp && l.mrp > l.unit ? `<s>${rs(l.mrp)}</s>` : ""}</td><td class="r">${l.qty}</td><td class="r">${rs(l.unit)}</td><td class="r">${rs(l.amount)}</td></tr>`,
    )
    .join("");

  const gstRows = hasTax
    ? b.gst
        .filter((g) => g.tax > 0 || g.rate > 0)
        .map((g) => `<tr><td>${g.rate}%</td><td class="r">${rs(g.taxable)}</td><td class="r">${rs(Math.floor(g.tax / 2))}</td><td class="r">${rs(g.tax - Math.floor(g.tax / 2))}</td></tr>`)
        .join("")
    : "";

  const change = b.cashGiven != null && b.cashGiven >= b.total ? b.cashGiven - b.total : null;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(billLabel(b.billNo, b.offlineRef))}</title><style>
@page { size: ${width}mm auto; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; padding: 2mm ${narrow ? 1.5 : 3}mm 6mm; width: ${width}mm; font: ${narrow ? 10.5 : 12}px/1.3 "Courier New", ui-monospace, monospace; color: #000; }
h1 { font-size: ${narrow ? 14 : 17}px; margin: 0; text-align: center; }
.c { text-align: center; } .r { text-align: right; white-space: nowrap; } .s { font-size: .85em; }
.b { font-weight: 700; } hr { border: 0; border-top: 1px dashed #000; margin: 4px 0; }
table { width: 100%; border-collapse: collapse; } td, th { padding: 1px 0; vertical-align: top; }
th { font-weight: 700; text-align: right; border-bottom: 1px dashed #000; } th:first-child { text-align: left; }
td.n { padding-top: 3px; } .big { font-size: ${narrow ? 15 : 18}px; font-weight: 700; }
.tag { border: 1px solid #000; padding: 1px 4px; display: inline-block; margin-top: 2px; font-weight: 700; }
</style></head><body>
<h1>${esc(shop.name)}</h1>
${shop.legalName && shop.legalName !== shop.name ? `<div class="c s">${esc(shop.legalName)}</div>` : ""}
${shop.address ? `<div class="c s">${esc(shop.address)}</div>` : ""}
${shop.phone ? `<div class="c s">Ph: ${esc(shop.phone)}</div>` : ""}
${shop.gstin ? `<div class="c s">GSTIN: ${esc(shop.gstin)}</div>` : ""}
${shop.fssai ? `<div class="c s">FSSAI: ${esc(shop.fssai)}</div>` : ""}
<div class="c"><span class="tag">${hasTax ? "TAX INVOICE" : "BILL"}${b.copy ? " (COPY)" : ""}${b.cancelled ? " - CANCELLED" : ""}</span></div>
<hr>
<table><tr><td>Bill: <b>${esc(billLabel(b.billNo, b.offlineRef))}</b>${b.billNo != null ? ` <span class="s">FY ${financialYear(when)}</span>` : ""}</td><td class="r">${date}</td></tr>
<tr><td>${esc(b.payment === "credit" ? "UDHAAR" : b.payment.toUpperCase())}</td><td class="r">${time}</td></tr>
${b.customerName || b.phone ? `<tr><td colspan="2">${esc([b.customerName, b.phone].filter(Boolean).join(" · "))}</td></tr>` : ""}</table>
${b.billNo == null ? `<div class="c s">Saved offline. Final bill no. after sync.</div>` : ""}
<hr>
<table><tr><th>MRP</th><th>Qty</th><th>Rate</th><th>Amt</th></tr>${rows}</table>
<hr>
<table>
<tr><td>Items: ${b.items}</td><td class="r">${rs(b.subtotal)}</td></tr>
${b.discount ? `<tr><td>Discount</td><td class="r">-${rs(b.discount)}</td></tr>` : ""}
${b.roundOff ? `<tr><td>Round off</td><td class="r">${b.roundOff > 0 ? "+" : "-"}${rs(Math.abs(b.roundOff))}</td></tr>` : ""}
<tr><td class="big">TOTAL</td><td class="r big">₹${rs(b.total)}</td></tr>
${b.credit ? `<tr><td>Paid now (${esc(b.credit.paidMode.toUpperCase())})</td><td class="r">${rs(b.credit.paidNow)}</td></tr>
<tr><td class="b">On udhaar</td><td class="r b">${rs(b.total - b.credit.paidNow)}</td></tr>
${b.credit.previous != null ? `<tr><td>Old balance</td><td class="r">${rs(b.credit.previous)}</td></tr><tr><td class="b">Total udhaar now</td><td class="r b">${rs(b.credit.previous + b.total - b.credit.paidNow)}</td></tr>` : ""}` : ""}
${b.cashGiven != null && change != null ? `<tr><td>Cash given</td><td class="r">${rs(b.cashGiven)}</td></tr><tr><td>Change</td><td class="r b">${rs(change)}</td></tr>` : ""}
</table>
${gstRows ? `<hr><table><tr><th>GST</th><th>Taxable</th><th>CGST</th><th>SGST</th></tr>${gstRows}</table><div class="s">Prices include GST.</div>` : ""}
${saved > 0 ? `<hr><div class="c b">You saved ₹${rs(saved)}</div>` : ""}
<hr><div class="c">Thank you! Visit again.</div>
${publicEnv.siteUrl ? `<div class="c s">Order online: ${esc(publicEnv.siteUrl.replace(/^https?:\/\//, ""))}</div>` : ""}
</body></html>`;
}
