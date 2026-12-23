import { supabase } from "@/services/supabase/browser";
import { unwrap } from "@/lib/errors";

export type BackupStatus = {
  db_bytes: number;
  limit_bytes: number;
  last_day: string | null;
  last_saved_at: string | null;
  last_gst: string | null;
  days_saved: number;
  cleanup_enabled: boolean;
  keep_months: number;
  oldest_bill: string | null;
  oldest_order: string | null;
  bills: number;
  orders: number;
};
export type QuarterRow = {
  quarter: string;
  source: "counter" | "website";
  bills: number;
  sales_paise: number;
  tax_paise: number;
  discount_paise: number;
  cash_paise: number;
  online_paise: number;
  credit_paise: number;
};

/** Database size, last Drive backup and clean-up state (owner). */
export async function backupStatus(): Promise<BackupStatus> {
  return unwrap(await supabase().rpc("backup_status"), "Couldn't load backup status.") as BackupStatus;
}
/** The key the Drive script needs (owner). */
export async function driveKey(): Promise<string> {
  return unwrap(await supabase().rpc("drive_key"), "Couldn't load the key.") as string;
}
/** Makes a new key; the old one stops working at once. */
export async function newDriveKey(): Promise<string> {
  return unwrap(await supabase().rpc("drive_new_key"), "Couldn't make a new key.") as string;
}
/** Switch the clean-up of old bills on or off. */
export async function setCleanup(on: boolean): Promise<void> {
  const { error } = await supabase().from("store_settings").update({ bill_cleanup_enabled: on }).eq("id", 1);
  if (error) throw new Error("Couldn't save.");
}
/** Sales per quarter: totals kept for deleted bills + bills still in the database. */
export async function salesByQuarter(): Promise<QuarterRow[]> {
  return unwrap(await supabase().rpc("sales_by_quarter"), "Couldn't load quarters.") as QuarterRow[];
}

/** "Oct–Dec 2026 (FY 2026-27 Q3)" */
export function quarterLabel(start: string): string {
  const [y, month] = start.split("-").map(Number);
  const m = month - 1;
  const names = ["Jan–Mar", "Apr–Jun", "Jul–Sep", "Oct–Dec"];
  const q = Math.floor(m / 3);
  const fyStart = q === 0 ? y - 1 : y;
  const fyQ = q === 0 ? 4 : q;
  return `${names[q]} ${y} · FY ${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")} Q${fyQ}`;
}

/** The Apps Script with this shop's values filled in, ready to paste. */
export async function filledScript(url: string, anon: string, key: string): Promise<string> {
  const res = await fetch("/drive-backup.gs", { cache: "no-store" });
  if (!res.ok) throw new Error("Couldn't load the script.");
  return (await res.text())
    .replace("https://YOUR-PROJECT.supabase.co", url)
    .replace("PASTE-ANON-KEY", anon)
    .replace("PASTE-DRIVE-KEY", key);
}
