"use client";

import Link from "next/link";
import { shopNumbers } from "@/services/admin/home";
import { formatPaise } from "@/lib/money";
import { useAsync } from "@/hooks/useAsync";
import { ErrorBox, Spinner, Tile } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";

/** Home of the shop (counter) software. */
export default function ShopHome() {
  const { data, error, loading, reload } = useAsync(shopNumbers);
  if (loading && !data) return <Spinner />;
  if (error || !data) return <ErrorBox text={error ?? "Couldn't load."} retry={reload} />;
  const d = data.day;
  const modes = d
    ? [
        { label: "Cash", v: d.cash_paise, c: "bg-emerald-500" },
        { label: "UPI", v: d.upi_paise, c: "bg-sky-500" },
        { label: "Card", v: d.card_paise, c: "bg-violet-500" },
        { label: "Udhaar", v: d.credit_paise ?? 0, c: "bg-amber-500" },
      ]
    : [];
  const all = modes.reduce((n, m) => n + m.v, 0);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-[13px] font-extrabold uppercase tracking-wider text-indigo-700">Shop software</p>
        <h1 className="font-display text-[28px] font-extrabold leading-tight">Counter today</h1>
      </div>

      <Link
        href="/pos"
        className="flex items-center gap-4 rounded-3xl bg-gradient-to-r from-indigo-700 to-indigo-500 p-5 text-white shadow-[0_18px_40px_-24px_rgba(55,48,163,.9)] transition active:scale-[.99]"
      >
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-white/15">
          <Icon name="rupee" className="size-8" strokeWidth={2.4} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[22px] font-extrabold leading-tight">Start billing</span>
          <span className="block text-[14px] text-white/80">Scan or search items, print the bill</span>
        </span>
        <Icon name="right" className="size-7 shrink-0" strokeWidth={2.6} />
      </Link>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile href="/pos" hue="orders" icon="rupee" value={d ? formatPaise(d.total_paise) : "–"} title="Counter sales" note={d?.cancelled ? `${d.cancelled} cancelled` : "Today"} />
        <Tile href="/pos" hue="pincodes" icon="doc" value={String(d?.bills ?? "–")} title="Bills today" />
        <Tile href="/pos/udhaar" hue="live" icon="card" value={formatPaise(data.duePaise)} title="Udhaar due" note={`${data.dueCustomers} customer${data.dueCustomers === 1 ? "" : "s"}`} />
        <Tile href="/admin/items?filter=low" hue="danger" icon="alert" value={data.low == null ? "–" : String(data.low)} title="Low stock" note={data.out == null ? undefined : `${data.out} out of stock`} />
      </div>

      {d && all > 0 && (
        <section className="rounded-2xl bg-white p-4 ring-1 ring-line">
          <h2 className="text-[15px] font-bold">How customers paid today</h2>
          <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-page">
            {modes.filter((m) => m.v > 0).map((m) => (
              <span key={m.label} className={m.c} style={{ width: `${(m.v / all) * 100}%` }} />
            ))}
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {modes.map((m) => (
              <li key={m.label} className="flex items-center gap-2 text-[14px]">
                <span className={`size-2.5 rounded-full ${m.c}`} />
                <span className="text-muted">{m.label}</span>
                <b className="ml-auto">{formatPaise(m.v)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 text-[17px] font-bold">Quick actions</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Tile href="/admin/purchase" hue="products" icon="truck" title="Purchase entry" note="Supplier bill, challan" />
          <Tile href="/admin/items" hue="products" icon="box" title="Items & stock" note="Prices, count stock, import" />
          <Tile href="/pos/udhaar" hue="live" icon="card" title="Udhaar khata" note="Take payment, statement" />
          <Tile href="/admin/reports" hue="orders" icon="doc" title="Reports & GST" note="Sales, profit, GST Excel" />
          <Tile href="/admin/points" hue="coupons" icon="gift" title="Reward points" note="Customers and points" />
          <Tile href="/admin/settings" hue="settings" icon="settings" title="Shop settings" note="Bill, GST, points" />
        </div>
      </section>
    </div>
  );
}
