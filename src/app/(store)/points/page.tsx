"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { StoreHeader } from "@/components/store/StoreHeader";
import { Icon } from "@/components/ui/Icon";
import { useCart } from "@/state/cart";
import { getSavedDetails } from "@/state/device-store";
import { formatPaise } from "@/lib/money";
import { errorMessage } from "@/lib/errors";
import { istDate } from "@/lib/time";
import { nextReward, pointsFor, type PointsCard, type PointsEntry } from "@/lib/points";
import { openPoints, publicRewards, requestPointsCode } from "@/services/points";
import { useAsync } from "@/hooks/useAsync";

const KIND: Record<string, string> = { earn: "Earned", redeem: "Used", reverse: "Undone", expire: "Expired", adjust: "From the shop" };

/** How points work, from the shop's own settings. */
function Rules() {
  const { settings: s } = useCart();
  const rewards = useAsync(publicRewards, []);
  if (!s?.loyalty_enabled) return null;
  const per = Number(s.loyalty_points_per_100 ?? 0);
  return (
    <section className="space-y-3 rounded-[var(--radius-card)] bg-white p-4 ring-1 ring-line">
      <h2 className="text-[17px] font-bold">How it works</h2>
      <ul className="space-y-2 text-[15px]">
        <li>🛒 Every ₹100 you shop = <b>{per} points</b> (₹1,000 = {pointsFor(100000, per)} points), on the website and at the shop counter.</li>
        <li>
          💰 Every {s.loyalty_redeem_points} points = <b>{formatPaise(s.loyalty_redeem_paise ?? 0)} off</b>, from {s.loyalty_min_redeem} points, up to {s.loyalty_max_bill_pct}% of a bill.
        </li>
        <li>📱 Points stay on your mobile number. Add your email on an order to get updates and the code to use them.</li>
        {Number(s.loyalty_expiry_months) > 0 && <li>⏳ Points stay as long as you shop at least once in {s.loyalty_expiry_months} months.</li>}
      </ul>
      {!!rewards.data?.length && (
        <div>
          <p className="mb-2 font-bold">Rewards</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {rewards.data.map((r) => (
              <li key={r.id} className="flex items-center gap-3 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
                <span className="text-[22px]">🎁</span>
                <span>
                  <span className="block font-bold">{r.name}</span>
                  <span className="text-[13.5px] text-amber-900">{r.points} points</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Customer: see points with the mobile number + a code sent to their email. */
export default function PointsPage() {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [me, setMe] = useState<{ name: string | null; card: PointsCard; history: PointsEntry[] } | null>(null);
  const { settings } = useCart();

  useEffect(() => {
    const saved = getSavedDetails<{ phone?: string }>();
    if (saved?.phone) setPhone(saved.phone.replace(/\D/g, "").slice(-10));
  }, []);

  async function send() {
    setMsg(null);
    if (!/^[6-9]\d{9}$/.test(phone)) return setMsg("Enter your 10-digit mobile number.");
    setBusy(true);
    try {
      const r = await requestPointsCode(phone);
      if (r.ok) setSentTo(r.email);
      else setMsg(r.message);
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function open() {
    setMsg(null);
    if (!/^\d{6}$/.test(code)) return setMsg("Enter the 6-digit code from the email.");
    setBusy(true);
    try {
      const r = await openPoints(phone, code);
      if (r.ok) setMe({ name: r.name, card: r.card, history: r.history });
      else setMsg(r.message);
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const next = me ? nextReward(me.card) : null;
  return (
    <>
      <StoreHeader compact />
      <main className="mx-auto w-full max-w-3xl space-y-3 px-4 pb-10 pt-4">
        <h1 className="flex items-center gap-2 font-display text-[26px] font-extrabold">
          <span>🎁</span> My reward points
        </h1>

        {settings && !settings.loyalty_enabled ? (
          <p className="rounded-[var(--radius-card)] bg-white p-4 ring-1 ring-line">Reward points are not running right now.</p>
        ) : me ? (
          <>
            <section className="rounded-[var(--radius-card)] bg-gradient-to-br from-amber-300 to-amber-100 p-5 text-amber-950 ring-1 ring-amber-300">
              <p className="font-semibold">{me.name ? `Hi ${me.name.split(" ")[0]}, you` : "You"} have</p>
              <p className="font-display text-[48px] font-extrabold leading-none">{me.card.points.toLocaleString("en-IN")}</p>
              <p className="font-semibold">points · worth {formatPaise(me.card.value_paise)}</p>
              {next && (
                <div className="mt-4">
                  <p className="text-[14.5px] font-semibold">
                    {next.need} more for <b>{next.name}</b>
                  </p>
                  <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-white/60" role="progressbar" aria-valuemin={0} aria-valuemax={next.points} aria-valuenow={me.card.points}>
                    <div className="h-full rounded-full bg-amber-700" style={{ width: `${Math.min(100, (me.card.points / next.points) * 100)}%` }} />
                  </div>
                </div>
              )}
            </section>
            <p className="text-[14.5px] text-muted">
              Use them at checkout (“Use my reward points”) or tell the cashier your number at the shop.{" "}
              <Link href="/" className="font-semibold text-brand-700 underline">
                Shop now
              </Link>
            </p>
            <section className="rounded-[var(--radius-card)] bg-white p-4 ring-1 ring-line">
              <h2 className="mb-2 text-[17px] font-bold">History</h2>
              <ul className="divide-y divide-line">
                {me.history.map((h, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-[15px]">{h.note ?? KIND[h.kind]}</span>
                      <span className="text-[13px] text-muted">
                        {KIND[h.kind]} · {istDate(h.at)}
                      </span>
                    </span>
                    <span className={`font-display text-[18px] font-extrabold ${h.points > 0 ? "text-emerald-700" : ""}`}>
                      {h.points > 0 ? "+" : ""}
                      {h.points}
                    </span>
                  </li>
                ))}
                {!me.history.length && <li className="py-2 text-muted">No points yet. Shop with this number to start collecting.</li>}
              </ul>
            </section>
          </>
        ) : (
          <section className="space-y-3 rounded-[var(--radius-card)] bg-white p-4 ring-1 ring-line">
            <label className="block">
              <span className="label">Mobile number</span>
              <div className="flex">
                <span className="flex items-center rounded-l-xl border border-r-0 border-line bg-page px-3 text-[16px] text-muted">+91</span>
                <input className="field rounded-l-none" type="tel" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(-10))} maxLength={10} />
              </div>
            </label>
            {sentTo ? (
              <>
                <p className="text-[14.5px]">
                  Code sent to <b>{sentTo}</b>.
                </p>
                <input
                  className="field text-center font-display text-[22px] tracking-[.4em]"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  aria-label="Code from email"
                  placeholder="••••••"
                />
                <button type="button" className="btn-brand w-full" disabled={busy} onClick={() => void open()}>
                  {busy ? "Checking…" : "See my points"}
                </button>
                <button type="button" className="text-[14px] font-semibold text-brand-700 underline" onClick={() => void send()}>
                  Send a new code
                </button>
              </>
            ) : (
              <button type="button" className="btn-brand w-full" disabled={busy} onClick={() => void send()}>
                {busy ? "Sending…" : "Email me a code"}
              </button>
            )}
            {msg && (
              <p className="flex items-start gap-2 text-[14.5px] font-semibold text-rose-700" role="alert">
                <Icon name="alert" className="mt-0.5 size-4 shrink-0" /> {msg}
              </p>
            )}
            <p className="text-[13.5px] text-muted">No email on your number? Ask at the shop counter: they can see your points with your number.</p>
          </section>
        )}
        <Rules />
      </main>
    </>
  );
}
