"use client";

import { supabase } from "@/services/supabase/browser";
import { unwrap } from "@/lib/errors";
import { TIME_ZONE } from "@/config/site";
import { istDateKey, istDayStartISO } from "@/lib/time";
import { buildSalesSheets } from "@/lib/sales-report";
import { buildXlsx, downloadXlsx } from "@/lib/xlsx";
import type { OrderRow } from "@/types/order";

/** Shop panel: one-tap Excel download of today's sales. */

const ORDER_SELECT = "*, order_items(id, product_name, variant_label, qty, unit_price_paise, line_total_paise, is_unavailable)";

/** All orders placed today (India time), oldest first. Pages through so busy days aren't cut off. */
async function getTodayOrders(): Promise<OrderRow[]> {
  const since = istDayStartISO(0);
  const out: OrderRow[] = [];
  const PAGE = 500;
  for (let from = 0; ; from += PAGE) {
    const res = await supabase()
      .from("orders")
      .select(ORDER_SELECT)
      .gte("created_at", since)
      .order("created_at")
      .range(from, from + PAGE - 1);
    const rows = (unwrap(res, "Couldn't load today's orders.") ?? []) as unknown as OrderRow[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/** Builds the Excel file and starts the download. Returns how many orders went in. */
export async function exportTodaySales(): Promise<number> {
  const orders = await getTodayOrders();
  const day = istDateKey(new Date()); // 2026-12-07
  const label = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: TIME_ZONE });
  downloadXlsx(buildXlsx(buildSalesSheets(orders, label)), `Vaishnavi-Store-Sales-${day}.xlsx`);
  return orders.length;
}
