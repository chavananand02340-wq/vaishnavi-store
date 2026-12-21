"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { formatPaise } from "@/lib/money";
import { pointsOptions, type PointsCard } from "@/lib/points";
import { errorMessage } from "@/lib/errors";
import { openPoints, requestPointsCode, spendPointsOnWeb } from "@/services/points";

type Step = { s: "idle" } | { s: "sending" } | { s: "code"; email: string } | { s: "checking"; email: string } | { s: "open"; session: string; card: PointsCard } | { s: "using"; session: string; card: PointsCard };

/**
 * Checkout: "Use my reward points". A code goes to the customer's email; with it they
 * see their points and pick a discount or reward. The database makes a one-time coupon
 * for this number and the checkout applies it like any coupon.
 */
export function PointsBox({ phone, cartPaise, coupon, onCoupon }: { phone: string; cartPaise: number; coupon: string | null; onCoupon: (code: string, label: string) => void }) {
  const [step, setStep] = useState<Step>({ s: "idle" });
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const phoneOk = /^[6-9]\d{9}$/.test(phone);

  async function send() {
    setMsg(null);
    setStep({ s: "sending" });
    try {
      const r = await requestPointsCode(phone);
      if (r.ok) setStep({ s: "code", email: r.email });
      else (setMsg(r.message), setStep({ s: "idle" }));
    } catch (e) {
      setMsg(errorMessage(e));
      setStep({ s: "idle" });
    }
  }

  async function check(email: string) {
    if (!/^\d{6}$/.test(code)) return setMsg("Enter the 6-digit code from the email.");
    setMsg(null);
    setStep({ s: "checking", email });
    try {
      const r = await openPoints(phone, code);
      if (r.ok) setStep({ s: "open", session: r.session, card: r.card });
      else (setMsg(r.message), setStep({ s: "code", email }));
    } catch (e) {
      setMsg(errorMessage(e));
      setStep({ s: "code", email });
    }
  }

  async function use(session: string, card: PointsCard, choice: { points?: number; reward?: string }) {
    setMsg(null);
    setStep({ s: "using", session, card });
    try {
      const r = await spendPointsOnWeb(phone, session, choice, cartPaise);
      if (r.ok) {
        const label = `${r.points} points${r.reward ? ` (${r.reward})` : ""} = ${formatPaise(r.value_paise)} off`;
        setDone(`${label}. ${r.balance} points left.`);
        onCoupon(r.coupon, label);
        setStep({ s: "idle" });
      } else {
        setMsg(r.message);
        setStep({ s: "open", session, card });
      }
    } catch (e) {
      setMsg(errorMessage(e));
      setStep({ s: "open", session, card });
    }
  }

  return (
    <section className="space-y-3 rounded-[var(--radius-card)] bg-white p-4 ring-1 ring-amber-300" aria-labelledby="points-title">
      <h2 id="points-title" className="flex items-center gap-2 text-[17px] font-bold">
        <span className="text-[20px]">🎁</span> Reward points
      </h2>

      {done && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-[14.5px] font-semibold text-emerald-800">✓ Used {done}</p>}

      {(step.s === "idle" || step.s === "sending") && !done && (
        <>
          <p className="text-[14.5px] text-muted">Have points from earlier orders or the shop counter? We&apos;ll email you a code to use them.</p>
          <button type="button" className="btn-plain w-full" disabled={!phoneOk || step.s === "sending"} onClick={() => void send()}>
            {step.s === "sending" ? "Sending code…" : phoneOk ? "Use my reward points" : "Enter your mobile number first"}
          </button>
        </>
      )}

      {(step.s === "code" || step.s === "checking") && (
        <div className="space-y-2">
          <p className="text-[14.5px]">
            We sent a 6-digit code to <b>{step.email}</b>.
          </p>
          <div className="flex gap-2">
            <input
              className="field min-w-0 flex-1 text-center font-display text-[20px] tracking-[.4em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              aria-label="Code from email"
              placeholder="••••••"
            />
            <button type="button" className="btn-brand" disabled={step.s === "checking"} onClick={() => void check(step.email)}>
              {step.s === "checking" ? "…" : "Check"}
            </button>
          </div>
          <button type="button" className="text-[13.5px] font-semibold text-brand-700 underline" onClick={() => void send()}>
            Send a new code
          </button>
        </div>
      )}

      {(step.s === "open" || step.s === "using") && (
        <div className="space-y-2">
          <p className="text-[15px]">
            You have <b className="font-display text-[20px]">{step.card.points}</b> points (worth {formatPaise(step.card.value_paise)}).
          </p>
          {coupon && <p className="text-[13.5px] text-amber-800">Using points replaces the coupon {coupon} (one offer per order).</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            {pointsOptions(step.card, cartPaise).map((o) => (
              <button
                key={o.key}
                type="button"
                disabled={!o.ok || step.s === "using"}
                onClick={() => void use(step.session, step.card, o.reward ? { reward: o.reward } : { points: o.points })}
                className={`rounded-xl p-3 text-left ring-1 ${o.ok ? "bg-amber-50 ring-amber-300 hover:bg-amber-100" : "bg-page text-muted ring-line"}`}
              >
                <span className="block font-bold">{o.reward ? `🎁 ${o.label}` : `${formatPaise(o.value_paise)} off`}</span>
                <span className="text-[13px]">{o.ok ? `${o.points} points${o.reward ? ` · ${formatPaise(o.value_paise)} off` : ""}` : o.why}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {msg && (
        <p className="flex items-start gap-2 text-[14px] font-semibold text-rose-700" role="alert">
          <Icon name="alert" className="mt-0.5 size-4 shrink-0" /> {msg}
        </p>
      )}
    </section>
  );
}
