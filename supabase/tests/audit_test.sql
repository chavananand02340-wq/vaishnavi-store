-- Audit tests (Dec 2026): inventory, idempotency, JSON input and money edge cases
-- across parts 27, 28, 30, 31, 33. Run on a throwaway database after
-- supabase_stubs.sql + supabase/setup/*.sql (CI does this).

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
create or replace function pg_temp.stock(code text) returns integer language sql as $$
  select stock_qty from public.product_variants where sku = code $$;

insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.admin_users (user_id, role, display_name) values
  ('11111111-1111-1111-1111-111111111111', 'owner', 'Owner'),
  ('22222222-2222-2222-2222-222222222222', 'staff', 'Counter');

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.pos_import_items('[
  {"code":"A","name":"Item A","price":1000,"stock":2,"gst":5},
  {"code":"B","name":"Item B","price":5000,"stock":10,"gst":18},
  {"code":"C","name":"Costly C","price":10000000,"stock":5,"gst":0}
]');
select id as a from public.product_variants where sku = 'A' \gset
select id as b from public.product_variants where sku = 'B' \gset
select id as c from public.product_variants where sku = 'C' \gset

-- 1. cancel restores only what was really taken from stock -----------------------
select pg_temp.check(
  (public.pos_create_bill('a0000000-0000-0000-0000-000000000001',
     jsonb_build_array(jsonb_build_object('variant_id', :'a', 'qty', 3), jsonb_build_object('variant_id', :'a', 'qty', 2)), 'cash') ->> 'ok')::boolean,
  'counter sells 5 of A when the system shows 2 (two lines of the same item)');
select pg_temp.check(pg_temp.stock('A') = 0, 'stock stops at 0');
select pg_temp.check(
  (select array_agg(stock_deducted order by id) = '{2,0}' from public.pos_bill_items where variant_id = :'a'),
  'each line records what it really took: 2 then 0');
select pg_temp.check(
  (select (public.pos_cancel_bill(id, 'test') ->> 'ok')::boolean from public.pos_bills where idempotency_key = 'a0000000-0000-0000-0000-000000000001'),
  'owner cancels that bill');
select pg_temp.check(pg_temp.stock('A') = 2, 'cancel puts back 2 (what was taken), not 5');
select pg_temp.check(
  (select (public.pos_cancel_bill(id, 'again') ->> 'already')::boolean from public.pos_bills where idempotency_key = 'a0000000-0000-0000-0000-000000000001'),
  'cancelling again: already cancelled');
select pg_temp.check(pg_temp.stock('A') = 2, 'and stock is unchanged');

-- 2. JSON input --------------------------------------------------------------------
select pg_temp.check(public.pos_create_bill(gen_random_uuid(), '{"qty":1}', 'cash') ->> 'code' = 'empty', 'object instead of list: refused');
select pg_temp.check(public.pos_create_bill(gen_random_uuid(), '"x"', 'cash') ->> 'code' = 'empty', 'text instead of list: refused');
select pg_temp.check(public.pos_create_bill(gen_random_uuid(), '[1, 2]', 'cash') ->> 'ok' = 'false', 'list of numbers: refused');
select pg_temp.check(
  public.pos_create_bill(gen_random_uuid(), jsonb_build_array(jsonb_build_object('variant_id', :'b', 'qty', 'abc')), 'cash') ->> 'ok' = 'false',
  'quantity "abc": refused with a message, no crash');
select pg_temp.check(
  public.pos_create_bill(gen_random_uuid(), '[{"variant_id":"not-a-uuid","qty":1}]', 'cash') ->> 'ok' = 'false',
  'bad item id: refused with a message');
select pg_temp.check(
  public.pos_create_bill(gen_random_uuid(), jsonb_build_array(jsonb_build_object('variant_id', :'b', 'qty', 1.5)), 'cash') ->> 'ok' = 'false',
  'quantity 1.5: refused');
select pg_temp.check(
  public.pos_create_bill(gen_random_uuid(), '[{"name":"Pen","qty":1,"price_paise":"12.5"}]', 'cash') ->> 'ok' = 'false',
  'rate not in whole paise: refused');
select pg_temp.check(
  public.pos_create_bill(gen_random_uuid(), '[{"name":"Pen","qty":1,"price_paise":1000,"gst_rate":7}]', 'cash') ->> 'ok' = 'false',
  'loose item with a GST % that does not exist: refused (not silently 0)');
select pg_temp.check(pg_temp.stock('B') = 10, 'none of the refused bills touched stock');
select pg_temp.check((select count(*) from public.pos_bills) = 1, 'none of the refused bills was saved');
select pg_temp.check(pg_temp.fails($$select public.pos_import_items('{"a":1}')$$), 'import: object instead of list refused');
select pg_temp.check((public.pos_import_items('[1, "x"]') ->> 'skipped')::int = 2, 'import: rows that are not items are skipped and listed');
select pg_temp.check(pg_temp.fails($$select public.pos_import_items('[]')$$), 'import: empty list refused');
select pg_temp.check(public.pos_save_stock_doc(gen_random_uuid(), 'challan_in', '{"x":1}') ->> 'ok' = 'false', 'stock entry: object instead of list refused');
select pg_temp.check(public.pos_save_stock_doc(gen_random_uuid(), 'challan_in', '[]') ->> 'ok' = 'false', 'stock entry: empty list refused');
select pg_temp.check(
  public.pos_save_stock_doc(gen_random_uuid(), 'challan_in', jsonb_build_array(jsonb_build_object('variant_id', :'b', 'qty', 'ten'))) ->> 'ok' = 'false',
  'stock entry: quantity "ten" refused with a message');

-- 3. money too big for the columns --------------------------------------------------
select pg_temp.check(
  (select r ->> 'ok' = 'false' and r ->> 'message' ilike '%too big%'
   from public.pos_create_bill(gen_random_uuid(), jsonb_build_array(jsonb_build_object('variant_id', :'c', 'qty', 9999)), 'cash') r),
  '₹1 lakh × 9999 refused as too big (no integer overflow crash)');
select pg_temp.check(pg_temp.stock('C') = 5, 'too-big bill took no stock');

-- 4. idempotency ---------------------------------------------------------------------
select pg_temp.check(
  (public.pos_create_bill('a0000000-0000-0000-0000-000000000002', jsonb_build_array(jsonb_build_object('variant_id', :'b', 'qty', 1)), 'cash') ->> 'ok')::boolean,
  'bill saved');
select pg_temp.check(
  public.pos_create_bill('a0000000-0000-0000-0000-000000000002', jsonb_build_array(jsonb_build_object('variant_id', :'b', 'qty', 1)), 'upi') ->> 'code' = 'key_reused',
  'same bill key with a different payment: refused, not silently the old bill');
select pg_temp.check(
  (public.pos_create_bill('a0000000-0000-0000-0000-000000000002', jsonb_build_array(jsonb_build_object('variant_id', :'b', 'qty', 1)), 'cash') ->> 'duplicate')::boolean,
  'same bill sent again: the saved one');
select pg_temp.check(pg_temp.stock('B') = 9, 'no second stock deduction');

select pg_temp.check(
  (public.pos_save_stock_doc('a0000000-0000-0000-0000-000000000010', 'challan_in', jsonb_build_array(jsonb_build_object('variant_id', :'b', 'qty', 5))) ->> 'ok')::boolean,
  'challan in saved');
select pg_temp.check(
  public.pos_save_stock_doc('a0000000-0000-0000-0000-000000000010', 'challan_out', jsonb_build_array(jsonb_build_object('variant_id', :'b', 'qty', 1))) ->> 'code' = 'key_reused',
  'same key reused for a different kind of entry: refused');
select pg_temp.check(pg_temp.fails($$select public.pos_save_stock_doc(null, 'challan_in', '[]')$$) is false
  and public.pos_save_stock_doc(null, 'challan_in', jsonb_build_array(jsonb_build_object('name', 'x', 'qty', 1))) ->> 'ok' = 'false',
  'stock entry without a key: refused with a message');

select public.pos_save_customer(null, 'Ramesh Kale', '9876543210');
select public.pos_save_customer(null, 'Sunita Patil', '9822012345');
select id as ramesh from public.customers where phone = '9876543210' \gset
select id as sunita from public.customers where phone = '9822012345' \gset
select public.pos_ledger_entry('a0000000-0000-0000-0000-000000000020', :'ramesh', 'opening', 50000, 'old register');
select pg_temp.check(
  (public.pos_receive_payment('a0000000-0000-0000-0000-000000000021', :'ramesh', 10000, 'cash') ->> 'ok')::boolean, 'payment saved');
select pg_temp.check(
  public.pos_receive_payment('a0000000-0000-0000-0000-000000000021', :'sunita', 10000, 'cash') ->> 'code' = 'key_reused',
  'same payment key for another customer: refused');
select pg_temp.check(
  public.pos_receive_payment('a0000000-0000-0000-0000-000000000021', :'ramesh', 20000, 'cash') ->> 'code' = 'key_reused',
  'same payment key with another amount: refused');
select pg_temp.check(
  public.pos_ledger_entry('a0000000-0000-0000-0000-000000000021', :'ramesh', 'adjust', -100, 'x reason') ->> 'code' = 'key_reused',
  'payment key reused for a correction: refused');
select pg_temp.check(
  (public.pos_receive_payment('a0000000-0000-0000-0000-000000000021', :'ramesh', 10000, 'cash') ->> 'balance_paise')::int = 40000,
  'same payment again: counted once, balance ₹400');

-- 5. purchase / challan cancel never hides a stock mismatch ------------------------------
select pg_temp.check(
  (public.pos_save_stock_doc('a0000000-0000-0000-0000-000000000030', 'purchase',
     jsonb_build_array(jsonb_build_object('variant_id', :'a', 'qty', 10, 'rate_paise', 800)), 'Shree Traders') ->> 'ok')::boolean,
  'purchase of 10 A');
select pg_temp.check(pg_temp.stock('A') = 12, 'stock 12');
select public.pos_create_bill(gen_random_uuid(), jsonb_build_array(jsonb_build_object('variant_id', :'a', 'qty', 7)), 'cash');
select pg_temp.check(
  (select r ->> 'ok' = 'false' and r ->> 'message' like '%Item A%stock 5%'
   from public.stock_docs d, public.pos_cancel_stock_doc(d.id, 'wrong bill') r where d.idempotency_key = 'a0000000-0000-0000-0000-000000000030'),
  'cancel purchase after 7 were sold (stock 5 < 10): refused with the item and stock');
select pg_temp.check(pg_temp.stock('A') = 5, 'refused cancel left stock alone (no silent 0)');
select pg_temp.check((select status = 'done' from public.stock_docs where idempotency_key = 'a0000000-0000-0000-0000-000000000030'), 'purchase still active');
select pg_temp.check(
  (public.pos_save_stock_doc('a0000000-0000-0000-0000-000000000031', 'challan_out', jsonb_build_array(jsonb_build_object('variant_id', :'a', 'qty', 5))) ->> 'ok')::boolean,
  'challan out of all 5');
select pg_temp.check(pg_temp.stock('A') = 0, 'stock 0');
select pg_temp.check(
  (select (public.pos_cancel_stock_doc(id, 'came back') ->> 'ok')::boolean from public.stock_docs where idempotency_key = 'a0000000-0000-0000-0000-000000000031'),
  'challan out can always be cancelled');
select pg_temp.check(pg_temp.stock('A') = 5, 'cancel put the 5 back');

-- 6. udhaar bill cancel reverses the sale and its paid-now exactly once -----------------
select public.pos_create_bill('a0000000-0000-0000-0000-000000000040', jsonb_build_array(jsonb_build_object('variant_id', :'b', 'qty', 2)),
  'credit', 0, 'Ramesh Kale', '9876543210', null, 3000, 'upi');
select pg_temp.check((public.pos_customer_by_phone('9876543210') ->> 'balance_paise')::int = 40000 + 10000 - 3000, 'udhaar bill ₹100, ₹30 paid now: balance ₹470');
select pg_temp.check(
  (select bool_and((public.pos_cancel_bill(id, 'x') ->> 'ok')::boolean) from public.pos_bills, generate_series(1, 2) where idempotency_key = 'a0000000-0000-0000-0000-000000000040'),
  'bill cancelled twice');
select pg_temp.check((public.pos_customer_by_phone('9876543210') ->> 'balance_paise')::int = 40000, 'khata back to ₹400 exactly (sale and paid-now reversed once)');
reset role;
select pg_temp.check((select count(*) from public.audit_log where entity = 'pos_bills') = 2, 'one audit row per cancelled bill (2 bills), none for repeats');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

-- 7. cost snapshots are history -------------------------------------------------------
select pg_temp.check((select cost_paise from public.pos_bill_items i join public.pos_bills b on b.id = i.bill_id
  where i.variant_id = :'a' and b.status = 'done' order by i.id desc limit 1) = 800, 'sale after the purchase keeps cost ₹8');
select public.pos_save_stock_doc(gen_random_uuid(), 'purchase', jsonb_build_array(jsonb_build_object('variant_id', :'a', 'qty', 1, 'rate_paise', 900)), 'Shree Traders');
select pg_temp.check((select cost_paise from public.pos_bill_items i join public.pos_bills b on b.id = i.bill_id
  where i.variant_id = :'a' and b.status = 'done' order by i.id desc limit 1) = 800, 'new purchase rate does not change old cost');
select pg_temp.check(
  (select (r -> 'totals' ->> 'missing_cost_lines')::int >= 1 from public.pos_item_profit((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) r),
  'profit report counts sale lines with no purchase rate');

-- 8. reports: website coupon larger than what was delivered never goes negative ---------
reset role;
insert into public.orders (id, idempotency_key, customer_name, phone, address_line, pincode, subtotal_paise, delivery_fee_paise,
  discount_paise, total_paise, payment_method, status, settings_snapshot, delivered_at)
values ('a1000000-0000-0000-0000-000000000001', gen_random_uuid(), 'Ravi', '9876543210', 'House 12 Main Rd', '442001',
  10000, 0, 5000, 5000, 'cod', 'delivered', '{}', now());
insert into public.order_items (order_id, variant_id, product_name, variant_label, unit_price_paise, qty, line_total_paise, is_unavailable)
values ('a1000000-0000-0000-0000-000000000001', :'b', 'B', '1', 3333, 1, 3333, false),
       ('a1000000-0000-0000-0000-000000000001', :'b', 'B', '1', 6667, 1, 6667, true);   -- 2nd line not delivered
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(
  (select bool_and((x ->> 'taxable_paise')::int >= 0 and (x ->> 'tax_paise')::int >= 0) from jsonb_array_elements(public.pos_gst_report((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) -> 'online_by_rate') x),
  'coupon bigger than delivered items: taxable and tax never negative');
select pg_temp.check(
  (select sum((x ->> 'taxable_paise')::int + (x ->> 'tax_paise')::int) = 0 from jsonb_array_elements(public.pos_gst_report((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) -> 'online_by_rate') x),
  'delivered ₹33.33 fully covered by the ₹50 coupon: ₹0 value');
reset role;
