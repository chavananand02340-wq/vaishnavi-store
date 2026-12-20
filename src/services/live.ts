import { supabase } from "@/services/supabase/browser";
import { LIVE_SELECT, type LiveRow } from "@/lib/live-variants";

/** Live stock and price of some sizes (store pages are cached; this keeps cards true). `null` if it failed. */
export async function fetchLiveVariants(ids: string[]): Promise<LiveRow[] | null> {
  if (!ids.length) return [];
  const { data, error } = await supabase().from("product_variants").select(LIVE_SELECT).in("id", ids);
  return error ? null : ((data ?? []) as LiveRow[]);
}
