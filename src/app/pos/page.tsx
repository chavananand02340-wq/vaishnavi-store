"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTeam } from "@/state/team";
import { useToast } from "@/components/ui/Toast";
import { Icon } from "@/components/ui/Icon";
import { ItemSearch } from "@/components/pos/ItemSearch";
import { BillTable } from "@/components/pos/BillTable";
import { TodayBills } from "@/components/pos/TodayBills";
import { AddItemDialog } from "@/components/pos/AddItemDialog";
import { PointsPanel, type CounterUse } from "@/components/pos/PointsPanel";
import { counterPoints, notifyPoints, saveCounterMember, unspendAtCounter, type CounterPoints } from "@/services/points";
import { usePosSync } from "@/hooks/usePosSync";
import { formatPaise, paiseToRupeesInput } from "@/lib/money";
import { addItem, billBreakup, billLabel, GST_RATES, MAX_LINE_QTY, PAYMENT_MODES, parseRupees, type BillLine, type MoneyMode, type PaymentMode, type PosItem } from "@/lib/pos";
import { receiptHtml, type PaperWidth } from "@/lib/receipt";
import { beep, printHtml } from "@/lib/print";
import { readJson, write } from "@/lib/browser-storage";
import { cachedShopInfo, daySummary, findCustomer, loadShopInfo, printFromBill, printFromDraft, printShop, saveBill, type BillRow, type DraftBill, type ShopInfo } from "@/services/pos";

const DRAFT_KEY = "vs-pos-draft";
const PREFS_KEY = "vs-pos-prefs";
type Prefs = { paper: PaperWidth; printOnSave: boolean };
type Draft = {
  lines: BillLine[]; payment: PaymentMode; discount: string; name: string; phone: string; cash: string; paidNow: string; paidMode: MoneyMode;
  /** Reward points used on this bill (the key ties them to the bill when it is saved). */
  billKey?: string; points?: CounterUse | null; pointsPhone?: string; email?: string;
};
const EMPTY: Draft = { lines: [], payment: "cash", discount: "", name: "", phone: "", cash: "", paidNow: "", paidMode: "cash", points: null, email: "" };

const newKey = () => crypto.randomUUID();
const shortRef = () => `${new Date().toISOString().slice(11, 16).replace(":", "")}${Math.floor(Math.random() * 90 + 10)}`;

function ago(ms: number) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

/** Counter billing screen. Keyboard first (scanner + F-keys), works offline. */
export default function PosPage() {
  const { role, name: me, signOut } = useTeam();
  const toast = useToast();
  const sync = usePosSync();
  const searchRef = useRef<HTMLInputElement>(null);

  const [d, setD] = useState<Draft>(EMPTY);
  const [flash, setFlash] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showBills, setShowBills] = useState(false);
  const [newItem, setNewItem] = useState<{ name?: string; barcode?: string } | null>(null);
  const [loose, setLoose] = useState<{ name: string; rate: string; qty: string; gst: number } | null>(null);
  const [prefs, setPrefs] = useState<Prefs>({ paper: 80, printOnSave: true });
  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [today, setToday] = useState<{ total: number; bills: number } | null>(null);
  const [, tick] = useState(0);
  const [regular, setRegular] = useState<string | null>(null);
  const [khata, setKhata] = useState<{ balance: number; limit: number | null } | null>(null);
  const [pts, setPts] = useState<Extract<CounterPoints, { ok: true }> | null>(null);
  // Bill without a mobile number: ask once, then allow "continue without number".
  const [askPhone, setAskPhone] = useState<{ print: boolean } | null>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  // Restore an unfinished bill (refresh / power cut) and printer settings.
  useEffect(() => {
    setD({ ...EMPTY, ...readJson<Partial<Draft>>(DRAFT_KEY, {}) });
    setPrefs({ paper: 80, printOnSave: true, ...readJson<Partial<Prefs>>(PREFS_KEY, {}) });
    setShop(cachedShopInfo());
    void loadShopInfo().then(setShop);
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    write(DRAFT_KEY, d.lines.length || d.name || d.phone ? d : null);
  }, [d]);

  const refreshToday = useCallback(() => {
    void daySummary()
      .then((s) => setToday({ total: s.total_paise, bills: s.bills }))
      .catch(() => {});
  }, []);
  useEffect(() => {
    refreshToday();
  }, [refreshToday, sync.lastSent]);

  // Mobile number typed: fill the name used last time (counter bill or website order).
  const phone10 = d.phone.replace(/\D/g, "").slice(-10);
  useEffect(() => {
    setRegular(null);
    setKhata(null);
    setPts(null);
    if (!/^[6-9]\d{9}$/.test(phone10)) return;
    let alive = true;
    void counterPoints(phone10)
      .then((r) => alive && r.ok && setPts(r))
      .catch(() => {});
    void findCustomer(phone10).then((c) => {
      if (!alive || !c) return;
      if (c.name) setD((x) => (x.name.trim() ? x : { ...x, name: c.name! }));
      if (c.customer_id != null) setKhata({ balance: Number(c.balance_paise ?? 0), limit: c.credit_limit_paise ?? null });
      setRegular(c.bills > 0 ? `${c.bills} bill${c.bills > 1 ? "s" : ""} before · ${formatPaise(c.total_paise)}` : c.name ? "Website customer" : null);
    });
    return () => {
      alive = false;
    };
  }, [phone10]);

  // Points belong to the number they were used for: changing the number takes them off.
  useEffect(() => {
    if (d.points && d.pointsPhone !== phone10) {
      if (d.billKey) void unspendAtCounter(d.billKey).catch(() => {});
      setD((x) => ({ ...x, points: null, pointsPhone: undefined }));
    }
  }, [phone10, d.points, d.pointsPhone, d.billKey]);
  const pointsPaise = d.points?.value_paise ?? 0;
  const discountPaise = (parseRupees(d.discount) ?? 0) + pointsPaise;
  const br = useMemo(() => billBreakup(d.lines, discountPaise), [d.lines, discountPaise]);
  const cashGiven = d.payment === "cash" ? parseRupees(d.cash) : null;
  const change = cashGiven != null && cashGiven >= br.total ? cashGiven - br.total : null;
  const isCredit = d.payment === "credit";
  const paidNow = isCredit ? Math.min(parseRupees(d.paidNow) ?? 0, br.total) : 0;
  const onKhata = isCredit ? br.total - paidNow : 0;
  const khataAfter = isCredit && khata ? khata.balance + onKhata : null;
  const overLimit = khataAfter != null && khata?.limit != null && khataAfter > khata.limit;
  const lowAt = 5;

  const focusSearch = () => setTimeout(() => searchRef.current?.focus(), 0);

  function addLine(it: PosItem, qty = 1) {
    const key = newKey();
    setD((x) => {
      const lines = addItem(x.lines, it, key, qty);
      setFlash(lines[lines.length - 1].key);
      return { ...x, lines };
    });
    if (it.s <= 0) toast(`${it.n}: system stock is 0. Sale allowed; fix the count later.`, "error");
  }

  const setQty = (key: string, qty: number) =>
    setD((x) => ({ ...x, lines: qty < 1 ? x.lines.filter((l) => l.key !== key) : x.lines.map((l) => (l.key === key ? { ...l, qty: Math.min(qty, MAX_LINE_QTY) } : l)) }));
  const setRate = (key: string, unit: number) => setD((x) => ({ ...x, lines: x.lines.map((l) => (l.key === key ? { ...l, unit } : l)) }));
  const remove = (key: string) => setD((x) => ({ ...x, lines: x.lines.filter((l) => l.key !== key) }));

  function print(html: string) {
    try {
      printHtml(html);
    } catch {
      toast("Couldn't open the printer. Check it is connected.", "error");
    }
  }
  const printBill = (b: BillRow, copy = false) => print(receiptHtml(printFromBill(b, { copy }), printShop(shop), prefs.paper));
  const printDraft = (x: DraftBill, copy = false, cash: number | null = null) => print(receiptHtml(printFromDraft(x, { copy, cashGiven: cash }), printShop(shop), prefs.paper));

  async function save(withPrint: boolean, noPhoneOk = false) {
    if (saving) return;
    if (!d.lines.length) {
      toast("Add an item first.", "error");
      return focusSearch();
    }
    if (!noPhoneOk && !isCredit && !d.phone.trim()) return setAskPhone({ print: withPrint });
    setAskPhone(null);
    if (discountPaise > br.subtotal) return toast("Discount is more than the bill.", "error");
    if (d.phone && !/^[6-9]\d{9}$/.test(d.phone.replace(/\D/g, "").slice(-10))) return toast("Phone number looks wrong (10 digits).", "error");
    if (isCredit && (!/^[6-9]\d{9}$/.test(phone10) || d.name.trim().length < 2)) return toast("Udhaar needs the customer's name and 10-digit mobile number.", "error");
    if (isCredit && d.paidNow && parseRupees(d.paidNow) == null) return toast("Paid now amount looks wrong.", "error");
    if (overLimit && !window.confirm(`Udhaar will be ${formatPaise(khataAfter!)}, above this customer's limit of ${formatPaise(khata!.limit!)}. Give udhaar anyway?`)) return;
    setSaving(true);
    const draft: DraftBill = {
      key: d.billKey ?? newKey(),
      ref: shortRef(),
      billedAt: new Date().toISOString(),
      lines: d.lines,
      payment: d.payment,
      discount: discountPaise,
      customerName: d.name.trim(),
      phone: d.phone.trim(),
      ...(isCredit ? { paidNow, paidMode: d.paidMode } : {}),
    };
    const credit = isCredit ? { paidNow, paidMode: d.paidMode, previous: khata?.balance ?? null } : undefined;
    const cash = cashGiven;
    try {
      const r = await saveBill(draft);
      if (r.status === "refused") {
        toast(r.message, "error");
        return;
      }
      if (r.status === "saved") {
        if (withPrint) print(receiptHtml(printFromBill(r.bill, { cashGiven: cash, credit }), printShop(shop), prefs.paper));
        toast(
          isCredit
            ? `Saved ${billLabel(r.bill.bill_no)} · ${formatPaise(onKhata)} on ${d.name.trim()}'s udhaar`
            : `Saved ${billLabel(r.bill.bill_no)} · ${formatPaise(r.bill.total_paise)}${change != null ? ` · Return ${formatPaise(change)}` : ""}`,
        );
        if (r.short.length) {
          toast(`Stock was lower than sold for: ${r.short.map((s) => s.name).join(", ")}. Check the count in Items & stock.`, "error");
        }
        refreshToday();
        if (/^[6-9]\d{9}$/.test(phone10)) {
          // Email typed at the counter, then the "you earned points" email.
          const em = d.email?.trim();
          if (em) await saveCounterMember(phone10, d.name.trim() || null, em, null).catch(() => null);
          notifyPoints(phone10);
        }
      } else {
        if (withPrint) print(receiptHtml(printFromDraft(draft, { cashGiven: cash, credit }), printShop(shop), prefs.paper));
        toast(`No internet: bill ${billLabel(null, draft.ref)} kept on this computer. It will be sent automatically.`, "error");
      }
      void sync.afterSale(d.lines);
      void sync.refreshPending();
      setD({ ...EMPTY, payment: d.payment === "credit" ? "cash" : d.payment });
    } finally {
      setSaving(false);
      focusSearch();
    }
  }

  function removePoints() {
    if (d.billKey) void unspendAtCounter(d.billKey).catch(() => {});
    setD((x) => ({ ...x, points: null }));
  }

  function clearBill() {
    if (d.lines.length && !window.confirm("Clear this bill?")) return;
    if (d.points) removePoints();
    setD({ ...EMPTY, payment: d.payment });
    focusSearch();
  }

  // Screen-wide keys (work even when focus is in another box).
  const keyRef = useRef<(e: KeyboardEvent) => boolean>(() => false);
  keyRef.current = (e: KeyboardEvent) => {
    if (newItem) return false; // the New item form has the keyboard
    const map: Record<string, () => void> = {
      F1: () => setNewItem({}),
      F2: focusSearch,
      F3: () => setShowBills(true),
      F6: () => setD((x) => ({ ...x, payment: "cash" })),
      F7: () => setD((x) => ({ ...x, payment: "upi" })),
      F8: () => setD((x) => ({ ...x, payment: "card" })),
      F4: () => setD((x) => ({ ...x, payment: "credit" })),
      F9: () => void save(false),
      F10: () => void save(true),
    };
    const fn = map[e.key];
    if (!fn) return false;
    e.preventDefault();
    fn();
    return true;
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (showBills && e.key === "Escape") return setShowBills(false);
      keyRef.current(e);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [showBills]);

  /** In the empty search box, + and − change the last line's quantity. */
  function searchKeys(e: React.KeyboardEvent<HTMLInputElement>): boolean {
    if (e.key.startsWith("F") && e.key.length > 1) return true; // handled by window listener
    const empty = !(e.target as HTMLInputElement).value;
    const last = d.lines[d.lines.length - 1];
    if (empty && last && (e.key === "+" || e.key === "-")) {
      e.preventDefault();
      setQty(last.key, last.qty + (e.key === "+" ? 1 : -1));
      return true;
    }
    return false;
  }

  function addLoose() {
    if (!loose) return;
    const unit = parseRupees(loose.rate);
    const qty = Number(loose.qty);
    if (!loose.name.trim() || !unit || !Number.isInteger(qty) || qty < 1) return toast("Write name, rate and quantity.", "error");
    const key = newKey();
    setD((x) => ({ ...x, lines: [...x.lines, { key, variantId: null, name: loose.name.trim().slice(0, 120), label: null, hsn: null, gst: loose.gst, mrp: null, listPrice: null, unit, qty }] }));
    setFlash(key);
    setLoose(null);
    focusSearch();
  }

  const cat = sync.catalog;
  const status = !sync.online
    ? { cls: "bg-rose-100 text-rose-900 ring-rose-300", text: "Offline · billing continues" }
    : sync.loading
      ? { cls: "bg-amber-100 text-amber-900 ring-amber-300", text: `Loading items… ${sync.progress.toLocaleString("en-IN")}` }
      : sync.syncError
        ? { cls: "bg-amber-100 text-amber-900 ring-amber-300", text: "Items not updated" }
        : { cls: "bg-emerald-100 text-emerald-900 ring-emerald-300", text: `Online · ${cat?.items.length.toLocaleString("en-IN") ?? 0} items · ${cat ? ago(cat.syncedAt) : ""}` };

  return (
    <div className="flex min-h-dvh flex-col bg-page md:h-dvh">
      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-x-2 gap-y-2 border-b border-t-4 border-line border-t-indigo-600 bg-white px-3 py-2 lg:gap-x-3 lg:px-4">
        {role === "owner" && (
          <Link href="/admin/shop" className="btn-plain min-h-10 px-2.5" title="Shop software home" aria-label="Shop software home">
            <Icon name="left" />
          </Link>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo-compact.png" alt="Vaishnavi E-Mart" width={403} height={144} className="h-8 w-auto lg:h-9" />
        <span className="hidden border-l border-line pl-3 font-display text-[18px] font-bold lg:inline">Counter billing</span>
        <span className={`rounded-full px-2.5 py-1 text-[12px] font-bold ring-1 lg:px-3 lg:text-[13px] ${status.cls}`} title={sync.syncError ?? undefined}>
          {status.text}
        </span>
        {sync.pending.length > 0 && (
          <button type="button" onClick={() => setShowBills(true)} className="rounded-full bg-amber-500 px-3 py-1 text-[13px] font-extrabold text-amber-950">
            {sync.pending.length} bill{sync.pending.length > 1 ? "s" : ""} waiting to send
          </button>
        )}
        <span className="flex-1" />
        {today && (
          <span className="order-last w-full text-[13px] text-muted sm:order-none sm:w-auto lg:text-[14px]">
            Today: <b className="text-ink">{formatPaise(today.total)}</b> · {today.bills} bill{today.bills === 1 ? "" : "s"}
          </span>
        )}
        <button type="button" onClick={() => setShowBills(true)} className="btn-plain min-h-10 px-3">
          <Icon name="orders" /> Bills <kbd className="hidden text-[11px] text-muted lg:inline">F3</kbd>
        </button>
        <Link href="/pos/udhaar" className="btn-plain min-h-10 px-3">
          <Icon name="rupee" /> <span className="hidden sm:inline">Udhaar</span>
        </Link>
        <Link href="/staff" className="btn-plain min-h-10 px-3" title="Online orders" aria-label="Online orders">
          <Icon name="bell" /> <span className="hidden xl:inline">Online orders</span>
        </Link>
        {role === "owner" && (
          <Link href="/admin/items" className="btn-plain min-h-10 px-3" title="Items & stock" aria-label="Items & stock">
            <Icon name="box" /> <span className="hidden xl:inline">Items &amp; stock</span>
          </Link>
        )}
        <button type="button" onClick={signOut} className="btn-plain min-h-10 px-3 text-rose-700" title={me}>
          <Icon name="logout" />
        </button>
      </header>

      {sync.loading && !cat ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <span className="size-10 animate-spin rounded-full border-4 border-brand-100 border-t-brand-700" aria-hidden />
          <p className="text-[17px] font-bold">Loading items for billing… {sync.progress.toLocaleString("en-IN")}</p>
          <p className="max-w-sm text-[14px] text-muted">First time only. After this the list is kept on this computer and billing works even without internet.</p>
          {sync.syncError && <p className="text-rose-700">{sync.syncError}</p>}
        </div>
      ) : (
        <div className={`flex flex-1 flex-col gap-3 p-3 md:min-h-0 md:flex-row ${d.lines.length ? "pb-28 md:pb-3" : ""}`}>
          {/* Left: search + lines */}
          <section className="flex min-w-0 flex-col gap-3 md:min-h-0 md:flex-1">
            <ItemSearch
              ref={searchRef}
              index={sync.index}
              lowAt={lowAt}
              onPick={addLine}
              onKey={searchKeys}
              onNotFound={(code) => {
                beep(330, 250);
                setNewItem({ barcode: code });
              }}
              onNew={(n) => setNewItem({ name: n })}
              onLoose={(n) => setLoose({ name: n, rate: "", qty: "1", gst: 0 })}
            />
            {loose && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addLoose();
                }}
                className="flex flex-wrap items-end gap-2 rounded-2xl bg-white p-3 ring-1 ring-line"
              >
                <label className="min-w-48 flex-1">
                  <span className="label">Loose item</span>
                  <input className="field" value={loose.name} onChange={(e) => setLoose({ ...loose, name: e.target.value })} autoFocus={!loose.name} />
                </label>
                <label className="w-28">
                  <span className="label">Rate ₹</span>
                  <input className="field" inputMode="decimal" value={loose.rate} onChange={(e) => setLoose({ ...loose, rate: e.target.value })} autoFocus={!!loose.name} />
                </label>
                <label className="w-20">
                  <span className="label">Qty</span>
                  <input className="field" inputMode="numeric" value={loose.qty} onChange={(e) => setLoose({ ...loose, qty: e.target.value })} />
                </label>
                <label className="w-24">
                  <span className="label">GST %</span>
                  <select className="field" value={loose.gst} onChange={(e) => setLoose({ ...loose, gst: Number(e.target.value) })}>
                    {GST_RATES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn-brand" type="submit">
                  Add
                </button>
                <button className="btn-plain" type="button" onClick={() => (setLoose(null), focusSearch())}>
                  Cancel
                </button>
              </form>
            )}
            <BillTable lines={d.lines} onQty={setQty} onRate={setRate} onRemove={remove} flashKey={flash} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-plain min-h-10" onClick={() => setNewItem({})}>
                <Icon name="plus" /> New item <kbd className="hidden text-[11px] text-muted lg:inline">F1</kbd>
              </button>
              <button type="button" className="btn-plain min-h-10" onClick={() => setLoose({ name: "", rate: "", qty: "1", gst: 0 })}>
                <Icon name="plus" /> Loose item
              </button>
              {d.lines.length > 0 && (
                <button type="button" className="btn-danger min-h-10" onClick={clearBill}>
                  <Icon name="trash" /> Clear bill
                </button>
              )}
            </div>
          </section>

          {/* Right: customer, payment, total */}
          <aside className="flex w-full shrink-0 flex-col gap-3 md:min-h-0 md:w-[300px] md:overflow-y-auto lg:w-[360px]">
            <div className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-line">
              <p className="text-[14px] font-bold">
                Customer <span className="font-normal text-muted">(mobile needed for points)</span>
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="label">Mobile number</span>
                  <input ref={phoneRef} className="field py-2" type="tel" inputMode="tel" autoComplete="off" value={d.phone} maxLength={14} onChange={(e) => setD({ ...d, phone: e.target.value })} placeholder="10 digits" />
                </label>
                <label>
                  <span className="label">Name</span>
                  <input className="field py-2" autoComplete="off" value={d.name} maxLength={80} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Customer name" />
                </label>
              </div>
              {regular && <p className="text-[13px] font-semibold text-emerald-800">Regular customer: {regular}</p>}
              {pts?.card && (
                <PointsPanel
                  phone={phone10}
                  billKey={() => {
                    if (d.billKey) return d.billKey;
                    const k = newKey();
                    setD((x) => ({ ...x, billKey: k }));
                    return k;
                  }}
                  billPaise={Math.max(0, br.subtotal - (parseRupees(d.discount) ?? 0))}
                  card={pts.card}
                  email={pts.email ?? null}
                  isOwner={role === "owner"}
                  used={d.points ?? null}
                  onUsed={(u) => setD((x) => ({ ...x, points: u, pointsPhone: phone10 }))}
                  onRemove={removePoints}
                />
              )}
              {pts && /^[6-9]\d{9}$/.test(phone10) && !pts.email && (
                <label className="block">
                  <span className="label">Email (optional, for points and offers)</span>
                  <input className="field py-2" type="email" inputMode="email" autoComplete="off" value={d.email ?? ""} maxLength={120} onChange={(e) => setD({ ...d, email: e.target.value })} placeholder="customer@gmail.com" />
                </label>
              )}
              {khata && khata.balance !== 0 && (
                <p className={`rounded-lg px-2.5 py-1.5 text-[13.5px] font-bold ${khata.balance > 0 ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-900"}`}>
                  {khata.balance > 0 ? `Udhaar baaki ${formatPaise(khata.balance)}` : `Advance ${formatPaise(-khata.balance)}`}
                  {khata.limit != null && <span className="font-semibold"> · limit {formatPaise(khata.limit)}</span>}
                </p>
              )}
              <div>
                <span className="label">Payment</span>
                <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Payment mode">
                  {PAYMENT_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={d.payment === m.id}
                      onClick={() => setD({ ...d, payment: m.id })}
                      className={`rounded-xl px-1 py-2.5 text-[14.5px] font-bold ring-1 ${d.payment === m.id ? (m.id === "credit" ? "bg-amber-500 text-amber-950 ring-amber-600" : "bg-brand-700 text-white ring-brand-800") : "bg-white ring-line hover:bg-page"}`}
                    >
                      {m.label} <span className="hidden text-[11px] opacity-70 xl:inline">{m.key}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1.5 rounded-2xl bg-white p-3 ring-1 ring-line text-[15px]">
              <div className="flex justify-between">
                <span>Items ({br.items} pcs)</span>
                <span className="font-semibold">{formatPaise(br.subtotal)}</span>
              </div>
              {pointsPaise > 0 && (
                <div className="flex justify-between text-amber-900">
                  <span>🎁 Points</span>
                  <span className="font-semibold">−{formatPaise(pointsPaise)}</span>
                </div>
              )}
              <label className="flex items-center justify-between gap-2">
                <span>Discount ₹</span>
                <input className="field w-28 py-1.5 text-right" inputMode="decimal" value={d.discount} onChange={(e) => setD({ ...d, discount: e.target.value })} placeholder="0" />
              </label>
              {br.roundOff !== 0 && (
                <div className="flex justify-between text-muted">
                  <span>Round off</span>
                  <span>
                    {br.roundOff > 0 ? "+" : "−"}
                    {formatPaise(Math.abs(br.roundOff))}
                  </span>
                </div>
              )}
              {br.tax > 0 && (
                <div className="flex justify-between text-[13px] text-muted">
                  <span>GST included</span>
                  <span>{formatPaise(br.tax)}</span>
                </div>
              )}
              <div className="flex items-end justify-between border-t border-line pt-2">
                <span className="text-[17px] font-bold">Total</span>
                <span className="font-display text-[34px] font-extrabold leading-none text-brand-800">{formatPaise(br.total)}</span>
              </div>
              {isCredit && (
                <div className="space-y-1.5 rounded-xl bg-amber-50 p-2.5 ring-1 ring-amber-200">
                  <label className="flex items-center justify-between gap-2">
                    <span className="font-semibold">Paid now ₹</span>
                    <input className="field w-28 py-1.5 text-right" inputMode="decimal" value={d.paidNow} onChange={(e) => setD({ ...d, paidNow: e.target.value })} placeholder="0" />
                  </label>
                  {paidNow > 0 && (
                    <div className="flex gap-1.5" role="radiogroup" aria-label="Paid now by">
                      {(["cash", "upi", "card"] as const).map((m) => (
                        <button key={m} type="button" role="radio" aria-checked={d.paidMode === m} onClick={() => setD({ ...d, paidMode: m })} className={`flex-1 rounded-lg py-1.5 text-[13px] font-bold ring-1 ${d.paidMode === m ? "bg-amber-500 text-amber-950 ring-amber-600" : "bg-white ring-amber-200"}`}>
                          {m.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-amber-950">
                    <span>On udhaar</span>
                    <span>{formatPaise(onKhata)}</span>
                  </div>
                  {khataAfter != null && (
                    <p className={`text-[13px] ${overLimit ? "font-bold text-rose-700" : "text-amber-900"}`}>
                      Total udhaar after this bill: {formatPaise(khataAfter)}
                      {overLimit && " (above limit)"}
                    </p>
                  )}
                  {(!/^[6-9]\d{9}$/.test(phone10) || d.name.trim().length < 2) && <p className="text-[13px] font-semibold text-rose-700">Fill the customer&apos;s mobile and name above.</p>}
                </div>
              )}
              {d.payment === "cash" && (
                <label className="flex items-center justify-between gap-2 pt-1">
                  <span>Cash given ₹</span>
                  <input className="field w-28 py-1.5 text-right" inputMode="decimal" value={d.cash} onChange={(e) => setD({ ...d, cash: e.target.value })} placeholder={paiseToRupeesInput(br.total)} />
                </label>
              )}
              {change != null && (
                <div className="flex justify-between rounded-xl bg-emerald-50 px-3 py-2 text-emerald-900">
                  <span className="font-bold">Return</span>
                  <span className="text-[20px] font-extrabold">{formatPaise(change)}</span>
                </div>
              )}
            </div>

            <button type="button" onClick={() => void save(true)} disabled={saving || !d.lines.length} className="btn-brand hidden min-h-14 text-[18px] md:inline-flex">
              <Icon name="check" /> {saving ? "Saving…" : "Save & Print"} <kbd className="text-[12px] opacity-80">F10</kbd>
            </button>
            <button type="button" onClick={() => void save(false)} disabled={saving || !d.lines.length} className="btn-plain">
              Save without printing <kbd className="text-[12px] text-muted">F9</kbd>
            </button>

            <details className="rounded-2xl bg-white p-3 text-[14px] ring-1 ring-line">
              <summary className="cursor-pointer font-semibold">Printer</summary>
              <div className="mt-2 space-y-2">
                <label className="flex items-center justify-between">
                  <span>Paper width</span>
                  <select
                    className="field w-28 py-1.5"
                    value={prefs.paper}
                    onChange={(e) => {
                      const p = { ...prefs, paper: Number(e.target.value) as PaperWidth };
                      setPrefs(p);
                      write(PREFS_KEY, p);
                    }}
                  >
                    <option value={80}>80 mm</option>
                    <option value={58}>58 mm</option>
                  </select>
                </label>
                <p className="hint">
                  To print without the print box, start Chrome on this computer with <code>--kiosk-printing</code> and set the thermal printer as default.
                </p>
                {!shop?.gstin && <p className="hint text-amber-800">No GSTIN in Shop settings, so bills print as “BILL” without the GST table.</p>}
              </div>
            </details>
          </aside>
        </div>
      )}

      {/* Phone: total + save always in reach */}
      {d.lines.length > 0 && !showBills && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-line bg-white px-3 py-2 pb-[max(.5rem,env(safe-area-inset-bottom))] shadow-[0_-8px_20px_-12px_rgba(0,0,0,.25)] md:hidden">
          <div className="min-w-0">
            <p className="text-[12px] text-muted">
              {br.items} pcs · {isCredit ? "UDHAAR" : d.payment.toUpperCase()}
            </p>
            <p className="font-display text-[24px] font-extrabold leading-none text-brand-800">{formatPaise(br.total)}</p>
          </div>
          <button type="button" onClick={() => void save(true)} disabled={saving} className="btn-brand ml-auto min-h-12 flex-1">
            <Icon name="check" /> {saving ? "Saving…" : "Save & Print"}
          </button>
        </div>
      )}

      {newItem && (
        <AddItemDialog
          start={newItem}
          isOwner={role === "owner"}
          onClose={() => (setNewItem(null), focusSearch())}
          onLoose={(n) => (setNewItem(null), setLoose({ name: n, rate: "", qty: "1", gst: 0 }))}
          onAdded={(it) => {
            setNewItem(null);
            addLine(it);
            void sync.sync();
            focusSearch();
          }}
        />
      )}

      {showBills && (
        <TodayBills
          isOwner={role === "owner"}
          pending={sync.pending}
          onClose={() => (setShowBills(false), focusSearch())}
          onReprint={(b) => printBill(b, true)}
          onReprintDraft={(x) => printDraft(x, true)}
          onChanged={() => (void sync.refreshPending(), void sync.sync(), refreshToday())}
        />
      )}
      {askPhone && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="ask-phone-title"
          onKeyDown={(e) => e.key === "Escape" && setAskPhone(null)}>
          <div className="animate-pop w-full max-w-sm rounded-3xl bg-white p-5 text-center shadow-xl">
            <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <Icon name="phone" className="size-7" strokeWidth={2.2} />
            </span>
            <h2 id="ask-phone-title" className="mt-3 font-display text-[21px] font-extrabold">Customer&apos;s mobile number?</h2>
            <p className="mt-1 text-[14.5px] text-muted">With a number the customer gets reward points and you can find this bill later. Without it, no points.</p>
            <div className="mt-4 grid gap-2">
              <button type="button" autoFocus className="btn-brand" onClick={() => (setAskPhone(null), setTimeout(() => phoneRef.current?.focus(), 0))}>
                <Icon name="phone" /> Add mobile number
              </button>
              <button type="button" className="btn-plain" onClick={() => void save(askPhone.print, true)}>
                Continue without number
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
