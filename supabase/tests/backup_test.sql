-- Database tests: Google Drive backup and clean-up of old bills (part 40).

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
-- Quarter totals as the owner sees them (kept totals + bills still in the database).
create or replace function pg_temp.quarters() returns jsonb language sql as $$
  select jsonb_agg(x order by x ->> 'quarter', x ->> 'source') from jsonb_array_elements(public.sales_by_quarter()) x
$$;

insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.admin_users (user_id, role, display_name) values
  ('11111111-1111-1111-1111-111111111111', 'owner', 'Owner'),
  ('22222222-2222-2222-2222-222222222222', 'staff', 'Counter');
select value as key from private.secrets where name = 'drive' \gset

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.pos_import_items('[{"code":"1001","name":"Parle-G Biscuit 250g","gst":18,"mrp":2500,"price":2500,"stock":100},
                                 {"code":"1002","name":"Old Shampoo","gst":18,"mrp":10000,"price":10000,"stock":1}]');
select id as parle from public.product_variants where sku = '1001' \gset
select id as shampoo from public.product_variants where sku = '1002' \gset

-- Five bills: cash (with the shampoo), upi, udhaar, cash (cancelled), cash today.
select (public.pos_create_bill('b1000000-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 2), jsonb_build_object('variant_id', :'shampoo', 'qty', 1)), 'cash') -> 'bill' ->> 'id') as b1 \gset
select (public.pos_create_bill('b1000000-0000-0000-0000-000000000002', jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 4)), 'upi') -> 'bill' ->> 'id') as b2 \gset
select (public.pos_create_bill('b1000000-0000-0000-0000-000000000003', jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 1)), 'credit', 0, 'Ramesh Kale', '9876543210') -> 'bill' ->> 'id') as b3 \gset
select (public.pos_create_bill('b1000000-0000-0000-0000-000000000004', jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 1)), 'cash') -> 'bill' ->> 'id') as b4 \gset
select (public.pos_create_bill('b1000000-0000-0000-0000-000000000005', jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 1)), 'cash') -> 'bill' ->> 'id') as b5 \gset
select pg_temp.check(:'b1' is not null and :'b5' is not null, 'bills made');
reset role;

-- Bills 1–4 are from 200 days ago (bill 4 cancelled); bill 5 is today.
update public.pos_bills set billed_at = now() - interval '200 days', created_at = now() - interval '200 days'
 where id in (:'b1', :'b2', :'b3', :'b4');
update public.pos_bills set status = 'cancelled', cancelled_at = now() - interval '199 days' where id = :'b4';
update public.product_variants set created_at = now() - interval '2 years', last_sold_at = null where id = :'shampoo';
-- Re-run the fill from part 40 (what the setup does on the live database).
update public.product_variants v set last_sold_at = x.at
from (select bi.variant_id, max(b.billed_at) as at from public.pos_bill_items bi join public.pos_bills b on b.id = bi.bill_id where b.status = 'done' group by 1) x
where v.id = x.variant_id and (v.last_sold_at is null or v.last_sold_at < x.at);

update public.store_settings set razorpay_enabled = true where id = 1;   -- the online-order guard needs it
-- Two website orders 200 days ago: one plain (delivered), one with a coupon; one open order today.
insert into public.coupons (code, kind, value, description) values ('NEW10', 'percent', 10, 'New');
insert into public.orders (id, idempotency_key, customer_name, phone, address_line, pincode, subtotal_paise, delivery_fee_paise, discount_paise, total_paise,
                           payment_method, status, settings_snapshot, coupon_code, created_at)
values ('a4000000-0000-0000-0000-000000000001', gen_random_uuid(), 'Sunita', '9123456780', 'House 2 Main Rd', '442001', 10000, 0, 0, 10000, 'cod', 'delivered', '{}', null, now() - interval '200 days'),
       ('a4000000-0000-0000-0000-000000000002', gen_random_uuid(), 'Amit', '9822012345', 'House 3 Main Rd', '442001', 20000, 0, 2000, 18000, 'online', 'delivered', '{}', 'NEW10', now() - interval '200 days'),
       ('a4000000-0000-0000-0000-000000000003', gen_random_uuid(), 'Ravi', '9876500000', 'House 4 Main Rd', '442001', 5000, 0, 0, 5000, 'cod', 'new', '{}', null, now() - interval '200 days');
insert into public.order_items (order_id, variant_id, product_name, variant_label, unit_price_paise, qty, line_total_paise)
values ('a4000000-0000-0000-0000-000000000001', :'parle', 'Parle-G Biscuit', '250g', 2500, 4, 10000);
select pg_temp.check((select last_sold_at > now() - interval '1 minute' from public.product_variants where id = :'parle'), 'website order updates "last sold"');
update public.product_variants set last_sold_at = now() - interval '200 days' where id = :'parle';

-- Points used on bill 1 (a "redeem" linked to the bill): must stay used after clean-up.
insert into public.loyalty_members (id, phone, name) values ('c1000000-0000-0000-0000-000000000001', '9876543210', 'Ramesh');
insert into public.loyalty_ledger (member_id, kind, points, value_paise, bill_id, bill_key, hold_until)
values ('c1000000-0000-0000-0000-000000000001', 'earn', 300, 0, null, null, null),
       ('c1000000-0000-0000-0000-000000000001', 'redeem', -100, 2500, :'b1', 'b1000000-0000-0000-0000-000000000001', now() - interval '199 days');
select pg_temp.check(private.loyalty_balance('c1000000-0000-0000-0000-000000000001') = 200, 'points before: 200');

-- Before: what the owner sees per quarter.
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.quarters() as before \gset
reset role;

-- Drive key ---------------------------------------------------------------------------------
set role anon;
select pg_temp.check(pg_temp.fails($$select public.drive_pending_days('wrong-key-wrong-key-wrong-key-wrong')$$), 'wrong key refused');
select pg_temp.check(pg_temp.fails($$select public.drive_export_day('', current_date - 1)$$), 'empty key refused');
select pg_temp.check(pg_temp.fails($$select public.backup_status()$$), 'public can''t see backup status');
select pg_temp.check(pg_temp.fails($$select public.drive_key()$$), 'public can''t read the key');
select pg_temp.check(pg_temp.fails($$select public.pos_gst_report(current_date - 30, current_date)$$), 'GST report still owner-only');

select pg_temp.check((select jsonb_array_length(d) >= 1 and d ->> 0 = ((now() at time zone 'Asia/Kolkata')::date - 200)::text
  from public.drive_pending_days(:'key') d), 'oldest unsaved day comes first');
select pg_temp.check((select jsonb_array_length(e -> 'bills') = 4 and jsonb_array_length(e -> 'orders') = 3
  and e -> 'bills' -> 0 -> 'items' -> 0 ->> 'name' like 'Parle-G%'
  from public.drive_export_day(:'key', ((now() at time zone 'Asia/Kolkata')::date - 200)) e), 'a day exports bills and orders with items');
select pg_temp.check(pg_temp.fails(format($$select public.drive_export_day(%L, (now() at time zone 'Asia/Kolkata')::date)$$, :'key')), 'today can''t be exported (not finished)');
select pg_temp.check((select r -> 'summary' is not null and r -> 'registers' is not null
  from public.drive_gst_month(:'key', (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '1 month')::date) r), 'GST of last month for Drive');
select pg_temp.check(pg_temp.fails($$select public.pos_gst_report(current_date - 30, current_date)$$), 'trusted flag does not stay on');
select pg_temp.check(pg_temp.fails(format($$select public.drive_gst_month(%L, (date_trunc('month', now() at time zone 'Asia/Kolkata'))::date)$$, :'key')),
  'this month''s GST can''t be saved yet');

-- Clean-up is off: nothing happens.
select pg_temp.check((select r ->> 'skipped' = 'Clean-up is off' from public.drive_cleanup(:'key') r), 'clean-up off by default');
reset role;
update public.store_settings set bill_cleanup_enabled = true where id = 1;
set role anon;
select pg_temp.check((select (r ->> 'bills')::int = 0 and (r ->> 'orders')::int = 0 from public.drive_cleanup(:'key') r),
  'nothing deleted while Drive hasn''t saved the day');

-- Drive saves the day; clean-up runs.
select pg_temp.check((select (r ->> 'ok')::boolean from public.drive_saved(:'key', 'day', ((now() at time zone 'Asia/Kolkata')::date - 200), 4, 3, 'Bills 2026-06/day') r), 'day marked saved');
select pg_temp.check((select not (d ? (((now() at time zone 'Asia/Kolkata')::date - 200)::text)) from public.drive_pending_days(:'key') d), 'saved day no longer pending');
select pg_temp.check((select (r ->> 'bills')::int = 3 and (r ->> 'orders')::int = 1 from public.drive_cleanup(:'key') r),
  'clean-up deletes 3 old bills (not udhaar) and 1 old order (not coupon, not open)');
reset role;

select pg_temp.check((select count(*) = 2 from public.pos_bills), 'left: udhaar bill + today''s bill');
select pg_temp.check(exists (select 1 from public.pos_bills where id = :'b3'), 'udhaar bill kept');
select pg_temp.check((select count(*) = 0 from public.pos_bill_items where bill_id in (:'b1', :'b2', :'b4')), 'bill items deleted too');
select pg_temp.check((select array_agg(id::text order by id) = array['a4000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000003'] from public.orders),
  'coupon order and open order kept');
select pg_temp.check(private.loyalty_balance('c1000000-0000-0000-0000-000000000001') = 200, 'used points stay used after the bill is gone');
select pg_temp.check((select count(*) = 1 from public.audit_log where action = 'retention_purge'), 'clean-up is logged');

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(pg_temp.quarters() = :'before'::jsonb, 'sales by quarter exactly the same after the clean-up');
select pg_temp.check((select (q ->> 'bills')::int = 2 and (q ->> 'sales_paise')::int = 25000 and (q ->> 'cash_paise')::int = 15000 and (q ->> 'online_paise')::int = 10000
  from public.sales_quarters s, lateral (select to_jsonb(s) q) x where s.source = 'counter'), 'kept totals: 2 bills, cash and UPI (cancelled bill not counted)');
select pg_temp.check((select (r ->> 'days_saved')::int = 1 and (r ->> 'db_bytes')::bigint > 0 and (r ->> 'cleanup_enabled')::boolean
  from public.backup_status() r), 'owner sees backup status');
select pg_temp.check((select length(public.drive_key()) = 64), 'owner can read the key');
reset role;

-- "Not sold for a year" still works without the old bills.
select pg_temp.check(not exists (select 1 from private.pos_dead_items(365) d where d.variant_id = :'shampoo')
  , 'item with no stock but sold 200 days ago is NOT put away (bill deleted, last-sold kept)');
update public.product_variants set last_sold_at = now() - interval '400 days' where id = :'shampoo';
select pg_temp.check(exists (select 1 from private.pos_dead_items(365) d where d.variant_id = :'shampoo'), 'after a year without sale it is');

-- Second run: nothing more to do; recent and udhaar stay.
set role anon;
select pg_temp.check((select (r ->> 'bills')::int = 0 and (r ->> 'orders')::int = 0 from public.drive_cleanup(:'key') r), 'second run deletes nothing');
reset role;

-- Staff can't see any of it.
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.fails($$select public.backup_status()$$), 'staff can''t see backup status');
select pg_temp.check(pg_temp.fails($$select public.drive_new_key()$$), 'staff can''t change the key');
select pg_temp.check((select count(*) = 0 from public.sales_quarters), 'staff can''t read kept totals');
reset role;
