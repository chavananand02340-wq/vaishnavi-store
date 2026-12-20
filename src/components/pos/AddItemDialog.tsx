"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { BarcodeInput } from "@/components/ui/BarcodeInput";
import { useToast } from "@/components/ui/Toast";
import { errorMessage } from "@/lib/errors";
import { GST_RATES, parseRupees, type PosItem } from "@/lib/pos";
import { addNewItem } from "@/services/pos";

type Form = { name: string; label: string; price: string; mrp: string; gst: number; hsn: string; barcode: string; code: string; purchase: string; stock: string; group: string; online: boolean };

/** Form text → item, or a message the cashier can act on. Pure (unit-tested). */
export function checkNewItem(f: Form): { error: string } | { item: Parameters<typeof addNewItem>[1] } {
  const name = f.name.trim().replace(/\s+/g, " ");
  if (name.length < 2) return { error: "Write the item name." };
  const price = parseRupees(f.price);
  if (price == null || price <= 0) return { error: "Write the sale rate in rupees." };
  const mrp = f.mrp.trim() ? parseRupees(f.mrp) : null;
  if (f.mrp.trim() && (mrp == null || mrp <= 0)) return { error: "MRP isn't a valid amount." };
  if (mrp != null && mrp < price) return { error: "Sale rate is more than MRP." };
  const purchase = f.purchase.trim() ? parseRupees(f.purchase) : null;
  if (f.purchase.trim() && purchase == null) return { error: "Purchase rate isn't a valid amount." };
  const stock = f.stock.trim() === "" ? 0 : Number(f.stock);
  if (!Number.isInteger(stock) || stock < 0 || stock > 999999) return { error: "Stock must be a whole number, 0 or more." };
  const hsn = f.hsn.replace(/\D/g, "");
  if (hsn && (hsn.length < 2 || hsn.length > 8)) return { error: "HSN code should be 2 to 8 digits." };
  if (f.barcode && f.barcode.length < 3) return { error: "Barcode looks too short." };
  return {
    item: { name, label: f.label.trim() || "1 pc", price, mrp, gst: f.gst, hsn, barcode: f.barcode, code: f.code.trim(), purchase, stock, group: f.group.trim(), online: f.online },
  };
}

/**
 * New item from the billing screen (or Items & stock). Owner and staff can add;
 * only the owner can put it on the website or enter the purchase rate.
 */
export function AddItemDialog({
  start,
  isOwner,
  onAdded,
  onClose,
  onLoose,
}: {
  start?: { name?: string; barcode?: string };
  isOwner: boolean;
  onAdded: (item: PosItem) => void;
  onClose: () => void;
  /** Billing screen only: "bill it as a loose item instead". */
  onLoose?: (name: string) => void;
}) {
  const toast = useToast();
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<PosItem | null>(null);
  const [f, setF] = useState<Form>({
    name: start?.name ?? "",
    label: "",
    price: "",
    mrp: "",
    gst: 0,
    hsn: "",
    barcode: start?.barcode ?? "",
    code: "",
    purchase: "",
    stock: "",
    group: "",
    online: false,
  });
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const text = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value as never);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setExisting(null);
    const c = checkNewItem(f);
    if ("error" in c) return setError(c.error);
    setError(null);
    setBusy(true);
    try {
      const r = await addNewItem(key, c.item);
      if (r.ok) {
        toast(r.duplicate ? "Item was already added" : `${r.item.n} added`, "ok");
        onAdded(r.item);
      } else {
        setError(r.message);
        if (r.item) setExisting(r.item);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const id = (k: string) => `new-item-${k}`;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-item-title"
        onSubmit={(e) => void submit(e)}
        className="flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:max-w-2xl sm:rounded-3xl"
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3 sm:px-5">
          <h2 id="new-item-title" className="font-display text-[20px] font-extrabold">
            New item
          </h2>
          <button type="button" onClick={onClose} className="flex size-10 items-center justify-center rounded-full hover:bg-page" aria-label="Close">
            <Icon name="x" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-2 gap-3 overflow-y-auto p-4 sm:grid-cols-4 sm:p-5">
          <label className="col-span-2 sm:col-span-3" htmlFor={id("name")}>
            <span className="label">Item name *</span>
            <input ref={first} id={id("name")} className="field" value={f.name} onChange={text("name")} maxLength={120} placeholder="Lizol Floral Floor Cleaner" />
          </label>
          <label className="col-span-2 sm:col-span-1" htmlFor={id("label")}>
            <span className="label">Size</span>
            <input id={id("label")} className="field" value={f.label} onChange={text("label")} maxLength={40} placeholder="500 ml" />
          </label>
          <label htmlFor={id("price")}>
            <span className="label">Sale rate ₹ *</span>
            <input id={id("price")} className="field" inputMode="decimal" value={f.price} onChange={text("price")} placeholder="105" />
          </label>
          <label htmlFor={id("mrp")}>
            <span className="label">MRP ₹</span>
            <input id={id("mrp")} className="field" inputMode="decimal" value={f.mrp} onChange={text("mrp")} placeholder="109" />
          </label>
          <label htmlFor={id("gst")}>
            <span className="label">GST %</span>
            <select id={id("gst")} className="field" value={f.gst} onChange={(e) => set("gst", Number(e.target.value))}>
              {GST_RATES.map((g) => (
                <option key={g} value={g}>
                  {g}%
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={id("stock")}>
            <span className="label">Stock now</span>
            <input id={id("stock")} className="field" inputMode="numeric" value={f.stock} onChange={text("stock")} placeholder="0" />
          </label>
          <div className="col-span-2">
            <label className="label" htmlFor={id("barcode")}>
              Barcode
            </label>
            <BarcodeInput id={id("barcode")} value={f.barcode} onChange={(v) => set("barcode", v)} />
          </div>
          <label htmlFor={id("code")}>
            <span className="label">Item code</span>
            <input id={id("code")} className="field" value={f.code} onChange={text("code")} maxLength={40} placeholder="Trade Soft code" />
          </label>
          <label htmlFor={id("hsn")}>
            <span className="label">HSN</span>
            <input id={id("hsn")} className="field" inputMode="numeric" value={f.hsn} onChange={text("hsn")} maxLength={8} placeholder="3402" />
          </label>
          <label className="col-span-2" htmlFor={id("group")}>
            <span className="label">Group / category</span>
            <input id={id("group")} className="field" value={f.group} onChange={text("group")} maxLength={60} placeholder="Cleaning" />
          </label>
          {isOwner && (
            <label htmlFor={id("purchase")} className="col-span-2 sm:col-span-1">
              <span className="label">Purchase rate ₹</span>
              <input id={id("purchase")} className="field" inputMode="decimal" value={f.purchase} onChange={text("purchase")} placeholder="Without GST" />
            </label>
          )}
          {isOwner && (
            <label className="col-span-2 flex items-center gap-3 self-end rounded-xl bg-page px-3 py-2.5 sm:col-span-1">
              <input type="checkbox" className="size-5 accent-brand-700" checked={f.online} onChange={(e) => set("online", e.target.checked)} />
              <span className="text-[14.5px] font-semibold">Show on website</span>
            </label>
          )}
          {!isOwner && <p className="hint col-span-2 sm:col-span-4">The owner can add a photo and put it on the website later.</p>}
        </div>

        {error && (
          <div className="mx-4 mb-2 rounded-xl bg-rose-50 p-3 text-[14.5px] font-semibold text-rose-800 ring-1 ring-rose-200 sm:mx-5" role="alert">
            {error}
            {existing && (
              <button type="button" className="btn-brand mt-2 w-full" onClick={() => onAdded(existing)}>
                Use {existing.n} {existing.l}
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-2 border-t border-line p-4 sm:px-5">
          <button type="submit" className="btn-brand min-h-12 flex-1 basis-full text-[17px] sm:basis-auto" disabled={busy}>
            {busy ? "Adding…" : onLoose ? "Add item and bill it" : "Add item"}
          </button>
          {onLoose && (
            <button type="button" className="btn-plain min-h-12 flex-1 sm:flex-none" onClick={() => onLoose(f.name.trim())}>
              Loose item instead
            </button>
          )}
          <button type="button" className="btn-plain min-h-12 flex-1 sm:flex-none" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
