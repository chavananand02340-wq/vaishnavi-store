import { supabase } from "@/services/supabase/browser";
import { unwrap } from "@/lib/errors";
import type { PointsCard, PointsEntry, Reward } from "@/lib/points";

/** Reward points (browser). The database checks every rule; these only call it. */

type Fail = { ok: false; code?: string; message: string };

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => null)) as T | null;
  if (!j) throw new Error("Couldn't reach the shop. Check internet and try again.");
  return j;
}

// ---------- Customer ----------
/** Emails a 6-digit code to the email saved on this number. */
export const requestPointsCode = (phone: string) => post<{ ok: true; email: string } | Fail>("/api/points/code", { phone });

export type OpenPoints = { ok: true; session: string; name: string | null; email: string | null; promo_ok: boolean; card: PointsCard; history: PointsEntry[] } | Fail;
export async function openPoints(phone: string, code: string): Promise<OpenPoints> {
  return unwrap(await supabase().rpc("loyalty_open", { p_phone: phone, p_code: code }), "Couldn't check the code.") as OpenPoints;
}

export type UsedOnWeb = { ok: true; points: number; value_paise: number; reward: string | null; coupon: string; balance: number } | Fail;
export async function spendPointsOnWeb(phone: string, session: string, choice: { points?: number; reward?: string }, cartPaise: number): Promise<UsedOnWeb> {
  return unwrap(
    await supabase().rpc("loyalty_use_web", { p_phone: phone, p_session: session, p_points: choice.points ?? null, p_reward: choice.reward ?? null, p_cart_paise: cartPaise }),
    "Couldn't use the points.",
  ) as UsedOnWeb;
}

/** After ordering: remember "send me offers" for this order's number. Quiet. */
export async function savePromoChoice(token: string, promo: boolean) {
  try {
    await supabase().rpc("loyalty_join", { p_token: token, p_promo: promo });
  } catch {
    /* not important enough to bother the customer */
  }
}

export async function unsubscribe(token: string): Promise<boolean> {
  const { data } = await supabase().rpc("loyalty_unsubscribe", { p_token: token });
  return data === true;
}

/** Emails points earned and not yet emailed for this number (counter / admin, after a sale). Quiet. */
export function notifyPoints(phone: string | null | undefined) {
  if (!phone || !/^[6-9]\d{9}$/.test(phone)) return;
  void post("/api/points/notify", { phone }).catch(() => {});
}

export async function publicRewards(): Promise<Reward[]> {
  const { data } = await supabase().from("loyalty_rewards").select("id, name, points, value_paise").eq("is_active", true).order("points");
  return (data ?? []) as Reward[];
}

// ---------- Counter ----------
export type CounterPoints = { ok: true; member: boolean; name?: string | null; email?: string | null; card: PointsCard | null } | { ok: false; code: string };
export async function counterPoints(phone: string): Promise<CounterPoints> {
  return unwrap(await supabase().rpc("pos_loyalty_info", { p_phone: phone }), "Couldn't load points.") as CounterPoints;
}
export async function spendAtCounter(key: string, phone: string, choice: { points?: number; reward?: string }, billPaise: number, code: string | null) {
  return unwrap(
    await supabase().rpc("pos_loyalty_use", { p_key: key, p_phone: phone, p_points: choice.points ?? null, p_reward: choice.reward ?? null, p_bill_paise: billPaise, p_code: code }),
    "Couldn't use the points.",
  ) as { ok: true; points: number; value_paise: number; reward: string | null; balance: number } | Fail;
}
export async function unspendAtCounter(key: string) {
  unwrap(await supabase().rpc("pos_loyalty_unuse", { p_key: key }), "Couldn't take the points off.");
}
export async function saveCounterMember(phone: string, name: string | null, email: string | null, promo: boolean | null) {
  return unwrap(await supabase().rpc("pos_loyalty_member", { p_phone: phone, p_name: name, p_email: email, p_promo: promo }), "Couldn't save the email.") as { ok: boolean; message?: string };
}

// ---------- Owner ----------
export type MemberRow = { id: string; phone: string; name: string | null; email: string | null; promo_ok: boolean; last_activity_at: string; points: number };
export type MembersPage = {
  total: number;
  rows: MemberRow[];
  summary: { members: number; with_email: number; promo_ok: number; points_out: number; value_out_paise: number; earned_30d: number; used_30d: number };
};
export async function membersList(query: string, offset = 0, limit = 50): Promise<MembersPage> {
  return unwrap(await supabase().rpc("loyalty_members_list", { p_query: query || null, p_offset: offset, p_limit: limit }), "Couldn't load customers.") as MembersPage;
}
export type MemberDetail = MemberRow & { other_phones?: string[]; history: (PointsEntry & { id: number; lapsed: boolean; order_id: string | null; bill_id: string | null })[] };
export async function memberDetail(id: string): Promise<MemberDetail> {
  return unwrap(await supabase().rpc("loyalty_member_detail", { p_member: id }), "Couldn't load the customer.") as MemberDetail;
}
export async function adjustPoints(id: string, points: number, note: string) {
  const r = unwrap(await supabase().rpc("loyalty_adjust", { p_member: id, p_points: points, p_note: note }), "Couldn't change points.") as { ok: boolean; message?: string };
  if (!r.ok) throw new Error(r.message ?? "Couldn't change points.");
}
export async function updateMember(id: string, patch: { name?: string | null; email?: string | null; promo_ok?: boolean }) {
  const row: Record<string, unknown> = { ...patch };
  if ("promo_ok" in patch) row.promo_changed_at = new Date().toISOString();
  unwrap(await supabase().from("loyalty_members").update(row).eq("id", id), "Couldn't save. Check the email.");
}
export async function promoList(): Promise<{ name: string | null; email: string; phone: string; since: string | null }[]> {
  return unwrap(await supabase().rpc("loyalty_promo_list"), "Couldn't load the list.") as { name: string | null; email: string; phone: string; since: string | null }[];
}
export async function allRewards(): Promise<(Reward & { is_active: boolean; sort_order: number })[]> {
  return unwrap(await supabase().from("loyalty_rewards").select("id, name, points, value_paise, is_active, sort_order").order("points"), "Couldn't load rewards.") as (Reward & {
    is_active: boolean;
    sort_order: number;
  })[];
}
export async function saveReward(r: { id?: string; name: string; points: number; value_paise: number; is_active: boolean }) {
  const q = r.id ? supabase().from("loyalty_rewards").update(r).eq("id", r.id) : supabase().from("loyalty_rewards").insert(r);
  unwrap(await q, "Couldn't save the reward.");
}
export async function deleteReward(id: string) {
  unwrap(await supabase().from("loyalty_rewards").delete().eq("id", id), "Couldn't delete the reward.");
}

/** Owner joins two accounts of one customer: all points and history go to `keep`. */
export async function mergeMembers(keep: string, drop: string): Promise<{ points: number; moved: number }> {
  const r = unwrap(await supabase().rpc("loyalty_merge", { p_keep: keep, p_drop: drop }), "Couldn't join the accounts.") as
    | { ok: true; points: number; moved: number }
    | { ok: false; message: string };
  if (!r.ok) throw new Error(r.message);
  return r;
}
export type DuplicateGroup = { email: string; members: { id: string; phone: string; name: string | null; points: number; last_activity_at: string }[] };
/** Same email given on two or more numbers. */
export async function duplicateMembers(): Promise<DuplicateGroup[]> {
  return unwrap(await supabase().rpc("loyalty_duplicates"), "Couldn't check for duplicates.") as DuplicateGroup[];
}
