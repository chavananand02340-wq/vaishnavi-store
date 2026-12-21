"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ErrorBox, Spinner } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { useAsync } from "@/hooks/useAsync";
import { useTeam } from "@/state/team";
import { errorMessage } from "@/lib/errors";
import { formatPaise, paiseToRupeesInput } from "@/lib/money";
import { billLabel, parseRupees, whatsappLink, type MoneyMode } from "@/lib/pos";
import { istDate, istTime } from "@/lib/time";
import { cachedShopInfo } from "@/services/pos";
import { notifyPoints } from "@/services/points";
import {
  addLedgerEntry,
  cancelLedgerEntry,
  getStatement,
  listCustomers,
  receivePayment,
  saveCustomer,
  type CustomerFilter,
  type LedgerEntry,
  type Statement,
} from "@/services/udhaar";

const FILTERS: { id: CustomerFilter; label: string }[] = [
  { id: "due", label: "Udhaar baaki" },
  { id: "all", label: "All customers" },
  { id: "advance", label: "Advance" },
];
const KIND: Record<LedgerEntry["kind"], string> = { sale: "Udhaar bill", payment: "Received", opening: "Opening balance", adjust: "Correction" };
const shopName = () => cachedShopInfo()?.store_name ?? "Vaishnavi Store";

function reminderText(name: string, balance: number) {
  return `Namaste ${name} ji, ${shopName()} me aapka udhaar baaki ${formatPaise(balance)} hai. Kripya suvidha anusaar jama karein. Dhanyavaad 🙏`;
}

function Balance({ paise, big }: { paise: number; big?: boolean }) {
  const cls = paise > 0 ? "text-amber-800" : paise < 0 ? "text-emerald-700" : "text-muted";
  return (
    <span className={`font-extrabold ${cls} ${big ? "font-display text-[30px] leading-none" : "text-[17px]"}`}>
      {paise < 0 ? `Advance ${formatPaise(-paise)}` : formatPaise(paise)}
    </span>
  );
}

/** Add / edit customer. Staff can add; only the owner edits (and sets the limit). */
function CustomerForm({ initial, isOwner, onSaved, onCancel }: { initial: Statement | null; isOwner: boolean; onSaved: (id: string) => void; onCancel: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: initial?.name ?? "",
    phone: initial?.phone ?? "",
    address: initial?.address ?? "",
    limit: initial?.credit_limit_paise != null ? paiseToRupeesInput(initial.credit_limit_paise) : "",
    notes: initial?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const id = await saveCustomer({ id: initial?.id ?? null, name: f.name, phone: f.phone, address: f.address, creditLimit: f.limit.trim() ? parseRupees(f.limit) : null, notes: f.notes });
      toast(initial ? "Customer saved" : "Customer added");
      onSaved(id);
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-line"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="font-bold">{initial ? "Edit customer" : "New customer"}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label>
          <span className="label">Mobile number *</span>
          <input className="field py-2" type="tel" inputMode="tel" value={f.phone} maxLength={14} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </label>
        <label>
          <span className="label">Name *</span>
          <input className="field py-2" value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        <label className="sm:col-span-2">
          <span className="label">Address</span>
          <input className="field py-2" value={f.address} maxLength={300} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="Optional" />
        </label>
        {isOwner && (
          <label>
            <span className="label">Udhaar limit ₹</span>
            <input className="field py-2" inputMode="decimal" value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.value })} placeholder="No limit" />
          </label>
        )}
        <label className={isOwner ? "" : "sm:col-span-2"}>
          <span className="label">Note</span>
          <input className="field py-2" value={f.notes} maxLength={300} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="e.g. pays on the 1st" />
        </label>
      </div>
      <div className="flex gap-2">
        <button className="btn-brand flex-1" disabled={busy} type="submit">
          <Icon name="check" /> {busy ? "Saving…" : "Save"}
        </button>
        <button className="btn-plain" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function KhataPanel({ id, isOwner, onClose, onChanged }: { id: string; isOwner: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const st = useAsync(() => getStatement(id), [id]);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<MoneyMode>("cash");
  const [note, setNote] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [owner, setOwner] = useState<null | "opening" | "adjust" | "edit">(null);
  const [oAmount, setOAmount] = useState("");
  const [oSign, setOSign] = useState<1 | -1>(1);
  const [oNote, setONote] = useState("");
  const [lastPaid, setLastPaid] = useState<{ amount: number; balance: number } | null>(null);

  useEffect(() => {
    setLastPaid(null);
    setOwner(null);
  }, [id]);

  async function pay() {
    const p = parseRupees(amount);
    if (!p) return toast("Write the amount received.", "error");
    setBusy(true);
    try {
      const balance = await receivePayment(key, id, p, mode, note);
      toast(`Received ${formatPaise(p)} · baaki ${formatPaise(Math.max(balance, 0))}`);
      setLastPaid({ amount: p, balance });
      notifyPoints(st.data?.phone); // udhaar paid back earns points
      setAmount("");
      setNote("");
      setKey(crypto.randomUUID());
      st.reload();
      onChanged();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function ownerEntry() {
    const p = parseRupees(oAmount);
    if (!p || !owner || owner === "edit") return toast("Write the amount.", "error");
    setBusy(true);
    try {
      await addLedgerEntry(crypto.randomUUID(), id, owner, p * oSign, oNote);
      toast("Saved");
      setOwner(null);
      setOAmount("");
      setONote("");
      st.reload();
      onChanged();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function cancel(e: LedgerEntry) {
    const reason = window.prompt(`Cancel this ${KIND[e.kind].toLowerCase()} of ${formatPaise(Math.abs(e.amount_paise))}?\n\nReason:`);
    if (reason == null) return;
    try {
      await cancelLedgerEntry(e.id, reason);
      toast("Entry cancelled");
      st.reload();
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  const s = st.data;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onClose} className="btn-plain min-h-10 px-3 lg:hidden">
          <Icon name="left" /> Back
        </button>
        <span className="flex-1" />
      </div>
      {st.loading && !s ? (
        <Spinner />
      ) : st.error || !s ? (
        <ErrorBox text={st.error ?? "Couldn't load."} retry={st.reload} />
      ) : owner === "edit" ? (
        <CustomerForm initial={s} isOwner={isOwner} onCancel={() => setOwner(null)} onSaved={() => (setOwner(null), st.reload(), onChanged())} />
      ) : (
        <>
          <section className="rounded-2xl bg-white p-4 ring-1 ring-line">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[20px] font-extrabold leading-tight">{s.name}</p>
                <p className="text-[14px] text-muted">
                  <a href={`tel:${s.phone}`} className="font-semibold text-ink underline">
                    {s.phone}
                  </a>
                  {s.address ? ` · ${s.address}` : ""}
                </p>
                {s.notes && <p className="text-[13px] text-muted">{s.notes}</p>}
              </div>
              {isOwner && (
                <button type="button" className="btn-plain min-h-9 px-2.5" onClick={() => setOwner("edit")} aria-label="Edit customer">
                  <Icon name="edit" />
                </button>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div>
                <p className="text-[13px] font-semibold text-muted">Balance</p>
                <Balance paise={Number(s.balance_paise)} big />
                {s.credit_limit_paise != null && <p className="text-[12.5px] text-muted">Limit {formatPaise(s.credit_limit_paise)}</p>}
              </div>
              <span className="flex-1" />
              {Number(s.balance_paise) > 0 && (
                <a className="btn min-h-10 bg-emerald-600 px-3 text-white hover:bg-emerald-700" href={whatsappLink(s.phone, reminderText(s.name, Number(s.balance_paise)))} target="_blank" rel="noreferrer">
                  <Icon name="chat" /> WhatsApp reminder
                </a>
              )}
            </div>
          </section>

          {/* Money received */}
          <form
            className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-line"
            onSubmit={(e) => {
              e.preventDefault();
              void pay();
            }}
          >
            <p className="font-bold">Money received</p>
            <div className="flex flex-wrap gap-2">
              <input className="field w-32 py-2 text-right text-[18px] font-bold" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₹ 0" aria-label="Amount received" />
              {Number(s.balance_paise) > 0 && (
                <button type="button" className="btn-plain min-h-10 px-3 text-[14px]" onClick={() => setAmount(paiseToRupeesInput(Number(s.balance_paise)))}>
                  Full {formatPaise(Number(s.balance_paise))}
                </button>
              )}
            </div>
            <div className="flex gap-1.5" role="radiogroup" aria-label="Received by">
              {(["cash", "upi", "card"] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`flex-1 rounded-lg py-2 text-[14px] font-bold ring-1 ${mode === m ? "bg-brand-700 text-white ring-brand-800" : "bg-white ring-line"}`}>
                  {m.toUpperCase()}
                </button>
              ))}
            </div>
            <input className="field py-2" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" />
            <button className="btn-brand w-full" disabled={busy} type="submit">
              <Icon name="check" /> {busy ? "Saving…" : "Save payment"}
            </button>
            {lastPaid && (
              <a
                className="btn-plain w-full text-emerald-800"
                target="_blank"
                rel="noreferrer"
                href={whatsappLink(
                  s.phone,
                  `Namaste ${s.name} ji, ${shopName()} me ${formatPaise(lastPaid.amount)} mil gaye, dhanyavaad. ${lastPaid.balance > 0 ? `Baaki udhaar: ${formatPaise(lastPaid.balance)}.` : "Ab koi udhaar baaki nahi hai."}`,
                )}
              >
                <Icon name="chat" /> Send receipt on WhatsApp
              </a>
            )}
          </form>

          {isOwner && (
            <section className="rounded-2xl bg-white p-3 ring-1 ring-line">
              {owner == null ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-plain min-h-10 flex-1 text-[14px]" onClick={() => (setOwner("opening"), setOSign(1))}>
                    <Icon name="plus" /> Opening balance
                  </button>
                  <button type="button" className="btn-plain min-h-10 flex-1 text-[14px]" onClick={() => (setOwner("adjust"), setOSign(-1))}>
                    <Icon name="edit" /> Correction
                  </button>
                </div>
              ) : (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void ownerEntry();
                  }}
                >
                  <p className="font-bold">{owner === "opening" ? "Opening balance (from the old register)" : "Correction"}</p>
                  <div className="flex gap-1.5" role="radiogroup" aria-label="Direction">
                    {([1, -1] as const).map((sg) => (
                      <button key={sg} type="button" role="radio" aria-checked={oSign === sg} onClick={() => setOSign(sg)} className={`flex-1 rounded-lg py-2 text-[13.5px] font-bold ring-1 ${oSign === sg ? "bg-slate-700 text-white ring-slate-800" : "bg-white ring-line"}`}>
                        {sg === 1 ? "Customer owes (+)" : "Shop owes / reduce (−)"}
                      </button>
                    ))}
                  </div>
                  <input className="field py-2 text-right font-bold" inputMode="decimal" value={oAmount} onChange={(e) => setOAmount(e.target.value)} placeholder="₹ 0" aria-label="Amount" />
                  <input className="field py-2" value={oNote} maxLength={200} onChange={(e) => setONote(e.target.value)} placeholder={owner === "adjust" ? "Reason (needed)" : "Note (optional)"} />
                  <div className="flex gap-2">
                    <button className="btn-brand flex-1" disabled={busy} type="submit">
                      Save
                    </button>
                    <button className="btn-plain" type="button" onClick={() => setOwner(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}

          <section className="rounded-2xl bg-white ring-1 ring-line">
            <p className="border-b border-line px-3 py-2.5 font-bold">Khata ({s.entries.length} entries)</p>
            {s.entries.length ? (
              <ul className="divide-y divide-line">
                {[...s.entries].reverse().map((e) => (
                  <li key={e.id} className={`flex gap-3 px-3 py-2.5 text-[14px] ${e.status === "cancelled" ? "opacity-55" : ""}`}>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">
                        {KIND[e.kind]}
                        {e.bill_no != null && ` · ${billLabel(e.bill_no)}`}
                        {e.mode && ` · ${e.mode.toUpperCase()}`}
                        {e.status === "cancelled" && <span className="ml-1 rounded bg-rose-100 px-1 text-[11.5px] font-extrabold text-rose-800">CANCELLED</span>}
                      </p>
                      <p className="text-[12.5px] text-muted">
                        {istDate(e.at)} {istTime(e.at)}
                        {e.note ? ` · ${e.note}` : ""}
                        {e.cancel_reason ? ` · ${e.cancel_reason}` : ""}
                      </p>
                      {isOwner && e.status === "done" && e.kind !== "sale" && !e.bill_id && (
                        <button type="button" className="text-[12.5px] font-bold text-rose-700 underline" onClick={() => void cancel(e)}>
                          Cancel entry
                        </button>
                      )}
                    </div>
                    <div className="text-right">
                      <p className={`font-extrabold ${e.amount_paise > 0 ? "text-amber-800" : "text-emerald-700"} ${e.status === "cancelled" ? "line-through" : ""}`}>
                        {e.amount_paise > 0 ? "+" : "−"}
                        {formatPaise(Math.abs(e.amount_paise))}
                      </p>
                      {e.status === "done" && e.running_paise != null && <p className="text-[12px] text-muted">bal {formatPaise(Number(e.running_paise))}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-3 py-6 text-center text-muted">No entries yet.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** Udhaar khata for the counter (owner + staff). */
export default function UdhaarPage() {
  const { role } = useTeam();
  const isOwner = role === "owner";
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<CustomerFilter>("due");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);
  const list = useAsync(() => listCustomers(q, q ? "all" : filter, 0, 200), [q, filter]);

  return (
    <div className="flex min-h-dvh flex-col bg-page">
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-white px-3 py-2 lg:px-4">
        <Link href="/pos" className="btn-plain min-h-10 px-3">
          <Icon name="left" /> Billing
        </Link>
        <h1 className="font-display text-[19px] font-bold">Udhaar khata</h1>
        <span className="flex-1" />
        {list.data && (
          <span className="text-[14px] text-muted">
            Total baaki <b className="text-amber-800">{formatPaise(Number(list.data.due_paise))}</b> · {list.data.due_customers} customers
          </span>
        )}
      </header>

      <div className="mx-auto flex w-full max-w-6xl flex-1 gap-4 p-3 lg:p-4">
        <section className={`w-full space-y-3 lg:block lg:w-[42%] ${open || adding ? "hidden" : ""}`}>
          <div className="flex gap-2">
            <input className="field flex-1 py-2.5" placeholder="Search name or mobile" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search customers" />
            <button type="button" className="btn-brand min-h-11 px-3" onClick={() => (setAdding(true), setOpen(null))}>
              <Icon name="plus" /> <span className="hidden sm:inline">Customer</span>
            </button>
          </div>
          {!q && (
            <div className="no-scrollbar flex gap-2 overflow-x-auto">
              {FILTERS.map((f) => (
                <button key={f.id} type="button" onClick={() => setFilter(f.id)} className={`shrink-0 rounded-full px-3.5 py-1.5 text-[14px] font-bold ring-1 ${filter === f.id ? "bg-amber-500 text-amber-950 ring-amber-600" : "bg-white ring-line"}`}>
                  {f.label}
                </button>
              ))}
            </div>
          )}
          {list.loading && !list.data ? (
            <Spinner />
          ) : list.error || !list.data ? (
            <ErrorBox text={list.error ?? "Couldn't load."} retry={list.reload} />
          ) : list.data.rows.length ? (
            <ul className="space-y-2">
              {list.data.rows.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => (setOpen(c.id), setAdding(false))}
                    className={`flex w-full items-center gap-3 rounded-2xl bg-white px-3 py-2.5 text-left ring-1 ${open === c.id ? "ring-2 ring-amber-400" : "ring-line"}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{c.name}</span>
                      <span className="block text-[13px] text-muted">
                        {c.phone}
                        {c.last_payment_at ? ` · paid ${istDate(c.last_payment_at)}` : c.last_at ? ` · since ${istDate(c.last_at)}` : ""}
                      </span>
                    </span>
                    <Balance paise={Number(c.balance_paise)} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl bg-white px-4 py-8 text-center text-muted ring-1 ring-line">
              {q ? "No customer found." : filter === "due" ? "Koi udhaar baaki nahi. 🎉" : "No customers yet."}
            </p>
          )}
        </section>

        <section className={`min-w-0 flex-1 ${open || adding ? "" : "hidden lg:block"}`}>
          {adding ? (
            <CustomerForm initial={null} isOwner={isOwner} onCancel={() => setAdding(false)} onSaved={(id) => (setAdding(false), setOpen(id), list.reload())} />
          ) : open ? (
            <KhataPanel id={open} isOwner={isOwner} onClose={() => setOpen(null)} onChanged={list.reload} />
          ) : (
            <p className="rounded-2xl border-2 border-dashed border-line px-4 py-12 text-center text-muted">Choose a customer to see their khata and record money received.</p>
          )}
        </section>
      </div>
    </div>
  );
}
