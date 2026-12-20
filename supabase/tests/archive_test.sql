-- Database tests for put-away items, photo cleanup (part 35) and adding items (part 36).
-- Run on a throwaway database after supabase_stubs.sql + supabase/setup/*.sql (CI does this).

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

insert into public.categories (id, name, slug, is_active) values ('c0000000-0000-0000-0000-000000000001', 'Grocery', 'grocery', true);
-- p1 dead (old, no stock, nothing for a year)        → put away, leaves the website
-- p2 old, no stock, but sold on the counter 2 months ago → stays
-- p3 old, no stock, website order 3 months ago          → stays
-- p4 old, no stock, purchase 6 months ago                → stays
-- p5 old, HAS stock, nothing sold                        → stays (but its photos are idle)
-- p6 new (added last month), no stock                    → stays
-- p7 two sizes: one dead, one with stock                 → only the dead size goes, product stays online
-- p8 dead but counter-only (not on website)             → put away
insert into public.products (id, category_id, name, is_active, created_at) values
  ('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Dead Soap', true, now() - interval '2 years'),
  ('a0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'Counter Seller', true, now() - interval '2 years'),
  ('a0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'Web Seller', true, now() - interval '2 years'),
  ('a0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000001', 'Recently Bought', true, now() - interval '2 years'),
  ('a0000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-000000000001', 'Shelf Sitter', true, now() - interval '2 years'),
  ('a0000000-0000-0000-0000-000000000006', 'c0000000-0000-0000-0000-000000000001', 'New Item', true, now() - interval '1 month'),
  ('a0000000-0000-0000-0000-000000000007', 'c0000000-0000-0000-0000-000000000001', 'Two Sizes', true, now() - interval '2 years'),
  ('a0000000-0000-0000-0000-000000000008', 'c0000000-0000-0000-0000-000000000001', 'Old Counter Item', false, now() - interval '2 years');
insert into public.product_variants (id, product_id, label, price_paise, stock_qty, sku, created_at) values
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '1 pc', 1000, 0, 'D1', now() - interval '2 years'),
  ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', '1 pc', 1000, 0, 'D2', now() - interval '2 years'),
  ('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', '1 pc', 1000, 0, 'D3', now() - interval '2 years'),
  ('b0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000004', '1 pc', 1000, 0, 'D4', now() - interval '2 years'),
  ('b0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000005', '1 pc', 1000, 7, 'D5', now() - interval '2 years'),
  ('b0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000006', '1 pc', 1000, 0, 'D6', now() - interval '1 month'),
  ('b0000000-0000-0000-0000-000000000071', 'a0000000-0000-0000-0000-000000000007', 'small', 1000, 0, 'D71', now() - interval '2 years'),
  ('b0000000-0000-0000-0000-000000000072', 'a0000000-0000-0000-0000-000000000007', 'big', 2000, 3, 'D72', now() - interval '2 years'),
  ('b0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000008', '1 pc', 1000, 0, 'D8', now() - interval '2 years');
insert into public.product_images (id, product_id, storage_path, sort_order) values
  ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'products/dead.webp', 0),
  ('e0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', 'products/counter.webp', 0),
  ('e0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', 'products/web.webp', 0),
  ('e0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000005', 'products/shelf-1.webp', 0),
  ('e0000000-0000-0000-0000-000000000055', 'a0000000-0000-0000-0000-000000000005', 'products/shelf-2.webp', 1),
  ('e0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000006', 'products/new.webp', 0);

-- Movement history (written directly, as the tables would hold it).
insert into public.pos_bills (id, idempotency_key, billed_at, payment_mode, item_count, subtotal_paise, total_paise, status)
values ('f0000000-0000-0000-0000-000000000001', gen_random_uuid(), now() - interval '2 months', 'cash', 1, 1000, 1000, 'done'),
       ('f0000000-0000-0000-0000-000000000002', gen_random_uuid(), now() - interval '1 month', 'cash', 1, 1000, 1000, 'cancelled');
insert into public.pos_bill_items (bill_id, variant_id, product_name, variant_label, qty, unit_price_paise, line_total_paise, gst_rate, taxable_paise, tax_paise)
values ('f0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'Counter Seller', '1 pc', 1, 1000, 1000, 0, 1000, 0),
       ('f0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'Dead Soap', '1 pc', 1, 1000, 1000, 0, 1000, 0);
insert into public.orders (id, idempotency_key, customer_name, phone, address_line, pincode, subtotal_paise, delivery_fee_paise,
  discount_paise, total_paise, payment_method, status, settings_snapshot, created_at)
values ('a1000000-0000-0000-0000-000000000001', gen_random_uuid(), 'Ravi', '9876543210', 'House 12 Main Rd', '442001',
  1000, 0, 0, 1000, 'cod', 'delivered', '{}', now() - interval '3 months');
insert into public.order_items (order_id, variant_id, product_name, variant_label, unit_price_paise, qty, line_total_paise)
values ('a1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000003', 'Web Seller', '1 pc', 1000, 1, 1000);
insert into public.stock_docs (id, idempotency_key, kind, doc_date, status)
values ('d1000000-0000-0000-0000-000000000001', gen_random_uuid(), 'purchase', now() - interval '6 months', 'done');
insert into public.stock_doc_items (doc_id, variant_id, product_name, qty, taxable_paise, tax_paise)
values ('d1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000004', 'Recently Bought', 5, 0, 0);

set role authenticated;

-- Owner only ------------------------------------------------------------------
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.fails($$select public.pos_archive_items(365)$$), 'staff cannot put items away');
select pg_temp.check(pg_temp.fails($$select public.pos_archive_preview(365)$$), 'staff cannot see the preview');
select pg_temp.check(pg_temp.fails($$select public.pos_photo_cleanup_list(365)$$), 'staff cannot list photos');
select pg_temp.check((select (public.pos_auto_archive() ->> 'ran')::boolean = false), 'auto run does nothing for staff');
reset role; set role anon;
select pg_temp.check(pg_temp.fails($$select public.pos_archive_items(365)$$), 'anon cannot put items away');
select pg_temp.check(pg_temp.fails($$select public.pos_add_item(gen_random_uuid(), '{"name":"X","price":"100"}')$$), 'anon cannot add items');
reset role; set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

-- Preview changes nothing ---------------------------------------------------
select pg_temp.check(
  (select (r ->> 'count')::int = 3
      and (select array_agg(e ->> 'sku' order by e ->> 'sku') from jsonb_array_elements(r -> 'items') e) = array['D1', 'D71', 'D8']
   from public.pos_archive_preview(365) r),
  'preview lists exactly the 3 dead items (a cancelled bill is not a sale)');
select pg_temp.check((select count(*) = 0 from public.product_variants where archived_at is not null), 'preview puts nothing away');
select pg_temp.check((select (r ->> 'days')::int = 90 from public.pos_archive_preview(5) r), 'never less than 90 days');

-- Put away -------------------------------------------------------------------
select pg_temp.check(
  (select (r ->> 'archived')::int = 3 and (r ->> 'off_website')::int = 1 from public.pos_archive_items(365) r),
  'puts 3 items away, 1 product leaves the website');
select pg_temp.check((select not is_active from public.products where id = 'a0000000-0000-0000-0000-000000000001'), 'dead product hidden on website');
select pg_temp.check((select is_active from public.products where id = 'a0000000-0000-0000-0000-000000000007'), 'product with a live size stays on website');
select pg_temp.check((select archived_at is null from public.product_variants where id = 'b0000000-0000-0000-0000-000000000072'), 'the size with stock stays');
select pg_temp.check((select count(*) = 6 from public.product_variants where archived_at is null), 'items with recent movement, stock or new stay');
select pg_temp.check((select (r ->> 'archived')::int = 0 from public.pos_archive_items(365) r), 'running again changes nothing');
select pg_temp.check((select count(*) = 9 from public.product_variants), 'nothing is deleted');
select pg_temp.check((select count(*) = 1 from public.audit_log where action = 'archive_items'), 'one audit row');

-- Billing screen and stock report see it ---------------------------------------
select pg_temp.check(
  (select bool_and((e ->> 'a')::boolean = (e ->> 'c' in ('D1', 'D71', 'D8')))
   from jsonb_array_elements(public.pos_catalog() -> 'rows') e),
  'billing catalogue marks put-away items');
select pg_temp.check((select (public.pos_stock_report(null, 'all') ->> 'total')::int = 6), 'stock report leaves out put-away items');
select pg_temp.check((select (public.pos_stock_report(null, 'archived') ->> 'total')::int = 3), 'stock report "archived" filter shows them');

-- Auto run once a day ------------------------------------------------------------
select pg_temp.check((select (public.pos_auto_archive() ->> 'ran')::boolean), 'auto run works the first time');
select pg_temp.check((select (public.pos_auto_archive() ->> 'ran')::boolean = false), 'auto run waits a day');

-- Restore -------------------------------------------------------------------------
select pg_temp.check((select (public.pos_restore_item('b0000000-0000-0000-0000-000000000001') ->> 'ok')::boolean), 'restore');
reset role;
select pg_temp.check((select archived_at is null and not archived_online from public.product_variants where id = 'b0000000-0000-0000-0000-000000000001'), 'restored item in use');
set role authenticated;
select pg_temp.check((select is_active from public.products where id = 'a0000000-0000-0000-0000-000000000001'), 'restored product back on website');
select pg_temp.check((select (public.pos_restore_item('b0000000-0000-0000-0000-000000000001') ->> 'already')::boolean), 'restore again is a no-op');
select pg_temp.check((select not is_active from public.products where id = 'a0000000-0000-0000-0000-000000000008'), 'counter-only item stays off website after restore');
select public.pos_restore_item('b0000000-0000-0000-0000-000000000008');
select pg_temp.check((select not is_active from public.products where id = 'a0000000-0000-0000-0000-000000000008'), 'restoring a counter-only item keeps it off the website');

-- New stock brings an item back ------------------------------------------------------
select public.pos_archive_items(365);
select pg_temp.check((select archived_at is not null from public.product_variants where id = 'b0000000-0000-0000-0000-000000000001'), 'dead again');
select public.pos_import_items('[{"code":"D1","name":"DEAD SOAP","price":1000,"stock":4}]', false, true);
select pg_temp.check((select archived_at is null and stock_qty = 4 from public.product_variants where id = 'b0000000-0000-0000-0000-000000000001'), 'Trade Soft import with stock brings it back');
select pg_temp.check((select is_active and name = 'Dead Soap' from public.products where id = 'a0000000-0000-0000-0000-000000000001'), 'back on website with its own name');
select public.pos_import_items('[{"code":"D71","name":"TWO SIZES SMALL","price":1000,"stock":0}]', false, true);
select pg_temp.check((select archived_at is not null from public.product_variants where id = 'b0000000-0000-0000-0000-000000000071'), 'import with 0 stock leaves it put away');
select pg_temp.check((select (public.pos_save_stock_doc(gen_random_uuid(), 'purchase',
  '[{"variant_id":"b0000000-0000-0000-0000-000000000071","qty":2,"rate_paise":800}]', 'Shree Traders') ->> 'ok')::boolean), 'purchase saved');
select pg_temp.check((select archived_at is null and stock_qty = 2 from public.product_variants where id = 'b0000000-0000-0000-0000-000000000071'), 'purchase entry brings it back');

-- Photos ----------------------------------------------------------------------------
select pg_temp.check(
  (select (r ->> 'photos')::int = 3 and (r ->> 'products')::int = 2
      and (select array_agg(e ->> 'path' order by e ->> 'path') from jsonb_array_elements(r -> 'items') e)
          = array['products/dead.webp', 'products/shelf-1.webp', 'products/shelf-2.webp']
   from public.pos_photo_cleanup_list(365) r),
  'photo list: products with no sale for a year (counter or website), not new ones');
select pg_temp.check((select (public.pos_photo_cleanup_done('{e0000000-0000-0000-0000-000000000005,e0000000-0000-0000-0000-000000000002}') ->> 'removed')::int = 1),
  'only idle photos are forgotten (a selling product keeps its photo)');
select pg_temp.check((select count(*) = 5 from public.product_images), 'other photos kept');
select pg_temp.check((select (public.pos_photo_cleanup_done('{}') ->> 'removed')::int = 0), 'empty list is fine');

-- Add item ------------------------------------------------------------------------
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(
  (select (r ->> 'ok')::boolean and (r -> 'item' ->> 'n') = 'Lizol Floral' and (r -> 'item' ->> 'w')::boolean = false
      and (r -> 'item' ->> 'p')::int = 10500 and (r -> 'item' ->> 's')::int = 6
   from public.pos_add_item('aaaa0000-0000-4000-8000-000000000001',
     '{"name":"  Lizol   Floral ","label":"500 ml","code":"N1","barcode":"8901396393500","gst":"18","mrp":"10900","price":"10500","stock":"6","online":true}') r),
  'staff adds an item; it is counter-only even if staff ticks website');
select pg_temp.check(
  (select (r ->> 'duplicate')::boolean from public.pos_add_item('aaaa0000-0000-4000-8000-000000000001', '{"name":"Lizol Floral","price":"10500"}') r),
  'same request again adds nothing');
select pg_temp.check((select count(*) = 1 from jsonb_array_elements(public.pos_catalog() -> 'rows') e where e ->> 'n' = 'Lizol Floral'), 'one Lizol only');
select pg_temp.check(
  (select (r ->> 'code') = 'exists' and r -> 'item' ->> 'c' = 'N1'
   from public.pos_add_item(gen_random_uuid(), '{"name":"Other","price":"100","barcode":"8901396393500"}') r),
  'same barcode: tells which item already has it');
select pg_temp.check(
  (select (r ->> 'code') = 'exists' and jsonb_typeof(r -> 'item') = 'null' and r ->> 'message' like '%put-away%'
   from public.pos_add_item(gen_random_uuid(), '{"name":"Other","price":"100","code":"D8"}') r),
  'code of a put-away item: says so');
select pg_temp.check((select (public.pos_add_item(gen_random_uuid(), '{"name":"X","price":"100"}') ->> 'code') = 'bad_input'), 'name too short');
select pg_temp.check((select (public.pos_add_item(gen_random_uuid(), '{"name":"Thing","price":"0"}') ->> 'ok')::boolean = false), 'rate needed');
select pg_temp.check((select (public.pos_add_item(gen_random_uuid(), '{"name":"Thing","price":"abc"}') ->> 'ok')::boolean = false), 'rate must be a number');
select pg_temp.check((select (public.pos_add_item(gen_random_uuid(), '{"name":"Thing","price":"500","mrp":"400"}') ->> 'message') like '%more than MRP%'), 'rate above MRP refused');
select pg_temp.check((select (public.pos_add_item(gen_random_uuid(), '{"name":"Thing","price":"500","gst":"7"}') ->> 'ok')::boolean = false), 'GST must be a real rate');
select pg_temp.check((select (public.pos_add_item(gen_random_uuid(), '[1]') ->> 'ok')::boolean = false), 'not an object refused');
select pg_temp.check((select (public.pos_add_item(null, '{"name":"Thing","price":"500"}') ->> 'ok')::boolean = false), 'key needed');
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(
  (select (r -> 'item' ->> 'w')::boolean from public.pos_add_item(gen_random_uuid(), '{"name":"Owner Item","price":"500","online":true,"group":"Grocery"}') r),
  'owner can put a new item on the website');
select pg_temp.check((select count(*) = 2 from public.audit_log where action = 'add_item'), 'adds are audited');

reset role;
