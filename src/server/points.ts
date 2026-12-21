import { serverEnv } from "@/config/server-env";
import { anonDb } from "@/server/db";
import { sendEmail } from "@/server/email/send";
import { codeEmail, pointsEmail, type PointsNotify, type Shop } from "@/server/email/points";

/** Reward points: emails that need the server secret. Server only. */

async function shop(): Promise<Shop> {
  const { data } = await anonDb().from("store_settings").select("store_name, phone_primary, support_email, address").eq("id", 1).maybeSingle();
  return (data as Shop | null) ?? { store_name: "Our shop" };
}

const mask = (email: string) => {
  const [u, d] = email.split("@");
  return `${u.slice(0, 2)}•••@${d}`;
};

export type CodeResult = { ok: true; email: string } | { ok: false; code: string; message: string };

/** Makes a 6-digit code for the number and emails it. The database limits how often. */
export async function sendPointsCode(phone: string, origin: string): Promise<CodeResult> {
  const e = serverEnv();
  if (!e.resendApiKey || !e.notifySecret) return { ok: false, code: "not_configured", message: "Emails are not set up yet. Ask at the shop." };
  const { data, error } = await anonDb().rpc("loyalty_issue_code", { p_secret: e.notifySecret, p_phone: phone });
  const r = data as { ok: boolean; code?: string; message?: string; email?: string; name?: string | null; otp?: string } | null;
  if (error || !r) return { ok: false, code: "error", message: "Couldn't send the code. Try again." };
  if (!r.ok || !r.email || !r.otp) return { ok: false, code: r.code ?? "error", message: r.message ?? "Couldn't send the code." };
  const s = await shop();
  const m = codeEmail(s, (e.siteUrl || origin).replace(/\/$/, ""), r.name ?? null, r.otp);
  const sent = await sendEmail({ to: r.email, subject: m.subject, html: m.html, fromName: s.store_name, replyTo: s.support_email });
  return sent ? { ok: true, email: mask(r.email) } : { ok: false, code: "email_failed", message: "Couldn't send the email. Try again in a minute." };
}

/** "You earned points" email for everything not emailed yet. Safe to call many times. */
export async function sendPointsEmail(who: { phone?: string; token?: string }, origin: string): Promise<{ ok: boolean; reason?: string }> {
  const e = serverEnv();
  if (!e.resendApiKey || !e.notifySecret) return { ok: false, reason: "not_configured" };
  const { data, error } = await anonDb().rpc("loyalty_for_notify", { p_secret: e.notifySecret, p_phone: who.phone ?? null, p_token: who.token ?? null });
  const r = data as (PointsNotify & { ok: boolean; code?: string }) | null;
  if (error || !r?.ok) return { ok: false, reason: r?.code ?? "error" };
  const s = await shop();
  const m = pointsEmail(s, (e.siteUrl || origin).replace(/\/$/, ""), r);
  const sent = await sendEmail({ to: r.email, subject: m.subject, html: m.html, fromName: s.store_name, replyTo: s.support_email });
  return { ok: sent };
}
