"use client";

import { useState } from "react";
import { Card } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { duplicateMembers, membersList, mergeMembers, type DuplicateGroup, type MemberRow } from "@/services/points";

const who = (m: { name: string | null; phone: string }) => `${m.name || "No name"} (${m.phone})`;

/** Top of the points page: same email on two numbers → join them in one tap. */
export function DuplicateBanner({ onChanged }: { onChanged: () => void }) {
  const { data, reload } = useAsync(duplicateMembers);
  const { run, busy } = useAction();
  if (!data?.length) return null;

  function join(g: DuplicateGroup) {
    // Keep the number with the most points (then the latest buyer).
    const [keep, ...rest] = [...g.members].sort((a, b) => b.points - a.points || b.last_activity_at.localeCompare(a.last_activity_at));
    const total = g.members.reduce((n, m) => n + m.points, 0);
    if (!window.confirm(`Join ${rest.map(who).join(", ")} into ${who(keep)}?\n\nAll points (${total}) and history go to ${keep.phone}. Both numbers keep earning into it. This can't be undone.`)) return;
    void run(g.email, async () => {
      for (const m of rest) await mergeMembers(keep.id, m.id);
    }, { success: `Joined: ${total} points on ${keep.phone}`, onSuccess: () => (reload(), onChanged()) });
  }

  return (
    <section className="space-y-2 rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-300">
      <p className="flex items-center gap-2 font-bold text-amber-950">
        <Icon name="alert" className="size-5" /> Same customer on {data.length === 1 ? "two numbers" : `${data.length} emails with two or more numbers`}
      </p>
      <p className="text-[13.5px] text-amber-900">These numbers gave the same email. Join them so the points are in one place.</p>
      <ul className="space-y-2">
        {data.map((g) => (
          <li key={g.email} className="flex flex-wrap items-center gap-2 rounded-xl bg-white p-2.5 ring-1 ring-amber-200">
            <span className="min-w-0 flex-1 basis-full text-[14px] sm:basis-auto">
              <b className="block truncate">{g.email}</b>
              {g.members.map((m) => (
                <span key={m.id} className="mr-3 inline-block text-muted">
                  {m.phone} · <b className="text-ink">{m.points}</b> pts
                </span>
              ))}
            </span>
            <button type="button" className="btn min-h-10 bg-amber-500 px-4 text-amber-950 hover:bg-amber-400" disabled={busy != null} onClick={() => join(g)}>
              {busy === g.email ? "Joining…" : "Join points"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Inside a customer's panel: join another number into this account. */
export function JoinNumber({ keep, onDone }: { keep: { id: string; phone: string; name: string | null; points: number }; onDone: () => void }) {
  const [phone, setPhone] = useState("");
  const [found, setFound] = useState<MemberRow | null | "none">(null);
  const { run, busy } = useAction();

  async function find(p: string) {
    setPhone(p);
    setFound(null);
    if (!/^[6-9]\d{9}$/.test(p)) return;
    if (p === keep.phone) return setFound("none");
    const r = await membersList(p, 0, 5).catch(() => null);
    setFound(r?.rows.find((m) => m.phone === p && m.id !== keep.id) ?? "none");
  }

  function join(m: MemberRow) {
    if (!window.confirm(`Join ${who(m)} into ${who(keep)}?\n\n${m.points} points and the history move to ${keep.phone}. ${m.phone} keeps earning into it. This can't be undone.`)) return;
    void run("join", () => mergeMembers(keep.id, m.id), {
      success: (r) => `Joined. ${keep.phone} now has ${r.points} points`,
      onSuccess: () => (setPhone(""), setFound(null), onDone()),
    });
  }

  return (
    <Card className="space-y-2">
      <p className="font-bold">Join another number</p>
      <p className="text-[13.5px] text-muted">Customer used two numbers? Join the other one here. Its points move to {keep.phone}.</p>
      <input
        className="field"
        inputMode="numeric"
        maxLength={10}
        value={phone}
        onChange={(e) => void find(e.target.value.replace(/\D/g, "").slice(0, 10))}
        placeholder="Other mobile number"
        aria-label="Other mobile number"
      />
      {found === "none" && <p className="text-[14px] text-muted">No points account on this number.</p>}
      {found && found !== "none" && (
        <div className="flex items-center gap-3 rounded-xl bg-page p-2.5">
          <span className="min-w-0 flex-1 text-[14px]">
            <b className="block truncate">{found.name || "No name"}</b>
            <span className="text-muted">
              {found.phone} · {found.points} points
            </span>
          </span>
          <button type="button" className="btn-brand min-h-10 px-4" disabled={busy != null} onClick={() => join(found)}>
            {busy === "join" ? "Joining…" : "Join"}
          </button>
        </div>
      )}
    </Card>
  );
}
