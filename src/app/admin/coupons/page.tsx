"use client";

import { useEffect, useState } from "react";
import { createCoupon, deleteCoupon, listAllCoupons, updateCoupon, type Coupon, type CouponForm } from "@/services/admin/marketing";
import { istDate } from "@/lib/time";
import { formatPaise, rupeesToPaise } from "@/lib/money";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { Card, CardTitle, Empty, ErrorBox, PageTitle, Spinner, Switch } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";
import { CouponCustomers } from "@/components/admin/CouponCustomers";
import { useToast } from "@/components/ui/Toast";

type Form = CouponForm;

const BLANK: Form = { code: "", description: "", kind: "percent", value: "", min_order: "", max_discount: "", ends_on: "", usage_limit: "", once_per_customer: true, show_in_checkout: true };

function summary(c: Pick<Coupon, "kind" | "value" | "min_order_paise" | "max_discount_paise">) {
  const off = c.kind === "percent" ? `${c.value}% off` : `${formatPaise(c.value)} off`;
  const cap = c.kind === "percent" && c.max_discount_paise ? `, up to ${formatPaise(c.max_discount_paise)}` : "";
  const min = c.min_order_paise ? ` on ${formatPaise(c.min_order_paise)}+` : "";
  return off + cap + min;
}

function status(c: Coupon): { text: string; cls: string } {
  const now = Date.now();
  if (!c.is_active) return { text: "Off", cls: "bg-slate-200 text-slate-700" };
  if (c.ends_at && new Date(c.ends_at).getTime() <= now) return { text: "Expired", cls: "bg-rose-100 text-rose-800" };
  if (c.starts_at && new Date(c.starts_at).getTime() > now) return { text: "Starts later", cls: "bg-amber-100 text-amber-900" };
  if (c.usage_limit != null && c.used_count >= c.usage_limit) return { text: "Used up", cls: "bg-rose-100 text-rose-800" };
  return { text: "Live", cls: "bg-emerald-100 text-emerald-800" };
}

function CouponRow({ c, onChanged, onUsers }: { c: Coupon; onChanged: () => void; onUsers: () => void }) {
  const toast = useToast();
  const { run, isBusy: busy } = useAction();
  const st = status(c);

  const patch = (p: Partial<Coupon>, msg: string) => run("patch", () => updateCoupon(c.id, p), { success: msg, onSuccess: onChanged });
  async function remove() {
    if (!window.confirm(`Delete coupon ${c.code}? Past orders keep their discount.`)) return;
    await run("remove", () => deleteCoupon(c.id), { success: `Deleted ${c.code}`, onSuccess: onChanged });
  }

  return (
    <li className={`rounded-2xl bg-white p-4 ring-1 ${st.text === "Live" ? "ring-emerald-200" : "ring-line"}`}>
      <div className="flex items-start gap-3">
        <span className="rounded-lg border-2 border-dashed border-emerald-600 bg-emerald-50 px-2.5 py-1.5 font-display text-[18px] font-extrabold tracking-wide text-emerald-800">{c.code}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">{summary(c)}</span>
          {c.description && <span className="block text-[13px] text-muted">{c.description}</span>}
        </span>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-bold ${st.cls}`}>{st.text}</span>
      </div>
      <p className="mt-2 text-[13px] text-muted">
        <button type="button" onClick={onUsers} className="font-bold text-emerald-700 underline underline-offset-2" disabled={!c.used_count}>
          Used {c.used_count}
          {c.usage_limit ? ` of ${c.usage_limit}` : ""} times
        </button>
        {c.per_phone_limit ? `, ${c.per_phone_limit === 1 ? "once" : `${c.per_phone_limit} times`} per customer` : ""}
        {c.ends_at ? `, ends ${istDate(c.ends_at)}` : ", no end date"}
      </p>
      <div className="mt-2 grid gap-1 border-t border-line pt-2">
        <Switch checked={c.is_active} disabled={busy} onChange={(x) => patch({ is_active: x }, x ? `${c.code} is on` : `${c.code} is off`)} label="Coupon on" />
        <Switch checked={c.show_in_checkout} disabled={busy} onChange={(x) => patch({ show_in_checkout: x }, x ? "Shown at checkout" : "Hidden: works only if typed")} label="Show at checkout" hint="Off = secret code, works only if the customer types it" />
      </div>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(c.code);
            toast(`Copied ${c.code}`);
          }}
          className="btn-plain flex-1 py-2 text-[14px]"
        >
          <Icon name="copy" className="size-4" /> Copy code
        </button>
        <button type="button" onClick={remove} disabled={busy} className="flex items-center gap-1.5 rounded-xl bg-rose-50 px-4 text-[14px] font-bold text-rose-700">
          <Icon name="trash" className="size-4" /> Delete
        </button>
      </div>
    </li>
  );
}

export default function CouponsPage() {
  const [f, setF] = useState<Form>(BLANK);
  const [showForm, setShowForm] = useState(false);
  const [tab, setTab] = useState<"coupons" | "customers">("coupons");
  const [code, setCode] = useState<string | null>(null);
  // Points link from elsewhere: /admin/coupons?tab=customers
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "customers") setTab("customers");
  }, []);
  const { run, isBusy: busy } = useAction();
  const { data, error, loading, reload } = useAsync(listAllCoupons);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: k === "code" ? e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") : e.target.value }));

  async function create(e: React.FormEvent) {
    e.preventDefault();
    await run("create", () => createCoupon(f), {
      success: (code) => `Coupon ${code} is live`,
      onSuccess: () => {
        setF(BLANK);
        setShowForm(false);
        reload();
      },
    });
  }

  const preview = f.value
    ? summary({
        kind: f.kind,
        value: f.kind === "percent" ? Number(f.value) || 0 : rupeesToPaise(f.value) ?? 0,
        min_order_paise: rupeesToPaise(f.min_order) ?? 0,
        max_discount_paise: rupeesToPaise(f.max_discount),
      })
    : null;

  return (
    <div className="space-y-4">
      <PageTitle
        title="Coupons"
        hue="coupons"
        icon="percent"
        action={
          !showForm && tab === "coupons" && (
            <button type="button" onClick={() => setShowForm(true)} className="btn bg-emerald-600 px-4 text-white">
              <Icon name="plus" className="size-5" strokeWidth={2.6} /> New
            </button>
          )
        }
      />

      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-white p-1 ring-1 ring-line" role="tablist" aria-label="Coupons view">
        {(
          [
            ["coupons", "Coupons", "percent"],
            ["customers", "By customer", "phone"],
          ] as const
        ).map(([k, label, icon]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-[15px] font-bold ${tab === k ? "bg-emerald-600 text-white" : "text-muted hover:text-ink"}`}
          >
            <Icon name={icon} className="size-[18px]" /> {label}
          </button>
        ))}
      </div>

      {tab === "customers" ? (
        <CouponCustomers codes={(data ?? []).filter((c) => c.used_count > 0).map((c) => c.code)} code={code} setCode={setCode} />
      ) : (
      <>

      {showForm && (
        <Card>
          <CardTitle hint="Customers enter the code at checkout. The discount is worked out by the shop's system, never by the phone.">New coupon</CardTitle>
          <form onSubmit={create} className="space-y-3">
            <div>
              <label className="label" htmlFor="code">Code</label>
              <input id="code" className="field font-bold uppercase tracking-wide" value={f.code} onChange={set("code")} maxLength={20} placeholder="DIWALI10" autoComplete="off" />
            </div>
            <div>
              <span className="label">Discount type</span>
              <div className="grid grid-cols-2 gap-2">
                {(["percent", "flat"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setF((p) => ({ ...p, kind: k }))}
                    className={`rounded-xl border-2 px-3 py-3 text-[15px] font-bold ${f.kind === k ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-line"}`}
                  >
                    {k === "percent" ? "% off" : "₹ off"}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="value">{f.kind === "percent" ? "Percent off" : "Rupees off"}</label>
                <input id="value" className="field" inputMode={f.kind === "percent" ? "numeric" : "decimal"} value={f.value} onChange={set("value")} placeholder={f.kind === "percent" ? "10" : "50"} />
              </div>
              <div>
                <label className="label" htmlFor="min">Min. order ₹</label>
                <input id="min" className="field" inputMode="decimal" value={f.min_order} onChange={set("min_order")} placeholder="0" />
              </div>
              {f.kind === "percent" && (
                <div>
                  <label className="label" htmlFor="cap">Max discount ₹</label>
                  <input id="cap" className="field" inputMode="decimal" value={f.max_discount} onChange={set("max_discount")} placeholder="No limit" />
                </div>
              )}
              <div>
                <label className="label" htmlFor="ends">Last day</label>
                <input id="ends" type="date" className="field" value={f.ends_on} onChange={set("ends_on")} />
              </div>
              <div>
                <label className="label" htmlFor="limit">Total uses</label>
                <input id="limit" className="field" inputMode="numeric" value={f.usage_limit} onChange={set("usage_limit")} placeholder="No limit" />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="desc">Line shown to customers (optional)</label>
              <input id="desc" className="field" value={f.description} onChange={set("description")} maxLength={140} placeholder="Diwali offer: 10% off above ₹500" />
            </div>
            <div className="grid gap-1 rounded-xl bg-page p-2">
              <Switch checked={f.once_per_customer} onChange={(x) => setF((p) => ({ ...p, once_per_customer: x }))} label="Once per customer" hint="Checked by mobile number" />
              <Switch checked={f.show_in_checkout} onChange={(x) => setF((p) => ({ ...p, show_in_checkout: x }))} label="Show at checkout" hint="Off = secret code" />
            </div>
            {preview && (
              <p className="rounded-xl bg-emerald-50 px-3 py-2.5 text-[15px] font-semibold text-emerald-800">
                {f.code || "CODE"}: {preview}
                {f.ends_on ? `, till ${new Date(f.ends_on).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}
              </p>
            )}
            <div className="flex gap-2">
              <button type="button" onClick={() => { setShowForm(false); setF(BLANK); }} className="btn-plain flex-1">Cancel</button>
              <button type="submit" disabled={busy} className="btn flex-[2] bg-emerald-600 text-white">{busy ? "Saving…" : "Create coupon"}</button>
            </div>
          </form>
        </Card>
      )}

      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorBox text={error} retry={reload} />
      ) : !data?.length ? (
        !showForm && <Empty icon="percent" title="No coupons yet" text="Make one like DIWALI10 for 10% off. Customers apply it at checkout." />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {data.map((c) => <CouponRow key={c.id} c={c} onChanged={reload} onUsers={() => (setCode(c.code), setTab("customers"))} />)}
        </ul>
      )}
      </>
      )}
      <p className="text-[13px] text-muted">Tip: to show a coupon on the big home banner, pick it in Banners → Home offer banner. Ends at 11:59 pm on the last day.</p>
    </div>
  );
}
