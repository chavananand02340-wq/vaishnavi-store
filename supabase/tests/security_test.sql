-- Security checks: what the public (no login) and counter staff can and cannot reach.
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
insert into public.products (id, category_id, name, is_active) values ('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Toor Dal', true);
insert into public.product_variants (id, product_id, label, price_paise, purchase_price_paise, stock_qty, sku)
values ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '1 kg', 17200, 15000, 5, 'T1');

-- ---------- Not logged in ----------------------------------------------------
set role anon;
select pg_temp.check((select price_paise = 17200 and stock_qty = 5 from public.product_variants), 'public can read price and stock (website)');
select pg_temp.check(pg_temp.fails($$select purchase_price_paise from public.product_variants$$), 'public cannot read purchase price');
select pg_temp.check(pg_temp.fails($$select * from public.product_variants$$), 'public cannot read all columns');
select pg_temp.check(pg_temp.fails($$select added_key from public.product_variants$$), 'public cannot read internal keys');
select pg_temp.check(pg_temp.fails($$update public.product_variants set price_paise = 1$$), 'public cannot change prices');
select pg_temp.check(pg_temp.fails($$insert into public.categories (name, slug) values ('x', 'x')$$), 'public cannot add categories');
select pg_temp.check(pg_temp.fails($$delete from public.products$$), 'public cannot delete products');
select pg_temp.check(pg_temp.fails($$truncate public.banners$$), 'public cannot empty a table');
select pg_temp.check(pg_temp.fails($$update public.store_settings set upi_id = 'thief@upi'$$), 'public cannot change the UPI id');
select pg_temp.check(pg_temp.fails($$select * from public.orders$$), 'public cannot list orders');
select pg_temp.check(pg_temp.fails($$select * from public.customers$$), 'public cannot list udhaar customers');
select pg_temp.check(pg_temp.fails($$select * from public.pos_bills$$), 'public cannot list counter bills');
select pg_temp.check(pg_temp.fails($$select * from public.admin_users$$), 'public cannot list the team');
select pg_temp.check(pg_temp.fails($$select * from private.secrets$$), 'public cannot read secrets');
select pg_temp.check(pg_temp.fails($$select public.pos_catalog()$$), 'public cannot open the billing catalogue');
select pg_temp.check(pg_temp.fails($$select public.pos_stock_report(null, 'all')$$), 'public cannot see the stock report');
select pg_temp.check(pg_temp.fails($$select public.pos_gst_report((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date)$$), 'public cannot see GST reports');
select pg_temp.check(pg_temp.fails($$select public.mark_online_paid('guess', 'order_x', 'pay_x', 100)$$) or
  (select (public.mark_online_paid('guess', 'order_x', 'pay_x', 100) ->> 'ok')::boolean is distinct from true),
  'public cannot mark an order paid without the server secret');
reset role;

-- ---------- Counter staff ----------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.fails($$select purchase_price_paise from public.product_variants$$), 'staff cannot read purchase price');
select pg_temp.check(pg_temp.fails($$select public.pos_stock_report(null, 'all')$$), 'staff cannot see the stock report (has cost)');
select pg_temp.check(pg_temp.fails($$select public.pos_item_profit((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date, 10)$$), 'staff cannot see profit');
select pg_temp.check(pg_temp.fails($$truncate public.orders$$), 'staff cannot empty orders');
select pg_temp.check(pg_temp.fails($$truncate public.pos_bills$$), 'staff cannot empty bills');
select pg_temp.check(pg_temp.fails($$truncate public.audit_log$$), 'staff cannot empty the audit log');
select pg_temp.check((select count(*) = 0 from public.product_variants where price_paise <> 17200), 'nothing changed');
update public.product_variants set price_paise = 1;
select pg_temp.check((select price_paise = 17200 from public.product_variants), 'staff cannot change prices directly (RLS)');
select pg_temp.check(pg_temp.fails($$insert into public.admin_users (user_id, role, display_name) values ('22222222-2222-2222-2222-222222222222', 'owner', 'Me')$$)
  or not exists (select 1 from public.admin_users where display_name = 'Me'), 'staff cannot make themselves owner');

-- ---------- Owner ------------------------------------------------------------
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((select (public.pos_stock_report(null, 'all') -> 'rows' -> 0 ->> 'purchase_price_paise')::int = 15000), 'owner sees cost in the stock report');
update public.product_variants set price_paise = 17500 where id = 'b0000000-0000-0000-0000-000000000001';
select pg_temp.check((select price_paise = 17500 from public.product_variants), 'owner can still edit sizes from the product screen');
reset role;
