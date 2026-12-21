-- Database tests for purchases, challans and reports. Run on a throwaway database
-- after supabase_stubs.sql + supabase/setup/*.sql (CI does this).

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

insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.admin_users (user_id, role, display_name) values
  ('11111111-1111-1111-1111-111111111111', 'owner', 'Owner'),
  ('22222222-2222-2222-2222-222222222222', 'staff', 'Counter');

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.pos_import_items('[
  {"code":"1001","name":"Parle-G Biscuit 250g","hsn":"1905","gst":18,"mrp":2500,"price":2400,"stock":10},
  {"code":"1002","name":"Tata Salt 1kg","hsn":"2501","gst":0,"mrp":2800,"price":2800,"stock":5}
]');
select id as parle from public.product_variants where sku = '1001' \gset
select id as salt from public.product_variants where sku = '1002' \gset

-- purchase ----------------------------------------------------------------
select pg_temp.check(
  (select (r ->> 'ok')::boolean and (r -> 'doc' ->> 'taxable_paise')::int = 2000 * 24 + 2300 * 10
      and (r -> 'doc' ->> 'tax_paise')::int = round(2000 * 24 * 0.18)::int
      and (r -> 'doc' ->> 'total_paise')::int = 48000 + 8640 + 23000
   from public.pos_save_stock_doc('f0000000-0000-0000-0000-000000000001', 'purchase',
     jsonb_build_array(
       jsonb_build_object('variant_id', :'parle', 'qty', 24, 'rate_paise', 2000, 'mrp_paise', 2600, 'sale_price_paise', 2500),
       jsonb_build_object('variant_id', :'salt', 'qty', 10, 'rate_paise', 2300)),
     'Shree Traders', '27aaaaa0000a1z5', 'ST/551', (now() at time zone 'Asia/Kolkata')::date) r),
  'purchase saved: GST added on top of rates without GST');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1001') = 34, 'purchase adds stock');
reset role;
select pg_temp.check((select purchase_price_paise = 2000 and mrp_paise = 2600 and price_paise = 2500 from public.product_variants where sku = '1001'),
  'purchase updates cost, MRP and selling rate');
set role authenticated;
select pg_temp.check((select gstin = '27AAAAA0000A1Z5' from public.parties where name = 'Shree Traders'), 'supplier saved with GSTIN');
select pg_temp.check(
  (public.pos_save_stock_doc('f0000000-0000-0000-0000-000000000001', 'purchase', '[]', 'Shree Traders') ->> 'duplicate')::boolean,
  'same purchase sent twice is saved once');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1001') = 34, 'no double stock');
select pg_temp.check(
  public.pos_save_stock_doc(gen_random_uuid(), 'purchase', jsonb_build_array(jsonb_build_object('variant_id', :'salt', 'qty', 1, 'rate_paise', 0)), 'Shree Traders') ->> 'ok' = 'false',
  'purchase without rate refused');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1002') = 15, 'refused purchase changed nothing');
select pg_temp.check(public.pos_save_stock_doc(gen_random_uuid(), 'challan_in', null) ->> 'ok' = 'false', 'entry with null items refused');
select pg_temp.check(
  public.pos_save_stock_doc(gen_random_uuid(), 'purchase', jsonb_build_array(jsonb_build_object('variant_id', :'salt', 'qty', 1, 'rate_paise', 100))) ->> 'ok' = 'false',
  'purchase needs a supplier');

-- challans --------------------------------------------------------------------
select pg_temp.check(
  (select r ->> 'ok' = 'false' and r ->> 'message' like '%Tata Salt 1kg: stock 15, entered 20%'
   from public.pos_save_stock_doc(gen_random_uuid(), 'challan_out',
     jsonb_build_array(jsonb_build_object('variant_id', :'salt', 'qty', 20)), 'New Party Ltd') r),
  'challan out more than stock is refused with the item and stock');
select pg_temp.check(
  public.pos_save_stock_doc(gen_random_uuid(), 'challan_out',
     jsonb_build_array(jsonb_build_object('variant_id', :'salt', 'qty', 10), jsonb_build_object('variant_id', :'salt', 'qty', 10))) ->> 'ok' = 'false',
  'same item on two lines is added up before checking stock');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1002') = 15, 'refused challan changed no stock');
select pg_temp.check(not exists (select 1 from public.parties where name = 'New Party Ltd'), 'refused entry created no supplier');
select pg_temp.check((select count(*) from public.stock_docs) = 1, 'refused entries saved no document');
select pg_temp.check(
  (public.pos_save_stock_doc('f0000000-0000-0000-0000-000000000002', 'challan_out',
     jsonb_build_array(jsonb_build_object('variant_id', :'salt', 'qty', 15)), null, null, null, null, 'damaged') ->> 'ok')::boolean,
  'challan out of exactly the stock is saved without rate');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1002') = 0, 'challan out takes stock to 0');
select pg_temp.check(
  (public.pos_save_stock_doc('f0000000-0000-0000-0000-000000000003', 'challan_in',
     jsonb_build_array(jsonb_build_object('variant_id', :'salt', 'qty', 7)), 'Shree Traders') ->> 'ok')::boolean,
  'challan in saved');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1002') = 7, 'challan in adds stock');
select pg_temp.check(
  (select (public.pos_cancel_stock_doc(id, 'wrong') ->> 'ok')::boolean from public.stock_docs where idempotency_key = 'f0000000-0000-0000-0000-000000000003'),
  'owner cancels a challan');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1002') = 0, 'cancel takes the stock back out');
select pg_temp.check(jsonb_array_length(public.pos_list_stock_docs((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date)) = 3, 'list shows today''s documents');
select pg_temp.check(jsonb_array_length(public.pos_list_stock_docs((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date, 'purchase')) = 1, 'list filters by kind');
select pg_temp.check(jsonb_array_length(public.pos_list_parties()) = 1, 'supplier list');

-- IGST: supplier from another state --------------------------------------------
reset role;
update public.store_settings set gstin = '27ABCDE1234F1Z5';
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(
  (public.pos_save_stock_doc('f0000000-0000-0000-0000-000000000009', 'purchase',
     jsonb_build_array(jsonb_build_object('variant_id', :'salt', 'qty', 5, 'rate_paise', 2000, 'gst_rate', 5)), 'Indore Foods', '23ZZZZZ0000Z1Z5') -> 'doc' ->> 'igst')::boolean,
  'supplier GSTIN from another state (23 vs 27) → IGST');
select pg_temp.check(
  not (public.pos_save_stock_doc(gen_random_uuid(), 'purchase',
     jsonb_build_array(jsonb_build_object('variant_id', :'salt', 'qty', 1, 'rate_paise', 2000)), 'Shree Traders', '27AAAAA0000A1Z5') -> 'doc' ->> 'igst')::boolean,
  'same state → CGST + SGST');

-- sale after purchase: cost recorded, profit report --------------------------------
select public.pos_create_bill('e0000000-0000-0000-0000-000000000001',
  jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 4)), 'cash');
select pg_temp.check((select cost_paise from public.pos_bill_items where variant_id = :'parle') = 2000, 'sale keeps the purchase rate as cost');
reset role;
select pg_temp.check(exists (select 1 from pg_trigger where tgname = 'pos_bill_items_cost' and tgrelid = 'public.pos_bill_items'::regclass and not tgisinternal),
  'cost snapshot trigger is in place after every setup part (incl. 28 and 33 re-run)');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(
  (select (r -> 'rows' -> 0 ->> 'qty')::int = 4
      and (r -> 'rows' -> 0 ->> 'sales_paise')::int = round(10000 * 100.0 / 118)::int
      and (r -> 'rows' -> 0 ->> 'cost_paise')::int = 8000
   from public.pos_item_profit((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) r),
  'item profit: sales without GST vs cost');

select pg_temp.check(
  (select (r -> 'counter' ->> 'bills')::int = 1 and (r -> 'counter' ->> 'total_paise')::int = 10000
      and (r -> 'sales_by_rate' -> 0 ->> 'rate')::numeric = 18
      and (r -> 'hsn' -> 0 ->> 'hsn') = '1905' and (r -> 'hsn' -> 0 ->> 'qty')::int = 4
      and (r -> 'purchases' ->> 'tax_paise')::int = 8640 + 500 + 100  -- IGST salt 5% + same-state salt 5%
      and (r -> 'purchases' ->> 'igst_paise')::int = 500
      and jsonb_array_length(r -> 'purchases_by_rate') = 3
   from public.pos_gst_report((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) r),
  'GST report: counter by rate, HSN, purchase GST');
select pg_temp.check(pg_temp.fails($$select public.pos_gst_report((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date - 1)$$), 'bad period refused');

-- website orders: GST % kept from order time, coupon shared over lines, delivery separate ----
reset role;
insert into public.orders (id, idempotency_key, customer_name, phone, address_line, pincode, subtotal_paise, delivery_fee_paise,
  discount_paise, total_paise, payment_method, status, settings_snapshot, delivered_at)
values ('a1000000-0000-0000-0000-000000000001', gen_random_uuid(), 'Ravi', '9876543210', 'House 12 Main Rd', '442001',
  11800, 3000, 1180, 13620, 'cod', 'delivered', '{}', now());
insert into public.order_items (order_id, variant_id, product_name, variant_label, unit_price_paise, qty, line_total_paise)
values ('a1000000-0000-0000-0000-000000000001', :'parle', 'Parle-G', '250 g', 2950, 4, 11800);
select pg_temp.check((select gst_rate = 18 and hsn_code = '1905' and gst_from_order from public.order_items where order_id = 'a1000000-0000-0000-0000-000000000001'),
  'order line keeps GST % and HSN at order time');
update public.product_variants set gst_rate = 5 where sku = '1001';  -- GST % changes later
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(
  (select (r -> 'online' ->> 'orders')::int = 1 and (r -> 'online' ->> 'delivery_paise')::int = 3000
      and (r -> 'online_by_rate' -> 0 ->> 'rate')::numeric = 18
      and (r -> 'online_by_rate' -> 0 ->> 'taxable_paise')::int = 9000      -- (11800 − 1180 coupon) / 1.18
      and (r -> 'online_by_rate' -> 0 ->> 'tax_paise')::int = 1620
      and (r -> 'online_hsn' -> 0 ->> 'hsn') = '1905'
   from public.pos_gst_report((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) r),
  'website GST uses the order-time rate, after the coupon; delivery shown apart');
select pg_temp.check(
  (select jsonb_array_length(r -> 'bills') = 1 and jsonb_array_length(r -> 'orders') = 1 and jsonb_array_length(r -> 'purchases') = 3
      and (r -> 'purchases' -> 1 ->> 'igst')::boolean and not (r -> 'purchases' -> 2 ->> 'igst')::boolean
   from public.pos_gst_registers((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) r),
  'registers list every bill, order and purchase');

-- staff -------------------------------------------------------------------
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.fails($$select public.pos_save_stock_doc(gen_random_uuid(), 'challan_in', '[]')$$), 'staff cannot enter purchases');
select pg_temp.check(pg_temp.fails($$select public.pos_gst_report((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date)$$), 'staff cannot see GST report');
select pg_temp.check(pg_temp.fails($$select public.pos_item_profit((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date)$$), 'staff cannot see profit');
select pg_temp.check(pg_temp.fails($$select public.pos_gst_registers((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date)$$), 'staff cannot see registers');
select pg_temp.check((select count(*) from public.stock_docs) = 0, 'staff cannot read purchase documents');
reset role;
