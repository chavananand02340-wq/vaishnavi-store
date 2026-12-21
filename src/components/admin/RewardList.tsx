"use client";

import { useState } from "react";
import { Spinner } from "@/components/admin/AdminUI";
import { Icon } from "@/components/ui/Icon";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { formatPaise, paiseToRupeesInput, rupeesToPaise } from "@/lib/money";
import { allRewards, deleteReward, saveReward } from "@/services/points";

type Row = { id?: string; name: string; points: string; rupees: string; is_active: boolean };

/** Owner: named rewards ("1 kg Shakkar = 500 points"). Each one gives its ₹ value off the bill. */
export function RewardList() {
  const { data, loading, reload } = useAsync(allRewards, []);
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<Row | null>(null);

  function save() {
    if (!edit) return;
    const points = Number(edit.points);
    const value = rupeesToPaise(edit.rupees);
    if (edit.name.trim().length < 2) return void run("save", async () => Promise.reject(new Error("Write the reward name")));
    if (!Number.isInteger(points) || points < 1) return void run("save", async () => Promise.reject(new Error("Points must be a whole number")));
    if (value == null || value < 1) return void run("save", async () => Promise.reject(new Error("Write its value in rupees")));
    void run("save", () => saveReward({ id: edit.id, name: edit.name.trim(), points, value_paise: value, is_active: edit.is_active }), {
      success: "Reward saved",
      refreshStore: true,
      onSuccess: () => (setEdit(null), reload()),
    });
  }

  if (loading && !data) return <Spinner />;
  return (
    <div className="space-y-2">
      <p className="label">Rewards customers can choose</p>
      {(data ?? []).map((r) => (
        <div key={r.id} className={`flex items-center gap-3 rounded-xl px-3 py-2 ring-1 ring-line ${r.is_active ? "bg-white" : "bg-page opacity-70"}`}>
          <span className="text-[20px]">🎁</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-bold">{r.name}</span>
            <span className="text-[13px] text-muted">
              {r.points} points · {formatPaise(r.value_paise)} off{r.is_active ? "" : " · hidden"}
            </span>
          </span>
          <button type="button" className="btn-plain min-h-9 px-3 text-[13.5px]" onClick={() => setEdit({ id: r.id, name: r.name, points: String(r.points), rupees: paiseToRupeesInput(r.value_paise), is_active: r.is_active })}>
            Edit
          </button>
          <button
            type="button"
            aria-label={`Delete ${r.name}`}
            className="flex size-9 items-center justify-center rounded-lg text-rose-700 hover:bg-rose-50"
            disabled={busy != null}
            onClick={() => window.confirm(`Delete reward "${r.name}"?`) && void run("del", () => deleteReward(r.id), { success: "Deleted", refreshStore: true, onSuccess: reload })}
          >
            <Icon name="trash" className="size-5" />
          </button>
        </div>
      ))}
      {!data?.length && !edit && <p className="hint">No rewards yet. Customers can still use points as a discount.</p>}

      {edit ? (
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-page p-3 sm:grid-cols-4">
          <label className="col-span-2">
            <span className="label">Reward</span>
            <input className="field" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="1 kg Shakkar free" maxLength={80} />
          </label>
          <label>
            <span className="label">Points</span>
            <input className="field" inputMode="numeric" value={edit.points} onChange={(e) => setEdit({ ...edit, points: e.target.value })} placeholder="500" />
          </label>
          <label>
            <span className="label">Worth ₹</span>
            <input className="field" inputMode="decimal" value={edit.rupees} onChange={(e) => setEdit({ ...edit, rupees: e.target.value })} placeholder="55" />
          </label>
          <label className="col-span-2 flex items-center gap-2 text-[14px] font-semibold">
            <input type="checkbox" className="size-5 accent-brand-700" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} /> Customers can choose it
          </label>
          <div className="col-span-2 flex gap-2 sm:justify-end">
            <button type="button" className="btn-brand flex-1 sm:flex-none" onClick={save} disabled={busy != null}>
              Save reward
            </button>
            <button type="button" className="btn-plain flex-1 sm:flex-none" onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn-plain w-full" onClick={() => setEdit({ name: "", points: "", rupees: "", is_active: true })}>
          <Icon name="plus" /> Add a reward
        </button>
      )}
    </div>
  );
}
