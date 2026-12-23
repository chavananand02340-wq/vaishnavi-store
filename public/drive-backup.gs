/**
 * Vaishnavi Store — daily Google Drive backup (Google Apps Script, free).
 *
 * What it does, every morning:
 *   1. Saves each finished day's counter bills and website orders (with items) into a
 *      Google Sheet per month:  Drive → "Vaishnavi Backups" → "Bills" → "Bills 2026-12".
 *   2. On the 1st of a month saves last month's GST report:  "Vaishnavi Backups" → "GST" → "GST 2026-11".
 *   3. Tells the shop's database which days are safely in Drive; the database then deletes
 *      bills older than 3 months (only days that are in Drive). Quarter totals are kept.
 * If something fails it emails this Gmail.
 *
 * Setup (once, in the Gmail that should keep the backups):
 *   script.google.com → New project → delete everything → paste this file → fill the 3 values
 *   below → Save → choose "setup" at the top → Run → Allow. Done.
 *   (Owner panel → Shop settings → Backup & space shows the values to paste.)
 */

const SUPABASE_URL = "https://YOUR-PROJECT.supabase.co"; // Supabase → Project Settings → API → Project URL
const SUPABASE_ANON_KEY = "PASTE-ANON-KEY";               // the public "anon" key (same one the website uses)
const DRIVE_KEY = "PASTE-DRIVE-KEY";                       // Owner panel → Shop settings → Backup & space → key

const ROOT = "Vaishnavi Backups";
const TZ = "Asia/Kolkata";
const MAX_MS = 5 * 60 * 1000; // Apps Script stops at 6 minutes; leave room

/** Run once: makes the 6 am daily run, then takes the first backup. */
function setup() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("dailyBackup").timeBased().everyDays(1).atHour(6).inTimezone(TZ).create();
  dailyBackup();
}

/** The daily job (also safe to run by hand any time). */
function dailyBackup() {
  const started = Date.now();
  const done = [];
  try {
    if (DRIVE_KEY.indexOf("PASTE") === 0) throw new Error("Fill SUPABASE_URL, SUPABASE_ANON_KEY and DRIVE_KEY at the top first.");

    // 1. Days (oldest first). The first run may catch up many days; it continues next morning.
    let days = rpc("drive_pending_days", { p_secret: DRIVE_KEY, p_limit: 31 });
    for (const day of days) {
      if (Date.now() - started > MAX_MS) break;
      const data = rpc("drive_export_day", { p_secret: DRIVE_KEY, p_day: day });
      const file = saveDay(day, data);
      rpc("drive_saved", { p_secret: DRIVE_KEY, p_kind: "day", p_period: day, p_bills: data.bills.length, p_orders: data.orders.length, p_file: file });
      done.push(day + ": " + data.bills.length + " bills, " + data.orders.length + " orders");
    }

    // 2. GST of finished months.
    const months = rpc("drive_pending_months", { p_secret: DRIVE_KEY });
    for (const month of months) {
      if (Date.now() - started > MAX_MS) break;
      const gst = rpc("drive_gst_month", { p_secret: DRIVE_KEY, p_month: month });
      const file = saveGst(month, gst);
      rpc("drive_saved", { p_secret: DRIVE_KEY, p_kind: "gst", p_period: month, p_bills: (gst.registers.bills || []).length, p_orders: (gst.registers.orders || []).length, p_file: file });
      done.push("GST " + month.slice(0, 7));
    }

    // 3. Clean-up of old bills (does nothing until the owner switches it on).
    const clean = rpc("drive_cleanup", { p_secret: DRIVE_KEY });
    if (clean && (clean.bills || clean.orders)) done.push("Cleaned " + clean.bills + " old bills, " + clean.orders + " old orders");

    console.log(done.length ? done.join("\n") : "Nothing new.");
  } catch (e) {
    const me = Session.getEffectiveUser().getEmail();
    if (me) MailApp.sendEmail(me, "⚠️ Vaishnavi Store backup failed", "The daily Drive backup stopped:\n\n" + e + "\n\nSaved before the error:\n" + (done.join("\n") || "nothing") + "\n\nIt will try again tomorrow at 6 am. If this repeats, check the key in Owner panel → Shop settings → Backup & space.");
    throw e;
  }
}

// ---------------------------------------------------------------------------------------

function rpc(fn, body) {
  const res = UrlFetchApp.fetch(SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/" + fn, {
    method: "post",
    contentType: "application/json",
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code >= 300) throw new Error(fn + " failed (" + code + "): " + text.slice(0, 300));
  return text ? JSON.parse(text) : null;
}

const rs = (paise) => (paise == null ? "" : Math.round(Number(paise)) / 100);
const when = (iso) => (iso ? Utilities.formatDate(new Date(iso), TZ, "dd-MM-yyyy HH:mm") : "");

function folder(path) {
  let f = DriveApp.getRootFolder();
  for (const name of path) {
    const it = f.getFoldersByName(name);
    f = it.hasNext() ? it.next() : f.createFolder(name);
  }
  return f;
}

/** Finds or makes a Google Sheet by name inside a folder. */
function sheetFile(path, name) {
  const dir = folder(path);
  const it = dir.getFilesByName(name);
  if (it.hasNext()) return SpreadsheetApp.open(it.next());
  const ss = SpreadsheetApp.create(name);
  DriveApp.getFileById(ss.getId()).moveTo(dir);
  return ss;
}

/** A tab with a bold, frozen header row. */
function tab(ss, title, header) {
  let sh = ss.getSheetByName(title);
  if (!sh) {
    sh = ss.insertSheet(title);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight("bold");
    sh.setFrozenRows(1);
    sh.getRange("A:A").setNumberFormat("@"); // keep "2026-12-23" as text (not turned into a date)
  }
  const first = ss.getSheetByName("Sheet1");
  if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  return sh;
}

/** Removes rows of this day (if the day is saved again), then adds the new rows. */
function replaceDay(sh, day, rows) {
  const last = sh.getLastRow();
  if (last > 1) {
    const col = sh.getRange(2, 1, last - 1, 1).getDisplayValues().map((r) => r[0]);
    for (let i = col.length - 1; i >= 0; i--) if (col[i] === day) sh.deleteRow(i + 2);
  }
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
}

function saveDay(day, data) {
  const ss = sheetFile([ROOT, "Bills"], "Bills " + day.slice(0, 7));
  const bills = tab(ss, "Counter bills", ["Day", "Bill no", "Time", "Customer", "Mobile", "Payment", "Status", "Item", "Size", "HSN", "GST %", "MRP", "Price", "Qty", "Line total", "Taxable", "GST", "Bill discount", "Round off", "Bill total"]);
  const orders = tab(ss, "Website orders", ["Day", "Order no", "Time", "Customer", "Mobile", "Email", "Address", "Payment", "Paid", "Status", "Coupon", "Item", "Size", "HSN", "GST %", "Price", "Qty", "Line total", "Not available", "Delivery fee", "Discount", "Order total"]);

  const b = [];
  for (const x of data.bills) {
    const items = x.items.length ? x.items : [{}];
    items.forEach((i, n) =>
      b.push([day, x.no, when(x.at), x.customer || "", x.phone || "", x.payment, x.status, i.name || "", i.size || "", i.hsn || "", i.gst == null ? "" : i.gst,
        rs(i.mrp_paise), rs(i.price_paise), i.qty || "", rs(i.total_paise), rs(i.taxable_paise), rs(i.tax_paise),
        n === 0 ? rs(x.discount_paise) : "", n === 0 ? rs(x.round_off_paise) : "", n === 0 ? rs(x.total_paise) : ""]));
  }
  const o = [];
  for (const x of data.orders) {
    const items = x.items.length ? x.items : [{}];
    items.forEach((i, n) =>
      o.push([day, x.no, when(x.at), x.customer || "", x.phone || "", x.email || "", x.address || "", x.payment, x.paid || "", x.status, x.coupon || "",
        i.name || "", i.size || "", i.hsn || "", i.gst == null ? "" : i.gst, rs(i.price_paise), i.qty || "", rs(i.total_paise), i.unavailable ? "yes" : "",
        n === 0 ? rs(x.delivery_paise) : "", n === 0 ? rs(x.discount_paise) : "", n === 0 ? rs(x.total_paise) : ""]));
  }
  replaceDay(bills, day, b);
  replaceDay(orders, day, o);
  SpreadsheetApp.flush();
  return ss.getUrl();
}

function saveGst(month, gst) {
  const name = "GST " + month.slice(0, 7);
  const dir = folder([ROOT, "GST"]);
  const old = dir.getFilesByName(name);
  while (old.hasNext()) old.next().setTrashed(true); // saved again → fresh copy
  const ss = sheetFile([ROOT, "GST"], name);
  const s = gst.summary;

  const sum = tab(ss, "Summary", ["", "Value"]);
  const c = s.counter || {}, on = s.online || {}, p = s.purchases || {};
  sum.getRange(2, 1, 17, 2).setValues([
    ["Month", "'" + month.slice(0, 7)],
    ["Counter bills", c.bills || 0], ["Counter cancelled", c.cancelled || 0], ["Counter sales ₹", rs(c.total_paise)],
    ["  Cash ₹", rs(c.cash_paise)], ["  UPI ₹", rs(c.upi_paise)], ["  Card ₹", rs(c.card_paise)], ["  Udhaar ₹", rs(c.credit_paise)],
    ["Counter discount ₹", rs(c.discount_paise)],
    ["Website orders delivered", on.orders || 0], ["Website total ₹", rs(on.total_paise)], ["Website delivery fees ₹", rs(on.delivery_paise)], ["Website discount ₹", rs(on.discount_paise)],
    ["Purchases", p.docs || 0], ["Purchase taxable ₹", rs(p.taxable_paise)], ["Purchase GST ₹", rs(p.tax_paise)], ["  of which IGST ₹", rs(p.igst_paise)],
  ]);

  const put = (title, header, rows) => {
    const sh = tab(ss, title, header);
    if (rows.length) sh.getRange(2, 1, rows.length, header.length).setValues(rows);
  };
  put("Counter by GST rate", ["GST %", "Taxable ₹", "GST ₹"], (s.sales_by_rate || []).map((r) => [r.rate, rs(r.taxable_paise), rs(r.tax_paise)]));
  put("Counter HSN", ["HSN", "GST %", "Qty", "Taxable ₹", "GST ₹"], (s.hsn || []).map((r) => [r.hsn, r.rate, r.qty, rs(r.taxable_paise), rs(r.tax_paise)]));
  put("Website by GST rate", ["GST %", "Taxable ₹", "GST ₹", "Lines with estimated rate"], (s.online_by_rate || []).map((r) => [r.rate, rs(r.taxable_paise), rs(r.tax_paise), r.estimated_lines]));
  put("Website HSN", ["HSN", "GST %", "Qty", "Taxable ₹", "GST ₹"], (s.online_hsn || []).map((r) => [r.hsn, r.rate, r.qty, rs(r.taxable_paise), rs(r.tax_paise)]));
  put("Purchases by GST rate", ["GST %", "Taxable ₹", "GST ₹", "IGST ₹"], (s.purchases_by_rate || []).map((r) => [r.rate, rs(r.taxable_paise), rs(r.tax_paise), rs(r.igst_paise)]));

  const g = gst.registers;
  put("Bills register", ["Bill no", "Time", "Customer", "Mobile", "Payment", "Status", "Taxable ₹", "GST ₹", "Discount ₹", "Round off ₹", "Total ₹"],
    (g.bills || []).map((x) => [x.no, when(x.at), x.customer || "", x.phone || "", x.payment, x.status, rs(x.taxable_paise), rs(x.tax_paise), rs(x.discount_paise), rs(x.round_off_paise), rs(x.total_paise)]));
  put("Orders register", ["Order no", "Delivered", "Customer", "Mobile", "Payment", "Discount ₹", "Delivery ₹", "Total ₹"],
    (g.orders || []).map((x) => [x.no, when(x.at), x.customer || "", x.phone || "", x.payment, rs(x.discount_paise), rs(x.delivery_paise), rs(x.total_paise)]));
  put("Purchases register", ["No", "Date", "Supplier", "GSTIN", "Supplier bill", "Bill date", "IGST", "Status", "Taxable ₹", "GST ₹", "Total ₹"],
    (g.purchases || []).map((x) => [x.no, x.at || "", x.supplier || "", x.gstin || "", x.bill_no || "", x.bill_date || "", x.igst ? "yes" : "", x.status, rs(x.taxable_paise), rs(x.tax_paise), rs(x.total_paise)]));
  SpreadsheetApp.flush();
  return ss.getUrl();
}
