"use client";

import { useState } from "react";
import { publicEnv } from "@/config/env";
import { backupStatus, driveKey, filledScript, newDriveKey, setCleanup } from "@/services/admin/backup";
import { useAsync } from "@/hooks/useAsync";
import { useAction } from "@/hooks/useAction";
import { Icon } from "@/components/ui/Icon";
import { istDate } from "@/lib/time";

const MB = 1024 * 1024;

/** Settings → Backup & space: database size, Google Drive backup, clean-up of old bills. */
export function BackupCard() {
  const { data, error, reload } = useAsync(backupStatus);
  const { run, busy } = useAction();
  const [copied, setCopied] = useState(false);
  // Loaded ahead so the copy happens right on the tap (iPhone Safari needs that).
  const script = useAsync(async () => filledScript(publicEnv.supabaseUrl, publicEnv.supabaseAnonKey, await driveKey()));

  if (error) return <p className="text-[14px] text-rose-700">{error}</p>;
  if (!data) return <p className="text-[14px] text-muted">Loading…</p>;

  const pct = Math.min(100, Math.round((data.db_bytes / data.limit_bytes) * 100));
  const bar = pct >= 85 ? "bg-rose-600" : pct >= 65 ? "bg-amber-500" : "bg-emerald-600";
  const savedRecently = data.last_saved_at && Date.now() - new Date(data.last_saved_at).getTime() < 3 * 86400_000;

  function copyScript() {
    const text = script.data;
    if (!text) return void script.reload();
    void run(
      "copy",
      async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      },
      { success: "Script copied. Paste it in script.google.com" },
    );
  }

  function toggleCleanup() {
    const on = !data!.cleanup_enabled;
    if (on && !window.confirm(`Delete bills older than ${data!.keep_months} months from the software?\n\nOnly days already saved in Google Drive are deleted. Udhaar bills and coupon orders stay. Quarter totals stay for ever. Deleted bills can't be reprinted from the software — open them in Drive.`)) return;
    void run("cleanup", () => setCleanup(on), { success: on ? "Clean-up on" : "Clean-up off", onSuccess: reload });
  }

  function rotate() {
    if (!window.confirm("Make a new key? The Drive script stops working until you paste the new script.")) return;
    void run("key", () => newDriveKey(), { success: "New key made. Copy the script again and paste it.", onSuccess: () => (setCopied(false), script.reload()) });
  }

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-baseline justify-between text-[14px]">
          <span className="font-semibold">Database used</span>
          <span>
            <b>{(data.db_bytes / MB).toFixed(0)} MB</b> of {(data.limit_bytes / MB).toFixed(0)} MB
          </span>
        </div>
        <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-page ring-1 ring-line">
          <div className={`h-full ${bar}`} style={{ width: `${Math.max(pct, 2)}%` }} />
        </div>
        <p className="mt-1 text-[13px] text-muted">
          {data.bills.toLocaleString("en-IN")} counter bills and {data.orders.toLocaleString("en-IN")} website orders in the software
          {data.oldest_bill ? `, oldest ${istDate(data.oldest_bill)}` : ""}.
        </p>
      </div>

      <div className={`rounded-xl p-3 ring-1 ${savedRecently ? "bg-emerald-50 ring-emerald-200" : "bg-amber-50 ring-amber-200"}`}>
        <p className="flex items-center gap-2 font-bold">
          <Icon name={savedRecently ? "check" : "alert"} className="size-5" />
          {data.last_day ? `Google Drive: saved up to ${istDate(data.last_day)}` : "Google Drive backup not set up yet"}
        </p>
        <p className="mt-0.5 text-[13.5px] text-muted">
          {data.last_day
            ? `${data.days_saved} days saved${data.last_gst ? `, GST up to ${data.last_gst.slice(0, 7)}` : ""}. Runs every morning at 6 am.`
            : "Every morning yesterday's bills go to Drive (one Google Sheet per month), and on the 1st the month's GST report."}
          {data.last_day && !savedRecently ? " Last save was more than 2 days ago — open the script and press Run." : ""}
        </p>
      </div>

      <details className="rounded-xl bg-page p-3 ring-1 ring-line" open={!data.last_day}>
        <summary className="cursor-pointer font-bold">Set up the Drive backup (5 minutes, once)</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[14px]">
          <li>Open the Gmail that should keep the backups, then go to <b>script.google.com</b> → <b>New project</b>.</li>
          <li>
            Tap below to copy the script (it already has this shop&apos;s keys), delete everything in the editor and paste.
            <button type="button" className="btn-brand mt-2 w-full" disabled={busy != null} onClick={copyScript}>
              <Icon name={copied ? "check" : "doc"} /> {script.error ? "Couldn't get the script — tap to try again" : !script.data ? "Getting the script…" : copied ? "Copied — paste it now" : "Copy the script"}
            </button>
          </li>
          <li>
            Press <b>Save</b>, choose <b>setup</b> at the top, press <b>Run</b>, then <b>Allow</b> (Google asks once).
          </li>
          <li>A folder &quot;Vaishnavi Backups&quot; appears in that Drive. This card turns green.</li>
        </ol>
        <p className="mt-2 text-[12.5px] text-muted">The key lets the script read bills only. Keep it private; if it leaks, make a new one.</p>
        <button type="button" className="btn-plain mt-2 min-h-9 px-3 text-[13.5px]" disabled={busy != null} onClick={rotate}>
          New key
        </button>
      </details>

      <div className="flex items-start gap-3 rounded-xl bg-white p-3 ring-1 ring-line">
        <div className="min-w-0 flex-1">
          <p className="font-bold">Keep only the last {data.keep_months} months of bills</p>
          <p className="text-[13.5px] text-muted">
            Older bills are deleted from the software after they are in Drive, so the free 500 MB never fills. Udhaar bills and coupon orders stay.
            Quarter totals stay for ever (Reports → Sales by quarter).
          </p>
          {!data.last_day && <p className="mt-1 text-[13px] font-semibold text-amber-800">Set up the Drive backup first; nothing is deleted before a day is in Drive.</p>}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={data.cleanup_enabled}
          aria-label="Delete old bills after Drive backup"
          disabled={busy != null}
          onClick={toggleCleanup}
          className={`relative mt-1 h-7 w-12 shrink-0 rounded-full transition ${data.cleanup_enabled ? "bg-emerald-600" : "bg-slate-300"}`}
        >
          <span className={`absolute top-0.5 size-6 rounded-full bg-white shadow transition ${data.cleanup_enabled ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>
    </div>
  );
}
