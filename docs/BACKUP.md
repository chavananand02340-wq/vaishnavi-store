# Backups and keeping the database small

Supabase's free plan gives 500 MB. A counter bill with 5 items takes about 2 KB, so 300 bills a
day is roughly 220 MB a year. To stay free for ever:

1. **Every morning (6 am)** a Google Apps Script in the shop's Gmail saves yesterday's counter bills
   and website orders (every item) to Google Drive → `Vaishnavi Backups/Bills/Bills YYYY-MM`
   (one Google Sheet per month, tabs "Counter bills" and "Website orders"; File → Download → Excel).
2. **On the 1st** it saves last month's GST report → `Vaishnavi Backups/GST/GST YYYY-MM`
   (summary, by GST rate, HSN, bill/order/purchase registers).
3. It tells the database which days are safely in Drive. When **"Keep only the last 3 months"** is
   on (Shop settings → Backup & space), older bills and finished website orders are deleted — **only
   days Drive has saved**. Their totals go into `sales_quarters`, kept for ever
   (Reports → Sales by quarter).

Never deleted: bills with udhaar entries (the khata needs them), website orders that used a coupon
(per-customer coupon limits count them), open orders, purchases, customers, stock, points history.
Items keep `last_sold_at`, so "not sold for a year" still works without old bills.

GST law asks to keep records for about 6 years; the Drive sheets are those records. Check with your CA.

## Set up (once)

Owner panel → Shop settings → **Backup & space** → "Set up the Drive backup":

1. In the Gmail that should keep the backups open **script.google.com → New project**.
2. Tap **Copy the script** (it has this shop's URL and keys), delete everything in the editor, paste.
3. **Save**, pick **setup** at the top, **Run**, **Allow**. A "Vaishnavi Backups" folder appears.
4. When the card shows "saved up to …", switch on **Keep only the last 3 months of bills**.

The first run saves up to 31 days; older days follow on the next mornings. If a run fails, the
script emails that Gmail and tries again the next morning. To see it work any time: open the
script and Run **dailyBackup**.

The key in the script can only read bills and mark days saved. If it leaks: Backup & space →
**New key**, then copy the script again and paste it over the old one.

## Database functions (part 40)

| Function | Who | What |
| --- | --- | --- |
| `drive_pending_days(key, limit)` | script | days not yet in Drive (by the day a row was saved) |
| `drive_export_day(key, day)` | script | that day's bills and orders with items |
| `drive_pending_months(key)` / `drive_gst_month(key, month)` | script | GST of finished months |
| `drive_saved(key, kind, period, …)` | script | marks a day / month saved |
| `drive_cleanup(key)` | script | deletes old saved days if clean-up is on |
| `backup_status()`, `drive_key()`, `drive_new_key()`, `sales_by_quarter()` | owner | panel |

## Database backup (separate)

`.github/workflows/backup.yml` makes an encrypted copy of the whole database every night (kept 30
days on GitHub). It needs two repository secrets: `SUPABASE_DB_URL` (Supabase → Connect →
Session pooler, with password) and `BACKUP_PASSPHRASE`. Without them it skips.
