"use client";

import { useState } from "react";
import { Card, CardTitle, ErrorBox, PageTitle, Spinner } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { buildReportSheets } from "@/lib/gst-report";
import { formatPaise } from "@/lib/money";
import { periodPreset } from "@/lib/pos";
import { buildXlsx, downloadXlsx } from "@/lib/xlsx";
import { cachedShopInfo } from "@/services/pos";
import { gstReport, itemProfit, type RateRow } from "@/services/stock";

const PRESETS = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "month", label: "This month" },
  { id: "last_month", label: "Last month" },
  { id: "fy", label: "This FY" },
] as const;

const half = (t: number) => Math.floor(t / 2);

function RateTable({ rows, empty }: { rows: RateRow[]; empty: string }) {
  if (!rows.length) return <p className="py-2 text-[14px] text-muted">{empty}</p>;
  const t = rows.reduce((a, r) => ({ taxable: a.taxable + Number(r.taxable_paise), tax: a.tax + Number(r.tax_paise) }), { taxable: 0, tax: 0 });
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[14px]">
        <thead className="text-left text-[12.5px] uppercase text-muted">
          <tr>
            <th className="py-1.5">GST</th>
            <th className="py-1.5 text-right">Taxable</th>
            <th className="py-1.5 text-right">CGST</th>
            <th className="py-1.5 text-right">SGST</th>
            <th className="py-1.5 text-right">Total tax</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.rate} className="border-t border-line">
              <td className="py-1.5 font-semibold">{Number(r.rate)}%</td>
              <td className="py-1.5 text-right">{formatPaise(Number(r.taxable_paise))}</td>
              <td className="py-1.5 text-right">{formatPaise(half(Number(r.tax_paise)))}</td>
              <td className="py-1.5 text-right">{formatPaise(Number(r.tax_paise) - half(Number(r.tax_paise)))}</td>
              <td className="py-1.5 text-right font-semibold">{formatPaise(Number(r.tax_paise))}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-line font-extrabold">
            <td className="py-1.5">Total</td>
            <td className="py-1.5 text-right">{formatPaise(t.taxable)}</td>
            <td colSpan={2} />
            <td className="py-1.5 text-right">{formatPaise(t.tax)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Card>
      <p className="text-[13px] font-semibold text-muted">{label}</p>
      <p className="font-display text-[22px] font-extrabold leading-tight">{value}</p>
      {note && <p className="text-[12.5px] text-muted">{note}</p>}
    </Card>
  );
}

/** Owner: sales, GST (output and input), HSN summary and item-wise profit, with Excel download. */
export default function ReportsPage() {
  const [period, setPeriod] = useState(() => periodPreset("month"));
  const [preset, setPreset] = useState<string>("month");
  const { data, error, loading, reload } = useAsync(async () => {
    const [g, p] = await Promise.all([gstReport(period.from, period.to), itemProfit(period.from, period.to, 500)]);
    return { g, p };
  }, [period.from, period.to]);
  const { run, busy } = useAction();

  function download() {
    if (!data) return;
    void run(
      "xlsx",
      async () => {
        const shop = cachedShopInfo()?.store_name ?? "Vaishnavi Store";
        downloadXlsx(buildXlsx(buildReportSheets(data.g, data.p, shop)), `Vaishnavi-Store-Report-${period.from}-to-${period.to}.xlsx`);
      },
      { success: "Excel downloaded" },
    );
  }

  const g = data?.g;
  const outTax = g ? g.sales_by_rate.reduce((a, r) => a + Number(r.tax_paise), 0) : 0;
  const onlineTax = g ? g.online.by_rate.reduce((a, r) => a + Number(r.tax_paise), 0) : 0;
  const inTax = g ? Number(g.purchases.tax_paise) : 0;
  const pt = data?.p.totals;
  const profit = pt ? Number(pt.costed_sales_paise) - Number(pt.cost_paise) : 0;

  return (
    <div className="space-y-4">
      <PageTitle
        title="Reports"
        hue="orders"
        icon="doc"
        action={
          <button type="button" className="btn-brand min-h-10 px-3" disabled={!data || busy != null} onClick={download}>
            <Icon name="download" /> Excel
          </button>
        }
      />

      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => (setPreset(p.id), setPeriod(periodPreset(p.id)))}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-[14px] font-bold ring-1 ${preset === p.id ? "bg-indigo-600 text-white ring-indigo-700" : "bg-white ring-line"}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label>
          <span className="label">From</span>
          <input type="date" className="field py-2" value={period.from} max={period.to} onChange={(e) => e.target.value && (setPreset(""), setPeriod({ ...period, from: e.target.value }))} />
        </label>
        <label>
          <span className="label">To</span>
          <input type="date" className="field py-2" value={period.to} min={period.from} onChange={(e) => e.target.value && (setPreset(""), setPeriod({ ...period, to: e.target.value }))} />
        </label>
      </div>

      {loading && !data ? (
        <Spinner />
      ) : error || !data || !g ? (
        <ErrorBox text={error ?? "Couldn't load."} retry={reload} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Counter sales" value={formatPaise(g.counter.total_paise)} note={`${g.counter.bills} bills${g.counter.cancelled ? ` · ${g.counter.cancelled} cancelled` : ""}`} />
            <Stat label="Cash · UPI · Card" value={formatPaise(g.counter.cash_paise)} note={`UPI ${formatPaise(g.counter.upi_paise)} · Card ${formatPaise(g.counter.card_paise)}`} />
            <Stat label="Website orders" value={formatPaise(g.online.items_paise)} note={`${g.online.orders} orders (items only)`} />
            <Stat label="Purchases" value={formatPaise(g.purchases.total_paise)} note={`${g.purchases.docs} supplier bills`} />
          </div>

          <Card>
            <CardTitle hint="Output GST on sales minus input GST paid on purchases. An estimate to plan with; your CA files the return.">GST this period</CardTitle>
            <div className="grid grid-cols-2 gap-2 text-[15px] md:grid-cols-4">
              <p>
                <span className="block text-[13px] text-muted">Counter GST</span>
                <b>{formatPaise(outTax)}</b>
              </p>
              <p>
                <span className="block text-[13px] text-muted">Website GST (est.)</span>
                <b>{formatPaise(onlineTax)}</b>
              </p>
              <p>
                <span className="block text-[13px] text-muted">Input GST (purchases)</span>
                <b>− {formatPaise(inTax)}</b>
              </p>
              <p>
                <span className="block text-[13px] text-muted">Approx. payable</span>
                <b className="text-[18px] text-indigo-800">{formatPaise(Math.max(outTax + onlineTax - inTax, 0))}</b>
              </p>
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardTitle hint="From counter bills (GST worked out on each line).">Counter sales by GST rate</CardTitle>
              <RateTable rows={g.sales_by_rate} empty="No counter bills in this period." />
            </Card>
            <Card>
              <CardTitle hint="GST paid to suppliers (from Purchase entries).">Purchases by GST rate</CardTitle>
              <RateTable rows={g.purchases_by_rate} empty="No purchases entered in this period." />
            </Card>
          </div>

          <Card>
            <CardTitle hint="For the HSN table of GSTR-1. Items without HSN show as (none): add HSN in the item import.">HSN summary (counter)</CardTitle>
            {g.hsn.length ? (
              <div className="max-h-96 overflow-auto">
                <table className="w-full text-[14px]">
                  <thead className="sticky top-0 bg-white text-left text-[12.5px] uppercase text-muted">
                    <tr>
                      <th className="py-1.5">HSN</th>
                      <th className="py-1.5">GST</th>
                      <th className="py-1.5 text-right">Qty</th>
                      <th className="py-1.5 text-right">Taxable</th>
                      <th className="py-1.5 text-right">Tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.hsn.map((h) => (
                      <tr key={`${h.hsn}-${h.rate}`} className="border-t border-line">
                        <td className="py-1.5 font-semibold">{h.hsn || "(none)"}</td>
                        <td className="py-1.5">{Number(h.rate)}%</td>
                        <td className="py-1.5 text-right">{Number(h.qty)}</td>
                        <td className="py-1.5 text-right">{formatPaise(Number(h.taxable_paise))}</td>
                        <td className="py-1.5 text-right">{formatPaise(Number(h.tax_paise))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[14px] text-muted">No counter bills in this period.</p>
            )}
          </Card>

          <Card>
            <CardTitle hint="Counter sales without GST vs purchase rate when sold. Items with no purchase rate yet are not counted in profit.">Item-wise profit (counter)</CardTitle>
            {pt && (
              <div className="mb-3 grid grid-cols-3 gap-2 text-[15px]">
                <p>
                  <span className="block text-[13px] text-muted">Sales (no GST)</span>
                  <b>{formatPaise(Number(pt.sales_paise))}</b>
                </p>
                <p>
                  <span className="block text-[13px] text-muted">Profit</span>
                  <b className="text-emerald-800">{formatPaise(profit)}</b>
                </p>
                <p>
                  <span className="block text-[13px] text-muted">Margin</span>
                  <b>{Number(pt.costed_sales_paise) > 0 ? `${((100 * profit) / Number(pt.costed_sales_paise)).toFixed(1)}%` : "—"}</b>
                </p>
              </div>
            )}
            {data.p.rows.length ? (
              <div className="max-h-[28rem] overflow-auto">
                <table className="w-full text-[14px]">
                  <thead className="sticky top-0 bg-white text-left text-[12.5px] uppercase text-muted">
                    <tr>
                      <th className="py-1.5">Item</th>
                      <th className="py-1.5 text-right">Qty</th>
                      <th className="py-1.5 text-right">Sales</th>
                      <th className="py-1.5 text-right">Profit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.p.rows.slice(0, 100).map((r, i) => {
                      const pr = r.cost_paise != null && r.costed_sales_paise != null ? Number(r.costed_sales_paise) - Number(r.cost_paise) : null;
                      return (
                        <tr key={`${r.variant_id ?? r.name}-${i}`} className="border-t border-line">
                          <td className="py-1.5">
                            <span className="font-semibold">{r.name}</span> {r.label && r.label !== "1 pc" && <span className="text-muted">{r.label}</span>}
                          </td>
                          <td className="py-1.5 text-right">{Number(r.qty)}</td>
                          <td className="py-1.5 text-right">{formatPaise(Number(r.sales_paise))}</td>
                          <td className={`py-1.5 text-right font-semibold ${pr != null && pr < 0 ? "text-rose-700" : ""}`}>{pr == null ? <span className="font-normal text-muted">no rate</span> : formatPaise(pr)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[14px] text-muted">No counter sales in this period.</p>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
