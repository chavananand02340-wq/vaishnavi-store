"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { ErrorBox, Spinner } from "@/components/admin/AdminUI";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { formatPaise } from "@/lib/money";
import { istTime } from "@/lib/time";
import { billLabel } from "@/lib/pos";
import { cancelBill, daySummary, discardPending, listBills, retryAsLoose, type BillRow, type DraftBill } from "@/services/pos";

type Props = {
  isOwner: boolean;
  pending: DraftBill[];
  onClose: () => void;
  onReprint: (b: BillRow) => void;
  onReprintDraft: (d: DraftBill) => void;
  onChanged: () => void;
};

/** Today's counter bills: totals by payment, reprint, and (owner) cancel. */
export function TodayBills({ isOwner, pending, onClose, onReprint, onReprintDraft, onChanged }: Props) {
  const { data, error, loading, reload } = useAsync(async () => {
    const [bills, sum] = await Promise.all([listBills(), daySummary()]);
    return { bills, sum };
  });
  const [open, setOpen] = useState<string | null>(null);
  const { run, busy } = useAction();

  async function cancel(b: BillRow) {
    const reason = window.prompt(`Cancel bill ${billLabel(b.bill_no)} of ${formatPaise(b.total_paise)}?\nStock will be added back.\n\nReason:`);
    if (reason == null) return;
    await run("cancel", () => cancelBill(b.id, reason), { success: "Bill cancelled, stock added back", onSuccess: () => (reload(), onChanged()) });
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Today's bills">
      <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close" onClick={onClose} />
      <div className="animate-slide relative flex h-full w-full max-w-xl flex-col bg-page shadow-2xl">
        <div className="flex items-center gap-3 border-b border-line bg-white px-4 py-3">
          <h2 className="flex-1 font-display text-[20px] font-bold">Today&apos;s counter bills</h2>
          <button type="button" onClick={onClose} className="btn-plain min-h-10 px-3" aria-label="Close">
            <Icon name="x" /> Esc
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
          {pending.length > 0 && (
            <section className="rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-300">
              <p className="font-bold text-amber-950">
                {pending.length} bill{pending.length > 1 ? "s" : ""} waiting for internet
              </p>
              <p className="text-[13px] text-amber-900">They are saved on this computer and will be sent automatically. Don&apos;t clear browser data.</p>
              <ul className="mt-2 space-y-2">
                {pending.map((d) => (
                  <li key={d.key} className="rounded-xl bg-white p-2.5 ring-1 ring-amber-200">
                    <div className="flex items-center gap-2">
                      <span className="flex-1 font-bold">{billLabel(null, d.ref)} · {istTime(d.billedAt)}</span>
                      <button type="button" className="text-[14px] font-bold text-brand-700 underline" onClick={() => onReprintDraft(d)}>
                        Reprint
                      </button>
                    </div>
                    {d.error && (
                      <div className="mt-1.5 rounded-lg bg-rose-50 p-2 text-[13.5px] text-rose-900">
                        <p className="font-semibold">Server refused: {d.error}</p>
                        <div className="mt-1.5 flex flex-wrap gap-3">
                          <button
                            type="button"
                            className="font-bold underline"
                            disabled={busy != null}
                            onClick={() => run("loose", () => retryAsLoose(d.key), { success: "Sent as loose items (stock not changed)", onSuccess: () => (onChanged(), reload()) })}
                          >
                            Save as loose items
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              className="font-bold text-rose-700 underline"
                              onClick={() => window.confirm("Delete this waiting bill for good?") && void discardPending(d.key).then(onChanged)}
                            >
                              Delete it
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {loading && !data ? (
            <Spinner />
          ) : error || !data ? (
            <ErrorBox text={error ?? "Couldn't load."} retry={reload} />
          ) : (
            <>
              <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  ["Total", data.sum.total_paise, `${data.sum.bills} bills`],
                  ["Cash", data.sum.cash_paise, "in drawer"],
                  ["UPI", data.sum.upi_paise, ""],
                  ["Card", data.sum.card_paise, ""],
                ].map(([label, v, note]) => (
                  <div key={label as string} className="rounded-2xl bg-white p-3 ring-1 ring-line">
                    <p className="text-[13px] font-semibold text-muted">{label}</p>
                    <p className="font-display text-[20px] font-extrabold">{formatPaise(v as number)}</p>
                    {note && <p className="text-[12px] text-muted">{note}</p>}
                  </div>
                ))}
              </section>
              {data.sum.cancelled > 0 && <p className="text-[13px] text-muted">{data.sum.cancelled} cancelled bill(s) not counted.</p>}

              <ul className="space-y-2">
                {data.bills.map((b) => (
                  <li key={b.id} className={`rounded-2xl bg-white ring-1 ring-line ${b.status === "cancelled" ? "opacity-60" : ""}`}>
                    <button type="button" onClick={() => setOpen(open === b.id ? null : b.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left" aria-expanded={open === b.id}>
                      <span className="w-16 font-bold">{billLabel(b.bill_no)}</span>
                      <span className="w-16 text-[14px] text-muted">{istTime(b.billed_at)}</span>
                      <span className="flex-1 truncate text-[14px] text-muted">
                        {b.payment_mode.toUpperCase()} · {b.item_count} pcs{b.customer_name ? ` · ${b.customer_name}` : ""}
                        {b.status === "cancelled" ? " · CANCELLED" : ""}
                        {b.offline ? " · offline" : ""}
                      </span>
                      <span className={`font-extrabold ${b.status === "cancelled" ? "line-through" : ""}`}>{formatPaise(b.total_paise)}</span>
                    </button>
                    {open === b.id && (
                      <div className="border-t border-line px-3 py-2.5">
                        <ul className="space-y-0.5 text-[14px]">
                          {b.items.map((i) => (
                            <li key={i.id} className="flex gap-2">
                              <span className="flex-1">
                                {i.product_name} {i.variant_label && i.variant_label !== "1 pc" ? <span className="text-muted">{i.variant_label}</span> : null}
                              </span>
                              <span className="text-muted">
                                {i.qty} × {formatPaise(i.unit_price_paise)}
                              </span>
                              <span className="w-20 text-right font-semibold">{formatPaise(i.line_total_paise)}</span>
                            </li>
                          ))}
                        </ul>
                        {b.cancel_reason && <p className="mt-1 text-[13px] text-rose-700">Reason: {b.cancel_reason}</p>}
                        <div className="mt-2 flex gap-2">
                          <button type="button" className="btn-plain min-h-10 flex-1" onClick={() => onReprint(b)}>
                            <Icon name="doc" /> Reprint
                          </button>
                          {isOwner && b.status === "done" && (
                            <button type="button" className="btn-danger min-h-10 flex-1" disabled={busy != null} onClick={() => void cancel(b)}>
                              <Icon name="x" /> Cancel bill
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                ))}
                {!data.bills.length && <li className="py-6 text-center text-muted">No counter bills yet today.</li>}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
