"use client";

import { forwardRef, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { formatPaise } from "@/lib/money";
import { findByCode, searchItems, type PosItem, type SearchIndex } from "@/lib/pos";

type Props = {
  index: SearchIndex;
  onPick: (item: PosItem, qty: number) => void;
  onNotFound: (code: string) => void;
  onLoose: (name: string) => void;
  /** Not in the system: open the New item form with this name. */
  onNew?: (name: string) => void;
  /** Keys the search box doesn't use (F-keys, +/-) go to the screen. */
  onKey?: (e: React.KeyboardEvent<HTMLInputElement>) => boolean;
  lowAt?: number;
};

/** "3*parle" or "3*8901719101038" → 3 of that item. */
function splitQty(q: string): { qty: number; text: string } {
  const m = /^(\d{1,4})\s*[*x×]\s*(.+)$/i.exec(q.trim());
  return m ? { qty: Math.max(1, Math.min(Number(m[1]), 9999)), text: m[2] } : { qty: 1, text: q };
}

const looksLikeCode = (s: string) => /^[0-9A-Za-z-]{6,}$/.test(s) && /\d{4,}/.test(s);

/**
 * The one box the cashier types or scans into. A scanner types the barcode and
 * presses Enter: an exact barcode/item-code match is added at once. Typing a name
 * shows matches; arrows + Enter pick one.
 */
export const ItemSearch = forwardRef<HTMLInputElement, Props>(function ItemSearch({ index, onPick, onNotFound, onLoose, onNew, onKey, lowAt = 5 }, ref) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const { qty, text } = splitQty(q);
  const results = useMemo(() => (text.trim().length >= 2 ? searchItems(index, text, 12) : []), [index, text]);
  useEffect(() => setHi(0), [text]);

  function pick(it: PosItem) {
    onPick(it, qty);
    setQ("");
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (onKey?.(e)) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHi((h) => Math.min(h + 1, Math.max(results.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => Math.max(h - 1, 0));
    } else if (e.key === "Escape") {
      setQ("");
    } else if (e.key === "Enter") {
      e.preventDefault();
      const t = text.trim();
      if (!t) return;
      const exact = findByCode(index, t);
      if (exact.length === 1) return pick(exact[0]);
      if (results[hi]) return pick(results[hi]);
      if (looksLikeCode(t)) {
        onNotFound(t);
        setQ("");
      }
    }
  }

  const open = text.trim().length >= 2;

  return (
    <div className="relative">
      <div className="flex items-center gap-2 rounded-2xl border-2 border-brand-600 bg-white px-3 focus-within:ring-4 focus-within:ring-brand-100">
        <Icon name="search" className="size-6 shrink-0 text-brand-700" />
        <input
          ref={ref}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          inputMode="search"
          aria-label="Scan barcode or type item name"
          placeholder="Scan barcode / type item name or code  (3*name = 3 pcs)"
          className="h-14 w-full bg-transparent focus-visible:outline-none! text-[19px] font-semibold outline-none placeholder:text-[15px] placeholder:font-normal placeholder:text-neutral-400"
        />
        {q && (
          <button type="button" onClick={() => setQ("")} className="rounded-lg p-1.5 text-muted hover:bg-page" aria-label="Clear search">
            <Icon name="x" className="size-5" />
          </button>
        )}
      </div>

      {open && (
        <ul role="listbox" aria-label="Matching items" className="absolute inset-x-0 top-full z-30 mt-1 max-h-[60vh] overflow-auto rounded-2xl bg-white p-1 shadow-xl ring-1 ring-line">
          {results.map((it, i) => (
            <li key={it.id} role="option" aria-selected={i === hi}>
              <button
                type="button"
                onMouseEnter={() => setHi(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(it)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${i === hi ? "bg-brand-50 ring-1 ring-brand-200" : ""}`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15.5px] font-bold">
                    {it.n} <span className="font-semibold text-muted">{it.l !== "1 pc" ? it.l : ""}</span>
                  </span>
                  <span className="block truncate text-[12.5px] text-muted">
                    {[it.c && `Code ${it.c}`, it.b, it.nl].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className={`shrink-0 rounded-lg px-2 py-0.5 text-[12.5px] font-bold ${it.s === 0 ? "bg-rose-50 text-rose-700" : it.s <= lowAt ? "bg-amber-50 text-amber-800" : "bg-page text-muted"}`}>
                  {it.s === 0 ? "No stock" : `Stock ${it.s}`}
                </span>
                <span className="w-24 shrink-0 text-right">
                  <span className="block text-[16px] font-extrabold">{formatPaise(it.p)}</span>
                  {it.m && it.m > it.p ? <span className="block text-[12px] text-muted line-through">{formatPaise(it.m)}</span> : null}
                </span>
              </button>
            </li>
          ))}
          {!results.length && (
            <li className="px-3 py-3 text-[15px] text-muted">
              <span className="block">No item matches “{text.trim()}”.</span>
              <span className="mt-2 flex flex-wrap gap-2">
                {onNew && (
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => (onNew(looksLikeCode(text.trim()) ? "" : text.trim()), setQ(""))} className="btn-brand min-h-10 px-3 text-[14.5px]">
                    <Icon name="plus" /> Add as new item
                  </button>
                )}
                {!looksLikeCode(text.trim()) && (
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => (onLoose(text.trim()), setQ(""))} className="btn-plain min-h-10 px-3 text-[14.5px]">
                    Bill as loose item
                  </button>
                )}
              </span>
            </li>
          )}
          {qty > 1 && results.length > 0 && <li className="px-3 py-1.5 text-[13px] font-semibold text-brand-800">Adds {qty} pcs</li>}
        </ul>
      )}
    </div>
  );
});
