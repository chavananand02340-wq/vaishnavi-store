"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, ErrorBox, PageTitle, Spinner } from "@/components/admin/AdminUI";
import { ItemImport } from "@/components/admin/ItemImport";
import { refreshStorefront } from "@/services/admin/auth";
import { CleanupPanel } from "@/components/admin/CleanupPanel";
import { AddItemDialog } from "@/components/pos/AddItemDialog";
import { Icon } from "@/components/ui/Icon";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { formatPaise } from "@/lib/money";
import { restoreItem, setCountedStock, stockReport, unlinkItem, type StockFilter, type StockRow } from "@/services/pos";

const FILTERS: { id: StockFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "low", label: "Low stock" },
  { id: "out", label: "Out of stock" },
  { id: "online", label: "On website" },
  { id: "offline", label: "Counter only" },
  { id: "archived", label: "Put away" },
];
const PAGE = 50;

function StockCell({ row, onSaved }: { row: StockRow; onSaved: () => void }) {
  const [v, setV] = useState(String(row.stock_qty));
  const { run, busy } = useAction();
  useEffect(() => setV(String(row.stock_qty)), [row.stock_qty]);
  const changed = v !== String(row.stock_qty);
  return (
    <form
      className="flex items-center justify-end gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        void run("stock", () => setCountedStock(row.id, Number(v)), { success: `${row.name}: stock ${v}`, onSuccess: onSaved });
      }}
    >
      <input aria-label={`Stock of ${row.name}`} className="h-9 w-20 rounded-lg border border-line px-2 text-right font-bold" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ""))} />
      {changed && (
        <button type="submit" disabled={busy != null} className="rounded-lg bg-brand-700 px-2 py-1.5 text-[13px] font-bold text-white">
          Save
        </button>
      )}
    </form>
  );
}

/** Brings a put-away item back to billing (and the website, if it was there). */
function RestoreButton({ row, onDone }: { row: StockRow; onDone: () => void }) {
  const { run, busy } = useAction();
  return (
    <button type="button" disabled={busy != null} className="btn-plain min-h-9 px-3 text-[13.5px]" onClick={() => void run("restore", () => restoreItem(row.id), { success: `${row.name} is back`, refreshStore: true, onSuccess: onDone })}>
      {busy ? "…" : "Restore"}
    </button>
  );
}

/** Removes a wrong Trade Soft code from a website item (the next import adds that code as a new item). */
function UnlinkButton({ row, onDone }: { row: StockRow; onDone: () => void }) {
  const { run, busy } = useAction();
  return (
    <button
      type="button"
      disabled={busy != null}
      className="ml-1 rounded px-1 text-[12px] font-semibold text-rose-700 underline"
      onClick={() => {
        if (!window.confirm(`Remove code ${row.sku} from ${row.name}? Next import will add that Trade Soft item as a new item.`)) return;
        void run("unlink", () => unlinkItem(row.id), { success: "Code removed", refreshStore: true, onSuccess: onDone });
      }}
    >
      unlink
    </button>
  );
}

/** Owner: every item with stock, rates and value; set counted stock; import from Trade Soft. */
export default function ItemsPage() {
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<StockFilter>("all");
  // Home screen links here with ?filter=low or ?filter=out.
  useEffect(() => {
    const f = new URLSearchParams(window.location.search).get("filter");
    if (f === "low" || f === "out") setFilter(f);
  }, []);
  const [offset, setOffset] = useState(0);
  const [showImport, setShowImport] = useState(false);
  const [showClean, setShowClean] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(query.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const { data, error, loading, reload } = useAsync(() => stockReport(q, filter, offset, PAGE), [q, filter, offset]);

  return (
    <div className="space-y-4">
      <PageTitle
        title="Items & stock"
        hue="products"
        icon="box"
        action={
          <Link href="/pos" className="btn-brand min-h-10 px-3">
            <Icon name="rupee" /> Billing
          </Link>
        }
      />

      {data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Card>
            <p className="text-[13px] font-semibold text-muted">Items {q || filter !== "all" ? "(filtered)" : ""}</p>
            <p className="font-display text-[24px] font-extrabold">{data.total.toLocaleString("en-IN")}</p>
          </Card>
          <Card>
            <p className="text-[13px] font-semibold text-muted">Units in stock</p>
            <p className="font-display text-[24px] font-extrabold">{Number(data.summary.units).toLocaleString("en-IN")}</p>
          </Card>
          <Card>
            <p className="text-[13px] font-semibold text-muted">Stock value (purchase)</p>
            <p className="font-display text-[24px] font-extrabold">{formatPaise(Number(data.summary.value_at_cost_paise))}</p>
          </Card>
          <Card>
            <p className="text-[13px] font-semibold text-muted">Stock value (sale)</p>
            <p className="font-display text-[24px] font-extrabold">{formatPaise(Number(data.summary.value_at_sale_paise))}</p>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input className="field min-w-0 flex-1 basis-full sm:max-w-md sm:basis-auto" placeholder="Search name, item code or barcode" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search items" />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-brand" onClick={() => setAdding(true)}>
            <Icon name="plus" /> New item
          </button>
          <button type="button" className="btn-plain" onClick={() => setShowImport((s) => !s)} aria-expanded={showImport}>
            <Icon name="download" className="size-5 shrink-0 rotate-180" /> Import from Excel
          </button>
          <button type="button" className="btn-plain" onClick={() => setShowClean((s) => !s)} aria-expanded={showClean}>
            <Icon name="trash" /> Clean up
          </button>
        </div>
      </div>
      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => (setFilter(f.id), setOffset(0))}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-[14px] font-bold ring-1 ${filter === f.id ? "bg-teal-600 text-white ring-teal-700" : "bg-white ring-line"}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {showImport && <ItemImport onDone={reload} />}
      {showClean && <CleanupPanel onChanged={reload} />}
      {adding && <AddItemDialog isOwner onClose={() => setAdding(false)} onAdded={() => (setAdding(false), reload(), void refreshStorefront())} />}

      {loading && !data ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorBox text={error ?? "Couldn't load."} retry={reload} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-[14px]">
            <thead className="bg-page text-left text-[12.5px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Item</th>
                <th className="hidden px-3 py-2 md:table-cell">Code / barcode</th>
                <th className="px-3 py-2 text-right">Rate</th>
                <th className="hidden px-3 py-2 text-right sm:table-cell">MRP</th>
                <th className="hidden px-3 py-2 text-right md:table-cell">Purchase</th>
                <th className="px-3 py-2 text-right">Stock</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="px-3 py-2">
                    <Link href={`/admin/products/edit?id=${r.product_id}`} className="font-bold hover:underline">
                      {r.name}
                    </Link>{" "}
                    {r.label !== "1 pc" && <span className="text-muted">{r.label}</span>}
                    <span className="block text-[12.5px] text-muted">
                      {r.category} · GST {Number(r.gst_rate)}% · {r.online ? "On website" : "Counter only"}
                      {r.sku && <span className="md:hidden"> · {r.sku}</span>}
                    </span>
                  </td>
                  <td className="hidden px-3 py-2 text-[13px] text-muted md:table-cell">
                    {r.sku ?? "—"}
                    {r.sku && r.online && <UnlinkButton row={r} onDone={reload} />}
                    <br />
                    {r.barcode ?? ""}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">{formatPaise(r.price_paise)}</td>
                  <td className="hidden px-3 py-2 text-right text-muted sm:table-cell">{r.mrp_paise ? formatPaise(r.mrp_paise) : "—"}</td>
                  <td className="hidden px-3 py-2 text-right text-muted md:table-cell">{r.purchase_price_paise ? formatPaise(r.purchase_price_paise) : "—"}</td>
                  {r.archived_at ? (
                    <td className="px-3 py-2 text-right">
                      <span className="mb-1 block text-[12px] text-muted">Put away {new Date(r.archived_at).toLocaleDateString("en-IN")}</span>
                      <RestoreButton row={r} onDone={reload} />
                    </td>
                  ) : (
                    <td className={`px-3 py-2 ${r.stock_qty === 0 ? "bg-rose-50" : r.stock_qty <= data.low_at ? "bg-amber-50" : ""}`}>
                      <StockCell row={r} onSaved={reload} />
                    </td>
                  )}
                </tr>
              ))}
              {!data.rows.length && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-muted">
                    {filter === "archived" ? "No put-away items." : "No items. Add one with “New item”, or import from Trade Soft with “Import from Excel”."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {data.total > PAGE && (
            <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[14px]">
              <button type="button" className="btn-plain min-h-9 px-3" disabled={offset === 0} onClick={() => setOffset(Math.max(offset - PAGE, 0))}>
                <Icon name="left" /> Previous
              </button>
              <span className="text-muted">
                {offset + 1}–{Math.min(offset + PAGE, data.total)} of {data.total.toLocaleString("en-IN")}
              </span>
              <button type="button" className="btn-plain min-h-9 px-3" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>
                Next <Icon name="right" />
              </button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
