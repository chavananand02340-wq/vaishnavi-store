import { AppError } from "@/lib/errors";
import { anonDb } from "@/server/db";

/** PIN code → district, state and post-office names, from India Post data (api.postalpincode.in). */

type PostOffice = { Name: string; District: string; State: string };
export type PincodeInfo = { city: string; state: string; areas: string[]; source?: "india_post" | "shop" };

async function indiaPost(pin: string, timeoutMs: number): Promise<PincodeInfo | null> {
  let r: Response;
  try {
    r = await fetch(`https://api.postalpincode.in/pincode/${pin}`, { signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": "VaishnaviEMart/1.0" } });
  } catch (e) {
    throw new AppError("upstream", "PIN code lookup is not available right now.", { cause: e });
  }
  if (!r.ok) throw new AppError("upstream", `PIN code lookup answered ${r.status}.`);
  const j = (await r.json().catch(() => null)) as { Status: string; PostOffice: PostOffice[] | null }[] | null;
  if (!Array.isArray(j)) throw new AppError("upstream", "PIN code lookup is not available right now.");
  const offices = j[0]?.Status === "Success" ? (j[0].PostOffice ?? []) : [];
  if (!offices.length) return null;
  return { city: offices[0].District, state: offices[0].State, areas: [...new Set(offices.map((o) => o.Name))].slice(0, 12), source: "india_post" };
}

/**
 * The shop's own answer for a PIN it delivers to: city/state saved on the PIN code,
 * else the shop's city/state (Admin → Shop settings / part 32). Null if unknown.
 */
export async function shopPincode(pin: string): Promise<PincodeInfo | null> {
  try {
    const db = anonDb();
    const [p, s] = await Promise.all([
      db.from("delivery_pincodes").select("area_name, city, state").eq("pincode", pin).eq("is_active", true).maybeSingle(),
      db.from("store_settings").select("city, state").eq("id", 1).maybeSingle(),
    ]);
    if (!p.data) return null;
    const row = p.data as { area_name: string | null; city?: string | null; state?: string | null };
    const shop = (s.data ?? {}) as { city?: string | null; state?: string | null };
    const city = row.city || shop.city;
    const state = row.state || shop.state;
    if (!city || !state) return null;
    return { city, state, areas: row.area_name ? [row.area_name] : [], source: "shop" };
  } catch {
    return null;
  }
}

/**
 * India Post first (tried twice), then the shop's own PIN list.
 * Returns null if the PIN code doesn't exist. Throws "upstream" only if nothing could answer.
 */
export async function lookupPincode(pin: string, timeoutMs = 3500): Promise<PincodeInfo | null> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await indiaPost(pin, timeoutMs);
    } catch (e) {
      lastError = e;
    }
  }
  const own = await shopPincode(pin);
  if (own) return own;
  throw lastError instanceof AppError ? lastError : new AppError("upstream", "PIN code lookup is not available right now.", { cause: lastError });
}
