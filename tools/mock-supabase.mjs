// A tiny stand-in for Supabase, used ONLY in CI to take design screenshots.
// It answers the REST/RPC/auth calls the app makes with sample kirana data.
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 54321);
const now = Date.now();
const iso = (minsAgo) => new Date(now - minsAgo * 60_000).toISOString();

const settings = {
  id: 1, store_name: "Vaishnavi Store", tagline: "Your neighbourhood kirana", address: "Medical Chowk, Sawangi (Meghe), Wardha, Maharashtra 442001",
  phone_primary: "9890550785", phone_secondary: "8482891640", whatsapp_number: "9890550785", email: null,
  instagram_url: "https://www.instagram.com/vaish.navi_store/", maps_url: "https://maps.app.goo.gl/CEXEdHUxKe8hmWmk7",
  timezone: "Asia/Kolkata", open_time: "00:00:00", close_time: "23:59:00", accepting_orders: true, closed_message: null, announcement: null,
  delivery_fee_paise: 3000, free_delivery_enabled: true, free_delivery_threshold_paise: 35000, min_order_paise: null, default_eta_minutes: 30,
  cod_enabled: true, upi_enabled: true, upi_id: "vaishnavistore@okaxis", upi_payee_name: "Vaishnavi Store", low_stock_threshold: 5, razorpay_enabled: true,
  sale_enabled: true, sale_title: "Diwali Sale", sale_subtitle: "On sweets, dry fruits and pooja items. Till 3 Nov.", sale_percent: 20,
  sale_coupon_code: "DIWALI10", sale_theme: "festive", sale_image_path: null, sale_link_url: null, legal_name: "Vaishnavi Store (Prop. Sangita Shiwarkar)", gstin: null,
  fssai_number: "21524000000000", support_email: "vaishnavistore.web@gmail.com", notify_email: "vaishnavistore.web@gmail.com",
  loyalty_enabled: true, loyalty_points_per_100: 3, loyalty_redeem_points: 100, loyalty_redeem_paise: 2500, loyalty_min_redeem: 100,
  loyalty_max_bill_pct: 20, loyalty_expiry_months: 12, loyalty_on_web: true, loyalty_on_counter: true, loyalty_on_credit: true,
};
const rewards = [
  { id: "00000000-0000-4000-8000-0000000000r1".replace("r1", "a1"), name: "1 kg Shakkar free", points: 500, value_paise: 5500, is_active: true, sort_order: 0 },
  { id: "00000000-0000-4000-8000-0000000000a2", name: "1 L Fortune oil free", points: 800, value_paise: 16500, is_active: true, sort_order: 1 },
];
const pointsCard = (points) => ({ points, value_paise: Math.floor(points / 100) * 2500, redeem_points: 100, redeem_paise: 2500, min_redeem: 100, max_bill_pct: 20, points_per_100: 3, expiry_months: 12, rewards: rewards.map(({ id, name, points: p, value_paise }) => ({ id, name, points: p, value_paise })) });
const pointsHistory = [
  { at: iso(24 * 2), kind: "earn", points: 36, note: "Website order #1042" },
  { at: iso(24 * 9), kind: "earn", points: 54, note: "Counter bill #318" },
  { at: iso(24 * 20), kind: "redeem", points: -100, note: "Used at the counter" },
  { at: iso(24 * 35), kind: "earn", points: 390, note: "Counter bill #201" },
];
const coupons = [
  { id: "c0000000-0000-4000-8000-000000000001", code: "DIWALI10", description: "Diwali offer: 10% off, up to ₹100", kind: "percent", value: 10, min_order_paise: 30000, max_discount_paise: 10000, starts_at: null, ends_at: new Date(now + 9 * 864e5).toISOString(), usage_limit: 200, used_count: 37, per_phone_limit: 1, show_in_checkout: true, is_active: true, created_at: iso(3000) },
  { id: "c0000000-0000-4000-8000-000000000002", code: "FIRST50", description: null, kind: "flat", value: 5000, min_order_paise: 50000, max_discount_paise: null, starts_at: null, ends_at: null, usage_limit: null, used_count: 12, per_phone_limit: 1, show_in_checkout: true, is_active: true, created_at: iso(6000) },
  { id: "c0000000-0000-4000-8000-000000000003", code: "STAFF5", description: null, kind: "percent", value: 5, min_order_paise: 0, max_discount_paise: null, starts_at: null, ends_at: null, usage_limit: null, used_count: 3, per_phone_limit: null, show_in_checkout: false, is_active: false, created_at: iso(9000) },
];

const cats = [
  ["c1", "Atta, Rice & Dal", "atta-rice-dal"], ["c2", "Oil & Ghee", "oil-ghee"], ["c3", "Masala & Spices", "masala-spices"],
  ["c4", "Snacks & Biscuits", "snacks-biscuits"], ["c5", "Tea, Coffee & Drinks", "tea-coffee-drinks"], ["c6", "Dairy & Breakfast", "dairy-breakfast"],
  ["c7", "Personal Care", "personal-care"], ["c8", "Cleaning & Household", "cleaning-household"],
].map(([id, name, slug], i) => ({ id: uuid(id), name, slug, sort_order: (i + 1) * 10, is_active: true, image_path: null }));

function uuid(seed) {
  const h = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, "0");
  return `${h}-0000-4000-8000-${seed.padEnd(12, "0").replace(/[^0-9a-f]/g, "a").slice(0, 12)}`;
}

const P = [
  ["c1", "Chakki Fresh Whole Wheat Atta", [["5 kg", 265, 290, 12], ["10 kg", 499, 560, 4]], "#d9a441", true],
  ["c1", "Toor Dal", [["500 g", 89, 99, 20], ["1 kg", 172, 190, 8]], "#e8b923", true],
  ["c1", "Basmati Rice", [["1 kg", 135, 160, 15], ["5 kg", 640, 760, 3]], "#efe6cf", false],
  ["c1", "Poha (Thick)", [["500 g", 38, 45, 30]], "#f3e2a9", false],
  ["c1", "Moong Dal", [["500 g", 74, 82, 2]], "#c9d66b", false],
  ["c2", "Refined Sunflower Oil", [["1 L", 155, 175, 18], ["5 L", 745, 820, 0]], "#f5c518", true],
  ["c2", "Pure Cow Ghee", [["500 ml", 335, 360, 6], ["1 L", 650, 699, 3]], "#f2c14e", false],
  ["c2", "Kachi Ghani Mustard Oil", [["1 L", 168, 185, 9]], "#c9a227", false],
  ["c3", "Turmeric Powder", [["100 g", 32, 35, 25], ["200 g", 60, 68, 10]], "#e3a008", false],
  ["c3", "Kashmiri Red Chilli Powder", [["100 g", 58, 65, 14]], "#c0392b", false],
  ["c3", "Garam Masala", [["50 g", 48, 55, 11]], "#7b4b2a", false],
  ["c4", "Glucose Biscuits", [["250 g", 25, 25, 40], ["800 g", 80, 90, 7]], "#f1c40f", true],
  ["c4", "Masala Banana Chips", [["150 g", 45, 50, 0]], "#e67e22", false],
  ["c4", "Salted Peanuts", [["200 g", 40, 45, 22]], "#b9770e", false],
  ["c5", "Assam CTC Tea", [["250 g", 125, 140, 16], ["500 g", 240, 270, 5]], "#7e5109", true],
  ["c5", "Instant Coffee", [["50 g", 160, 175, 4]], "#5d4037", false],
  ["c6", "Toned Milk", [["500 ml", 27, 27, 30]], "#5dade2", true],
  ["c6", "Fresh Paneer", [["200 g", 90, 95, 6]], "#f5f5f0", false],
  ["c7", "Neem Bathing Soap", [["4 x 100 g", 140, 160, 12]], "#58d68d", false],
  ["c8", "Dishwash Bar", [["3 x 200 g", 60, 66, 25]], "#48c9b0", false],
];

const products = P.map(([cat, name, sizes, color, featured], i) => {
  const id = uuid(`p${i}`);
  return {
    id, name, name_local: ["गव्हाचे पीठ", "तूर डाळ", "बासमती तांदूळ", "पोहे", null, "सूर्यफूल तेल", "गाईचे तूप"][i] ?? null, description: i === 0 ? "Stone-ground whole wheat atta for soft rotis. Packed fresh." : null, search_keywords: i === 5 ? "tel, refined" : i === 6 ? "tup" : null,
    category_id: uuid(cat), is_active: true, is_featured: featured, color,
    product_variants: sizes.map(([label, price, mrp, stock], k) => ({
      id: uuid(`v${i}x${k}`), label, price_paise: price * 100, mrp_paise: mrp > price ? mrp * 100 : null,
      sale_price_paise: i === 11 && k === 1 ? 7200 : null, sale_ends_at: null, stock_qty: stock, is_active: true, sort_order: k * 10,
    })),
    product_images: i === 4 ? [] : [{ id: uuid(`i${i}`), storage_path: `products/${id}/main.svg`, sort_order: 0 }],
  };
});
// Flavours and shades in one product (part 41), plus separate ones for the Join page.
function withOptions(seed, cat, name, option, list, featured = false) {
  const id = uuid(seed);
  const vars = list.map(([value, size, price, stock, swatch, colour], k) => ({
    id: uuid(`${seed}v${k}`), label: `${value} ${size}`, option_value: value, size_label: size, swatch: swatch ?? null,
    price_paise: price * 100, mrp_paise: null, sale_price_paise: null, sale_ends_at: null, stock_qty: stock, is_active: true, sort_order: k, _colour: colour,
  }));
  const seen = new Set();
  const imgs = vars.filter((v) => !seen.has(v.option_value) && seen.add(v.option_value))
    .map((v, k) => ({ id: uuid(`${seed}i${k}`), storage_path: `products/${id}/c-${v._colour.slice(1)}.svg`, sort_order: k, variant_id: v.id }));
  vars.forEach((v) => delete v._colour);
  products.push({ id, name, name_local: null, description: null, search_keywords: null, category_id: uuid(cat), is_active: true, is_featured: featured, color: "#888888", option_name: option, product_variants: vars, product_images: imgs });
}
withOptions("pz1", "c4", "Asian 2pm Stix", "Flavour", [
  ["Lemon Mint", "80g", 60, 5, null, "#7dcea0"], ["Masala Munch", "80g", 60, 3, null, "#e67e22"], ["Masala Munch", "160g", 110, 2, null, "#e67e22"], ["Hot n Spicy", "70g", 60, 0, null, "#c0392b"],
], true);
withOptions("pz2", "c7", "Lakme 9to5 Lipstick", "Shade", [
  ["Red Rush", "3.6g", 499, 4, "#b3122e", "#b3122e"], ["Pink Power", "3.6g", 499, 6, "#e84393", "#e84393"], ["Coral Crush", "3.6g", 499, 2, "#ff7f50", "#ff7f50"],
]);
for (const [k, flav, colour] of [["pk1", "Masala Munch", "#e67e22"], ["pk2", "Green Chutney", "#27ae60"], ["pk3", "Chilli Chatka", "#c0392b"]]) {
  const id = uuid(k);
  products.push({ id, name: `Kurkure ${flav} Puffs`, name_local: null, description: null, search_keywords: null, category_id: uuid("c4"), is_active: true, is_featured: false, color: colour, option_name: null,
    product_variants: [{ id: uuid(`${k}v`), label: "90g", price_paise: 2000, mrp_paise: null, sale_price_paise: null, sale_ends_at: null, stock_qty: 9, is_active: true, sort_order: 0 }],
    product_images: [{ id: uuid(`${k}i`), storage_path: `products/${id}/main.svg`, sort_order: 0 }] });
}
const variants = products.flatMap((p) => p.product_variants.map((v) => ({ ...v, product: p })));

const orderItems = (list) => list.map(([pi, vi, qty, na], k) => {
  const p = products[pi], v = p.product_variants[vi];
  return { id: 100 + pi * 10 + k, product_name: p.name, variant_label: v.label, qty, unit_price_paise: v.price_paise, line_total_paise: v.price_paise * qty, is_unavailable: !!na };
});
function order(no, status, mins, items, extra = {}) {
  const its = orderItems(items);
  const sub = its.filter((i) => !i.is_unavailable).reduce((n, i) => n + i.line_total_paise, 0);
  const fee = sub >= 35000 ? 0 : 3000;
  return {
    id: uuid(`o${no}`), order_no: no, public_token: uuid(`t${no}`), status, customer_name: extra.name ?? "Priya Deshmukh", phone: "9876543210",
    address_line: extra.address ?? "Flat 203, Sai Residency, Tukum", landmark: "near Tukum water tank", pincode: "442001", instructions: extra.note ?? null,
    subtotal_paise: sub, delivery_fee_paise: fee, discount_paise: extra.disc ?? 0, coupon_code: extra.coupon ?? null, customer_email: null, delivery_lat: extra.lat ?? null, delivery_lng: extra.lng ?? null, location_accuracy_m: extra.lat ? 12 : null, total_paise: sub + fee - (extra.disc ?? 0), payment_method: extra.pay ?? "cod", payment_status: extra.paid ?? "unpaid",
    upi_utr: extra.utr ?? null, eta_minutes: 30, cancel_reason: extra.reason ?? null, created_at: iso(mins), confirmed_at: status === "new" ? null : iso(mins - 3),
    order_items: its,
  };
}
const orders = [
  order(1012, "new", 2, [[0, 0, 1], [1, 1, 1], [5, 0, 2]], { name: "Priya Deshmukh", note: "Please call before coming, 2nd floor" }),
  order(1011, "new", 6, [[11, 0, 3], [16, 0, 2]], { name: "Rahul Wankhede", address: "Plot 18, Babupeth" }),
  order(1010, "confirmed", 14, [[14, 0, 1], [8, 0, 1], [12, 0, 1, true]], { name: "Sneha Patil", lat: 20.7453, lng: 78.6022, coupon: "DIWALI10", disc: 5200, pay: "upi", paid: "awaiting_verification", utr: "412345678901" }),
  order(1009, "out_for_delivery", 28, [[6, 0, 1], [2, 0, 1]], { name: "Amit Gawande" }),
  order(1008, "delivered", 95, [[3, 0, 2], [9, 0, 1]], { name: "Kavita Bhoyar", paid: "paid" }),
  order(1007, "cancelled", 140, [[17, 0, 1]], { name: "Suresh Raut", reason: "Customer asked to cancel" }),
];


// ---------- counter billing (POS) ----------
const posItems = variants.map((v, k) => ({
  id: v.id, pid: v.product.id, n: v.product.name, nl: v.product.name_local, l: v.label, b: String(8901000000000 + k * 17), c: String(1001 + k),
  p: v.sale_price_paise ?? v.price_paise, m: v.mrp_paise, s: v.stock_qty, h: "1905", g: [0, 5, 12, 18][k % 4], w: true, t: iso(60),
}));
const posBills = [];
const stockDocs = [];
const customers = [
  { id: uuid("cu1"), name: "Ramesh Kale", phone: "9876543210", address: "Ramnagar", credit_limit_paise: 200000, notes: null },
  { id: uuid("cu2"), name: "Sunita Patil", phone: "9822012345", address: null, credit_limit_paise: null, notes: "Pays on the 1st" },
  { id: uuid("cu3"), name: "Anil Bhoyar", phone: "9970011223", address: null, credit_limit_paise: null, notes: null },
];
const ledger = [
  { id: 1, customer_id: customers[0].id, kind: "opening", amount_paise: 120000, mode: null, bill_id: null, bill_no: null, note: "From old register", at: iso(60 * 24 * 20), status: "done", cancel_reason: null },
  { id: 2, customer_id: customers[0].id, kind: "sale", amount_paise: 45000, mode: null, bill_id: "b", bill_no: 96, note: "Bill C-96", at: iso(60 * 24 * 6), status: "done", cancel_reason: null },
  { id: 3, customer_id: customers[0].id, kind: "payment", amount_paise: -50000, mode: "upi", bill_id: null, bill_no: null, note: null, at: iso(60 * 24 * 2), status: "done", cancel_reason: null },
  { id: 4, customer_id: customers[1].id, kind: "sale", amount_paise: 32000, mode: null, bill_id: "b2", bill_no: 99, note: "Bill C-99", at: iso(60 * 5), status: "done", cancel_reason: null },
  { id: 5, customer_id: customers[2].id, kind: "payment", amount_paise: -10000, mode: "cash", bill_id: null, bill_no: null, note: "advance", at: iso(60 * 30), status: "done", cancel_reason: null },
];
const bal = (id) => ledger.filter((l) => l.customer_id === id && l.status === "done").reduce((n, l) => n + l.amount_paise, 0);
function posBill(a) {
  const lines = (a.p_items ?? []).map((e) => {
    const it = posItems.find((x) => x.id === e.variant_id);
    const unit = e.price_paise ?? it?.p ?? 0;
    return { variant_id: it?.id ?? null, product_name: it?.n ?? e.name, variant_label: it?.l ?? null, hsn_code: it?.h ?? null, gst_rate: it?.g ?? e.gst_rate ?? 0, mrp_paise: it?.m ?? null, unit_price_paise: unit, qty: e.qty, line_total_paise: unit * e.qty };
  });
  const sub = lines.reduce((n, l) => n + l.line_total_paise, 0);
  const disc = Math.min(a.p_discount_paise ?? 0, sub);
  const after = sub - disc;
  const round = Math.round(after / 100) * 100 - after;
  const items = lines.map((l, i) => {
    const share = sub ? Math.floor((disc * l.line_total_paise) / sub) : 0;
    const net = l.line_total_paise - share;
    const taxable = Math.round((net * 100) / (100 + l.gst_rate));
    return { id: i + 1, ...l, discount_paise: share, taxable_paise: taxable, tax_paise: net - taxable };
  });
  const bill = {
    id: uuid(`b${posBills.length}`), bill_no: 101 + posBills.length, idempotency_key: a.p_key, customer_name: a.p_customer_name, phone: a.p_phone, payment_mode: a.p_payment_mode,
    item_count: lines.reduce((n, l) => n + l.qty, 0), subtotal_paise: sub, discount_paise: disc, round_off_paise: round, total_paise: after + round,
    taxable_paise: items.reduce((n, i) => n + i.taxable_paise, 0), tax_paise: items.reduce((n, i) => n + i.tax_paise, 0), status: "done", cancel_reason: null,
    billed_at: a.p_billed_at ?? new Date().toISOString(), offline: false, items,
  };
  posBills.unshift(bill);
  return bill;
}

// ---------- helpers ----------
function svgFor(name, color) {
  const words = name.split(" ");
  const lines = [];
  for (const w of words) {
    const last = lines.at(-1);
    if (last && (last + " " + w).length <= 12) lines[lines.length - 1] = last + " " + w;
    else lines.push(w);
  }
  const text = lines.slice(0, 3).map((l, i) => `<text x="200" y="${215 + i * 34}" font-family="Arial" font-size="28" font-weight="700" text-anchor="middle" fill="#fff">${l}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#fff"/><rect x="85" y="60" width="230" height="290" rx="26" fill="${color}"/><rect x="85" y="60" width="230" height="70" rx="26" fill="rgba(0,0,0,.18)"/><circle cx="200" cy="150" r="28" fill="rgba(255,255,255,.85)"/>${text}</svg>`;
}

function b64url(o) {
  return Buffer.from(JSON.stringify(o)).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function session(email) {
  const role = email.startsWith("staff") ? "staff" : "owner";
  const sub = role === "owner" ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222";
  const exp = Math.floor(Date.now() / 1000) + 3600 * 24;
  const user = { id: sub, aud: "authenticated", role: "authenticated", email, app_metadata: { provider: "email" }, user_metadata: {}, created_at: iso(10000) };
  const access_token = `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, exp, role: "authenticated", email, aud: "authenticated" })}.sig`;
  return { access_token, token_type: "bearer", expires_in: 86400, expires_at: exp, refresh_token: `r-${role}`, user };
}
function roleFrom(req) {
  const auth = req.headers.authorization || "";
  const tok = auth.replace(/^Bearer\s+/i, "");
  try {
    const p = JSON.parse(Buffer.from(tok.split(".")[1], "base64").toString());
    return p.email?.startsWith("staff") ? "staff" : p.email ? "owner" : null;
  } catch {
    return null;
  }
}

function filterRows(rows, params) {
  let out = rows;
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset"].includes(k)) continue;
    const [op, ...rest] = v.split(".");
    const val = rest.join(".");
    if (op === "eq") out = out.filter((r) => String(r[k]) === val);
    if (op === "in") {
      const set = new Set(val.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/"/g, "")));
      out = out.filter((r) => set.has(String(r[k])));
    }
    if (op === "gte") out = out.filter((r) => String(r[k]) >= val);
    if (op === "lte") out = out.filter((r) => Number(r[k]) <= Number(val));
  }
  return out;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range", ...headers });
  res.end(body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body));
}

function quote(items, pin, code) {
  const lines = [];
  for (const it of items) {
    const v = variants.find((x) => x.id === it.variant_id);
    if (!v) continue;
    const unit = v.sale_price_paise ?? v.price_paise;
    lines.push({ variant_id: v.id, product_name: v.product.name, variant_label: v.label, unit_price_paise: unit, qty: it.qty, line_total_paise: unit * it.qty });
  }
  if (pin && pin !== "442001") return { ok: false, code: "pincode_unavailable", message: `Sorry, we do not deliver to ${pin} yet.` };
  const sub = lines.reduce((n, l) => n + l.line_total_paise, 0);
  const fee = sub >= 35000 ? 0 : 3000;
  let disc = 0, coupon = null, coupon_error = null;
  if (code) {
    const c = coupons.find((x) => x.code === code && x.is_active);
    if (!c) coupon_error = "This coupon code is not valid.";
    else if (sub < c.min_order_paise) coupon_error = `Add items worth ₹${(c.min_order_paise - sub) / 100} more to use this coupon.`;
    else {
      disc = c.kind === "percent" ? Math.floor((sub * c.value) / 100) : c.value;
      if (c.max_discount_paise) disc = Math.min(disc, c.max_discount_paise);
      disc = Math.min(disc, sub);
      coupon = { code: c.code, discount_paise: disc, description: c.description };
    }
  }
  return { ok: true, lines, subtotal_paise: sub, delivery_fee_paise: fee, discount_paise: disc, coupon, coupon_error, base_fee_paise: 3000, total_paise: sub - disc + fee, free_delivery_remaining_paise: Math.max(0, 35000 - sub), below_min_order: false, min_order_paise: null, cod_available: true, upi_available: true, online_available: true, store_open: true, eta_minutes: 30 };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;
  if (req.method === "OPTIONS") return send(res, 204);
  let body = "";
  for await (const chunk of req) body += chunk;
  const json = body ? (() => { try { return JSON.parse(body); } catch { return {}; } })() : {};

  // Images
  if (path.startsWith("/storage/v1/object/public/")) {
    const id = path.split("/")[7];
    const p = products.find((x) => x.id === id);
    const own = path.match(/c-([0-9a-f]{6})\.svg/);
    res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=3600" });
    return res.end(svgFor(p?.name ?? "Item", own ? `#${own[1]}` : p?.color ?? "#1e7a4c"));
  }

  // Auth
  if (path === "/auth/v1/token") {
    const email = json.email ?? (json.refresh_token?.includes("staff") ? "staff@example.com" : "owner@example.com");
    return send(res, 200, session(email));
  }
  if (path === "/auth/v1/user") {
    const role = roleFrom(req);
    if (!role) return send(res, 401, { message: "no user" });
    return send(res, 200, session(role === "staff" ? "staff@example.com" : "owner@example.com").user);
  }
  if (path === "/auth/v1/logout") return send(res, 204);

  // RPC
  if (path.startsWith("/rest/v1/rpc/")) {
    const fn = path.split("/").pop();
    const role = roleFrom(req);
    if (fn === "pos_catalog") return send(res, 200, { rows: json.p_since ? [] : posItems, server_time: new Date().toISOString() });
    if (fn === "pos_create_bill") {
      const dup = posBills.find((b) => b.idempotency_key === json.p_key);
      return send(res, 200, { ok: true, duplicate: !!dup, bill: dup ?? posBill(json), short: [] });
    }
    if (fn === "pos_day_summary") {
      const done = posBills.filter((b) => b.status === "done");
      const sum = (f) => done.filter(f).reduce((n, b) => n + b.total_paise, 0);
      return send(res, 200, { day: new Date().toISOString().slice(0, 10), bills: done.length, cancelled: 0, total_paise: sum(() => true), discount_paise: 0, tax_paise: 0,
        cash_paise: sum((b) => b.payment_mode === "cash"), upi_paise: sum((b) => b.payment_mode === "upi"), card_paise: sum((b) => b.payment_mode === "card"), gst: [] });
    }
    if (fn === "pos_stock_report") {
      const q = String(json.p_query ?? "").toLowerCase();
      const rows = posItems.filter((i) => !q || i.n.toLowerCase().includes(q) || i.b === q || i.c === q)
        .filter((i) => json.p_filter === "low" ? i.s > 0 && i.s <= 5 : json.p_filter === "out" ? i.s === 0 : true)
        .map((i) => ({ id: i.id, product_id: i.pid, name: i.n, label: i.l, sku: i.c, barcode: i.b, stock_qty: i.s, price_paise: i.p, mrp_paise: i.m, purchase_price_paise: Math.round(i.p * 0.85), gst_rate: i.g, online: i.w, category: "Grocery", archived_at: json.p_filter === "archived" ? iso(24 * 30) : null }))
        .filter((_, k) => json.p_filter !== "archived" || k < 3);
      return send(res, 200, { total: rows.length, low_at: 5, summary: { units: rows.reduce((n, r) => n + r.stock_qty, 0), value_at_cost_paise: rows.reduce((n, r) => n + r.stock_qty * r.purchase_price_paise, 0), value_at_sale_paise: rows.reduce((n, r) => n + r.stock_qty * r.price_paise, 0) }, rows: rows.slice(json.p_offset ?? 0, (json.p_offset ?? 0) + (json.p_limit ?? 50)) });
    }
    if (fn === "pos_list_bills") return send(res, 200, posBills);
    if (fn === "pos_customers") {
      const rows = customers.map((c) => ({ ...c, balance_paise: bal(c.id), last_at: iso(60), last_payment_at: ledger.filter((l) => l.customer_id === c.id && l.kind === "payment").at(-1)?.at ?? null }))
        .filter((c) => (json.p_filter === "all" ? true : json.p_filter === "advance" ? c.balance_paise < 0 : c.balance_paise > 0))
        .filter((c) => !json.p_query || c.name.toLowerCase().includes(String(json.p_query).toLowerCase()) || c.phone.includes(json.p_query))
        .sort((a, b) => b.balance_paise - a.balance_paise);
      const all = customers.map((c) => bal(c.id));
      return send(res, 200, { total: rows.length, due_paise: all.filter((x) => x > 0).reduce((n, x) => n + x, 0), due_customers: all.filter((x) => x > 0).length, rows });
    }
    if (fn === "pos_customer_statement") {
      const c = customers.find((x) => x.id === json.p_customer);
      let run = 0;
      const entries = ledger.filter((l) => l.customer_id === c?.id).map((l) => ({ ...l, running_paise: l.status === "done" ? (run += l.amount_paise) : null }));
      return send(res, 200, c ? { ...c, balance_paise: bal(c.id), entries } : null);
    }
    if (fn === "pos_receive_payment") {
      ledger.push({ id: ledger.length + 1, customer_id: json.p_customer, kind: "payment", amount_paise: -json.p_amount_paise, mode: json.p_mode, bill_id: null, bill_no: null, note: json.p_note, at: new Date().toISOString(), status: "done", cancel_reason: null });
      return send(res, 200, { ok: true, balance_paise: bal(json.p_customer) });
    }
    if (fn === "pos_save_customer") {
      const c = { id: uuid(`cu${customers.length + 1}`), name: json.p_name, phone: json.p_phone, address: json.p_address, credit_limit_paise: json.p_credit_limit_paise, notes: json.p_notes };
      customers.push(c);
      return send(res, 200, { ok: true, id: c.id });
    }
    if (fn === "pos_customer_by_phone") {
      const cu = customers.find((x) => String(json.p_phone).endsWith(x.phone));
      if (cu) return send(res, 200, { name: cu.name, bills: 3, total_paise: 120000, last_at: iso(60), customer_id: cu.id, balance_paise: bal(cu.id), credit_limit_paise: cu.credit_limit_paise });
      const b = posBills.find((x) => x.phone && String(json.p_phone).endsWith(x.phone));
      return send(res, 200, b ? { name: b.customer_name, bills: posBills.filter((x) => x.phone === b.phone).length, total_paise: b.total_paise, last_at: b.billed_at } : null);
    }
    if (fn === "pos_list_parties") return send(res, 200, [{ id: uuid("pa1"), name: "Shree Traders", gstin: "27AAAAA0000A1Z5" }, { id: uuid("pa2"), name: "Wardha Agencies", gstin: null }]);
    if (fn === "pos_list_stock_docs") return send(res, 200, stockDocs);
    if (fn === "pos_save_stock_doc") {
      const items = (json.p_items ?? []).map((e, i) => {
        const it = posItems.find((x) => x.id === e.variant_id);
        const taxable = (e.rate_paise ?? 0) * e.qty;
        return { id: i + 1, variant_id: e.variant_id, product_name: it?.n ?? "Item", variant_label: it?.l ?? null, hsn_code: it?.h ?? null, gst_rate: e.gst_rate ?? 0, qty: e.qty, rate_paise: e.rate_paise ?? 0, taxable_paise: taxable, tax_paise: Math.round((taxable * (e.gst_rate ?? 0)) / 100) };
      });
      const taxable = items.reduce((n, i) => n + i.taxable_paise, 0), tax = items.reduce((n, i) => n + i.tax_paise, 0);
      const doc = { id: uuid(`d${stockDocs.length}`), doc_no: stockDocs.length + 1, kind: json.p_kind, party_name: json.p_party_name, ref_no: json.p_ref_no, ref_date: json.p_ref_date, doc_date: new Date().toISOString(), item_count: items.reduce((n, i) => n + i.qty, 0), taxable_paise: taxable, tax_paise: tax, total_paise: taxable + tax, notes: json.p_notes, status: "done", cancel_reason: null, items };
      stockDocs.unshift(doc);
      return send(res, 200, { ok: true, duplicate: false, doc });
    }
    if (fn === "pos_gst_report") return send(res, 200, {
      from: json.p_from, to: json.p_to,
      counter: { bills: 42, cancelled: 1, total_paise: 1864500, discount_paise: 3500, round_off_paise: -120, cash_paise: 1102000, upi_paise: 652500, card_paise: 110000 },
      sales_by_rate: [{ rate: 0, taxable_paise: 412000, tax_paise: 0 }, { rate: 5, taxable_paise: 501905, tax_paise: 25095 }, { rate: 12, taxable_paise: 210714, tax_paise: 25286 }, { rate: 18, taxable_paise: 582627, tax_paise: 104873 }],
      hsn: [{ hsn: "1905", rate: 18, qty: 210, taxable_paise: 320339, tax_paise: 57661 }, { hsn: "0713", rate: 5, qty: 64, taxable_paise: 501905, tax_paise: 25095 }, { hsn: "2501", rate: 0, qty: 120, taxable_paise: 336000, tax_paise: 0 }, { hsn: "", rate: 18, qty: 31, taxable_paise: 262288, tax_paise: 47212 }],
      online: { orders: 17, items_paise: 742300, discount_paise: 5200, delivery_paise: 12000, total_paise: 749100 },
      online_by_rate: [{ rate: 5, taxable_paise: 380952, tax_paise: 19048, estimated_lines: 6 }, { rate: 18, taxable_paise: 307040, tax_paise: 30060, estimated_lines: 0 }],
      online_hsn: [{ hsn: "0713", rate: 5, qty: 40, taxable_paise: 380952, tax_paise: 19048 }, { hsn: "1905", rate: 18, qty: 52, taxable_paise: 307040, tax_paise: 30060 }],
      purchases: { docs: 6, taxable_paise: 1250000, tax_paise: 141000, igst_paise: 35000, total_paise: 1391000 },
      purchases_by_rate: [{ rate: 5, taxable_paise: 700000, tax_paise: 35000, igst_paise: 35000 }, { rate: 12, taxable_paise: 58333, tax_paise: 7000, igst_paise: 0 }, { rate: 18, taxable_paise: 550000, tax_paise: 99000, igst_paise: 0 }],
    });
    if (fn === "pos_gst_registers") return send(res, 200, {
      bills: posBills.map((b) => ({ no: b.bill_no, at: b.billed_at, customer: b.customer_name, phone: b.phone, payment: b.payment_mode, status: b.status, taxable_paise: b.taxable_paise, tax_paise: b.tax_paise, discount_paise: b.discount_paise, round_off_paise: b.round_off_paise, total_paise: b.total_paise })),
      orders: orders.filter((o) => o.status === "delivered").map((o) => ({ no: o.order_no, at: o.created_at, customer: o.customer_name, phone: o.phone, payment: o.payment_method, discount_paise: o.discount_paise, delivery_paise: o.delivery_fee_paise, total_paise: o.total_paise })),
      purchases: stockDocs.filter((d) => d.kind === "purchase").map((d) => ({ no: d.doc_no, at: d.doc_date, supplier: d.party_name, gstin: null, bill_no: d.ref_no, bill_date: d.ref_date, igst: false, status: d.status, taxable_paise: d.taxable_paise, tax_paise: d.tax_paise, total_paise: d.total_paise })),
    });
    if (fn === "pos_item_profit") return send(res, 200, {
      rows: posItems.slice(0, 12).map((it, k) => ({ variant_id: it.id, name: it.n, label: it.l, qty: 40 - k * 3, sales_paise: Math.round((it.p * (40 - k * 3) * 100) / (100 + it.g)), cost_paise: k === 5 ? null : Math.round((it.p * 0.84 * (40 - k * 3) * 100) / (100 + it.g)), costed_sales_paise: k === 5 ? null : Math.round((it.p * (40 - k * 3) * 100) / (100 + it.g)), missing_cost: k === 5 })),
      totals: { sales_paise: 1707246, cost_paise: 1380000, costed_sales_paise: 1650000 },
    });
    if (fn === "pos_add_item") {
      const it = json.p_item ?? {};
      if (it.barcode && posItems.some((x) => x.b === it.barcode)) {
        const x = posItems.find((y) => y.b === it.barcode);
        return send(res, 200, { ok: false, code: "exists", message: `Already in the system: ${x.n} ${x.l}`, item: x });
      }
      const item = { id: uuid(`new${it.name}`), pid: uuid(`newp${it.name}`), n: it.name, nl: null, l: it.label || "1 pc", b: it.barcode || null, c: it.code || null, p: Number(it.price), m: Number(it.mrp) || null, s: Number(it.stock) || 0, h: it.hsn || null, g: Number(it.gst) || 0, w: !!it.online, t: new Date().toISOString() };
      posItems.push(item);
      return send(res, 200, { ok: true, duplicate: false, item });
    }
    if (fn === "pos_auto_archive") return send(res, 200, { ran: false });
    if (fn === "pos_archive_preview") return send(res, 200, { days: 365, count: 37, items: [{ id: uuid("ar1"), name: "Old Hair Oil", label: "100 ml", sku: "T88", online: false }, { id: uuid("ar2"), name: "Festival Rangoli Colour", label: "1 pc", sku: "T91", online: true }] });
    if (fn === "pos_archive_items") return send(res, 200, { archived: 37, off_website: 4 });
    if (fn === "pos_restore_item") return send(res, 200, { ok: true, already: false });
    if (fn === "pos_photo_cleanup_list") return send(res, 200, { days: 365, photos: 52, products: 41, bytes: 4823000, items: Array.from({ length: 52 }, (_, k) => ({ id: uuid(`ph${k}`), path: `products/p${k}.webp`, product: `Slow Seller ${Math.floor(k / 1.3)}`, product_id: uuid(`pp${Math.floor(k / 1.3)}`) })) });
    if (fn === "pos_photo_cleanup_done") return send(res, 200, { removed: (json.p_ids ?? []).length });
    // ---------- Reward points ----------
    if (fn === "loyalty_issue_code") return send(res, 200, json.p_phone === "9000000000" ? { ok: false, code: "no_email", message: "No email on this number. Add your email on your next order, or ask at the shop." } : { ok: true, email: "ravi.kumar@gmail.com", name: "Ravi Kumar", otp: "123456" });
    if (fn === "loyalty_open") return send(res, 200, json.p_code === "123456" ? { ok: true, session: uuid("sess"), name: "Ravi Kumar", email: "ravi.kumar@gmail.com", promo_ok: false, card: pointsCard(380), history: pointsHistory } : { ok: false, code: "bad_code", message: "Wrong or expired code." });
    if (fn === "loyalty_use_web") {
      const pts = json.p_reward ? rewards.find((r) => r.id === json.p_reward)?.points ?? 0 : Math.floor((json.p_points ?? 0) / 100) * 100;
      const value = json.p_reward ? rewards.find((r) => r.id === json.p_reward)?.value_paise ?? 0 : (pts / 100) * 2500;
      const code = "PT" + Math.random().toString(36).slice(2, 12).toUpperCase().padEnd(10, "X");
      coupons.push({ id: uuid(code), code, description: `${pts} reward points`, kind: "flat", value, min_order_paise: value * 5, max_discount_paise: null, usage_limit: 1, used_count: 0, per_phone_limit: 1, show_in_checkout: false, is_active: true, starts_at: null, ends_at: null });
      return send(res, 200, { ok: true, points: pts, value_paise: value, reward: json.p_reward ? rewards.find((r) => r.id === json.p_reward)?.name : null, coupon: code, balance: 380 - pts });
    }
    if (fn === "loyalty_join" || fn === "loyalty_unsubscribe") return send(res, 200, true);
    if (fn === "loyalty_for_notify") return send(res, 200, { ok: false, code: "nothing" });
    if (fn === "pos_loyalty_info") return send(res, 200, { ok: true, member: true, name: "Ravi Kumar", email: json.p_phone === "9000000000" ? null : "ra•••@gmail.com", card: pointsCard(json.p_phone === "9000000000" ? 60 : 380) });
    if (fn === "pos_loyalty_use") {
      if (role !== "owner" && json.p_code !== "123456") return send(res, 200, { ok: false, code: "bad_code", message: "Wrong or expired code." });
      const r = json.p_reward ? rewards.find((x) => x.id === json.p_reward) : null;
      const pts = r ? r.points : Math.floor((json.p_points ?? 0) / 100) * 100;
      return send(res, 200, { ok: true, points: pts, value_paise: r ? r.value_paise : (pts / 100) * 2500, reward: r?.name ?? null, balance: 380 - pts });
    }
    if (fn === "pos_loyalty_unuse") return send(res, 200, { ok: true, removed: 1 });
    if (fn === "pos_loyalty_member") return send(res, 200, { ok: true });
    if (fn === "loyalty_members_list") return send(res, 200, {
      total: 3,
      rows: [
        { id: uuid("m1"), phone: "9876543210", name: "Ravi Kumar", email: "ravi.kumar@gmail.com", promo_ok: true, last_activity_at: iso(48), points: 380 },
        { id: uuid("m2"), phone: "9123456780", name: "Sunita Bhoyar", email: null, promo_ok: false, last_activity_at: iso(200), points: 126 },
        { id: uuid("m3"), phone: "9822012345", name: "Amit Wankhede", email: "amitw@yahoo.in", promo_ok: false, last_activity_at: iso(5), points: 42 },
      ],
      summary: { members: 3, with_email: 2, promo_ok: 1, points_out: 548, value_out_paise: 12500, earned_30d: 312, used_30d: 100 },
    });
    if (fn === "loyalty_member_detail") return send(res, 200, { other_phones: ["9765432109"], id: json.p_member, phone: "9876543210", name: "Ravi Kumar", email: "ravi.kumar@gmail.com", promo_ok: true, last_activity_at: iso(48), points: 380,
      history: pointsHistory.map((h, i) => ({ ...h, id: i + 1, lapsed: false, order_id: null, bill_id: null })) });
    if (fn === "loyalty_adjust") return send(res, 200, { ok: true, points: 390 });
    if (fn === "loyalty_duplicates") return send(res, 200, [{ email: "ravi.kumar@gmail.com", members: [
      { id: uuid("m1"), phone: "9876543210", name: "Ravi Kumar", points: 380, last_activity_at: iso(48) },
      { id: uuid("m4"), phone: "9765432109", name: "Ravi K", points: 96, last_activity_at: iso(400) }] }]);
    if (fn === "loyalty_merge") return send(res, 200, { ok: true, points: 476, moved: 96 });
    if (fn === "coupon_customers") {
      const all = [
        { phone: "9876543210", name: "Ravi Kumar", email: "ravi.kumar@gmail.com", uses: 3, discount_paise: 15000, points_used_paise: 2500, points: 380, member_id: uuid("m1"), last_at: iso(30), codes: [{ code: "DIWALI10", n: 2, paise: 10000 }, { code: "FIRST50", n: 1, paise: 5000 }] },
        { phone: "9123456780", name: "Sunita Bhoyar", email: null, uses: 1, discount_paise: 5000, points_used_paise: 0, points: 126, member_id: uuid("m2"), last_at: iso(90), codes: [{ code: "DIWALI10", n: 1, paise: 5000 }] },
        { phone: "9822012345", name: "Amit Wankhede", email: "amitw@yahoo.in", uses: 0, discount_paise: 0, points_used_paise: 0, points: 42, member_id: uuid("m3"), last_at: null, codes: [] },
      ];
      const rows = all.filter((r) => (!json.p_code || r.codes.some((c) => c.code === json.p_code)) && (!json.p_query || JSON.stringify(r).toLowerCase().includes(String(json.p_query).toLowerCase())));
      return send(res, 200, { total: rows.length, summary: { customers: rows.filter((r) => r.uses).length, uses: rows.reduce((n, r) => n + r.uses, 0), discount_paise: rows.reduce((n, r) => n + r.discount_paise, 0), points_paise: 2500 }, rows });
    }
    if (fn === "loyalty_promo_list") return send(res, 200, [{ name: "Ravi Kumar", email: "ravi.kumar@gmail.com", phone: "9876543210", since: iso(48) }]);
    if (fn === "pos_match_candidates") {
      const codes = new Set(posItems.map((i) => i.c).filter(Boolean));
      const web = [
        ["Tata Salt", "1 kg", 2800], ["Tata Salt", "500 g", 1500], ["Amul Butter", "100 g", 6000], ["Fortune Sunflower Oil", "1 L", 16500],
        ["Maggi 2-Minute Noodles", "70 g", 1400], ["Parle-G Biscuits", "250 g", 2500], ["Surf Excel Easy Wash", "1 kg", 14000], ["Good Day Cashew Cookies", "200 g", 4000],
      ].map(([n, l, m], k) => ({ v: uuid(`web${k}`), n, l, b: k === 2 ? "8901262150125" : null, m, p: m, on: k !== 7 }));
      return send(res, 200, { known: (json.p_codes ?? []).filter((c) => codes.has(c)), items: web });
    }
    if (fn === "pos_link_items") return send(res, 200, { linked: (json.p_links ?? []).length, already: 0, refused: 0, errors: [] });
    if (fn === "pos_unlink_item") return send(res, 200, { ok: true, already: false });
    if (fn === "pos_import_items") return send(res, 200, { added: (json.p_rows ?? []).length, updated: 0, unchanged: 0, skipped: 0, errors: [] });
    if (fn === "quote_cart") return send(res, 200, quote(json.p_items ?? [], json.p_pincode, json.p_coupon));
    if (fn === "place_order") return send(res, 200, { ok: true, order_no: 1013, public_token: orders[0].public_token, duplicate: false, total_paise: quote(json.p_items ?? [], null).total_paise });
    if (fn === "search_products") {
      const q = String(json.p_q ?? "").toLowerCase();
      return send(res, 200, products.filter((p) => `${p.name} ${p.search_keywords ?? ""}`.toLowerCase().includes(q)).map((p) => p.id));
    }
    if (fn === "get_order_by_token") {
      const o = orders.find((x) => x.public_token === json.p_token) ?? orders[2];
      return send(res, 200, { ...o, customer_first_name: o.customer_name.split(" ")[0], items: o.order_items });
    }
    if (fn === "is_owner") return send(res, 200, roleFrom(req) === "owner");
    if (fn === "store_is_open") return send(res, 200, true);
    if (fn === "set_order_location") return send(res, 200, true);
    return send(res, 200, { ok: true });
  }

  // Tables
  if (path.startsWith("/rest/v1/")) {
    const table = path.split("/").pop();
    const role = roleFrom(req);
    const wantsObject = (req.headers.accept || "").includes("vnd.pgrst.object");
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 201, wantsObject ? {} : []);
    const sel = url.searchParams.get("select") || "";
    let rows;
    switch (table) {
      case "store_settings": rows = [settings]; break;
      case "categories": rows = cats; break;
      case "products": rows = products.map(({ color, ...p }) => (sel.includes("product_variants") ? p : { id: p.id, category_id: p.category_id, updated_at: iso(1) })); break;
      case "product_variants": rows = variants.map(({ product, ...v }) => v); break;
      case "delivery_pincodes": rows = [{ pincode: "442001", area_name: "Wardha city", city: "Wardha", state: "Maharashtra", is_active: true, fee_override_paise: null }, { pincode: "442401", area_name: "Durgapur", city: null, state: null, is_active: false, fee_override_paise: 5000 }]; break;
      case "admin_users": rows = role ? [{ user_id: role === "owner" ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222", role, display_name: role === "owner" ? "Sangita" : "Counter", is_active: true }] : []; break;
      case "orders": rows = role ? orders : []; break;
      case "order_status_history": rows = [
        { id: 1, from_status: null, to_status: "new", note: "Order placed", created_at: iso(14) },
        { id: 2, from_status: "new", to_status: "confirmed", note: null, created_at: iso(11) },
        { id: 3, from_status: "confirmed", to_status: "confirmed", note: "Item unavailable: Masala Banana Chips (150 g) x1", created_at: iso(9) },
      ]; break;
      case "banners": rows = []; break;
      case "pos_bills": rows = role ? posBills : []; break;
      case "loyalty_rewards": rows = rewards; break;
      case "product_redirects": rows = []; break;
      case "coupons": rows = (role === "owner" ? coupons : coupons.filter((c) => c.is_active && c.show_in_checkout)).map((c) => ({ loyalty: false, ...c })); break;
      default: rows = [];
    }
    rows = filterRows(rows, [...url.searchParams.entries()].filter(([k]) => !(table === "products" && k === "is_active")));
    // Store search: or=(name.ilike.%term%,...)
    const orq = url.searchParams.get("or");
    if (table === "products" && orq) {
      const m = /ilike\.%([^%]*)%/.exec(orq);
      if (m) rows = rows.filter((r) => `${r.name} ${r.name_local ?? ""} ${r.search_keywords ?? ""}`.toLowerCase().includes(m[1].toLowerCase()));
    }
    const range = `0-${Math.max(0, rows.length - 1)}/${rows.length}`;
    if (req.method === "HEAD") return send(res, 200, undefined, { "content-range": range });
    if (wantsObject) return rows[0] ? send(res, 200, rows[0], { "content-range": range }) : send(res, 406, { code: "PGRST116", message: "no rows" });
    return send(res, 200, rows, { "content-range": range });
  }

  send(res, 404, { message: "not mocked" });
});

server.listen(PORT, () => console.log(`mock supabase on :${PORT}`));
