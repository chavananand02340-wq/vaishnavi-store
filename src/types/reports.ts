/** Shapes returned by the owner reports (pos_gst_report, pos_item_profit). Money in paise. */

export type RateRow = { rate: number; taxable_paise: number; tax_paise: number };
export type GstReport = {
  from: string;
  to: string;
  counter: { bills: number; cancelled: number; total_paise: number; discount_paise: number; round_off_paise: number; cash_paise: number; upi_paise: number; card_paise: number };
  sales_by_rate: RateRow[];
  hsn: { hsn: string; rate: number; qty: number; taxable_paise: number; tax_paise: number }[];
  online: { orders: number; items_paise: number; taxable_paise: number; by_rate: RateRow[] };
  purchases: { docs: number; taxable_paise: number; tax_paise: number; total_paise: number };
  purchases_by_rate: RateRow[];
};
export type ProfitRow = { variant_id: string | null; name: string; label: string | null; qty: number; sales_paise: number; cost_paise: number | null; costed_sales_paise: number | null; missing_cost: boolean };
export type ProfitReport = { rows: ProfitRow[]; totals: { sales_paise: number; cost_paise: number; costed_sales_paise: number } };
