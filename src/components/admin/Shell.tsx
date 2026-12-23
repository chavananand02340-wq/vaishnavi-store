"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useNewOrders } from "@/hooks/useNewOrders";
import { Icon } from "@/components/ui/Icon";
import { alarm } from "@/state/alarm";
import { HUE, type Hue } from "@/components/admin/AdminUI";
import { useTeam } from "@/state/team";
import { autoArchive } from "@/services/pos";
import { refreshStorefront } from "@/services/admin/auth";
import { SETTINGS_ITEM, SIDES, isActive, lastSide, rememberSide, sideOf, type NavItem, type Side } from "@/components/admin/nav";

/** Thin bar on every panel page: turn on the alarm, or jump to new orders. */
function AlarmBar({ count, alarmOn, onStaffPage }: { count: number; alarmOn: boolean; onStaffPage: boolean }) {
  if (onStaffPage && !count) return null;
  if (!alarmOn) {
    return (
      <button type="button" onClick={() => void alarm.start()} className="mb-3 flex w-full items-center gap-3 rounded-2xl bg-amber-500 px-4 py-3 text-left text-amber-950 shadow-[0_8px_20px_-12px_rgba(180,83,9,.8)]">
        <Icon name="bell" className="size-6 shrink-0" strokeWidth={2.4} />
        <span className="flex-1 text-[15px] font-bold">
          {count ? `${count} new order${count > 1 ? "s" : ""}! ` : ""}Tap to turn on the order alarm
        </span>
      </button>
    );
  }
  if (!count || onStaffPage) return null;
  return (
    <Link href="/staff" className="mb-3 flex items-center gap-3 rounded-2xl bg-amber-100 px-4 py-3 text-amber-950 ring-2 ring-amber-400">
      <Icon name="bell" className="size-6 shrink-0 animate-ring text-amber-600" strokeWidth={2.4} />
      <span className="flex-1 text-[15px] font-bold">{count} new order{count > 1 ? "s" : ""} waiting. Tap to accept.</span>
      <Icon name="right" className="size-5" strokeWidth={2.6} />
    </Link>
  );
}


const OTHER: Record<Side, Side> = { web: "shop", shop: "web" };

/** Two big pills: Website | Shop software. */
function SideSwitch({ side, dark }: { side: Side; dark: boolean }) {
  return (
    <div className={`grid grid-cols-2 gap-1 rounded-2xl p-1 ${dark ? "bg-white/10" : "bg-page ring-1 ring-line"}`} role="tablist" aria-label="Panel side">
      {(["web", "shop"] as Side[]).map((k) => {
        const on = k === side;
        return (
          <Link
            key={k}
            href={SIDES[k].home}
            role="tab"
            aria-selected={on}
            onClick={() => rememberSide(k)}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-[13.5px] font-bold transition ${
              on ? (k === "shop" ? "bg-indigo-500 text-white shadow" : "bg-brand-700 text-white shadow") : dark ? "text-slate-300 hover:text-white" : "text-muted hover:text-ink"
            }`}
          >
            <Icon name={SIDES[k].icon} className="size-[18px]" strokeWidth={2.2} />
            {SIDES[k].short}
          </Link>
        );
      })}
    </div>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { role, name, signOut } = useTeam();
  const path = usePathname();
  const [more, setMore] = useState(false);
  const [stored, setStored] = useState<Side>("web");
  const { count: newCount, alarmOn } = useNewOrders();
  const isOwner = role === "owner";
  const pageSide = sideOf(path);
  const side: Side = pageSide ?? stored;
  const dark = side === "shop";
  const items: NavItem[] = isOwner ? [...SIDES[side].items, SETTINGS_ITEM] : [];
  const tabs = items.filter((n) => n.tab);
  const extra = items.filter((n) => !n.tab);
  const current = items.find((n) => isActive(path, n.href)) ?? (path === "/admin" ? { label: "Home" } : null);

  useEffect(() => setStored(lastSide()), []);
  useEffect(() => {
    if (pageSide) {
      rememberSide(pageSide);
      setStored(pageSide);
    }
  }, [pageSide]);
  useEffect(() => setMore(false), [path]);
  // Once a day: put away items with no stock and no sale/purchase for a year (quiet, owner only).
  useEffect(() => {
    // Items taken off the website: refresh store pages so they disappear there too.
    if (isOwner)
      void autoArchive().then((n) => {
        if (n > 0) void refreshStorefront();
      });
  }, [isOwner]);

  const badge = (href: string) =>
    href === "/staff" && newCount > 0 ? (
      <span className="ml-auto flex min-w-6 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[13px] font-extrabold text-amber-950">{newCount}</span>
    ) : null;

  return (
    <div className={`min-h-dvh lg:flex ${dark ? "bg-indigo-50/40" : "bg-page"}`}>
      {/* Desktop sidebar: white for the website, dark for the shop software */}
      {isOwner && (
        <aside className={`sticky top-0 hidden h-dvh w-64 shrink-0 flex-col lg:flex ${dark ? "bg-slate-900 text-white" : "border-r border-line bg-white"}`}>
          <div className="space-y-3 px-4 pb-3 pt-5">
            <Link href="/admin" className="flex items-center gap-2" title="Home">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/logo-compact.png" alt="Vaishnavi E-Mart" width={403} height={144} className={`h-10 w-auto ${dark ? "rounded-lg bg-white px-1.5 py-1" : ""}`} />
            </Link>
            <SideSwitch side={side} dark={dark} />
          </div>
          <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-3" aria-label={`${SIDES[side].label} menu`}>
            <p className={`px-2.5 pb-1 pt-2 text-[11.5px] font-extrabold uppercase tracking-wider ${dark ? "text-indigo-300" : "text-brand-700"}`}>{SIDES[side].label}</p>
            {items.map((n) => {
              const active = isActive(path, n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-xl px-2.5 py-2 text-[15px] font-semibold ${
                    n === SETTINGS_ITEM ? `mt-3 border-t pt-3 ${dark ? "border-white/10" : "border-line"}` : ""
                  } ${active ? (dark ? "bg-white/10 text-white" : HUE[n.hue].soft) : dark ? "text-slate-300 hover:bg-white/5 hover:text-white" : "text-ink hover:bg-page"}`}
                >
                  <span className={`flex size-8 items-center justify-center rounded-lg ${active ? HUE[n.hue].solid : dark ? "bg-white/10" : HUE[n.hue].soft}`}>
                    <Icon name={n.icon} className="size-[18px]" strokeWidth={2.2} />
                  </span>
                  {n.label}
                  {badge(n.href)}
                </Link>
              );
            })}
          </nav>
          <div className={`border-t p-3 ${dark ? "border-white/10" : "border-line"}`}>
            <Link href="/" target="_blank" className={`flex items-center gap-3 rounded-xl px-2.5 py-2 text-[15px] font-semibold ${dark ? "text-slate-300 hover:bg-white/5" : "hover:bg-page"}`}>
              <Icon name="store" className="size-5 opacity-70" /> View website
            </Link>
            <button type="button" onClick={signOut} className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-[15px] font-semibold ${dark ? "text-rose-300 hover:bg-white/5" : "text-rose-700 hover:bg-rose-50"}`}>
              <Icon name="logout" className="size-5" /> Log out
            </button>
            <p className={`px-2.5 pt-2 text-[12px] ${dark ? "text-slate-400" : "text-muted"}`}>{name}</p>
          </div>
        </aside>
      )}

      <div className="min-w-0 flex-1">
        {/* Mobile / staff top bar */}
        <header className={`sticky top-0 z-30 border-b backdrop-blur ${isOwner ? "lg:hidden" : ""} ${isOwner && dark ? "border-slate-800 bg-slate-900/95 text-white" : "border-line bg-white/95"}`}>
          <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
            <Link href={isOwner ? "/admin" : "/staff"} className="shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/logo-compact.png" alt="Vaishnavi E-Mart" width={403} height={144} className={`h-9 w-auto ${isOwner && dark ? "rounded-md bg-white px-1 py-0.5" : ""}`} />
            </Link>
            <span className={`min-w-0 flex-1 border-l pl-3 ${isOwner && dark ? "border-white/15" : "border-line"}`}>
              {isOwner && <span className={`block text-[11px] font-extrabold uppercase tracking-wider ${dark ? "text-indigo-300" : "text-brand-700"}`}>{SIDES[side].label}</span>}
              <span className="block truncate text-[14px] font-bold leading-tight">{isOwner ? (current?.label ?? "Owner panel") : "Counter, live orders"}</span>
            </span>
            {isOwner && (
              <Link
                href={SIDES[OTHER[side]].home}
                onClick={() => rememberSide(OTHER[side])}
                className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-bold ${dark ? "bg-brand-700 text-white" : "bg-indigo-600 text-white"}`}
              >
                <Icon name={SIDES[OTHER[side]].icon} className="size-[18px]" /> {SIDES[OTHER[side]].short}
              </Link>
            )}
            {!isOwner && (
              <Link href="/pos" className="flex items-center gap-1.5 rounded-xl bg-brand-700 px-3 py-2 text-[14px] font-bold text-white">
                <Icon name="rupee" className="size-5" /> Billing
              </Link>
            )}
            {!isOwner && (
              <button type="button" onClick={signOut} className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-[14px] font-semibold text-rose-700 hover:bg-rose-50">
                <Icon name="logout" className="size-5" /> Log out
              </button>
            )}
          </div>
        </header>

        <main className={`mx-auto max-w-5xl px-4 pt-5 ${isOwner ? "pb-28 lg:pb-10" : "pb-10"}`}>
          <AlarmBar count={newCount} alarmOn={alarmOn} onStaffPage={path === "/staff"} />
          {children}
        </main>
      </div>

      {/* Mobile bottom tabs (owner): this side's main pages */}
      {isOwner && (
        <nav aria-label={`${SIDES[side].label} menu`} className={`fixed inset-x-0 bottom-0 z-40 border-t pb-[env(safe-area-inset-bottom)] lg:hidden ${dark ? "border-slate-800 bg-slate-900" : "border-line bg-white"}`}>
          <div className="mx-auto grid max-w-lg grid-cols-5">
            {tabs.map((n) => {
              const active = isActive(path, n.href);
              return (
                <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} className="relative flex flex-col items-center gap-0.5 py-2">
                  <span className={`flex h-8 w-12 items-center justify-center rounded-full transition ${active ? HUE[n.hue].solid : dark ? "text-slate-400" : "text-muted"}`}>
                    <Icon name={n.icon} className="size-[20px]" strokeWidth={2.2} />
                  </span>
                  <span className={`text-[11.5px] font-bold ${active ? (dark ? "text-white" : HUE[n.hue].text) : dark ? "text-slate-400" : "text-muted"}`}>{n.short ?? n.label}</span>
                  {n.href === "/staff" && newCount > 0 && (
                    <span className="absolute right-[18%] top-1 flex min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-extrabold text-amber-950 ring-2 ring-white">
                      {newCount}
                    </span>
                  )}
                </Link>
              );
            })}
            <button type="button" onClick={() => setMore(true)} className="flex flex-col items-center gap-0.5 py-2" aria-haspopup="dialog">
              <span className={`flex h-8 w-12 items-center justify-center rounded-full ${extra.some((n) => isActive(path, n.href)) ? HUE.settings.solid : dark ? "text-slate-400" : "text-muted"}`}>
                <Icon name="menu" className="size-[20px]" strokeWidth={2.2} />
              </span>
              <span className={`text-[11.5px] font-bold ${dark ? "text-slate-400" : "text-muted"}`}>More</span>
            </button>
          </div>
        </nav>
      )}

      {/* "More" sheet */}
      {isOwner && more && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="More">
          <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close" onClick={() => setMore(false)} />
          <div className="animate-pop absolute inset-x-0 bottom-0 rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line" />
            <div className="mb-3">
              <SideSwitch side={side} dark={false} />
            </div>
            <div className="grid grid-cols-3 gap-2 min-[400px]:grid-cols-4">
              {extra.map((n) => (
                <Link key={n.href} href={n.href} className={`flex flex-col items-center gap-2 rounded-2xl p-3 text-center ring-1 ${HUE[n.hue].soft} ${HUE[n.hue].ring}`}>
                  <span className={`flex size-11 items-center justify-center rounded-xl ${HUE[n.hue].solid}`}>
                    <Icon name={n.icon} className="size-5" strokeWidth={2.2} />
                  </span>
                  <span className="text-[13.5px] font-bold leading-tight">{n.label}</span>
                </Link>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Link href="/admin" className="btn-plain">
                <Icon name="grid" /> Home
              </Link>
              <Link href="/" target="_blank" className="btn-plain">
                <Icon name="store" /> Website
              </Link>
              <button type="button" onClick={signOut} className="btn-danger">
                <Icon name="logout" /> Log out
              </button>
            </div>
            <p className="mt-3 text-center text-[12px] text-muted">Signed in as {name}</p>
          </div>
        </div>
      )}
    </div>
  );
}
