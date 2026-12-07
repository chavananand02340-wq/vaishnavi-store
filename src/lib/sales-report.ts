import { orderLabel } from "@/config/site";
import { istTime } from "@/lib/time";
import type { Cell, Sheet } from "@/lib/xlsx";
import type { OrderRow } from "@/types/order";

/** Sales report sheets (Summary, Orders, Items) for one day's orders. Pure: easy to test. */

const rs = (paise: number): Cell => ({ v: paise / 100, style: "money" });
const total = (paise: number): Cell => ({ v: paise / 100, style: "total" });
const head = (...cols: string[]): Cell[] => cols.map((v) => ({ v, style: "head" as const }));
const bold = (v: string | number): Cell => ({ v, style: "bold" });

const PAYMENT: Record<string, string> = { cod: "Cash on delivery", upi: "UPI", online: "Online" };
const PAY_STATUS: Record<string, string> = { unpaid: "Unpaid", awaiting_verification: "Checking UPI", paid: "Paid" };
const STATUS: Record<string, string> = { new: "New", confirmed: "Packing", out_for_delivery: "On the way", delivered: "Delivered", cancelled: "Cancelled" };

export function buildSalesSheets(orders: OrderRow[], dateLabel: string): Sheet[] {
  const live = orders.filter((o) => o.status !== "cancelled");
  const sum = (list: OrderRow[], f: (o: OrderRow) => number) => list.reduce((n, o) => n + f(o), 0);
  const byPay = (m: string) => live.filter((o) => o.payment_method === m);

  const summary: Sheet = {
    name: "Summary",
    widths: [30, 18],
    rows: [
      head("Today's sales", dateLabel),
      ["Total orders", orders.length],
      ["Cancelled orders", orders.length - live.length],
      ["Orders counted in sales", live.length],
      ["Delivered", live.filter((o) => o.status === "delivered").length],
      ["Still pending (new / packing / on the way)", live.filter((o) => o.status !== "delivered").length],
      [],
      [bold("Sales (without cancelled)"), total(sum(live, (o) => o.total_paise))],
      ["Items value (subtotal)", rs(sum(live, (o) => o.subtotal_paise))],
      ["Delivery fees", rs(sum(live, (o) => o.delivery_fee_paise))],
      ["Discounts given", rs(sum(live, (o) => o.discount_paise ?? 0))],
      [],
      [bold("By payment"), bold("Amount")],
      ...(["cod", "upi", "online"] as const).map((m): Cell[] => [`${PAYMENT[m]} (${byPay(m).length})`, rs(sum(byPay(m), (o) => o.total_paise))]),
      ["Paid so far", rs(sum(live.filter((o) => o.payment_status === "paid"), (o) => o.total_paise))],
      ["Not yet paid", rs(sum(live.filter((o) => o.payment_status !== "paid"), (o) => o.total_paise))],
    ],
  };

  const orderRows: Sheet = {
    name: "Orders",
    widths: [11, 10, 20, 13, 36, 9, 40, 12, 11, 11, 12, 13, 17, 14, 13],
    rows: [
      head("Order", "Time", "Customer", "Mobile", "Address", "PIN", "Items", "Subtotal", "Delivery", "Discount", "Coupon", "Total", "Payment", "Payment status", "Status"),
      ...orders.map((o): Cell[] => [
        orderLabel(o.order_no),
        istTime(o.created_at),
        o.customer_name,
        o.phone,
        [o.address_line, o.landmark].filter(Boolean).join(", "),
        o.pincode,
        (o.order_items ?? [])
          .filter((i) => !i.is_unavailable)
          .map((i) => `${i.product_name}${i.variant_label ? ` (${i.variant_label})` : ""} x${i.qty}`)
          .join(", "),
        rs(o.subtotal_paise),
        rs(o.delivery_fee_paise),
        rs(o.discount_paise ?? 0),
        o.coupon_code ?? "",
        rs(o.total_paise),
        PAYMENT[o.payment_method] ?? o.payment_method,
        PAY_STATUS[o.payment_status] ?? o.payment_status,
        o.status === "cancelled" && o.cancel_reason ? `Cancelled: ${o.cancel_reason}` : (STATUS[o.status] ?? o.status),
      ]),
      [],
      [bold("Total (without cancelled)"), "", "", "", "", "", "", total(sum(live, (o) => o.subtotal_paise)), total(sum(live, (o) => o.delivery_fee_paise)), total(sum(live, (o) => o.discount_paise ?? 0)), "", total(sum(live, (o) => o.total_paise))],
    ],
  };

  // Product-wise: what sold today and how much (cancelled orders and removed items left out).
  const items = new Map<string, { name: string; size: string; qty: number; paise: number }>();
  for (const o of live)
    for (const i of o.order_items ?? []) {
      if (i.is_unavailable) continue;
      const key = `${i.product_name}\u0000${i.variant_label}`;
      const row = items.get(key) ?? { name: i.product_name, size: i.variant_label ?? "", qty: 0, paise: 0 };
      row.qty += i.qty;
      row.paise += i.line_total_paise;
      items.set(key, row);
    }
  const itemList = [...items.values()].sort((a, b) => b.paise - a.paise);
  const itemRows: Sheet = {
    name: "Items sold",
    widths: [34, 16, 8, 14],
    rows: [
      head("Product", "Size", "Qty", "Amount"),
      ...itemList.map((r): Cell[] => [r.name, r.size, r.qty, rs(r.paise)]),
      [],
      [bold("Total"), "", bold(itemList.reduce((n, r) => n + r.qty, 0)), total(itemList.reduce((n, r) => n + r.paise, 0))],
    ],
  };

  return [summary, orderRows, itemRows];
}
