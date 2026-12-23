"use client";

import { salesByQuarter, quarterLabel, type QuarterRow } from "@/services/admin/backup";
import { formatPaise } from "@/lib/money";
import { useAsync } from "@/hooks/useAsync";
import { Card, CardTitle } from "@/components/admin/AdminUI";

/** Reports → Sales by quarter. Kept for ever, also after old bills are deleted. */
export function QuarterSales() {
  const { data, error } = useAsync(salesByQuarter);
  if (error) return null;
  if (!data) return null;
  const quarters = [...new Set(data.map((r) => r.quarter))];
  const get = (q: string, s: QuarterRow["source"]) => data.find((r) => r.quarter === q && r.source === s);

  return (
    <Card>
      <CardTitle hint="Counter + website, every quarter since the start. Bill details older than 3 months are in Google Drive.">Sales by quarter</CardTitle>
      {!quarters.length ? (
        <p className="text-[14px] text-muted">No sales yet.</p>
      ) : (
        <div className="-mx-4 overflow-x-auto px-4">
          <table className="w-full min-w-[560px] text-[14px]">
            <thead>
              <tr className="text-left text-[12.5px] text-muted">
                <th className="py-1.5 pr-2 font-semibold">Quarter</th>
                <th className="py-1.5 pr-2 text-right font-semibold">Counter</th>
                <th className="py-1.5 pr-2 text-right font-semibold">Website</th>
                <th className="py-1.5 pr-2 text-right font-semibold">Total</th>
                <th className="py-1.5 pr-2 text-right font-semibold">GST</th>
                <th className="py-1.5 text-right font-semibold">Bills</th>
              </tr>
            </thead>
            <tbody>
              {quarters.map((q) => {
                const c = get(q, "counter");
                const w = get(q, "website");
                const total = Number(c?.sales_paise ?? 0) + Number(w?.sales_paise ?? 0);
                return (
                  <tr key={q} className="border-t border-line">
                    <td className="py-2 pr-2">
                      <b className="block">{quarterLabel(q).split(" · ")[0]}</b>
                      <span className="text-[12px] text-muted">{quarterLabel(q).split(" · ")[1]}</span>
                    </td>
                    <td className="py-2 pr-2 text-right">{formatPaise(Number(c?.sales_paise ?? 0))}</td>
                    <td className="py-2 pr-2 text-right">{formatPaise(Number(w?.sales_paise ?? 0))}</td>
                    <td className="py-2 pr-2 text-right font-bold">{formatPaise(total)}</td>
                    <td className="py-2 pr-2 text-right">{formatPaise(Number(c?.tax_paise ?? 0) + Number(w?.tax_paise ?? 0))}</td>
                    <td className="py-2 text-right">{(Number(c?.bills ?? 0) + Number(w?.bills ?? 0)).toLocaleString("en-IN")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
