"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, ErrorBox, PageTitle, Spinner } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { formatPaise } from "@/lib/money";
import { istDate, istTime } from "@/lib/time";
import { EMAIL_RE } from "@/lib/validation";
import { DuplicateBanner, JoinNumber } from "@/components/admin/MergeMembers";
import { adjustPoints, memberDetail, membersList, promoList, updateMember, type MemberRow } from "@/services/points";

const KIND: Record<string, { label: string; cls: string }> = {
  earn: { label: "Earned", cls: "text-emerald-700" },
  redeem: { label: "Used", cls: "text-brand-700" },
  reverse: { label: "Undone", cls: "text-muted" },
  expire: { label: "Expired", cls: "text-amber-700" },
  adjust: { label: "By owner", cls: "text-indigo-700" },
};

/** One customer: history, give/take points, fix email and offers. */
function MemberPanel({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { data, error, loading, reload } = useAsync(() => memberDetail(id), [id]);
  const { run, busy } = useAction();
  const [pts, setPts] = useState("");
  const [note, setNote] = useState("");
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => setEmail(data?.email ?? ""), [data?.email]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="flex h-full w-full max-w-lg flex-col overflow-y-auto bg-page p-4" aria-label="Customer points">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-[20px] font-extrabold">{data?.name || data?.phone || "Customer"}</h2>
          <button type="button" onClick={onClose} className="flex size-10 items-center justify-center rounded-full bg-white ring-1 ring-line" aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        {loading && !data ? (
          <Spinner />
        ) : error || !data ? (
          <ErrorBox text={error ?? "Not found"} retry={reload} />
        ) : (
          <div className="space-y-3">
            <Card>
              <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">Points now</p>
              <p className="font-display text-[34px] font-extrabold">{data.points.toLocaleString("en-IN")}</p>
              <p className="text-[14px] text-muted">
                📞 {data.phone} · last purchase {istDate(data.last_activity_at)}
              </p>
              {!!data.other_phones?.length && <p className="mt-1 text-[13.5px] font-semibold text-emerald-800">Also earns on: {data.other_phones.join(", ")}</p>}
            </Card>

            <Card className="space-y-3">
              <label className="block">
                <span className="label">Email (order and points emails)</span>
                <input className="field" type="email" value={email ?? ""} onChange={(e) => setEmail(e.target.value)} placeholder="customer@gmail.com" />
              </label>
              <label className="flex items-center gap-2 text-[14.5px] font-semibold">
                <input
                  type="checkbox"
                  className="size-5 accent-brand-700"
                  checked={data.promo_ok}
                  disabled={!data.email}
                  onChange={(e) => void run("promo", () => updateMember(id, { promo_ok: e.target.checked }), { success: "Saved", onSuccess: () => (reload(), onChanged()) })}
                />
                Sends offers to this email (customer said yes)
              </label>
              <button
                type="button"
                className="btn-plain w-full"
                disabled={busy != null || (email ?? "") === (data.email ?? "")}
                onClick={() => {
                  const e = (email ?? "").trim().toLowerCase();
                  if (e && !EMAIL_RE.test(e)) return void run("email", async () => Promise.reject(new Error("Email looks wrong")));
                  void run("email", () => updateMember(id, { email: e || null, ...(e ? {} : { promo_ok: false }) }), { success: "Email saved", onSuccess: () => (reload(), onChanged()) });
                }}
              >
                Save email
              </button>
            </Card>

            <Card className="space-y-2">
              <p className="font-bold">Give or take points</p>
              <div className="flex gap-2">
                <input className="field w-28" inputMode="numeric" value={pts} onChange={(e) => setPts(e.target.value.replace(/[^\d-]/g, ""))} placeholder="+50 or -20" aria-label="Points" />
                <input className="field min-w-0 flex-1" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why (e.g. Diwali gift)" maxLength={200} aria-label="Reason" />
              </div>
              <button
                type="button"
                className="btn-brand w-full"
                disabled={busy != null || !Number(pts)}
                onClick={() =>
                  void run("adjust", () => adjustPoints(id, Number(pts), note), {
                    success: "Points changed",
                    onSuccess: () => (setPts(""), setNote(""), reload(), onChanged()),
                  })
                }
              >
                {Number(pts) < 0 ? `Take ${Math.abs(Number(pts))} points` : Number(pts) > 0 ? `Give ${pts} points` : "Give or take"}
              </button>
            </Card>

            <JoinNumber keep={data} onDone={() => (reload(), onChanged())} />

            <Card>
              <p className="mb-2 font-bold">History</p>
              <ul className="divide-y divide-line">
                {data.history.map((h) => (
                  <li key={h.id} className="flex items-start justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className={`text-[13px] font-bold ${KIND[h.kind]?.cls}`}>{KIND[h.kind]?.label}</span>
                      {h.lapsed && <span className="ml-1 text-[12px] text-muted">(not used, came back)</span>}
                      <span className="block truncate text-[14px]">{h.note}</span>
                      <span className="text-[12px] text-muted">
                        {istDate(h.at)} {istTime(h.at)}
                      </span>
                    </span>
                    <span className={`shrink-0 font-display text-[17px] font-extrabold ${h.points > 0 ? "text-emerald-700" : "text-ink"} ${h.lapsed ? "line-through opacity-50" : ""}`}>
                      {h.points > 0 ? "+" : ""}
                      {h.points}
                    </span>
                  </li>
                ))}
                {!data.history.length && <li className="py-2 text-muted">Nothing yet.</li>}
              </ul>
            </Card>
          </div>
        )}
      </aside>
    </div>
  );
}

function csv(rows: { name: string | null; email: string; phone: string }[]) {
  const q = (v: string | null) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return ["Name,Email,Mobile", ...rows.map((r) => [q(r.name), q(r.email), q(r.phone)].join(","))].join("\n");
}

/** Owner: customers with points, what the shop owes in points, offers list. */
export default function PointsPage() {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const { run, busy } = useAction();
  useEffect(() => {
    const t = setTimeout(() => (setQuery(q.trim()), setPage(0)), 300);
    return () => clearTimeout(t);
  }, [q]);
  const { data, error, loading, reload } = useAsync(() => membersList(query, page * 50, 50), [query, page]);
  // Links from Coupons → By customer: /admin/points?q=9876543210
  useEffect(() => {
    const q0 = new URLSearchParams(window.location.search).get("q");
    if (q0) setQ(q0);
  }, []);

  function exportPromo() {
    void run("csv", async () => {
      const rows = await promoList();
      const url = URL.createObjectURL(new Blob([csv(rows)], { type: "text/csv" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: "offer-emails.csv" });
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  const s = data?.summary;
  return (
    <div className="space-y-4">
      <PageTitle
        title="Reward points"
        hue="coupons"
        icon="gift"
        action={
          <Link href="/admin/settings" className="btn-plain min-h-10 px-3 text-[14px]">
            <Icon name="settings" className="size-5" /> Rules
          </Link>
        }
      />

      {s && (
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[
            ["Customers", s.members.toLocaleString("en-IN"), `${s.with_email} with email`],
            ["Points with customers", s.points_out.toLocaleString("en-IN"), `worth ${formatPaise(s.value_out_paise)}`],
            ["Earned in 30 days", s.earned_30d.toLocaleString("en-IN"), "points"],
            ["Used in 30 days", s.used_30d.toLocaleString("en-IN"), "points"],
          ].map(([a, b, c]) => (
            <Card key={a}>
              <p className="text-[12.5px] font-semibold text-muted">{a}</p>
              <p className="font-display text-[24px] font-extrabold">{b}</p>
              <p className="text-[12.5px] text-muted">{c}</p>
            </Card>
          ))}
        </div>
      )}

      <DuplicateBanner onChanged={reload} />

      <div className="flex flex-wrap gap-2">
        <input className="field min-w-0 flex-1 basis-full sm:basis-auto" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search mobile, name or email" aria-label="Search customers" />
        <button type="button" className="btn-plain" onClick={exportPromo} disabled={busy != null}>
          <Icon name="download" /> Offer emails ({s?.promo_ok ?? 0})
        </button>
      </div>

      {loading && !data ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorBox text={error ?? "Couldn't load"} retry={reload} />
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-line">
            {data.rows.map((m: MemberRow) => (
              <li key={m.id}>
                <button type="button" onClick={() => setOpen(m.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-page">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-[18px]">🎁</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{m.name || "—"}</span>
                    <span className="block truncate text-[13px] text-muted">
                      {m.phone}
                      {m.email ? ` · ${m.email}` : " · no email"}
                      {m.promo_ok ? " · offers ✓" : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-display text-[20px] font-extrabold">{m.points.toLocaleString("en-IN")}</span>
                    <span className="text-[12px] text-muted">points</span>
                  </span>
                </button>
              </li>
            ))}
            {!data.rows.length && <li className="px-4 py-8 text-center text-muted">{query ? "No customer matches." : "No customers with points yet. They appear after their first order or bill."}</li>}
          </ul>
          {data.total > 50 && (
            <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[14px]">
              <button type="button" className="btn-plain min-h-9 px-3" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <span className="text-muted">
                {page * 50 + 1}–{Math.min(data.total, page * 50 + 50)} of {data.total}
              </span>
              <button type="button" className="btn-plain min-h-9 px-3" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>
                Next
              </button>
            </div>
          )}
        </Card>
      )}

      {open && <MemberPanel id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}
