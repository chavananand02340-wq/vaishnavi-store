"use client";

import { useState } from "react";
import { formatPaise } from "@/lib/money";
import type { MatchPair, MatchResult } from "@/lib/item-match";

const SHOW = 150;

function PairRow({ p, on, toggle }: { p: MatchPair; on: boolean; toggle: () => void }) {
  return (
    <li>
      <label className={`flex cursor-pointer items-start gap-3 rounded-xl p-3 ring-1 ${on ? "bg-emerald-50 ring-emerald-300" : "bg-white ring-line"}`}>
        <input type="checkbox" className="mt-1 size-5 shrink-0 accent-emerald-700" checked={on} onChange={toggle} />
        <span className="grid min-w-0 flex-1 gap-1 sm:grid-cols-2 sm:gap-3">
          <span className="min-w-0">
            <span className="block text-[12px] font-semibold uppercase tracking-wide text-muted">Trade Soft · {p.code}</span>
            <span className="block break-words font-bold">{p.name}</span>
            <span className="block text-[13px] text-muted">
              {p.mrp != null ? `MRP ${formatPaise(p.mrp)}` : "No MRP"}
              {p.barcode ? ` · ${p.barcode}` : ""}
            </span>
          </span>
          <span className="min-w-0">
            <span className="block text-[12px] font-semibold uppercase tracking-wide text-muted">
              Website · {p.item.on ? "shown" : "hidden"} · {p.why === "barcode" ? "same barcode" : `${Math.round(p.score * 100)}% same name`}
            </span>
            <span className="block break-words font-bold">
              {p.item.n} <span className="font-semibold text-muted">{p.item.l}</span>
            </span>
            <span className="block text-[13px] text-muted">
              Rate {formatPaise(p.item.p)}
              {p.item.m != null ? ` · MRP ${formatPaise(p.item.m)}` : ""}
            </span>
          </span>
        </span>
      </label>
    </li>
  );
}

function PairList({ pairs, picked, toggle }: { pairs: MatchPair[]; picked: Set<number>; toggle: (row: number) => void }) {
  const [n, setN] = useState(SHOW);
  return (
    <>
      <ul className="mt-2 space-y-2">
        {pairs.slice(0, n).map((p) => (
          <PairRow key={p.row} p={p} on={picked.has(p.row)} toggle={() => toggle(p.row)} />
        ))}
      </ul>
      {pairs.length > n && (
        <button type="button" className="btn-plain mt-2 w-full" onClick={() => setN(n + SHOW)}>
          Show {Math.min(SHOW, pairs.length - n)} more ({pairs.length - n} left)
        </button>
      )}
    </>
  );
}

/**
 * Owner checks which Trade Soft rows are items already on the website.
 * Ticked pairs get the Trade Soft code, so the import updates them instead of adding them again.
 */
export function ItemMatch({ result, picked, setPicked }: { result: MatchResult; picked: Set<number>; setPicked: (s: Set<number>) => void }) {
  const toggle = (row: number) => {
    const next = new Set(picked);
    if (next.has(row)) next.delete(row);
    else next.add(row);
    setPicked(next);
  };
  const setAll = (pairs: MatchPair[], on: boolean) => {
    const next = new Set(picked);
    for (const p of pairs) {
      if (on) next.add(p.row);
      else next.delete(p.row);
    }
    setPicked(next);
  };
  const pickedMaybe = result.maybe.filter((p) => picked.has(p.row)).length;
  const pickedSure = result.sure.filter((p) => picked.has(p.row)).length;

  return (
    <div className="space-y-4 rounded-xl bg-page p-3 sm:p-4">
      <div>
        <p className="text-[15px] font-bold">Items already on the website</p>
        <p className="hint">
          Ticked items are joined with their Trade Soft code: the import updates their rate, GST and stock instead of adding them again. Website name and photos stay as they are.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
        {[
          ["Sure match", result.sure.length, "text-emerald-800"],
          ["Check these", result.maybe.length, "text-amber-800"],
          ["New items", result.fresh + result.maybe.length - pickedMaybe + result.sure.length - pickedSure, "text-ink"],
          ["Already linked", result.known, "text-muted"],
        ].map(([label, n, cls]) => (
          <div key={label as string} className="rounded-xl bg-white p-2 ring-1 ring-line">
            <p className={`font-display text-[22px] font-extrabold ${cls}`}>{(n as number).toLocaleString("en-IN")}</p>
            <p className="text-[12.5px] font-semibold text-muted">{label}</p>
          </div>
        ))}
      </div>
      {result.noCode > 0 && <p className="text-[13.5px] text-amber-800">{result.noCode} rows have no item code. They can&apos;t be matched and will be added as new items.</p>}

      {result.maybe.length > 0 && (
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold text-amber-900">Check these ({pickedMaybe} of {result.maybe.length} ticked)</p>
            <div className="flex gap-2">
              <button type="button" className="btn-plain min-h-9 px-3 text-[13.5px]" onClick={() => setAll(result.maybe, true)}>
                Tick all
              </button>
              <button type="button" className="btn-plain min-h-9 px-3 text-[13.5px]" onClick={() => setAll(result.maybe, false)}>
                Untick all
              </button>
            </div>
          </div>
          <p className="hint">Similar names. Tick only if it is the same product and the same size.</p>
          <PairList pairs={result.maybe} picked={picked} toggle={toggle} />
        </section>
      )}

      {result.sure.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer font-bold text-emerald-900">
            Sure matches ({pickedSure} of {result.sure.length} ticked) <span className="font-semibold text-muted group-open:hidden">· tap to see</span>
          </summary>
          <PairList pairs={result.sure} picked={picked} toggle={toggle} />
        </details>
      )}

      {!result.sure.length && !result.maybe.length && <p className="text-[14px] text-muted">No website items look like the items in this file. All of them will be added as new items.</p>}
    </div>
  );
}
