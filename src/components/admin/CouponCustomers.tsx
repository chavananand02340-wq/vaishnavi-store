"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { couponCustomers } from "@/services/admin/marketing";
import { formatPaise } from "@/lib/money";
import { istDate } from "@/lib/time";
import { useAsync } from "@/hooks/useAsync";
import { Card, Empty, ErrorBox, Spinner } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";

const PAGE = 50;

/** Coupons by customer: each mobile number, the coupons it used, discount and points left. */
export function CouponCustomers({ codes, code, setCode }: { codes: string[]; code: string | null; setCode: (c: string | null) => void }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => (setQuery(q.trim()), setPage(0)), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(0), [code]);
  const { data, error, loading, reload } = useAsync(() => couponCustomers(query, code, page * PAGE, PAGE), [query, code, page]);
  const s = data?.summary;

  return (
    <div className="space-y-3">
      {s && (
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[
            ["Customers who used coupons", s.customers.toLocaleString("en-IN")],
            ["Coupon uses", s.uses.toLocaleString("en-IN")],
            ["Discount given", formatPaise(s.discount_paise)],
            ["Paid with points (website)", formatPaise(s.points_paise)],
          ].map(([a, b]) => (
            <Card key={a}>
              <p className="text-[12.5px] font-semibold text-muted">{a}</p>
              <p className="font-display text-[22px] font-extrabold">{b}</p>
            </Card>
          ))}
        </div>
      )}

      <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search mobile, name, email or coupon code" aria-label="Search customers" />
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4" role="tablist" aria-label="Coupon">
        {[null, ...codes].map((c) => (
          <button
            key={c ?? "all"}
            type="button"
            role="tab"
            aria-selected={code === c}
            onClick={() => setCode(c)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-[14px] font-bold ring-1 ${code === c ? "bg-emerald-600 text-white ring-emerald-700" : "bg-white ring-line"}`}
          >
            {c ?? "All customers"}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorBox text={error ?? "Couldn't load."} retry={reload} />
      ) : !data.rows.length ? (
        <Empty icon="percent" title={code ? `Nobody used ${code} yet` : "No customers yet"} text="Website orders with a coupon show here, by mobile number." />
      ) : (
        <>
          <ul className="overflow-hidden rounded-2xl bg-white ring-1 ring-line">
            {data.rows.map((r) => (
              <li key={r.phone} className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-line p-3 last:border-0 sm:flex-nowrap">
                <span className="min-w-0 flex-1 basis-full sm:basis-auto">
                  <span className="block truncate text-[15.5px] font-bold">{r.name || "No name"}</span>
                  <span className="block text-[13.5px] text-muted">
                    📞 {r.phone}
                    {r.email ? ` · ✉️ ${r.email}` : ""}
                  </span>
                  {r.codes.length > 0 && (
                    <span className="mt-1.5 flex flex-wrap gap-1.5">
                      {r.codes.map((c) => (
                        <span key={c.code} className="rounded-md border border-dashed border-emerald-600 bg-emerald-50 px-1.5 py-0.5 text-[12.5px] font-bold text-emerald-800">
                          {c.code} ×{c.n}
                        </span>
                      ))}
                    </span>
                  )}
                </span>
                <span className="grid w-full shrink-0 grid-cols-3 gap-3 text-right sm:w-auto sm:gap-5">
                  <span>
                    <span className="block font-display text-[18px] font-extrabold">{r.uses}</span>
                    <span className="text-[12px] text-muted">uses</span>
                  </span>
                  <span>
                    <span className="block font-display text-[18px] font-extrabold">{formatPaise(r.discount_paise)}</span>
                    <span className="text-[12px] text-muted">{r.last_at ? `last ${istDate(r.last_at)}` : "discount"}</span>
                  </span>
                  <Link href={`/admin/points?q=${r.phone}`} className="rounded-xl bg-emerald-50 px-2 py-1 ring-1 ring-emerald-200 hover:bg-emerald-100" title="See points">
                    <span className="block font-display text-[18px] font-extrabold text-emerald-800">{r.points == null ? "–" : r.points.toLocaleString("en-IN")}</span>
                    <span className="flex items-center justify-end gap-0.5 text-[12px] font-semibold text-emerald-800">
                      points <Icon name="right" className="size-3" />
                    </span>
                  </Link>
                </span>
              </li>
            ))}
          </ul>
          {data.total > PAGE && (
            <div className="flex items-center justify-between">
              <button type="button" className="btn-plain" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                <Icon name="left" /> Back
              </button>
              <span className="text-[14px] text-muted">
                {page * PAGE + 1}–{Math.min((page + 1) * PAGE, data.total)} of {data.total}
              </span>
              <button type="button" className="btn-plain" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage((p) => p + 1)}>
                Next <Icon name="right" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
