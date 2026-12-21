-- Database tests for counter billing (POS) and item import. Run on a throwaway
-- database after supabase_stubs.sql + supabase/setup/*.sql (CI does this).

create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'TEST FAILED: %', what; end if;
  raise notice 'ok - %', what;
end $$;

create or replace function pg_temp.fails(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;

-- fixtures ---------------------------------------------------------------
insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.admin_users (user_id, role, display_name) values
  ('11111111-1111-1111-1111-111111111111', 'owner', 'Owner'),
  ('22222222-2222-2222-2222-222222222222', 'staff', 'Counter');
update public.store_settings set open_time = '00:00', close_time = '23:59:59';

-- import (owner) -----------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.fails($$select public.pos_import_items('[{"code":"X1","name":"Hack","price":100}]')$$),
  'staff cannot import items');

set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(
  (select (r ->> 'added')::int = 4 and (r ->> 'skipped')::int = 2
   from public.pos_import_items('[
     {"code":"1001","name":"Parle-G Biscuit 250g","barcode":"8901719101038","hsn":"1905","gst":18,"mrp":2500,"price":2400,"purchase":2100,"stock":40,"group":"Biscuits"},
     {"code":"1002","name":"Tata Salt 1kg","barcode":"8904043901015","hsn":"2501","gst":0,"mrp":2800,"price":0,"purchase":2400,"stock":3,"group":"Grocery"},
     {"code":"1003","name":"Surf Excel 1kg","barcode":"8901030704215","hsn":"3402","gst":18,"mrp":14000,"price":13500,"stock":1,"group":"biscuits"},
     {"code":"1004","name":"Amul Butter 100g","barcode":"8901262010016","hsn":"0405","gst":12,"mrp":6000,"price":6000,"stock":10,"group":""},
     {"code":"1005","name":"x","price":100},
     {"code":"1006","name":"No Price Item","price":0,"mrp":0}
   ]', false, true) r),
  'owner import: 4 added, 2 skipped with reasons');
select pg_temp.check((select price_paise from public.product_variants where sku = '1002') = 2800,
  'missing sale rate falls back to MRP');
select pg_temp.check((select count(*) from public.categories where lower(name) = 'biscuits') = 1,
  'group names matched case-insensitively (one Biscuits category)');
select pg_temp.check((select c.name from public.product_variants v join public.products p on p.id = v.product_id
  join public.categories c on c.id = p.category_id where v.sku = '1004') = 'General',
  'empty group goes to General');
select pg_temp.check((select bool_and(not p.is_active) from public.products p), 'imported items hidden on website by default');
select pg_temp.check((select bool_and(not is_active) from public.categories), 'categories made by a counter-only import stay hidden too');

select pg_temp.check(
  (select (r ->> 'added')::int = 0 and (r ->> 'updated')::int = 1 and (r ->> 'unchanged')::int = 1
   from public.pos_import_items('[
     {"code":"1001","name":"Parle-G Biscuit 250g","barcode":"8901719101038","hsn":"1905","gst":18,"mrp":2500,"price":2300,"purchase":2100,"stock":40,"group":"Biscuits"},
     {"code":"1004","name":"Amul Butter 100g","barcode":"8901262010016","hsn":"0405","gst":12,"mrp":6000,"price":6000,"stock":10}
   ]', false, true) r),
  're-import updates only changed rows');
select pg_temp.check((select price_paise from public.product_variants where sku = '1001') = 2300, 're-import changed the rate');
select pg_temp.check(
  (select (r ->> 'skipped')::int = 1 from public.pos_import_items('[{"code":"1007","name":"Bad GST","price":100,"gst":7}]') r),
  'invalid GST % rejected');

-- catalogue for the counter ---------------------------------------------------
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(jsonb_array_length(public.pos_catalog() -> 'rows') = 4, 'staff gets all items, even ones hidden online');
select pg_temp.check(jsonb_array_length(public.pos_catalog(null, null, 3) -> 'rows') = 3, 'catalogue comes in pages');
select pg_temp.check(
  (with first as (select public.pos_catalog(null, null, 3) -> 'rows' -> 2 as last)
   select jsonb_array_length(public.pos_catalog((last ->> 't')::timestamptz, (last ->> 'id')::uuid, 3) -> 'rows') = 1 from first),
  'next page continues after the last row');
select pg_temp.check(
  jsonb_array_length(public.pos_catalog(now() + interval '1 minute', null) -> 'rows') = 0,
  'nothing changed since the last sync → empty page');

-- billing ----------------------------------------------------------------
select pg_temp.check(
  (select (r ->> 'ok')::boolean
      and (r -> 'bill' ->> 'subtotal_paise')::int = 2300 * 2 + 6000
      and (r -> 'bill' ->> 'total_paise')::int = 10600
      and jsonb_array_length(r -> 'short') = 0
   from public.pos_create_bill('e0000000-0000-0000-0000-000000000001',
     jsonb_build_array(
       jsonb_build_object('variant_id', (select id from public.product_variants where sku = '1001'), 'qty', 2),
       jsonb_build_object('variant_id', (select id from public.product_variants where sku = '1004'), 'qty', 1)),
     'cash') r),
  'staff makes a cash bill at system prices');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1001') = 38, 'stock went down by 2');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1004') = 9, 'stock went down by 1');
select pg_temp.check(
  (select taxable_paise + tax_paise = total_paise and tax_paise > 0 from public.pos_bills where idempotency_key = 'e0000000-0000-0000-0000-000000000001'),
  'GST worked out inside the price (taxable + tax = total)');
select pg_temp.check(
  (select tax_paise = 4600 - round(4600 * 100.0 / 118)::int from public.pos_bill_items i join public.product_variants v on v.id = i.variant_id where v.sku = '1001'),
  '18% GST part of ₹46 line is right');

select pg_temp.check(
  (select (r ->> 'duplicate')::boolean and (r -> 'bill' ->> 'total_paise')::int = 10600
   from public.pos_create_bill('e0000000-0000-0000-0000-000000000001',
     jsonb_build_array(jsonb_build_object('variant_id', (select id from public.product_variants where sku = '1001'), 'qty', 2)), 'cash') r),
  'same bill sent again (offline retry) is not counted twice');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1001') = 38, 'retry did not take stock again');

select pg_temp.check(
  (select (r ->> 'ok')::boolean and jsonb_array_length(r -> 'short') = 1
      and (r -> 'bill' ->> 'discount_paise')::int = 1050
      and (r -> 'bill' ->> 'round_off_paise')::int = -48
      and (r -> 'bill' ->> 'total_paise')::int = 41400  -- 13500×3 + 999×2 − 1050 = 414.48 → ₹414
   from public.pos_create_bill('e0000000-0000-0000-0000-000000000002',
     jsonb_build_array(
       jsonb_build_object('variant_id', (select id from public.product_variants where sku = '1003'), 'qty', 3),
       jsonb_build_object('name', 'Loose dal', 'qty', 2, 'price_paise', 999, 'gst_rate', 5)),
     'upi', 1050, 'Ravi', '+91 98765 43210') r),
  'bill sells more than system stock (allowed, reported), loose item, discount');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1003') = 0, 'stock stops at 0, never negative');
select pg_temp.check(
  (select sum(i.discount_paise) = 1050 from public.pos_bill_items i join public.pos_bills b on b.id = i.bill_id
   where b.idempotency_key = 'e0000000-0000-0000-0000-000000000002'),
  'discount spread over lines adds up exactly');
select pg_temp.check((select phone = '9876543210' from public.pos_bills where idempotency_key = 'e0000000-0000-0000-0000-000000000002'),
  'phone cleaned to 10 digits');

select pg_temp.check(
  (select (r -> 'bill' ->> 'round_off_paise')::int = 1 and (r -> 'bill' ->> 'total_paise')::int = 1000
   from public.pos_create_bill('e0000000-0000-0000-0000-000000000003',
     '[{"name":"Pen","qty":1,"price_paise":999}]', 'card') r),
  'total rounded to the nearest rupee');

select pg_temp.check(
  public.pos_create_bill('e0000000-0000-0000-0000-000000000004', '[]', 'cash') ->> 'code' = 'empty', 'empty bill refused');
select pg_temp.check(public.pos_create_bill(gen_random_uuid(), null, 'cash') ->> 'code' = 'empty', 'null items refused (no empty bill)');
select pg_temp.check(public.pos_create_bill(gen_random_uuid(), '{"a":1}', 'cash') ->> 'code' = 'empty', 'items that are not a list refused');
select pg_temp.check(
  (select r ->> 'ok' = 'false' and r ->> 'message' ilike '%quantity%'
   from public.pos_create_bill(gen_random_uuid(), jsonb_build_array(
     jsonb_build_object('variant_id', (select id from public.product_variants where sku = '1004'), 'qty', 2),
     jsonb_build_object('name', 'Pen', 'qty', 0, 'price_paise', 1000)), 'cash') r),
  'bill with a bad second line refused');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1004') = 9,
  'refused bill: stock of the earlier good line was NOT taken');
select pg_temp.check(
  (select r ->> 'code' = 'missing_item'
   from public.pos_create_bill(gen_random_uuid(), jsonb_build_array(
     jsonb_build_object('variant_id', (select id from public.product_variants where sku = '1004'), 'qty', 2),
     jsonb_build_object('variant_id', gen_random_uuid(), 'qty', 1)), 'cash') r)
  and (select stock_qty from public.product_variants where sku = '1004') = 9,
  'deleted item in the bill: refused, earlier lines not taken from stock');
select pg_temp.check(
  public.pos_create_bill(gen_random_uuid(), jsonb_build_array(
     jsonb_build_object('variant_id', (select id from public.product_variants where sku = '1004'), 'qty', 1)), 'cash', 999999) ->> 'ok' = 'false'
  and (select stock_qty from public.product_variants where sku = '1004') = 9,
  'discount bigger than the bill: refused after the item loop, stock untouched');
select pg_temp.check(
  public.pos_create_bill('e0000000-0000-0000-0000-000000000004', '[{"name":"Pen","qty":1,"price_paise":999}]', 'credit') ->> 'code' = 'invalid',
  'unknown payment mode refused');
select pg_temp.check(
  public.pos_create_bill('e0000000-0000-0000-0000-000000000004', '[{"name":"Pen","qty":1,"price_paise":999}]', 'cash', 5000) ->> 'code' = 'invalid',
  'discount bigger than bill refused');
select pg_temp.check(
  public.pos_create_bill('e0000000-0000-0000-0000-000000000004', '[{"name":"Pen","qty":0,"price_paise":999}]', 'cash') ->> 'code' = 'invalid',
  'zero quantity refused');

select pg_temp.check(pg_temp.fails('insert into public.pos_bills (idempotency_key, payment_mode, item_count, subtotal_paise, total_paise) values (gen_random_uuid(), ''cash'', 1, 1, 1)'),
  'staff cannot write bills directly');
select pg_temp.check(pg_temp.fails($$select public.pos_cancel_bill((select id from public.pos_bills limit 1), 'x')$$),
  'staff cannot cancel a bill');
select pg_temp.check((select count(*) from public.pos_bills) = 3, 'staff sees today''s bills');
select pg_temp.check(jsonb_array_length(public.pos_list_bills()) = 3
  and (public.pos_list_bills() -> 0 ->> 'bill_no')::int = 3
  and jsonb_array_length(public.pos_list_bills() -> 1 -> 'items') = 2,
  'bill list: newest first, with items');
select pg_temp.check(pg_temp.fails($$select public.pos_list_bills((now() at time zone 'Asia/Kolkata')::date - 3)$$), 'staff cannot list other days');
select pg_temp.check(public.pos_customer_by_phone('98765 43210') ->> 'name' = 'Ravi', 'mobile number finds the customer name');
select pg_temp.check(public.pos_customer_by_phone('9000000000') is null, 'unknown number: no name');
select pg_temp.check(
  (select (s ->> 'bills')::int = 3 and (s ->> 'total_paise')::int = 10600 + 41400 + 1000
      and (s ->> 'upi_paise')::int = 41400
   from public.pos_day_summary() s),
  'day summary adds up by payment mode');
select pg_temp.check(pg_temp.fails($$select public.pos_day_summary((now() at time zone 'Asia/Kolkata')::date - 3)$$), 'staff cannot see other days');
select pg_temp.check(pg_temp.fails($$select public.pos_stock_report()$$), 'staff cannot see stock value report');

-- website and counter share stock -------------------------------------------
reset role;
update public.products set is_active = true;
update public.categories set is_active = true;
select id as v1003 from public.product_variants where sku = '1003' \gset
set request.jwt.claim.sub = '';
set role anon;
select pg_temp.check(
  jsonb_array_length(public.quote_cart(jsonb_build_array(jsonb_build_object('variant_id', :'v1003', 'qty', 1)), '442001') -> 'insufficient_stock') = 1,
  'item sold out at the counter is sold out on the website too');
select pg_temp.check(pg_temp.fails($$select public.pos_create_bill(gen_random_uuid(), '[{"name":"Pen","qty":1,"price_paise":999}]')$$),
  'customers (anon) cannot make bills');
select pg_temp.check(pg_temp.fails($$select public.pos_catalog()$$), 'customers cannot read the counter catalogue');

-- owner -----------------------------------------------------------------------
reset role;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(
  (select (public.pos_cancel_bill(id, 'wrong item') ->> 'ok')::boolean from public.pos_bills where idempotency_key = 'e0000000-0000-0000-0000-000000000002'),
  'owner cancels a bill');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1003') = 1, 'cancel puts back what the bill really took (1 of the 3 sold)');
select pg_temp.check((select (s ->> 'bills')::int = 2 and (s ->> 'cancelled')::int = 1 from public.pos_day_summary() s),
  'cancelled bill left out of the day total');
select pg_temp.check(
  (select (r ->> 'total')::int = 1 and (r -> 'rows' -> 0 ->> 'sku') = '1003' from public.pos_stock_report('8901030704215') r),
  'stock report finds an item by barcode');
select pg_temp.check(
  (select (r ->> 'total')::int = 2 from public.pos_stock_report(null, 'low') r),  -- salt (3) + surf (1 after cancel)
  'stock report low-stock filter (1 to 5 left)');
select public.pos_set_stock((select id from public.product_variants where sku = '1004'), 25);
select pg_temp.check((select stock_qty from public.product_variants where sku = '1004') = 25, 'owner sets counted stock');
reset role;
