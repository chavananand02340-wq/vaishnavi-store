"use client";

import { supabase } from "@/services/supabase/browser";
import { AppError, unwrap } from "@/lib/errors";
import type { StockKind, StockLine } from "@/lib/pos";

/** Owner: purchases, challans and GST / profit reports. Every function throws AppError. */

export type StockDocItem = {
  id: number;
  variant_id: string | null;
  product_name: string;
  variant_label: string | null;
  hsn_code: string | null;
  gst_rate: number;
  qty: number;
  rate_paise: number;
  taxable_paise: number;
  tax_paise: number;
};
export type StockDoc = {
  id: string;
  doc_no: number;
  kind: StockKind;
  party_name: string | null;
  ref_no: string | null;
  ref_date: string | null;
  doc_date: string;
  item_count: number;
  taxable_paise: number;
  tax_paise: number;
  total_paise: number;
  notes: string | null;
  party_gstin?: string | null;
  igst?: boolean;
  status: "done" | "cancelled";
  cancel_reason: string | null;
  items: StockDocItem[];
};
export type Party = { id: string; name: string; gstin: string | null };

export type DocDraft = {
  key: string;
  kind: StockKind;
  lines: StockLine[];
  party: string;
  gstin: string;
  refNo: string;
  refDate: string; // YYYY-MM-DD or ""
  notes: string;
};

export async function saveStockDoc(d: DocDraft): Promise<StockDoc> {
  const res = await supabase().rpc("pos_save_stock_doc", {
    p_key: d.key,
    p_kind: d.kind,
    p_items: d.lines.map((l) => ({
      variant_id: l.variantId,
      qty: l.qty,
      rate_paise: l.rate,
      gst_rate: l.gst,
      mrp_paise: d.kind === "challan_out" ? null : l.mrp,
      sale_price_paise: d.kind === "challan_out" ? null : l.sale,
    })),
    p_party_name: d.party.trim() || null,
    p_party_gstin: d.gstin.trim() || null,
    p_ref_no: d.refNo.trim() || null,
    p_ref_date: d.refDate || null,
    p_notes: d.notes.trim() || null,
  });
  const r = unwrap(res, "Couldn't save. Check your internet and try again (it won't be saved twice).") as { ok: boolean; message?: string; doc?: StockDoc };
  if (!r.ok || !r.doc) throw new AppError("invalid", r.message ?? "Couldn't save.");
  return r.doc;
}

export async function cancelStockDoc(id: string, reason: string): Promise<void> {
  const r = unwrap(await supabase().rpc("pos_cancel_stock_doc", { p_id: id, p_reason: reason }), "Couldn't cancel.") as { ok: boolean; message?: string };
  if (!r.ok) throw new AppError("invalid", r.message ?? "Couldn't cancel.");
}

export async function listStockDocs(from: string, to: string, kind?: StockKind): Promise<StockDoc[]> {
  const rows = (unwrap(await supabase().rpc("pos_list_stock_docs", { p_from: from, p_to: to, p_kind: kind ?? null }), "Couldn't load entries.") ?? []) as StockDoc[];
  for (const d of rows) (d.items ?? []).sort((a, b) => a.id - b.id);
  return rows;
}

export async function listParties(): Promise<Party[]> {
  return (unwrap(await supabase().rpc("pos_list_parties"), "Couldn't load suppliers.") ?? []) as Party[];
}

// ---------- Reports ----------

import type { GstRegisters, GstReport, ProfitReport } from "@/types/reports";
export type { GstRegisters, GstReport, HsnRow, ProfitReport, ProfitRow, RateRow } from "@/types/reports";

export async function gstReport(from: string, to: string): Promise<GstReport> {
  return unwrap(await supabase().rpc("pos_gst_report", { p_from: from, p_to: to }), "Couldn't load the GST report.") as GstReport;
}

export async function itemProfit(from: string, to: string, limit = 500): Promise<ProfitReport> {
  return unwrap(await supabase().rpc("pos_item_profit", { p_from: from, p_to: to, p_limit: limit }), "Couldn't load item profit.") as ProfitReport;
}

/** Bill-by-bill lists for the Excel (counter bills, delivered website orders, purchases). */
export async function gstRegisters(from: string, to: string): Promise<GstRegisters> {
  return unwrap(await supabase().rpc("pos_gst_registers", { p_from: from, p_to: to }), "Couldn't load the bill registers.") as GstRegisters;
}
