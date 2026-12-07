import { describe, expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { buildSalesSheets } from "./sales-report";
import { buildXlsx, colName } from "./xlsx";
import type { OrderRow } from "@/types/order";

const order = (p: Partial<OrderRow>): OrderRow =>
  ({
    id: "x", order_no: 1001, public_token: "t", status: "delivered", customer_name: "Asha & Co", phone: "9876543210",
    address_line: "Main road", landmark: null, pincode: "411001", instructions: null, subtotal_paise: 10000, delivery_fee_paise: 2000,
    discount_paise: 0, coupon_code: null, customer_email: null, total_paise: 12000, payment_method: "cod", payment_status: "paid",
    upi_utr: null, eta_minutes: 30, cancel_reason: null, created_at: "2026-12-07T05:00:00Z", confirmed_at: null,
    order_items: [{ id: 1, product_name: "Rice", variant_label: "1 kg", qty: 2, unit_price_paise: 5000, line_total_paise: 10000, is_unavailable: false }],
    ...p,
  }) as OrderRow;

describe("sales export", () => {
  const orders = [order({}), order({ order_no: 1002, status: "cancelled", total_paise: 50000, cancel_reason: "No stock" }), order({ order_no: 1003, payment_method: "upi", total_paise: 7000, status: "new" })];
  const [summary, list, items] = buildSalesSheets(orders, "7 Dec 2026");

  it("leaves cancelled orders out of sales", () => {
    const row = summary.rows.find((r) => typeof r[0] === "object" && r[0] && "v" in r[0] && r[0].v === "Sales (without cancelled)");
    expect(row?.[1]).toEqual({ v: 190, style: "total" });
  });

  it("lists every order, cancelled too", () => {
    expect(list.rows.filter((r) => typeof r[0] === "string" && r[0].startsWith("VS-"))).toHaveLength(3);
  });

  it("adds up items sold", () => {
    expect(items.rows[1]).toEqual(["Rice", "1 kg", 4, { v: 200, style: "money" }]);
  });

  it("writes a valid xlsx zip with escaped text", () => {
    const files = unzipSync(buildXlsx([summary, list, items]));
    expect(Object.keys(files)).toContain("xl/worksheets/sheet3.xml");
    expect(strFromU8(files["xl/worksheets/sheet2.xml"])).toContain("Asha &amp; Co");
  });

  it("names columns", () => {
    expect([colName(0), colName(25), colName(26)]).toEqual(["A", "Z", "AA"]);
  });
});
