"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { fullLabel, OPTION_NAMES, saveOptions, splitVariant, type OptionRow } from "@/services/admin/catalog";
import { formatPaise } from "@/lib/money";
import { useAction } from "@/hooks/useAction";
import { Card, CardTitle } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";
import type { Product, Variant } from "@/types/catalog";

const rowOf = (v: Variant): OptionRow => ({ id: v.id, value: v.option_value ?? "", size: v.size_label ?? v.label, swatch: v.swatch ?? null });

/** Product page in the panel: flavour / shade of each option (first row on the website). */
export function OptionsCard({ product, variants, onChanged }: { product: Product; variants: Variant[]; onChanged: () => void }) {
  const router = useRouter();
  const [name, setName] = useState<string>(product.option_name ?? "");
  const [rows, setRows] = useState<OptionRow[]>(() => variants.map(rowOf));
  const { run, busy } = useAction();
  // Reset only when the saved data changes (the list itself is a new array every render).
  const saved = variants.map((v) => [v.id, v.option_value, v.size_label, v.label, v.swatch].join("|")).join(",");
  useEffect(() => {
    setName(product.option_name ?? "");
    setRows(variants.map(rowOf));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.option_name, saved]);

  const colours = name === "Shade" || name === "Colour";
  const set = (i: number, patch: Partial<OptionRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function save() {
    void run("options", () => saveOptions(product.id, name || null, rows), { success: "Options saved", refreshStore: true, onSuccess: onChanged });
  }
  function split(r: OptionRow) {
    if (!window.confirm(`Take "${fullLabel(r.value, r.size)}" out into its own product? Its stock, price, barcode and photo go with it.`)) return;
    void run("split", () => splitVariant(r.id), { success: "Separated", refreshStore: true, onSuccess: (id) => router.push(`/admin/products/edit?id=${id}`) });
  }

  return (
    <Card>
      <CardTitle hint="For one item in many flavours or shades. On the website the customer picks the flavour first, then the pack size.">
        Flavours / shades
      </CardTitle>
      <label className="block">
        <span className="label">This product has</span>
        <select className="field" value={name} onChange={(e) => setName(e.target.value)}>
          <option value="">Only pack sizes</option>
          {OPTION_NAMES.map((o) => (
            <option key={o} value={o}>
              {o}s
            </option>
          ))}
        </select>
      </label>

      {name && (
        <ul className="mt-3 space-y-2">
          {rows.map((r, i) => {
            const v = variants.find((x) => x.id === r.id);
            return (
              <li key={r.id} className="rounded-xl bg-page p-2 ring-1 ring-line">
                <div className="flex items-center gap-2">
                  {colours && (
                    <input
                      type="color"
                      value={r.swatch ?? "#cccccc"}
                      onChange={(e) => set(i, { swatch: e.target.value })}
                      className="size-9 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0"
                      aria-label={`Colour of ${r.value || "this option"}`}
                    />
                  )}
                  <input className="field min-w-0 flex-1 py-2 font-bold" value={r.value} maxLength={40} placeholder={`${name} name`} onChange={(e) => set(i, { value: e.target.value })} aria-label={`${name} name`} />
                  <input className="field w-24 py-2" value={r.size} maxLength={20} placeholder="52g" onChange={(e) => set(i, { size: e.target.value })} aria-label="Pack size" />
                </div>
                <div className="mt-1 flex items-center justify-between px-1 text-[12.5px] text-muted">
                  <span>
                    Bill shows: <b className="text-ink">{fullLabel(r.value, r.size) || "–"}</b>
                    {v ? ` · ${formatPaise(v.price_paise)} · stock ${v.stock_qty}` : ""}
                  </span>
                  {rows.length > 1 && (
                    <button type="button" className="font-bold text-rose-700 underline" disabled={busy != null} onClick={() => split(r)}>
                      Separate
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="btn mt-3 w-full bg-teal-600 text-white" disabled={busy != null} onClick={save}>
        <Icon name="check" /> {busy === "options" ? "Saving…" : "Save options"}
      </button>
    </Card>
  );
}
