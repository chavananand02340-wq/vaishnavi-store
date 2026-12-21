"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { StoreHeader } from "@/components/store/StoreHeader";
import { isUuid } from "@/lib/validation";
import { unsubscribe } from "@/services/points";

/** Link at the bottom of offer emails: no more offers (order and points emails still come). */
export default function UnsubscribePage() {
  const [state, setState] = useState<"working" | "done" | "bad">("working");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("t");
    if (!isUuid(t)) return setState("bad");
    unsubscribe(t)
      .then((ok) => setState(ok ? "done" : "bad"))
      .catch(() => setState("bad"));
  }, []);
  return (
    <>
      <StoreHeader compact />
      <main className="mx-auto max-w-xl px-4 py-12 text-center">
        <p className="text-[44px]">{state === "done" ? "✅" : state === "bad" ? "🤔" : "⏳"}</p>
        <h1 className="mt-2 font-display text-[24px] font-extrabold">
          {state === "done" ? "You won't get offer emails any more" : state === "bad" ? "This link didn't work" : "One moment…"}
        </h1>
        <p className="mt-2 text-[15px] text-muted">
          {state === "done" ? "You'll still get emails about your orders and reward points." : state === "bad" ? "It may be old. Ask the shop to stop offer emails." : ""}
        </p>
        <Link href="/" className="btn-brand mt-6 px-8">
          Back to shop
        </Link>
      </main>
    </>
  );
}
