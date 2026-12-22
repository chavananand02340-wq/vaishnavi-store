"use client";

import Link from "next/link";
import { homeNumbers } from "@/services/admin/home";
import { formatPaise } from "@/lib/money";
import { isOpenNow, istHour } from "@/lib/time";
import { useAsync } from "@/hooks/useAsync";
import { useTeam } from "@/state/team";
import { ErrorBox, Spinner } from "@/components/admin/AdminUI";
import { rememberSide } from "@/components/admin/nav";
import { Icon } from "@/components/ui/Icon";

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-white/10 px-3 py-2.5">
      <p className="truncate font-display text-[22px] font-extrabold leading-tight sm:text-[24px]">{value}</p>
      <p className="text-[12.5px] font-semibold text-white/75">{label}</p>
    </div>
  );
}

/** Owner home: pick a side. Website on the left, shop software on the right. */
export default function Home() {
  const { name } = useTeam();
  const { data, error, loading, reload } = useAsync(homeNumbers);

  if (loading && !data) return <Spinner />;
  if (error || !data) return <ErrorBox text={error ?? "Couldn't load."} retry={reload} />;

  const { web, shop } = data;
  const hour = istHour();
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const open = web ? isOpenNow(web.settings) : false;
  const counterSales = shop?.day?.total_paise ?? 0;
  const webSales = web?.todaySales ?? 0;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-[15px] text-muted">
          {greet}
          {name && !name.includes("@") ? `, ${name}` : ""}
        </p>
        <h1 className="font-display text-[28px] font-extrabold leading-tight">What do you want to open?</h1>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {/* Website */}
        <section className="flex flex-col rounded-3xl bg-gradient-to-br from-brand-800 to-brand-600 p-5 text-white shadow-[0_18px_40px_-24px_rgba(160,20,20,.8)]">
          <div className="flex items-center gap-3">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-white/15">
              <Icon name="globe" className="size-7" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[22px] font-extrabold leading-tight">Website</h2>
              <p className="text-[13.5px] text-white/80">Online orders, products, coupons, points</p>
            </div>
            {web && (
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-extrabold ${open ? "bg-white text-brand-800" : "bg-rose-100 text-rose-800"}`}>
                {open ? "● Taking orders" : "● Paused"}
              </span>
            )}
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Stat value={String(web?.active ?? "–")} label="Active orders" />
            <Stat value={String(web?.todayCount ?? "–")} label="Orders today" />
            <Stat value={web ? formatPaise(webSales) : "–"} label="Sales today" />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Link href="/staff" onClick={() => rememberSide("web")} className="btn bg-amber-400 text-amber-950 hover:bg-amber-300">
              <Icon name="bell" /> Live orders
            </Link>
            <Link href="/admin/website" onClick={() => rememberSide("web")} className="btn bg-white text-brand-800 hover:bg-brand-50">
              Open website <Icon name="right" />
            </Link>
          </div>
        </section>

        {/* Shop software */}
        <section className="flex flex-col rounded-3xl bg-gradient-to-br from-slate-900 to-indigo-800 p-5 text-white shadow-[0_18px_40px_-24px_rgba(30,27,75,.9)]">
          <div className="flex items-center gap-3">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-white/15">
              <Icon name="monitor" className="size-7" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[22px] font-extrabold leading-tight">Shop software</h2>
              <p className="text-[13.5px] text-white/80">Counter billing, stock, purchase, udhaar, GST</p>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Stat value={shop?.day ? formatPaise(counterSales) : "–"} label="Counter sales" />
            <Stat value={String(shop?.day?.bills ?? "–")} label="Bills today" />
            <Stat value={shop ? formatPaise(shop.duePaise) : "–"} label="Udhaar due" />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Link href="/pos" onClick={() => rememberSide("shop")} className="btn bg-indigo-400 text-indigo-950 hover:bg-indigo-300">
              <Icon name="rupee" /> New bill
            </Link>
            <Link href="/admin/shop" onClick={() => rememberSide("shop")} className="btn bg-white text-indigo-900 hover:bg-indigo-50">
              Open software <Icon name="right" />
            </Link>
          </div>
        </section>
      </div>

      <section className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-white p-4 ring-1 ring-line">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-muted">Total sales today</p>
          <p className="font-display text-[26px] font-extrabold leading-tight">{formatPaise(webSales + counterSales)}</p>
        </div>
        <p className="text-[14px] text-muted">
          Website <b className="text-brand-700">{formatPaise(webSales)}</b> + Counter <b className="text-indigo-700">{formatPaise(counterSales)}</b>
        </p>
        <Link href="/admin/settings" className="btn-plain w-full sm:w-auto">
          <Icon name="settings" /> Shop settings
        </Link>
      </section>
    </div>
  );
}
