# Counter billing (POS): Phase 1

Store counter ki billing ab website ke saath hi chalti hai. Item, stock aur bills ek hi database (Supabase) me rehte hain. Counter pe sale ho ya website pe order, dono same stock kam karte hain.

**Phase 1 me kya hai:** item master import (Trade Soft se), barcode billing screen, GST bill print, offline billing, aaj ke bills, bill cancel (owner), stock report aur stock count.
**Abhi nahi hai (Phase 2/3):** purchase entry, challan, GST/HSN reports (GSTR-1), udhaar/ledger accounting.

## Ek baar ka setup

1. **Database:** Supabase → SQL Editor me in files ko order me run karo:
   `supabase/setup/27_pos_items.sql`, phir `supabase/setup/28_pos_bills.sql`, phir `supabase/setup/15_permissions.sql` (dobara).
   Teeno do baar chalane pe bhi safe hain. Jab tak ye run nahi hote, website pe koi asar nahi padta, sirf billing screen kaam nahi karegi.
2. **Shop settings:** Admin → Shop settings me **GSTIN**, legal name, address aur phone bharo. GSTIN ho toh bill "TAX INVOICE" ke saath GST table print karta hai, nahi toh simple "BILL".
3. **Items import:** Trade Soft → Stock / Item list report → Excel export.
   File ko **.xlsx ya .csv** me save karo (purani .xls ho toh Excel me kholke Save As .xlsx).
   Admin → **Items & stock** → *Import from Excel* → file chuno → columns check karo → Import.
   - Item code se match hota hai, isliye same file baar-baar import karna safe hai (kuch double nahi hota, sirf badla hua save hota hai).
   - Naye items default me **website pe nahi dikhte** (sirf counter). Photo lagake Products me unhe on karo, aur unki category Categories me on karo.
   - Barcode column ko Excel me **Text** format rakho. 8.9E+12 jaisa dikhe toh woh barcode khali chhod diya jata hai.
4. **Counter computer:** Chrome me `https://vaishnavistores.shop/pos` kholo aur staff/owner login karo.
   Pehli baar items load hote hain (~28,000, ek-do minute), uske baad list computer pe save rehti hai.
   - Thermal printer ko default printer banao. Print box ke bina seedha print ke liye Chrome ko `--kiosk-printing` ke saath shortcut se kholo.
   - Billing screen pe *Printer* me paper size (80 mm / 58 mm) chuno.
   - Barcode scanner kuch setup nahi maangta (keyboard ki tarah type karke Enter dabata hai).

## Billing screen ke keys

| Key | Kaam |
|---|---|
| Scan / type + Enter | Item add (same item dobara scan = qty +1) |
| `3*parle` | 3 pcs add |
| ↑ ↓ Enter | Search list se item chuno |
| `+` / `−` (khali search box me) | Last item ki qty badhao / ghatao |
| F2 | Search box pe jao |
| F3 | Aaj ke bills (reprint, cancel) |
| F6 / F7 / F8 | Cash / UPI / Card |
| F9 | Save (print nahi) |
| F10 | Save & Print |

Rate box me rate badal sakte ho (bill me "List ₹x" dikhta hai taaki owner ko pata chale). "Loose item" se system me na ho aisa item bhi bech sakte ho.

## Internet band ho jaye toh

Billing chalti rehti hai. Bill computer pe save hota hai, "OFF-xxxx" number ke saath print hota hai, aur internet aate hi apne aap server pe chala jata hai (asli bill number C-xxx milta hai). Ek hi bill kabhi do baar save nahi hota.
**Browser data clear mat karna** jab tak "bills waiting to send" dikh raha ho.

## Stock ke rules

- Counter sale kabhi stock ki wajah se nahi rukti (maal customer ke haath me hai). System me kam stock tha toh stock 0 pe ruk jata hai aur warning aati hai. Phir Items & stock me sahi count bhar do.
- Website pe stock se zyada order nahi ho sakta.
- Bill cancel (sirf owner) karne pe stock wapas jud jata hai.

## Storage (free plan)

28,000 items ≈ 20 MB. Har bill ≈ 3–4 KB, yaani ~300 bills/din ≈ saal me ~400 MB. Supabase free plan 500 MB ka hai, isliye ~1 saal baad purane bills archive karne honge (Phase 2 me tool banayenge).

## Technical notes

- Tables: `pos_bills`, `pos_bill_items`. Naye columns `product_variants` pe: `barcode`, `hsn_code`, `gst_rate`, `purchase_price_paise`. `sku` = Trade Soft item code.
- Functions: `pos_catalog` (paged sync), `pos_create_bill` (idempotent, rows lock karta hai, GST-inclusive maths, rupee round-off), `pos_cancel_bill`, `pos_day_summary`, `pos_import_items`, `pos_stock_report`, `pos_set_stock`.
- Bill ki maths `src/lib/pos.ts` (`billBreakup`) me bhi same hai, taaki offline print server ke bill se match kare. Dono taraf tests hain: `src/lib/pos.test.ts`, `supabase/tests/pos_test.sql`.
- Item list browser ke IndexedDB me cache hoti hai (`src/lib/idb.ts`). Har minute sirf badle hue items aate hain, aur har 12 ghante me poori list.
