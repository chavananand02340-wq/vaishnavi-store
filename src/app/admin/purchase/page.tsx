"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardTitle, ErrorBox, PageTitle, Spinner } from "@/components/admin/AdminUI";
import { ItemSearch } from "@/components/pos/ItemSearch";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { usePosSync } from "@/hooks/usePosSync";
import { readJson, write } from "@/lib/browser-storage";
import { errorMessage } from "@/lib/errors";
import { formatPaise, paiseToRupeesInput } from "@/lib/money";
import { GST_RATES, istDay, parseRupees, STOCK_KINDS, stockTotals, type PosItem, type StockKind, type StockLine } from "@/lib/pos";
import { istDate, istTime } from "@/lib/time";
import { cachedShopInfo } from "@/services/pos";
import { cancelStockDoc, listParties, listStockDocs, saveStockDoc, type DocDraft, type StockDoc } from "@/services/stock";

const DRAFT_KEY = "vs-stock-draft";
const newDraft = (kind: StockKind = "purchase"): DocDraft => ({ key: crypto.randomUUID(), kind, lines: [], party: "", gstin: "", refNo: "", refDate: istDay(0), notes: "" });
const KIND_STYLE: Record<StockKind, string> = {
  purchase: "bg-teal-100 text-teal-900",
  challan_in: "bg-sky-100 text-sky-900",
  challan_out: "bg-amber-100 text-amber-900",
};
const kindLabel = (k: StockKind) => STOCK_KINDS.find((x) => x.id === k)?.label ?? k;

/** Rupee box that saves on blur (empty allowed when `optional`). */
function MoneyBox({ value, onSave, label, optional, className = "" }: { value: number | null; onSave: (v: number | null) => void; label: string; optional?: boolean; className?: string }) {
  const shown = value == null ? "" : paiseToRupeesInput(value);
  const [t, setT] = useState(shown);
  useEffect(() => setT(shown), [shown]);
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      value={t}
      placeholder={optional ? "—" : "0"}
      onChange={(e) => setT(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => {
        if (optional && t.trim() === "") return onSave(null);
        const v = parseRupees(t);
        if (v == null) setT(shown);
        else onSave(v);
      }}
      className={`h-10 rounded-lg border border-line bg-white px-2 text-right text-[15px] font-bold outline-none focus:border-teal-600 ${className}`}
    />
  );
}

function LineEditor({ l, kind, onChange, onRemove }: { l: StockLine; kind: StockKind; onChange: (p: Partial<StockLine>) => void; onRemove: () => void }) {
  const isIn = kind !== "challan_out";
  const amount = l.rate * l.qty;
  return (
    <li className="rounded-2xl bg-white p-3 ring-1 ring-line">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-tight">
            {l.name} {l.label && l.label !== "1 pc" && <span className="font-semibold text-muted">{l.label}</span>}
          </p>
          {!isIn && l.qty > l.stock ? (
            <p className="text-[12.5px] font-bold text-rose-700">Only {l.stock} in stock: lower the quantity, or fix the stock in Items &amp; stock first.</p>
          ) : (
            <p className="text-[12.5px] text-muted">
              Stock now {l.stock} → <b className="text-ink">{isIn ? l.stock + l.qty : l.stock - l.qty}</b>
            </p>
          )}
        </div>
        <button type="button" onClick={onRemove} className="-m-1 flex size-9 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50" aria-label={`Remove ${l.name}`}>
          <Icon name="x" className="size-5" strokeWidth={2.6} />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        <label className="text-[12.5px] font-semibold text-muted">
          Qty
          <input
            aria-label={`Quantity of ${l.name}`}
            inputMode="numeric"
            value={l.qty}
            onChange={(e) => onChange({ qty: Math.min(Math.max(Number(e.target.value.replace(/\D/g, "")) || 0, 0), 100000) })}
            onBlur={() => l.qty < 1 && onChange({ qty: 1 })}
            className="mt-0.5 h-10 w-full rounded-lg border border-line px-2 text-right text-[15px] font-bold"
          />
        </label>
        <label className="text-[12.5px] font-semibold text-muted">
          Rate ₹ {kind === "purchase" ? "(no GST)" : "(optional)"}
          <MoneyBox value={kind === "purchase" || l.rate ? l.rate : null} optional={kind !== "purchase"} onSave={(v) => onChange({ rate: v ?? 0 })} label={`Rate for ${l.name}`} className="mt-0.5 w-full" />
        </label>
        <label className="text-[12.5px] font-semibold text-muted">
          GST %
          <select value={l.gst} onChange={(e) => onChange({ gst: Number(e.target.value) })} className="mt-0.5 h-10 w-full rounded-lg border border-line bg-white px-2 text-[15px] font-bold">
            {GST_RATES.map((g) => (
              <option key={g} value={g}>
                {g}%
              </option>
            ))}
          </select>
        </label>
        {isIn && (
          <>
            <label className="text-[12.5px] font-semibold text-muted">
              New MRP ₹
              <MoneyBox value={l.mrp} optional onSave={(v) => onChange({ mrp: v })} label={`New MRP for ${l.name}`} className="mt-0.5 w-full" />
            </label>
            <label className="text-[12.5px] font-semibold text-muted">
              New sale rate ₹
              <MoneyBox value={l.sale} optional onSave={(v) => onChange({ sale: v })} label={`New sale rate for ${l.name}`} className="mt-0.5 w-full" />
            </label>
          </>
        )}
        <div className="flex flex-col justify-end text-right">
          <span className="text-[12.5px] font-semibold text-muted">Amount</span>
          <span className="text-[17px] font-extrabold">{formatPaise(amount)}</span>
          {l.gst > 0 && amount > 0 && <span className="text-[12px] text-muted">+ GST {formatPaise(Math.round((amount * l.gst) / 100))}</span>}
        </div>
      </div>
    </li>
  );
}

function DocRow({ d, onCancel }: { d: StockDoc; onCancel: (d: StockDoc) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={`overflow-hidden rounded-2xl bg-white ring-1 ring-line ${d.status === "cancelled" ? "opacity-70" : ""}`}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={`rounded-md px-1.5 py-0.5 text-[11.5px] font-extrabold ${KIND_STYLE[d.kind]}`}>{kindLabel(d.kind).toUpperCase()}</span>
            <span className="font-bold">#{d.doc_no}</span>
            {d.igst && <span className="rounded-md bg-violet-100 px-1.5 py-0.5 text-[11.5px] font-extrabold text-violet-900">IGST</span>}
            {d.status === "cancelled" && <span className="rounded-md bg-rose-100 px-1.5 py-0.5 text-[11.5px] font-extrabold text-rose-800">CANCELLED</span>}
            <span className="text-[13px] text-muted">
              {istDate(d.doc_date)} {istTime(d.doc_date)}
            </span>
          </span>
          <span className="block truncate text-[13.5px] text-muted">
            {[d.party_name, d.ref_no && `Bill ${d.ref_no}`, `${d.item_count} pcs`].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="font-extrabold">{d.total_paise ? formatPaise(d.total_paise) : "—"}</span>
        <Icon name="right" className={`size-4 shrink-0 text-muted transition ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div className="border-t border-line bg-page/50 px-3 py-3 text-[14px]">
          <ul className="divide-y divide-line rounded-xl bg-white ring-1 ring-line">
            {d.items.map((i) => (
              <li key={i.id} className="flex gap-2 px-2.5 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold leading-tight">{i.product_name}</span>
                  <span className="block text-[12.5px] text-muted">
                    {i.qty} × {formatPaise(i.rate_paise)} · GST {Number(i.gst_rate)}%{i.hsn_code ? ` · HSN ${i.hsn_code}` : ""}
                  </span>
                </span>
                <span className="font-bold">{formatPaise(Number(i.taxable_paise) + Number(i.tax_paise))}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 space-y-0.5">
            <p className="flex justify-between"><span className="text-muted">Without GST</span><span>{formatPaise(d.taxable_paise)}</span></p>
            <p className="flex justify-between"><span className="text-muted">GST</span><span>{formatPaise(d.tax_paise)}</span></p>
            <p className="flex justify-between font-extrabold"><span>Total</span><span>{formatPaise(d.total_paise)}</span></p>
          </div>
          {d.notes && <p className="mt-1 text-muted">Note: {d.notes}</p>}
          {d.cancel_reason && <p className="mt-1 text-rose-700">Cancel reason: {d.cancel_reason}</p>}
          {d.status === "done" && (
            <button type="button" className="btn-danger mt-3 min-h-10 w-full" onClick={() => onCancel(d)}>
              <Icon name="x" /> Cancel this entry (stock {d.kind === "challan_out" ? "comes back" : "goes back out"})
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** Owner: goods coming in (purchase / challan in) and going out (challan out). */
export default function PurchasePage() {
  const toast = useToast();
  const sync = usePosSync();
  const searchRef = useRef<HTMLInputElement>(null);
  const [d, setD] = useState<DocDraft>(newDraft);
  const [saving, setSaving] = useState(false);
  const [range, setRange] = useState(30);
  const { run } = useAction();

  useEffect(() => {
    const saved = readJson<DocDraft | null>(DRAFT_KEY, null);
    if (saved?.key) setD(saved);
  }, []);
  useEffect(() => {
    write(DRAFT_KEY, d.lines.length || d.party ? d : null);
  }, [d]);

  const parties = useAsync(listParties);
  const docs = useAsync(() => listStockDocs(istDay(-range), istDay(0)), [range]);
  const totals = useMemo(() => stockTotals(d.lines), [d.lines]);
  const kind = STOCK_KINDS.find((k) => k.id === d.kind)!;
  // Supplier from another state (GSTIN first 2 digits differ from the shop's): IGST instead of CGST + SGST.
  const shopGstin = cachedShopInfo()?.gstin ?? null;
  const igst = d.kind === "purchase" && /^\d{2}/.test(d.gstin) && !!shopGstin && d.gstin.slice(0, 2) !== shopGstin.slice(0, 2);

  function add(it: PosItem, qty: number) {
    setD((x) => {
      const i = x.lines.findIndex((l) => l.variantId === it.id);
      if (i >= 0) {
        const lines = [...x.lines];
        lines[i] = { ...lines[i], qty: lines[i].qty + qty };
        return { ...x, lines };
      }
      return { ...x, lines: [...x.lines, { key: crypto.randomUUID(), variantId: it.id, name: it.n, label: it.l, qty, rate: 0, gst: Number(it.g) || 0, mrp: null, sale: null, stock: it.s }] };
    });
  }

  function pickParty(name: string) {
    const p = parties.data?.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    setD((x) => ({ ...x, party: name, gstin: p?.gstin && !x.gstin ? p.gstin : x.gstin }));
  }

  async function save() {
    if (!d.lines.length) return toast("Add at least one item.", "error");
    if (d.kind === "purchase" && !d.party.trim()) return toast("Write the supplier name.", "error");
    const noRate = d.kind === "purchase" ? d.lines.find((l) => !l.rate) : null;
    if (noRate) return toast(`Write the purchase rate for ${noRate.name}.`, "error");
    const over = d.kind === "challan_out" ? d.lines.find((l) => l.qty > l.stock) : null;
    if (over) return toast(`${over.name}: only ${over.stock} in stock.`, "error");
    setSaving(true);
    try {
      const doc = await saveStockDoc(d);
      toast(`${kindLabel(doc.kind)} #${doc.doc_no} saved · stock updated`);
      setD(newDraft(d.kind));
      docs.reload();
      parties.reload();
      void sync.sync();
      searchRef.current?.focus();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setSaving(false);
    }
  }

  function cancel(doc: StockDoc) {
    const reason = window.prompt(`Cancel ${kindLabel(doc.kind)} #${doc.doc_no}? Stock will be reversed.\n\nReason:`);
    if (reason == null) return;
    void run("cancel", () => cancelStockDoc(doc.id, reason), { success: "Cancelled, stock reversed", onSuccess: () => (docs.reload(), void sync.sync()) });
  }

  return (
    <div className="space-y-4 pb-24 lg:pb-0">
      <PageTitle title="Purchase & challan" hue="products" icon="truck" />

      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Entry type">
        {STOCK_KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={d.kind === k.id}
            onClick={() => setD({ ...d, kind: k.id })}
            className={`rounded-xl px-2 py-2.5 text-[15px] font-bold ring-1 ${d.kind === k.id ? "bg-teal-600 text-white ring-teal-700" : "bg-white ring-line"}`}
          >
            {k.label}
          </button>
        ))}
      </div>
      <p className="-mt-2 text-[13.5px] text-muted">{kind.hint}</p>

      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="sm:col-span-2 lg:col-span-1">
            <span className="label">{d.kind === "challan_out" ? "Sent to (optional)" : `Supplier${d.kind === "purchase" ? " *" : " (optional)"}`}</span>
            <input className="field py-2.5" list="vs-parties" value={d.party} onChange={(e) => pickParty(e.target.value)} placeholder="e.g. Shree Traders" />
            <datalist id="vs-parties">
              {parties.data?.map((p) => <option key={p.id} value={p.name} />)}
            </datalist>
          </label>
          {d.kind === "purchase" && (
            <label>
              <span className="label">Supplier GSTIN</span>
              <input className="field py-2.5" value={d.gstin} maxLength={15} onChange={(e) => setD({ ...d, gstin: e.target.value.toUpperCase() })} placeholder="Optional" />
            </label>
          )}
          <label>
            <span className="label">{d.kind === "purchase" ? "Supplier bill no." : "Challan no."}</span>
            <input className="field py-2.5" value={d.refNo} maxLength={40} onChange={(e) => setD({ ...d, refNo: e.target.value })} placeholder="Optional" />
          </label>
          <label>
            <span className="label">{d.kind === "purchase" ? "Bill date" : "Date"}</span>
            <input className="field py-2.5" type="date" value={d.refDate} max={istDay(0)} onChange={(e) => setD({ ...d, refDate: e.target.value })} />
          </label>
        </div>
      </Card>

      {sync.loading && !sync.catalog ? (
        <p className="text-[14px] text-muted">Loading items… {sync.progress.toLocaleString("en-IN")}</p>
      ) : (
        <ItemSearch ref={searchRef} index={sync.index} onPick={add} onNotFound={(c) => toast(`Barcode ${c} not found. Add the item in Items & stock first.`, "error")} onLoose={() => toast("Only items in the system can be added here. Import or add the item first.", "error")} />
      )}

      {d.lines.length > 0 ? (
        <ul className="space-y-2">
          {d.lines.map((l) => (
            <LineEditor
              key={l.key}
              l={l}
              kind={d.kind}
              onChange={(p) => setD((x) => ({ ...x, lines: x.lines.map((y) => (y.key === l.key ? { ...y, ...p } : y)) }))}
              onRemove={() => setD((x) => ({ ...x, lines: x.lines.filter((y) => y.key !== l.key) }))}
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border-2 border-dashed border-line bg-white/60 p-5 text-center text-muted">Scan or search the items on the {d.kind === "purchase" ? "supplier bill" : "challan"}.</p>
      )}

      {d.lines.length > 0 && (
        <Card>
          <label className="mb-3 block">
            <span className="label">Note</span>
            <input className="field py-2" value={d.notes} maxLength={300} onChange={(e) => setD({ ...d, notes: e.target.value })} placeholder="Optional, e.g. damaged in transport" />
          </label>
          <div className="space-y-1 text-[15px]">
            <p className="flex justify-between"><span className="text-muted">Items</span><span>{totals.items} pcs</span></p>
            <p className="flex justify-between"><span className="text-muted">Without GST</span><span>{formatPaise(totals.taxable)}</span></p>
            {totals.gst.filter((g) => g.tax > 0).map((g) => (
              <p key={g.rate} className="flex justify-between text-[13.5px]"><span className="text-muted">GST {g.rate}% ({igst ? "IGST" : "CGST + SGST"})</span><span>{formatPaise(g.tax)}</span></p>
            ))}
            <p className="flex justify-between border-t border-line pt-2 text-[19px] font-extrabold"><span>Total</span><span>{formatPaise(totals.total)}</span></p>
          </div>
          <div className="mt-3 hidden gap-2 lg:flex">
            <button type="button" className="btn-brand flex-1" disabled={saving} onClick={() => void save()}>
              <Icon name="check" /> {saving ? "Saving…" : `Save ${kind.label.toLowerCase()} & update stock`}
            </button>
            <button type="button" className="btn-danger" onClick={() => window.confirm("Clear this entry?") && setD(newDraft(d.kind))}>
              <Icon name="trash" /> Clear
            </button>
          </div>
          <button type="button" className="btn-danger mt-3 w-full lg:hidden" onClick={() => window.confirm("Clear this entry?") && setD(newDraft(d.kind))}>
            <Icon name="trash" /> Clear
          </button>
        </Card>
      )}

      {/* Phone: save always in reach (above the owner tab bar) */}
      {d.lines.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(3.6rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-3 border-t border-line bg-white px-3 py-2 lg:hidden">
          <div>
            <p className="text-[12px] text-muted">{totals.items} pcs · {kind.label}</p>
            <p className="text-[20px] font-extrabold leading-none">{formatPaise(totals.total)}</p>
          </div>
          <button type="button" className="btn-brand ml-auto flex-1" disabled={saving} onClick={() => void save()}>
            <Icon name="check" /> {saving ? "Saving…" : "Save"}
          </button>
        </div>
      )}

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <CardTitle>Recent entries</CardTitle>
          <span className="flex-1" />
          <select className="field w-auto py-1.5 text-[14px]" value={range} onChange={(e) => setRange(Number(e.target.value))} aria-label="Period">
            <option value={0}>Today</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </div>
        {docs.loading && !docs.data ? (
          <Spinner />
        ) : docs.error || !docs.data ? (
          <ErrorBox text={docs.error ?? "Couldn't load."} retry={docs.reload} />
        ) : docs.data.length ? (
          <ul className="space-y-2">
            {docs.data.map((x) => (
              <DocRow key={x.id} d={x} onCancel={cancel} />
            ))}
          </ul>
        ) : (
          <p className="py-4 text-center text-muted">No entries in this period.</p>
        )}
      </Card>
    </div>
  );
}
