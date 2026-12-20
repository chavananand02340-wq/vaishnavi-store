"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardTitle, Switch } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { errorMessage } from "@/lib/errors";
import { formatPaise } from "@/lib/money";
import { buildImportRows, guessMapping, IMPORT_FIELDS, parseCsv, readXlsx, toTable, type ImportField, type Mapping, type Table } from "@/lib/pos-import";
import { matchItems, type MatchResult } from "@/lib/item-match";
import { ItemMatch } from "@/components/admin/ItemMatch";
import { refreshStorefront } from "@/services/admin/auth";
import { importItems, linkItems, matchCandidates, type ImportResult, type LinkResult } from "@/services/pos";

/**
 * Owner: bring all items in from Trade Soft. Export the item list / stock report
 * to Excel (.xlsx) or CSV, choose the file, check the columns, import.
 * Safe to run again: items are matched by item code and only changes are saved.
 */
export function ItemImport({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<string | null>(null);
  const [table, setTable] = useState<Table | null>(null);
  const [map, setMap] = useState<Mapping>({});
  const [showOnline, setShowOnline] = useState(false);
  const [setStock, setSetStock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [result, setResult] = useState<ImportResult | null>(null);
  // Step 1 before importing: find rows that are items already on the website.
  const [match, setMatch] = useState<MatchResult | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [checking, setChecking] = useState(false);
  const [linked, setLinked] = useState<LinkResult | null>(null);

  async function open(f: File) {
    setResult(null);
    try {
      const raw = /\.(csv|txt)$/i.test(f.name) ? parseCsv(await f.text()) : readXlsx(new Uint8Array(await f.arrayBuffer()));
      const t = toTable(raw);
      if (!t.rows.length) throw new Error("No rows found in this file.");
      setTable(t);
      setMap(guessMapping(t.headers));
      setFile(f.name);
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  const built = useMemo(() => (table ? buildImportRows(table, map) : null), [table, map]);
  const ready = !!built && map.name != null && (map.price != null || map.mrp != null);
  const needsMatch = ready && map.code != null && !match;

  // A different file or column choice means the matches are out of date.
  useEffect(() => {
    setMatch(null);
    setPicked(new Set());
    setLinked(null);
  }, [table, map]);

  async function check() {
    if (!built) return;
    setChecking(true);
    try {
      const codes = built.rows.map((r) => r.code).filter((c): c is string => !!c);
      const { known, items } = await matchCandidates(codes);
      // Let the "Checking…" state paint before the (CPU-heavy) comparison.
      await new Promise((r) => setTimeout(r, 30));
      const m = matchItems(built.rows, items, known);
      setMatch(m);
      setPicked(new Set(m.sure.map((p) => p.row)));
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setChecking(false);
    }
  }

  async function go() {
    if (!built || !ready) return;
    if (!map.code && !window.confirm("No item code column chosen. Importing again later will add the items twice. Continue?")) return;
    setBusy(true);
    setDone(0);
    try {
      if (match && picked.size) {
        const pairs = [...match.sure, ...match.maybe]
          .filter((p) => picked.has(p.row))
          .map((p) => ({ variant_id: p.item.v, code: p.code, barcode: p.barcode }));
        setLinked(await linkItems(pairs));
      }
      const r = await importItems(built.rows, { showOnline, setStock }, setDone);
      setResult(r);
      void refreshStorefront(); // website prices and names change with the import
      toast(`Import finished: ${r.added} added, ${r.updated} updated`);
      onDone();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardTitle hint="From Trade Soft: Reports → Stock / Item list → export to Excel. Save as .xlsx or .csv (old .xls: open in Excel and Save As .xlsx).">
        Import items from Excel
      </CardTitle>

      <label className="btn-plain w-full cursor-pointer sm:w-auto">
        <Icon name="download" className="size-5 shrink-0 rotate-180" /> {file ? `Change file (${file})` : "Choose Excel / CSV file"}
        <input type="file" accept=".xlsx,.csv,.txt" className="sr-only" onChange={(e) => e.target.files?.[0] && void open(e.target.files[0])} />
      </label>

      {table && built && (
        <div className="mt-4 space-y-4">
          <div>
            <p className="text-[15px] font-bold">Check the columns</p>
            <p className="hint">We guessed from the headings. Fix any that are wrong. Item name and a rate (sale rate or MRP) are needed.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {IMPORT_FIELDS.map((f) => (
                <label key={f.id} className="flex items-center gap-2">
                  <span className="w-32 shrink-0 text-[14px] font-semibold">
                    {f.label}
                    {f.required && <span className="text-rose-600"> *</span>}
                  </span>
                  <select
                    className="field py-2 text-[14px]"
                    value={map[f.id] ?? ""}
                    onChange={(e) => setMap({ ...map, [f.id as ImportField]: e.target.value === "" ? undefined : Number(e.target.value) })}
                  >
                    <option value="">— not in file —</option>
                    {table.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Column ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <div className="overflow-auto rounded-xl ring-1 ring-line">
            <table className="w-full text-[13.5px]">
              <thead className="bg-page text-left text-muted">
                <tr>
                  {["Code", "Name", "Barcode", "GST", "MRP", "Rate", "Stock", "Group"].map((h) => (
                    <th key={h} className="px-2 py-1.5">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {built.rows.slice(0, 6).map((r, i) => (
                  <tr key={i} className="border-t border-line">
                    <td className="px-2 py-1">{r.code}</td>
                    <td className="px-2 py-1 font-semibold">{r.name}</td>
                    <td className="px-2 py-1">{r.barcode}</td>
                    <td className="px-2 py-1">{r.gst}%</td>
                    <td className="px-2 py-1">{r.mrp != null ? formatPaise(r.mrp) : ""}</td>
                    <td className="px-2 py-1">{r.price != null ? formatPaise(r.price) : "= MRP"}</td>
                    <td className="px-2 py-1">{r.stock}</td>
                    <td className="px-2 py-1">{r.group}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-[15px]">
            <b>{built.rows.length.toLocaleString("en-IN")}</b> items ready
            {built.problems.length > 0 && <span className="text-amber-800"> · {built.problems.length} row{built.problems.length === 1 ? "" : "s"} will be skipped</span>}
            {built.barcodesLost > 0 && <span className="text-amber-800"> · {built.barcodesLost} barcode{built.barcodesLost === 1 ? " was" : "s were"} damaged by Excel (like 8.9E+12) and left empty</span>}
          </p>
          {built.problems.length > 0 && (
            <details className="text-[13.5px]">
              <summary className="cursor-pointer font-semibold">See skipped rows</summary>
              <ul className="mt-1 max-h-40 list-disc overflow-auto pl-5 text-muted">
                {built.problems.slice(0, 200).map((p) => (
                  <li key={`${p.row}-${p.reason}`}>
                    Row {p.row}: {p.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="space-y-2 rounded-xl bg-page p-3">
            <Switch checked={setStock} onChange={setSetStock} label="Take stock from the file" hint="Off: keep the stock already in the system (only update names, rates, GST)." />
            <Switch checked={showOnline} onChange={setShowOnline} label="Show new items on the website" hint="Off (recommended): new items are only for counter billing until you add photos and switch them on." />
          </div>

          {match && <ItemMatch result={match} picked={picked} setPicked={setPicked} />}

          {needsMatch ? (
            <button type="button" className="btn-brand w-full sm:w-auto" disabled={checking} onClick={() => void check()}>
              {checking ? "Checking website items…" : "Next: check items already on the website"}
            </button>
          ) : (
            <button type="button" className="btn-brand w-full sm:w-auto" disabled={!ready || busy} onClick={() => void go()}>
              {busy
                ? `Importing… ${done.toLocaleString("en-IN")} / ${built.rows.length.toLocaleString("en-IN")}`
                : picked.size
                  ? `Join ${picked.size.toLocaleString("en-IN")} website items and import ${built.rows.length.toLocaleString("en-IN")}`
                  : `Import ${built.rows.length.toLocaleString("en-IN")} items`}
            </button>
          )}
          {busy && (
            <div className="h-2 overflow-hidden rounded-full bg-page">
              <div className="h-full bg-brand-600 transition-all" style={{ width: `${(100 * done) / Math.max(built.rows.length, 1)}%` }} />
            </div>
          )}
        </div>
      )}

      {result && (
        <div className="mt-4 rounded-xl bg-emerald-50 p-3 text-emerald-950 ring-1 ring-emerald-200">
          {linked && (
            <p className="font-semibold">
              Joined with website items: {linked.linked + linked.already}
              {linked.refused > 0 && ` · ${linked.refused} could not be joined (reasons below)`}
            </p>
          )}
          <p className="font-bold">
            Done: {result.added} added · {result.updated} updated · {result.unchanged} unchanged · {result.skipped} skipped
          </p>
          {linked && linked.errors.length > 0 && (
            <ul className="mt-1 max-h-32 list-disc overflow-auto pl-5 text-[13.5px]">
              {linked.errors.slice(0, 100).map((e, i) => (
                <li key={i}>
                  {e.code}: {e.reason}
                </li>
              ))}
            </ul>
          )}
          {result.errors.length > 0 && (
            <ul className="mt-1 max-h-40 list-disc overflow-auto pl-5 text-[13.5px]">
              {result.errors.slice(0, 200).map((e, i) => (
                <li key={i}>
                  {e.code ?? `#${e.row}`} {e.name}: {e.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
