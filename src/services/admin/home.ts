import { getDashboard } from "@/services/admin/settings";
import { daySummary, stockReport, type DaySummary } from "@/services/pos";
import { listCustomers } from "@/services/udhaar";

export type ShopNumbers = { day: DaySummary | null; dueCustomers: number; duePaise: number; low: number | null; out: number | null };

const settled = <T,>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : null);

/** Today on the counter software: sales, udhaar due and stock alerts. Each part loads on its own. */
export async function shopNumbers(): Promise<ShopNumbers> {
  const [day, due, low, out] = await Promise.allSettled([daySummary(), listCustomers("", "due", 0, 1), stockReport("", "low", 0, 1), stockReport("", "out", 0, 1)]);
  const d = settled(due);
  if (day.status === "rejected" && !d) throw day.reason;
  return { day: settled(day), dueCustomers: d?.due_customers ?? 0, duePaise: d?.due_paise ?? 0, low: settled(low)?.total ?? null, out: settled(out)?.total ?? null };
}

/** Home screen: both sides at a glance. */
export async function homeNumbers() {
  const [web, shop] = await Promise.allSettled([getDashboard(), shopNumbers()]);
  if (web.status === "rejected" && shop.status === "rejected") throw web.reason;
  return { web: settled(web), shop: settled(shop) };
}
