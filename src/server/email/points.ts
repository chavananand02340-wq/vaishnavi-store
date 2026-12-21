/**
 * Reward-point emails (same look as the order emails): the 6-digit code for using
 * points, and "you earned points" after a paid / delivered order or a counter bill.
 */
import { rupees } from "@/server/email/templates";

const RED = "#e30613";
const INK = "#1f2630";
const MUTED = "#5d6673";
const GOLD = "#7a5300";

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export type Shop = { store_name: string; phone_primary?: string | null; support_email?: string | null; address?: string | null };

export type PointsNotify = {
  email: string;
  name: string | null;
  earned: { points: number; note: string; value_paise: number }[];
  balance: number;
  card: { redeem_points: number; redeem_paise: number; min_redeem: number; value_paise: number; expiry_months: number };
  next_reward: { name: string; points: number; need: number } | null;
  unsub_token: string | null;
};

function shell(shop: Shop, siteUrl: string, inner: string, extraFooter = "") {
  const footer = `${esc(shop.store_name)}${shop.address ? ` · ${esc(shop.address)}` : ""}<br>
    ${shop.phone_primary ? `Call ${esc(shop.phone_primary)}` : ""}${shop.support_email ? ` · ${esc(shop.support_email)}` : ""}<br>
    <a href="${siteUrl}" style="color:${RED};font-weight:700;text-decoration:none">${esc(siteUrl.replace(/^https?:\/\//, ""))}</a>${extraFooter}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body style="margin:0;background:#f6f6f4;font-family:Arial,Helvetica,sans-serif;color:${INK}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f6f4;padding:18px 10px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
  <tr><td style="background:#ffffff;border-radius:18px 18px 0 0;padding:18px 24px;border-bottom:4px solid ${RED}">
    <img src="${siteUrl}/brand/logo-compact.png" alt="${esc(shop.store_name)}" width="150" style="display:block;height:auto;border:0">
  </td></tr>
  <tr><td style="background:#ffffff;padding:24px;border-radius:0 0 18px 18px">${inner}</td></tr>
  <tr><td style="padding:18px 10px;text-align:center;font-size:12.5px;line-height:1.6;color:${MUTED}">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

export function codeEmail(shop: Shop, siteUrl: string, name: string | null, otp: string) {
  const subject = `${otp} is your code for ${shop.store_name} reward points`;
  const html = shell(
    shop,
    siteUrl,
    `<div style="font-size:40px;line-height:1">🎁</div>
     <h1 style="margin:10px 0 6px;font-size:22px">${name ? `Hi ${esc(name.split(" ")[0])}, here` : "Here"} is your code</h1>
     <p style="margin:0;color:${MUTED};font-size:15px;line-height:1.5">Use it to see or use your reward points. It works for 10 minutes.</p>
     <div style="margin:18px 0;padding:16px;background:#fff7d6;border-radius:14px;text-align:center;font-size:34px;font-weight:800;letter-spacing:8px;color:${GOLD}">${esc(otp)}</div>
     <p style="margin:0;color:${MUTED};font-size:13px">Didn't ask for it? Ignore this email: nobody can use your points without this code.</p>`,
  );
  return { subject, html };
}

/** Pure: "₹1,200 order → 36 points" email. */
export function pointsEmail(shop: Shop, siteUrl: string, n: PointsNotify) {
  const got = n.earned.reduce((s, e) => s + e.points, 0);
  const first = n.name ? esc(n.name.split(" ")[0]) : "there";
  const worth = rupees(n.card.value_paise);
  const lines = n.earned
    .map((e) => `<tr><td style="padding:8px 0;border-bottom:1px solid #eceef1;font-size:15px">${esc(e.note)}<br><span style="color:${MUTED};font-size:13px">${rupees(e.value_paise)} shopping</span></td>
      <td style="padding:8px 0;border-bottom:1px solid #eceef1;text-align:right;font-weight:800;font-size:16px;color:#047857">+${e.points}</td></tr>`)
    .join("");
  const next = n.next_reward
    ? `<div style="margin:16px 0 0;padding:14px 16px;background:#fff7d6;border-radius:14px;color:${GOLD};font-size:15px">
        🎯 Only <b>${n.next_reward.need} points</b> more for <b>${esc(n.next_reward.name)}</b> (${n.next_reward.points} points)</div>`
    : "";
  const use =
    n.balance >= n.card.min_redeem
      ? `You can use them now: every ${n.card.redeem_points} points = ${rupees(n.card.redeem_paise)} off. Your points are worth <b style="color:${INK}">${worth}</b>.`
      : `Collect ${n.card.min_redeem} points to start using them (every ${n.card.redeem_points} points = ${rupees(n.card.redeem_paise)} off).`;
  const subject = `🎁 You earned ${got} points at ${shop.store_name} · total ${n.balance}`;
  const html = shell(
    shop,
    siteUrl,
    `<div style="font-size:40px;line-height:1">🎁</div>
     <h1 style="margin:10px 0 6px;font-size:24px">Thank you, ${first}! You earned ${got} points.</h1>
     <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 0">${lines}</table>
     <div style="margin:16px 0 0;padding:16px;background:#f6f6f4;border-radius:14px;text-align:center">
       <div style="font-size:13px;color:${MUTED};font-weight:700;text-transform:uppercase;letter-spacing:.5px">Your points</div>
       <div style="font-size:36px;font-weight:800;color:${INK}">${n.balance}</div>
     </div>
     ${next}
     <p style="margin:14px 0 0;color:${MUTED};font-size:15px;line-height:1.5">${use}${n.card.expiry_months ? ` Points stay as long as you shop at least once in ${n.card.expiry_months} months.` : ""}</p>
     <p style="margin:20px 0 0"><a href="${siteUrl}/points" style="display:inline-block;background:${RED};color:#fff;text-decoration:none;font-weight:800;font-size:15px;padding:13px 22px;border-radius:12px">See my points</a></p>`,
    n.unsub_token ? `<br><a href="${siteUrl}/points/unsubscribe?t=${n.unsub_token}" style="color:${MUTED}">Stop offer emails</a>` : "",
  );
  return { subject, html };
}
