"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { formatPaise, paiseToRupeesInput } from "@/lib/money";
import { MAX_LINE_QTY, parseRupees, type BillLine } from "@/lib/pos";

type Props = {
  lines: BillLine[];
  onQty: (key: string, qty: number) => void;
  onRate: (key: string, paise: number) => void;
  onRemove: (key: string) => void;
  /** Key of the line just added, to flash it. */
  flashKey: string | null;
};

/** Number box that only saves a valid value on blur / Enter (typing stays free). */
function NumBox({ value, onSave, money, label, className = "" }: { value: number; onSave: (v: number) => void; money?: boolean; label: string; className?: string }) {
  const shown = money ? paiseToRupeesInput(value) : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  function commit() {
    const v = money ? parseRupees(text) : Number(text);
    if (v != null && Number.isFinite(v) && v > 0 && (money || Number.isInteger(v))) onSave(money ? v : Math.min(v, MAX_LINE_QTY));
    else setText(shown);
  }
  return (
    <input
      aria-label={label}
      value={text}
      inputMode="decimal"
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          setText(shown);
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={`h-10 rounded-lg border border-line bg-white px-2 text-right text-[16px] font-bold outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100 ${className}`}
    />
  );
}

export function BillTable({ lines, onQty, onRate, onRemove, flashKey }: Props) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: newer Chrome returns a Promise from scrollIntoView, which React would treat as a cleanup.
    end.current?.scrollIntoView({ block: "nearest" });
  }, [lines.length, flashKey]);

  if (!lines.length) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line bg-white/60 p-5 text-center text-muted md:flex-1 lg:p-8">
        <Icon name="search" className="size-8 lg:size-10" />
        <p className="mt-2 text-[17px] font-bold text-ink">Scan or search an item to start the bill</p>
        <p className="mt-1 hidden text-[14px] lg:block">F2 search · F6 cash · F7 UPI · F8 card · F9 save · F10 save &amp; print · +/− change last qty</p>
      </div>
    );
  }

  const meta = (l: BillLine) =>
    [l.label !== "1 pc" ? l.label : null, l.variantId ? null : "Loose item", l.gst ? `GST ${l.gst}%` : null, l.mrp ? `MRP ${formatPaise(l.mrp)}` : null, l.listPrice != null && l.unit !== l.listPrice ? `List ${formatPaise(l.listPrice)}` : null]
      .filter(Boolean)
      .join(" · ");

  return (
    <>
    {/* Phone: one card per item, newest at the bottom */}
    <ul className="space-y-2 md:hidden" aria-label="Items in this bill">
      {lines.map((l, i) => (
        <li key={l.key} className={`rounded-2xl p-3 ring-1 transition ${l.key === flashKey ? "bg-haldi-100 ring-haldi-400" : "bg-white ring-line"}`}>
          <div className="flex items-start gap-2">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-page text-[12px] font-bold text-muted">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="font-bold leading-tight">{l.name}</p>
              <p className="text-[12.5px] text-muted">{meta(l)}</p>
            </div>
            <button type="button" onClick={() => onRemove(l.key)} className="-m-1 flex size-9 shrink-0 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50" aria-label={`Remove ${l.name}`}>
              <Icon name="x" className="size-5" strokeWidth={2.6} />
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-[13px] text-muted">₹</span>
            <NumBox money value={l.unit} onSave={(v) => onRate(l.key, v)} label={`Rate for ${l.name}`} className="w-20" />
            <span className="text-muted">×</span>
            <button type="button" onClick={() => onQty(l.key, l.qty - 1)} disabled={l.qty <= 1} className="flex size-10 items-center justify-center rounded-lg bg-page disabled:opacity-40" aria-label="One less">
              <Icon name="minus" className="size-4" strokeWidth={3} />
            </button>
            <NumBox value={l.qty} onSave={(v) => onQty(l.key, v)} label={`Quantity of ${l.name}`} className="w-12 text-center" />
            <button type="button" onClick={() => onQty(l.key, l.qty + 1)} className="flex size-10 items-center justify-center rounded-lg bg-page" aria-label="One more">
              <Icon name="plus" className="size-4" strokeWidth={3} />
            </button>
            <span className="ml-auto text-[17px] font-extrabold">{formatPaise(l.unit * l.qty)}</span>
          </div>
        </li>
      ))}
    </ul>

    {/* Computer: table */}
    <div className="hidden min-h-0 flex-1 overflow-auto rounded-2xl bg-white ring-1 ring-line md:block">
      <table className="w-full text-[15px]">
        <thead className="sticky top-0 z-10 bg-page text-[12.5px] uppercase tracking-wide text-muted">
          <tr>
            <th className="w-8 px-2 py-2 text-left max-lg:hidden">#</th>
            <th className="px-2 py-2 text-left">Item</th>
            <th className="hidden px-2 py-2 text-right lg:table-cell">MRP</th>
            <th className="w-20 px-1 py-2 text-right lg:w-28 lg:px-2">Rate ₹</th>
            <th className="w-28 px-1 py-2 text-center lg:w-36 lg:px-2">Qty</th>
            <th className="w-20 px-1 py-2 text-right lg:w-28 lg:px-2">Amount</th>
            <th className="w-10" />
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={l.key} className={`border-t border-line ${l.key === flashKey ? "bg-haldi-100" : ""}`}>
              <td className="px-2 py-1.5 text-muted max-lg:hidden">{i + 1}</td>
              <td className="px-2 py-1.5">
                <span className="block font-bold leading-tight">{l.name}</span>
                <span className="block text-[12.5px] text-muted">{meta({ ...l, mrp: null })}</span>
              </td>
              <td className="hidden px-2 py-1.5 text-right text-muted lg:table-cell">{l.mrp ? formatPaise(l.mrp) : "—"}</td>
              <td className="px-1 py-1.5 text-right lg:px-2">
                <NumBox money value={l.unit} onSave={(v) => onRate(l.key, v)} label={`Rate for ${l.name}`} className="w-[4.5rem] lg:w-24" />
              </td>
              <td className="px-1 py-1.5 lg:px-2">
                <div className="flex items-center justify-center gap-0.5 lg:gap-1">
                  <button type="button" onClick={() => onQty(l.key, l.qty - 1)} disabled={l.qty <= 1} className="flex size-8 lg:size-9 items-center justify-center rounded-lg bg-page disabled:opacity-40" aria-label="One less">
                    <Icon name="minus" className="size-4" strokeWidth={3} />
                  </button>
                  <NumBox value={l.qty} onSave={(v) => onQty(l.key, v)} label={`Quantity of ${l.name}`} className="w-11 text-center lg:w-14" />
                  <button type="button" onClick={() => onQty(l.key, l.qty + 1)} className="flex size-8 lg:size-9 items-center justify-center rounded-lg bg-page" aria-label="One more">
                    <Icon name="plus" className="size-4" strokeWidth={3} />
                  </button>
                </div>
              </td>
              <td className="px-1 py-1.5 text-right text-[16px] font-extrabold lg:px-2">{formatPaise(l.unit * l.qty)}</td>
              <td className="px-1 py-1.5">
                <button type="button" onClick={() => onRemove(l.key)} className="flex size-9 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50" aria-label={`Remove ${l.name}`}>
                  <Icon name="x" className="size-5" strokeWidth={2.6} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <div ref={end} />
    </>
  );
}
