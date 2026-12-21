import { AppError } from "@/lib/errors";
import { paiseToRupeesInput, rupeesToPaise } from "@/lib/money";
import { normalizeMobile } from "@/lib/checkout-form";
import { EMAIL_RE, isMobile } from "@/lib/validation";
import type { StoreSettings } from "@/types/settings";

/** Admin → Shop settings form: database row <-> text boxes, with every check. Pure. */

export type SettingsForm = Record<
  "store_name" | "tagline" | "address" | "phone_primary" | "phone_secondary" | "whatsapp_number" | "email" | "instagram_url" | "maps_url" |
  "open_time" | "close_time" | "closed_message" | "announcement" | "delivery_fee" | "threshold" | "min_order" | "eta" | "upi_id" | "upi_payee_name" | "low_stock" |
  "legal_name" | "gstin" | "fssai_number" | "support_email" | "notify_email" |
  "lp_per100" | "lp_redeem_points" | "lp_redeem_rupees" | "lp_min" | "lp_max_pct" | "lp_expiry",
  string
> & {
  accepting_orders: boolean; free_delivery_enabled: boolean; cod_enabled: boolean; upi_enabled: boolean; razorpay_enabled: boolean;
  lp_enabled: boolean; lp_on_web: boolean; lp_on_counter: boolean; lp_on_credit: boolean;
};

export const settingsToForm = (s: StoreSettings): SettingsForm => ({
  store_name: s.store_name, tagline: s.tagline ?? "", address: s.address ?? "", phone_primary: s.phone_primary ?? "", phone_secondary: s.phone_secondary ?? "",
  whatsapp_number: s.whatsapp_number ?? "", email: s.email ?? "", instagram_url: s.instagram_url ?? "", maps_url: s.maps_url ?? "",
  open_time: s.open_time.slice(0, 5), close_time: s.close_time.slice(0, 5), closed_message: s.closed_message ?? "", announcement: s.announcement ?? "",
  delivery_fee: paiseToRupeesInput(s.delivery_fee_paise), threshold: paiseToRupeesInput(s.free_delivery_threshold_paise), min_order: paiseToRupeesInput(s.min_order_paise),
  eta: String(s.default_eta_minutes), upi_id: s.upi_id ?? "", upi_payee_name: s.upi_payee_name ?? "", low_stock: String(s.low_stock_threshold),
  accepting_orders: s.accepting_orders, free_delivery_enabled: s.free_delivery_enabled, cod_enabled: s.cod_enabled, upi_enabled: s.upi_enabled, razorpay_enabled: s.razorpay_enabled ?? false,
  legal_name: s.legal_name ?? "", gstin: s.gstin ?? "", fssai_number: s.fssai_number ?? "", support_email: s.support_email ?? "", notify_email: s.notify_email ?? "",
  lp_enabled: s.loyalty_enabled ?? false, lp_per100: String(s.loyalty_points_per_100 ?? 3), lp_redeem_points: String(s.loyalty_redeem_points ?? 100),
  lp_redeem_rupees: paiseToRupeesInput(s.loyalty_redeem_paise ?? 2500), lp_min: String(s.loyalty_min_redeem ?? 100), lp_max_pct: String(s.loyalty_max_bill_pct ?? 20),
  lp_expiry: String(s.loyalty_expiry_months ?? 12), lp_on_web: s.loyalty_on_web ?? true, lp_on_counter: s.loyalty_on_counter ?? true, lp_on_credit: s.loyalty_on_credit ?? true,
});

/** Optional mobile: "" → null, valid → 10 digits, anything else → undefined (invalid). */
const mobile = (v: string) => {
  const d = normalizeMobile(v);
  return d === "" ? null : isMobile(d) ? d : undefined;
};

/**
 * Checks the form and returns the update for store_settings.
 * Throws AppError("invalid") naming the first thing to fix.
 * `hasRazorpay` = the razorpay_enabled column exists (SQL part 24).
 */
export function settingsFromForm(f: SettingsForm, hasRazorpay: boolean, hasLoyalty = false): Partial<StoreSettings> {
  const bad = (m: string) => new AppError("invalid", m);
  const fee = rupeesToPaise(f.delivery_fee);
  const threshold = rupeesToPaise(f.threshold);
  const minOrder = f.min_order.trim() ? rupeesToPaise(f.min_order) : null;
  const eta = Number(f.eta);
  const low = Number(f.low_stock);
  const p1 = mobile(f.phone_primary), p2 = mobile(f.phone_secondary), wa = mobile(f.whatsapp_number);
  if (f.store_name.trim().length < 2) throw bad("Write the shop name");
  if (fee == null) throw bad("Delivery fee isn't a valid amount");
  if (threshold == null) throw bad("Free-delivery amount isn't valid");
  if (f.min_order.trim() && minOrder == null) throw bad("Minimum order isn't valid");
  if (!Number.isInteger(eta) || eta < 5 || eta > 600) throw bad("Delivery time must be 5 to 600 minutes");
  if (!Number.isInteger(low) || low < 0) throw bad("Low-stock number must be 0 or more");
  if (p1 === undefined || p2 === undefined || wa === undefined) throw bad("Phone numbers must be 10 digits");
  if (f.upi_id.trim() && !/^[a-zA-Z0-9.\-_]{2,200}@[a-zA-Z]{2,64}$/.test(f.upi_id.trim())) throw bad("UPI ID looks wrong, e.g. shopname@okaxis");
  if (f.upi_enabled && (!f.upi_id.trim() || !f.upi_payee_name.trim())) throw bad("To turn on UPI, add the UPI ID and name");
  if (f.support_email.trim() && !EMAIL_RE.test(f.support_email.trim())) throw bad("Support email looks wrong");
  if (f.notify_email.trim() && !EMAIL_RE.test(f.notify_email.trim())) throw bad("Order alert email looks wrong");
  if (!/^\d{2}:\d{2}$/.test(f.open_time) || !/^\d{2}:\d{2}$/.test(f.close_time)) throw bad("Set opening and closing time");
  const lp = hasLoyalty ? loyaltyFromForm(f) : {};
  return {
    store_name: f.store_name.trim(), tagline: f.tagline.trim() || null, address: f.address.trim() || null,
    phone_primary: p1, phone_secondary: p2, whatsapp_number: wa, email: f.email.trim() || null,
    instagram_url: f.instagram_url.trim() || null, maps_url: f.maps_url.trim() || null,
    open_time: f.open_time, close_time: f.close_time, accepting_orders: f.accepting_orders,
    closed_message: f.closed_message.trim() || null, announcement: f.announcement.trim() || null,
    delivery_fee_paise: fee, free_delivery_enabled: f.free_delivery_enabled, free_delivery_threshold_paise: threshold, min_order_paise: minOrder,
    default_eta_minutes: eta, cod_enabled: f.cod_enabled, upi_enabled: f.upi_enabled, upi_id: f.upi_id.trim() || null, upi_payee_name: f.upi_payee_name.trim() || null,
    low_stock_threshold: low,
    ...(hasRazorpay ? { razorpay_enabled: f.razorpay_enabled } : {}),
    legal_name: f.legal_name.trim() || null, gstin: f.gstin.trim().toUpperCase() || null, fssai_number: f.fssai_number.trim() || null,
    support_email: f.support_email.trim() || null, notify_email: f.notify_email.trim() || null,
    ...lp,
  };
}

/** Reward points part of the form. Throws AppError("invalid") naming what to fix. */
export function loyaltyFromForm(f: SettingsForm): Partial<StoreSettings> {
  const bad = (m: string) => new AppError("invalid", m);
  const per = Number(f.lp_per100);
  const steps = Number(f.lp_redeem_points);
  const worth = rupeesToPaise(f.lp_redeem_rupees);
  const min = Number(f.lp_min);
  const pct = Number(f.lp_max_pct);
  const exp = Number(f.lp_expiry);
  if (!(per >= 0 && per <= 100) || !/^\d+(\.\d{1,2})?$/.test(f.lp_per100.trim())) throw bad("Points per ₹100 must be 0 to 100");
  if (!Number.isInteger(steps) || steps < 1) throw bad("Points to use must be a whole number, 1 or more");
  if (worth == null || worth < 1) throw bad("Write how many rupees those points are worth");
  if (!Number.isInteger(min) || min < 1) throw bad("Minimum points to use must be 1 or more");
  if (!Number.isInteger(pct) || pct < 1 || pct > 100) throw bad("Points can pay 1 to 100% of a bill");
  if (!Number.isInteger(exp) || exp < 0 || exp > 120) throw bad("Expiry must be 0 to 120 months (0 = never)");
  return {
    loyalty_enabled: f.lp_enabled, loyalty_points_per_100: per, loyalty_redeem_points: steps, loyalty_redeem_paise: worth,
    loyalty_min_redeem: min, loyalty_max_bill_pct: pct, loyalty_expiry_months: exp,
    loyalty_on_web: f.lp_on_web, loyalty_on_counter: f.lp_on_counter, loyalty_on_credit: f.lp_on_credit,
  };
}
