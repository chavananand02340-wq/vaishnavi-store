"use client";

import { useState } from "react";
import { formatPaise } from "@/lib/money";
import { errorMessage } from "@/lib/errors";
import { pointsOptions, type PointsCard } from "@/lib/points";
import { requestPointsCode, spendAtCounter } from "@/services/points";

export type CounterUse = { points: number; value_paise: number; label: string };

/**
 * Billing screen: the customer's points (by mobile number) and "Use points".
 * Staff needs the 6-digit code from the customer's email; the owner can skip it.
 */
export function PointsPanel({
  phone,
  billKey,
  billPaise,
  card,
  email,
  isOwner,
  used,
  onUsed,
  onRemove,
}: {
  phone: string;
  billKey: () => string;
  billPaise: number;
  card: PointsCard;
  email: string | null;
  isOwner: boolean;
  used: CounterUse | null;
  onUsed: (u: CounterUse) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function send() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await requestPointsCode(phone);
      if (r.ok) setSent(r.email);
      else setMsg(r.message);
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function pick(choice: { points?: number; reward?: string }) {
    if (!isOwner && !/^\d{6}$/.test(code))
      return setMsg("Enter the 6-digit code the customer got by email.");
    setMsg(null);
    setBusy(true);
    try {
      const r = await spendAtCounter(
        billKey(),
        phone,
        choice,
        billPaise,
        isOwner && !code ? null : code,
      );
      if (r.ok) {
        onUsed({
          points: r.points,
          value_paise: r.value_paise,
          label: r.reward ?? `${r.points} points`,
        });
        setOpen(false);
        setCode("");
        setSent(null);
      } else setMsg(r.message);
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (used) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[13.5px] ring-1 ring-amber-200">
        <span className="font-bold text-amber-950">
          🎁 {used.label}: −{formatPaise(used.value_paise)}
        </span>
        <button
          type="button"
          className="font-semibold text-rose-700 underline"
          onClick={onRemove}
        >
          Remove
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-lg bg-amber-50 px-2.5 py-1.5 ring-1 ring-amber-200">
      <div className="flex items-center justify-between gap-2 text-[13.5px]">
        <span className="font-bold text-amber-950">
          🎁 {card.points} points{" "}
          <span className="font-semibold">
            ({formatPaise(card.value_paise)})
          </span>
        </span>
        {card.points >= card.min_redeem && (
          <button
            type="button"
            className="font-bold text-brand-700 underline"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            {open ? "Close" : "Use points"}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          {!isOwner &&
            (email ? (
              sent ? (
                <label className="block space-y-1">
                  <span className="block text-[12.5px] text-amber-900">
                    Ask the customer for the code sent to {sent}
                  </span>
                  <input
                    className="field py-1.5 text-center font-display text-[18px] tracking-[.3em]"
                    inputMode="numeric"
                    maxLength={6}
                    value={code}
                    onChange={(e) =>
                      setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="code"
                    aria-label={`Code sent to ${sent}`}
                  />
                </label>
              ) : (
                <button
                  type="button"
                  className="btn-plain min-h-9 w-full text-[13.5px]"
                  disabled={busy}
                  onClick={() => void send()}
                >
                  Send code to {email}
                </button>
              )
            ) : (
              <p className="text-[13px] text-amber-900">
                No email on this number: only the owner can use these points.
              </p>
            ))}
          {(isOwner || sent) && (
            <div className="grid grid-cols-2 gap-1.5">
              {pointsOptions(card, billPaise).map((o) => (
                <button
                  key={o.key}
                  type="button"
                  disabled={!o.ok || busy}
                  onClick={() =>
                    void pick(
                      o.reward ? { reward: o.reward } : { points: o.points },
                    )
                  }
                  className={`rounded-lg p-2 text-left text-[13px] ring-1 ${o.ok ? "bg-white ring-amber-300 hover:bg-amber-100" : "bg-page text-muted ring-line"}`}
                >
                  <span className="block font-bold">
                    {o.reward ? o.label : `−${formatPaise(o.value_paise)}`}
                  </span>
                  <span>
                    {o.ok
                      ? `${o.points} pts${o.reward ? ` · −${formatPaise(o.value_paise)}` : ""}`
                      : o.why}
                  </span>
                </button>
              ))}
            </div>
          )}
          {msg && (
            <p className="text-[13px] font-semibold text-rose-700">{msg}</p>
          )}
        </div>
      )}
    </div>
  );
}
