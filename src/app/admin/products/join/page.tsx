"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { joinProducts, listProducts, OPTION_NAMES, type OptionRow } from "@/services/admin/catalog";
import { activeVariants, effectivePrice, mainImage } from "@/lib/catalog";
import { groupFrom, suggestJoins, type JoinInput, type JoinSuggestion } from "@/lib/options";
import { formatPaise } from "@/lib/money";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { Card, Empty, ErrorBox, PageTitle, Spinner } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";

type Draft = {
  name: string;
  option: string;
  rows: { productId: string; name: string; image: string | null; on: boolean; value: string; swatch: string; sizes: { id: string; size: string; price: number }[] }[];
};

const toDraft = (s: JoinSuggestion): Draft => ({
  name: s.name,
  option: s.option,
  rows: s.rows.map((r) => ({ ...r, on: true, swatch: "", sizes: r.variants })),
});

/** One suggested (or hand-picked) group: check, edit names, Join. */
function GroupCard({ s, onJoined, onDismiss }: { s: JoinSuggestion; onJoined: () => void; onDismiss: () => void }) {
  const [d, setD] = useState<Draft>(() => toDraft(s));
  const { run, busy } = useAction();
  const picked = d.rows.filter((r) => r.on);
  const colours = d.option === "Shade" || d.option === "Colour";
  const setRow = (i: number, patch: Partial<Draft["rows"][number]>) => setD({ ...d, rows: d.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  function join() {
    if (picked.length < 2) return;
    // Keep the product with a photo (its link and description stay).
    const keep = picked.find((r) => r.image) ?? picked[0];
    const rows: OptionRow[] = picked.flatMap((r) => r.sizes.map((v) => ({ id: v.id, value: r.value, size: v.size, swatch: colours && r.swatch ? r.swatch : null })));
    if (!window.confirm(`Join ${picked.length} products into "${d.name}"?\n\n${picked.map((r) => `• ${r.value}`).join("\n")}\n\nStock, prices and barcodes stay as they are. Old links open the joined product. You can separate an option later from the product page.`)) return;
    void run("join", () => joinProducts(keep.productId, picked.filter((r) => r !== keep).map((r) => r.productId), d.name, d.option, rows), {
      success: `Joined into ${d.name}`,
      refreshStore: true,
      onSuccess: onJoined,
    });
  }

  return (
    <Card className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_160px]">
        <label>
          <span className="label">Name of the joined product</span>
          <input className="field" value={d.name} maxLength={120} onChange={(e) => setD({ ...d, name: e.target.value })} />
        </label>
        <label>
          <span className="label">Options are</span>
          <select className="field" value={d.option} onChange={(e) => setD({ ...d, option: e.target.value })}>
            {OPTION_NAMES.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </label>
      </div>

      <ul className="space-y-2">
        {d.rows.map((r, i) => (
          <li key={r.productId} className={`flex items-center gap-2.5 rounded-xl p-2 ring-1 ${r.on ? "bg-white ring-line" : "bg-page opacity-60 ring-transparent"}`}>
            <input type="checkbox" className="size-5 shrink-0 accent-teal-600" checked={r.on} onChange={(e) => setRow(i, { on: e.target.checked })} aria-label={`Include ${r.name}`} />
            <span className="size-12 shrink-0 overflow-hidden rounded-lg bg-page ring-1 ring-line">
              {r.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.image} alt="" className="size-full object-contain" loading="lazy" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] text-muted">{r.name}</span>
              <span className="flex items-center gap-2">
                {colours && (
                  <input
                    type="color"
                    value={r.swatch || "#cccccc"}
                    onChange={(e) => setRow(i, { swatch: e.target.value })}
                    className="size-8 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0"
                    aria-label={`Colour of ${r.value}`}
                  />
                )}
                <input className="field min-w-0 flex-1 py-1.5 text-[15px] font-bold" value={r.value} maxLength={40} onChange={(e) => setRow(i, { value: e.target.value })} aria-label={`${d.option} name`} />
              </span>
              <span className="mt-1 flex flex-wrap gap-1">
                {r.sizes.map((v, k) => (
                  <input
                    key={v.id}
                    className="w-24 rounded-md border border-line px-1.5 py-0.5 text-[13px]"
                    value={v.size}
                    maxLength={20}
                    onChange={(e) => setRow(i, { sizes: r.sizes.map((x, j) => (j === k ? { ...x, size: e.target.value } : x)) })}
                    aria-label="Pack size"
                    title={formatPaise(v.price)}
                  />
                ))}
                <span className="self-center text-[12.5px] text-muted">{formatPaise(r.sizes[0]?.price ?? 0)}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>

      <div className="flex gap-2">
        <button type="button" className="btn-plain" onClick={onDismiss} disabled={busy != null}>
          Not the same
        </button>
        <button type="button" className="btn flex-1 bg-teal-600 text-white" disabled={busy != null || picked.length < 2 || d.name.trim().length < 2} onClick={join}>
          {busy === "join" ? "Joining…" : `Join ${picked.length} into one`}
        </button>
      </div>
    </Card>
  );
}

const HIDE_KEY = "vs-join-hidden";
function hidden(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(HIDE_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** Owner panel → Products → Join flavours & shades. */
export default function JoinPage() {
  const { data, error, loading, reload } = useAsync(listProducts);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  useEffect(() => setSkip(hidden()), []);
  const [q, setQ] = useState("");
  const [hand, setHand] = useState<string[]>([]);

  const inputs: JoinInput[] = useMemo(
    () =>
      (data?.products ?? [])
        .filter((p) => p.is_active && !p.option_name)
        .map((p) => ({
          id: p.id,
          name: p.name,
          categoryId: p.category_id,
          image: mainImage(p),
          variants: activeVariants(p).map((v) => ({ id: v.id, label: v.label, price: effectivePrice(v) })),
        }))
        .filter((p) => p.variants.length > 0),
    [data],
  );
  const suggestions = useMemo(() => suggestJoins(inputs).filter((s) => !skip.has(s.key)), [inputs, skip]);
  const manual = useMemo(() => groupFrom(inputs.filter((p) => hand.includes(p.id))), [inputs, hand]);
  const found = q.trim().length >= 2 ? inputs.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()) && !hand.includes(p.id)).slice(0, 8) : [];

  function dismiss(key: string) {
    const next = new Set(skip).add(key);
    setSkip(next);
    try {
      localStorage.setItem(HIDE_KEY, JSON.stringify([...next]));
    } catch {
      /* private mode */
    }
  }

  if (loading && !data) return <Spinner />;
  if (error || !data) return <ErrorBox text={error ?? "Couldn't load."} retry={reload} />;

  return (
    <div className="space-y-4">
      <Link href="/admin/products" className="inline-flex items-center gap-1 text-[15px] font-bold text-teal-700">
        <Icon name="left" className="size-4" strokeWidth={2.6} /> Products
      </Link>
      <PageTitle title="Join flavours & shades" hue="products" icon="box" />
      <p className="text-[14.5px] text-muted">
        Products that are one item in many flavours or shades show on the website as one product with a choice. Each flavour keeps its own stock, price and
        barcode, so the counter bill does not change.
      </p>

      <Card className="space-y-2">
        <p className="font-bold">Pick products yourself</p>
        <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a product to add" aria-label="Search products to join" />
        {found.length > 0 && (
          <ul className="overflow-hidden rounded-xl ring-1 ring-line">
            {found.map((p) => (
              <li key={p.id}>
                <button type="button" className="flex w-full items-center gap-2 border-b border-line px-3 py-2 text-left text-[14.5px] last:border-0 hover:bg-page" onClick={() => (setHand([...hand, p.id]), setQ(""))}>
                  <Icon name="plus" className="size-4 text-teal-700" /> {p.name}
                  <span className="ml-auto text-[13px] text-muted">{formatPaise(p.variants[0].price)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {hand.length === 1 && <p className="text-[13.5px] text-muted">Add one more product.</p>}
      </Card>
      {manual && <GroupCard key={manual.key} s={manual} onJoined={() => (setHand([]), reload())} onDismiss={() => setHand([])} />}

      <h2 className="text-[17px] font-bold">
        Suggested <span className="font-semibold text-muted">({suggestions.length})</span>
      </h2>
      {suggestions.length === 0 ? (
        <Empty icon="check" title="Nothing to join" text="No separate products look like flavours or shades of one item." />
      ) : (
        suggestions.map((s) => <GroupCard key={s.key} s={s} onJoined={reload} onDismiss={() => dismiss(s.key)} />)
      )}
    </div>
  );
}
