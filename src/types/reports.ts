/** Shapes returned by the owner reports (pos_gst_report, pos_gst_registers, pos_item_profit). Money in paise. */

/** One GST rate. `igst_paise` is the part of `tax_paise` charged as IGST (inter-state purchases); the rest is CGST + SGST. */
export type RateRow = { rate: number; taxable_paise: number; tax_paise: number; igst_paise?: number; estimated_lines?: number };
export type HsnRow = { hsn: string; rate: number; qty: number; taxable_paise: number; tax_paise: number };

export type GstReport = {
  from: string;
  to: string;
  counter: { bills: number; cancelled: number; total_paise: number; discount_paise: number; round_off_paise: number; cash_paise: number; upi_paise: number; card_paise: number; credit_paise?: number };
  sales_by_rate: RateRow[];
  hsn: HsnRow[];
  /** Delivered website orders in the period (by delivery date). */
  online: { orders: number; items_paise: number; discount_paise: number; delivery_paise: number; total_paise: number };
  online_by_rate: RateRow[];
  online_hsn: HsnRow[];
  purchases: { docs: number; taxable_paise: number; tax_paise: number; igst_paise: number; total_paise: number };
  purchases_by_rate: RateRow[];
};

export type GstRegisters = {
  bills: { no: number; at: string; customer: string | null; phone: string | null; payment: string; status: string; taxable_paise: number; tax_paise: number; discount_paise: number; round_off_paise: number; total_paise: number }[];
  orders: { no: number; at: string; customer: string; phone: string; payment: string; discount_paise: number; delivery_paise: number; total_paise: number }[];
  purchases: { no: number; at: string; supplier: string | null; gstin: string | null; bill_no: string | null; bill_date: string | null; igst: boolean; status: string; taxable_paise: number; tax_paise: number; total_paise: number }[];
};

export type ProfitRow = { variant_id: string | null; name: string; label: string | null; qty: number; sales_paise: number; cost_paise: number | null; costed_sales_paise: number | null; missing_cost: boolean };
export type ProfitReport = { rows: ProfitRow[]; totals: { sales_paise: number; cost_paise: number; costed_sales_paise: number } };
