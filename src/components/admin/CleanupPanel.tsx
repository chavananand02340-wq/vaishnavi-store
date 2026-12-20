"use client";

import { useState } from "react";
import { Card, Spinner } from "@/components/admin/AdminUI";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { archiveItems, archivePreview, photoCleanupList, removeIdlePhotos } from "@/services/pos";

const mb = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * Owner: yearly clean-up.
 *  1. Items with no stock and no sale/purchase for a year: put away (also runs by itself daily).
 *  2. Photos of products that sold nothing for a year: delete to free storage (cannot be undone).
 */
export function CleanupPanel({ onChanged }: { onChanged: () => void }) {
  const items = useAsync(() => archivePreview(365), []);
  const photos = useAsync(() => photoCleanupList(365), []);
  const { run, busy } = useAction();
  const [done, setDone] = useState(0);

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card className="space-y-3">
        <div>
          <p className="text-[16px] font-bold">Old items with no stock</p>
          <p className="hint">
            No stock and no sale, website order or purchase for 1 year. They are put away: hidden from billing and the website, never deleted. Old bills keep them. This also happens by itself once a day. New stock brings an item back.
          </p>
        </div>
        {items.loading && !items.data ? (
          <Spinner />
        ) : items.error || !items.data ? (
          <p className="text-rose-700">{items.error}</p>
        ) : items.data.count === 0 ? (
          <p className="font-semibold text-emerald-800">Nothing to put away.</p>
        ) : (
          <>
            <p className="font-display text-[22px] font-extrabold">{items.data.count.toLocaleString("en-IN")} items</p>
            <details>
              <summary className="cursor-pointer text-[14px] font-semibold text-brand-700">See the list</summary>
              <ul className="mt-2 max-h-56 overflow-auto rounded-xl bg-page p-2 text-[14px]">
                {items.data.items.map((i) => (
                  <li key={i.id} className="flex justify-between gap-2 border-b border-line py-1 last:border-0">
                    <span className="min-w-0 truncate">
                      {i.name} <span className="text-muted">{i.label}</span>
                    </span>
                    <span className="shrink-0 text-muted">{i.online ? "website" : "counter"}</span>
                  </li>
                ))}
                {items.data.count > items.data.items.length && <li className="pt-1 text-muted">…and {items.data.count - items.data.items.length} more</li>}
              </ul>
            </details>
            <button
              type="button"
              className="btn-brand w-full"
              disabled={busy != null}
              onClick={() =>
                void run("archive", () => archiveItems(365), {
                  success: "Items put away",
                  refreshStore: true,
                  onSuccess: () => (items.reload(), photos.reload(), onChanged()),
                })
              }
            >
              {busy === "archive" ? "Putting away…" : `Put away ${items.data.count.toLocaleString("en-IN")} items now`}
            </button>
          </>
        )}
      </Card>

      <Card className="space-y-3">
        <div>
          <p className="text-[16px] font-bold">Photos of products that didn&apos;t sell</p>
          <p className="hint">Products that sold nothing (counter or website) for 1 year. Deleting their photos frees storage. The products stay; they show without a photo. This cannot be undone.</p>
        </div>
        {photos.loading && !photos.data ? (
          <Spinner />
        ) : photos.error || !photos.data ? (
          <p className="text-rose-700">{photos.error}</p>
        ) : photos.data.photos === 0 ? (
          <p className="font-semibold text-emerald-800">No idle photos.</p>
        ) : (
          <>
            <p className="font-display text-[22px] font-extrabold">
              {photos.data.photos.toLocaleString("en-IN")} photos
              <span className="ml-2 text-[15px] font-semibold text-muted">
                of {photos.data.products.toLocaleString("en-IN")} products{photos.data.bytes > 0 ? ` · frees ${mb(photos.data.bytes)}` : ""}
              </span>
            </p>
            <details>
              <summary className="cursor-pointer text-[14px] font-semibold text-brand-700">See the products</summary>
              <ul className="mt-2 max-h-56 overflow-auto rounded-xl bg-page p-2 text-[14px]">
                {[...new Map(photos.data.items.map((p) => [p.product_id, p.product])).values()].slice(0, 300).map((name, i) => (
                  <li key={i} className="truncate border-b border-line py-1 last:border-0">
                    {name}
                  </li>
                ))}
              </ul>
            </details>
            <button
              type="button"
              className="btn-danger w-full"
              disabled={busy != null}
              onClick={() => {
                const d = photos.data!;
                if (!window.confirm(`Delete ${d.photos} photos of ${d.products} products? The products stay, without photos. This cannot be undone.`)) return;
                setDone(0);
                void run("photos", () => removeIdlePhotos(d.items, 365, setDone), {
                  success: "Photos deleted",
                  refreshStore: true,
                  onSuccess: () => (photos.reload(), onChanged()),
                });
              }}
            >
              {busy === "photos" ? `Deleting… ${done}` : `Delete ${photos.data.photos.toLocaleString("en-IN")} photos`}
            </button>
          </>
        )}
      </Card>
    </div>
  );
}
