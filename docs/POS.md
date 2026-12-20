# Counter billing (POS): Phase 1

Store counter ki billing ab website ke saath hi chalti hai. Item, stock aur bills ek hi database (Supabase) me rehte hain. Counter pe sale ho ya website pe order, dono same stock kam karte hain.

**Phase 1 me kya hai:** item master import (Trade Soft se), barcode billing screen, GST bill print, offline billing, aaj ke bills, bill cancel (owner), stock report aur stock count.
**Phase 2 (ab hai):** purchase entry, challan in/out, GST + HSN report, item-wise profit, Excel download.
**Udhaar khata (ab hai):** udhaar bill, paisa jama, khata, WhatsApp reminder.
**Abhi nahi hai:** purane bills ka archive.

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

## Purchase & challan (Admin → Purchase & challan, sirf owner)

- **Purchase:** supplier ka bill. Supplier ka naam zaroori hai, GSTIN aur bill no. optional. Items scan/search karo, qty aur **rate bina GST** daalo (jaise supplier bill pe hota hai), GST % chuno. Stock badhta hai aur purchase rate save hota hai (profit isi se nikalta hai). MRP ya sale rate badla ho toh "New MRP / New sale rate" bhar do, item pe update ho jayega.
- **Challan in:** maal aaya par bill baad me aayega. Stock badhta hai, rate optional.
- **Challan out:** maal wapas gaya, kharab hua ya dusri jagah bheja. Stock ghat-ta hai. System ke stock se zyada quantity ho toh entry save nahi hoti (ek item kai lines me ho toh jod ke check hota hai). Pehle Items & stock me sahi stock bharo.
- Koi bhi line galat ho toh poori entry save nahi hoti: na stock badalta hai, na supplier banta hai, na adhoora document. Ek entry do baar save nahi hoti.
- Supplier ka GSTIN dusre state ka ho (pehle 2 number shop ke GSTIN se alag) toh GST **IGST** me jata hai, warna CGST + SGST.
- Galat entry ho toh entry kholke **Cancel** karo, stock ulta ho jata hai.

## Reports (Admin → Reports & GST, sirf owner)

Today / This month / Last month / This FY ya apni dates chuno.
- Counter sales, Cash / UPI / Card, website orders, purchases.
- **GST this period:** counter ka GST + website ka GST (andaaza) − purchase pe diya GST = lagbhag kitna bharna hai.
- GST rate-wise table (CGST/SGST), **HSN summary** (GSTR-1 ke liye), purchases rate-wise.
- **Item-wise profit:** bikri (bina GST) − purchase rate. Jin items ka purchase rate nahi hai, unka profit "no rate" dikhta hai.
- **Excel** button: saari sheets ek file me, CA ko bhejne ke liye.

- Counter ka GST har bill line pe bill ke waqt save hota hai (exact).
- Website orders: sirf **delivered** orders, delivery date se. Har order line pe order ke waqt ka GST % aur HSN save hota hai. Coupon discount lines me baant ke GST nikalta hai. **Delivery charge** alag dikhta hai (uska GST treatment CA se poochho). Is update se pehle ke orders me item ka us din ka GST % bhara gaya hai, report me "older order lines" likha aata hai.
- Excel me registers bhi hain: har counter bill, har delivered website order, har purchase (supplier, GSTIN, bill no., CGST/SGST/IGST).
- File karne se pehle CA se check karwao.

## Udhaar khata (Billing → ₹ Udhaar, owner aur staff dono)

- **Udhaar bill:** billing screen pe payment me **Udhaar (F4)** chuno. Customer ka mobile aur naam zaroori hai. Kuch paise abhi diye ho toh "Paid now" bharo (cash/UPI/card), baaki khate me chala jata hai. Mobile daalte hi purana udhaar baaki dikhta hai, aur limit se upar jaane pe poochta hai.
- **Paisa jama:** Udhaar khata kholo → customer chuno → amount + cash/UPI/card → Save payment. Uske baad "Send receipt on WhatsApp" se customer ko message bhej sakte ho.
- **WhatsApp reminder:** jinka baaki hai unke khate me hara button hai, ready message ke saath WhatsApp khulta hai.
- **Owner:** purane register ka **opening balance** daalo, **correction** (wajah ke saath), customer ki **udhaar limit**, aur galat payment entry cancel.
- Kuch bhi delete nahi hota. Galat entry cancel hoti hai aur history me dikhti rehti hai. Udhaar bill cancel karne pe (Bills → Cancel bill) woh khate se bhi hat jata hai.
- Bills (F3) me ab "Cash in drawer" me udhaar ka cash jama bhi juda hota hai, aur "Udhaar given / received" alag dikhte hain.

## Storage (free plan)

28,000 items ≈ 20 MB. Har bill ≈ 3–4 KB, yaani ~300 bills/din ≈ saal me ~400 MB. Supabase free plan 500 MB ka hai, isliye ~1 saal baad purane bills archive karne honge (Phase 2 me tool banayenge).

## Technical notes

- Tables: `pos_bills`, `pos_bill_items`. Naye columns `product_variants` pe: `barcode`, `hsn_code`, `gst_rate`, `purchase_price_paise`. `sku` = Trade Soft item code.
- Functions: `pos_catalog` (paged sync), `pos_create_bill` (idempotent, rows lock karta hai, GST-inclusive maths, rupee round-off), `pos_cancel_bill`, `pos_day_summary`, `pos_import_items`, `pos_stock_report`, `pos_set_stock`.
- Bill ki maths `src/lib/pos.ts` (`billBreakup`) me bhi same hai, taaki offline print server ke bill se match kare. Dono taraf tests hain: `src/lib/pos.test.ts`, `supabase/tests/pos_test.sql`.
- Item list browser ke IndexedDB me cache hoti hai (`src/lib/idb.ts`). Har minute sirf badle hue items aate hain, aur har 12 ghante me poori list.

## Put-away items, photo clean-up, new items (parts 35–36)

- **Put away (archive):** an item with no stock and no counter sale, website order or purchase for 365 days is put away once a day (when the owner opens the admin). It disappears from billing search, Items & stock ("Put away" filter shows it) and the website; a product whose every size is put away leaves the website. Nothing is deleted: bills and GST registers still point at it. **Restore** brings it back; new stock (purchase, challan in, Trade Soft import with stock) brings it back by itself. Never less than 90 days.
- **Photo clean-up:** Items & stock → Clean up lists photos of products that sold nothing for a year, with the space they use. Deleting removes the files from Supabase Storage first, then the rows. Cannot be undone.
- **New item:** billing screen (button, F1, "Add as new item" in search, or scanning an unknown barcode) and Items & stock. Staff can add (counter-only); the owner can also set purchase rate and show it on the website. Same request twice adds once (`added_key`). A code or barcode already in use is refused with the item's name.
- **Barcode on the website product form:** each size has a barcode box (scanner, or camera on Android Chrome). One barcode belongs to one item.
- **Search with no results** on the website shows "may be in our shop" with Call and WhatsApp buttons (numbers from Shop settings).
