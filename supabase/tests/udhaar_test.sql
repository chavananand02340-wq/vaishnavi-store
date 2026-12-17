-- Database tests for udhaar (customer khata). Run on a throwaway database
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
select public.pos_import_items('[{"code":"1001","name":"Parle-G Biscuit 250g","gst":18,"mrp":2500,"price":2500,"stock":100}]');
select id as parle from public.product_variants where sku = '1001' \gset

-- counter staff ---------------------------------------------------------------
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(
  public.pos_create_bill(gen_random_uuid(), jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 2)), 'credit') ->> 'ok' = 'false',
  'udhaar bill without name and mobile refused');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1001') = 100, 'refused udhaar bill took no stock');

select pg_temp.check(
  (public.pos_create_bill('e0000000-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 20)),
     'credit', 0, 'Ramesh Kale', '98765 43210') -> 'bill' ->> 'payment_mode') = 'credit',
  'udhaar bill saved');
select pg_temp.check(
  (select c.name = 'Ramesh Kale' and (public.pos_customer_by_phone('9876543210') ->> 'balance_paise')::int = 50000 from public.customers c where phone = '9876543210'),
  'customer created from the bill; khata shows ₹500 due');
select pg_temp.check(
  (public.pos_create_bill('e0000000-0000-0000-0000-000000000002', jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 8)),
     'credit', 0, 'Ramesh', '9876543210', null, 5000, 'upi') ->> 'ok')::boolean,
  'second udhaar bill with ₹50 paid now (UPI)');
select pg_temp.check((select (public.pos_customer_by_phone('9876543210') ->> 'balance_paise')::int = 50000 + 20000 - 5000 and name = 'Ramesh Kale' from public.customers where phone = '9876543210'),
  'balance = 500 + 200 − 50; existing name kept');
select pg_temp.check(
  public.pos_create_bill(gen_random_uuid(), jsonb_build_array(jsonb_build_object('variant_id', :'parle', 'qty', 1)), 'credit', 0, 'Ramesh', '9876543210', null, 9999) ->> 'ok' = 'false',
  'paid now more than the bill is refused');
select pg_temp.check((select stock_qty from public.product_variants where sku = '1001') = 72, 'refused bill took no stock');
select pg_temp.check((select count(*) from public.pos_bills) = 2, 'refused bill not saved');

select c.id as ramesh from public.customers c where phone = '9876543210' \gset
select pg_temp.check(
  (public.pos_receive_payment('d0000000-0000-0000-0000-000000000001', :'ramesh', 30000, 'cash', 'part payment') ->> 'balance_paise')::int = 35000,
  'staff records ₹300 received; balance ₹350');
select pg_temp.check(
  (public.pos_receive_payment('d0000000-0000-0000-0000-000000000001', :'ramesh', 30000, 'cash') ->> 'balance_paise')::int = 35000,
  'same payment sent twice is counted once');
select pg_temp.check(public.pos_receive_payment(gen_random_uuid(), :'ramesh', 0, 'cash') ->> 'ok' = 'false', 'zero payment refused');
select pg_temp.check(public.pos_receive_payment(null, :'ramesh', 1000, 'cash') ->> 'ok' = 'false', 'payment without a key refused (no unguarded duplicates)');
select pg_temp.check((public.pos_customer_by_phone('9876543210') ->> 'balance_paise')::int = 35000, 'refused payment changed nothing');

select pg_temp.check(
  (select (s ->> 'balance_paise')::int = 35000 and jsonb_array_length(s -> 'entries') = 4
      and (s -> 'entries' -> 3 ->> 'running_paise')::int = 35000
      and (s -> 'entries' -> 0 ->> 'bill_no')::int = 1
   from public.pos_customer_statement(:'ramesh') s),
  'statement: 4 entries with running balance');
select pg_temp.check(
  (select (r ->> 'due_paise')::int = 35000 and (r ->> 'due_customers')::int = 1 and (r -> 'rows' -> 0 ->> 'name') = 'Ramesh Kale'
   from public.pos_customers() r),
  'customer list: who owes how much');
select pg_temp.check(
  (select (r ->> 'balance_paise')::int = 35000 and (r ->> 'customer_id')::uuid = :'ramesh'
   from public.pos_customer_by_phone('9876543210') r),
  'counter sees the udhaar balance when the mobile is typed');
select pg_temp.check(
  (select (s ->> 'credit_paise')::int = 70000 and (s ->> 'received_cash_paise')::int = 30000 and (s ->> 'received_upi_paise')::int = 5000
      and (s ->> 'cash_paise')::int = 0
   from public.pos_day_summary() s),
  'day summary: udhaar given and money received by mode');
select pg_temp.check(pg_temp.fails($$select public.pos_ledger_entry(gen_random_uuid(), '$$ || :'ramesh' || $$', 'opening', 1000)$$), 'staff cannot add opening balance');
select pg_temp.check(pg_temp.fails($$select public.pos_cancel_ledger_entry(1, 'mistake')$$), 'staff cannot cancel khata entries');
select pg_temp.check(pg_temp.fails('insert into public.customer_ledger (customer_id, kind, amount_paise) values (''' || :'ramesh' || ''', ''adjust'', -100)'),
  'staff cannot write the khata directly');
select pg_temp.check(
  (public.pos_save_customer(null, 'Sunita Patil', '9822012345') ->> 'ok')::boolean, 'staff adds a new customer');
select pg_temp.check(public.pos_save_customer(null, 'Someone', '9822012345') ->> 'ok' = 'false', 'mobile number must be unique');

-- owner --------------------------------------------------------------------------
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select c.id as sunita from public.customers c where phone = '9822012345' \gset
select pg_temp.check(
  (public.pos_ledger_entry('d0000000-0000-0000-0000-000000000002', :'sunita', 'opening', 120000, 'From old register') ->> 'balance_paise')::int = 120000,
  'owner adds opening balance from the old register');
select pg_temp.check(public.pos_ledger_entry(gen_random_uuid(), :'sunita', 'adjust', -50, '') ->> 'ok' = 'false', 'correction needs a reason');
select pg_temp.check(
  (public.pos_ledger_entry(gen_random_uuid(), :'sunita', 'adjust', -50, 'Round off') ->> 'balance_paise')::int = 119950, 'owner rounds off ₹0.50');
select pg_temp.check(
  (select public.pos_cancel_ledger_entry(id, 'typed wrong') ->> 'ok' = 'false' from public.customer_ledger where kind = 'sale' limit 1),
  'bill entries can''t be cancelled from the khata');
select pg_temp.check(
  (select (public.pos_cancel_ledger_entry(id, 'entered twice') ->> 'balance_paise')::int = 65000
   from public.customer_ledger where idempotency_key = 'd0000000-0000-0000-0000-000000000001'),
  'owner cancels a wrong payment: balance back to ₹650');
select pg_temp.check(
  (select (public.pos_cancel_ledger_entry(id, 'entered twice') ->> 'already')::boolean
   from public.customer_ledger where idempotency_key = 'd0000000-0000-0000-0000-000000000001'),
  'cancelling it again does nothing');
reset role;
select pg_temp.check((select count(*) from public.audit_log where entity = 'customer_ledger') = 1, 'only one audit entry for that cancel');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(public.pos_ledger_entry(null, :'sunita', 'opening', 100) ->> 'ok' = 'false', 'opening balance without a key refused');
select pg_temp.check(
  (select (public.pos_cancel_bill(id, 'returned') ->> 'ok')::boolean from public.pos_bills where idempotency_key = 'e0000000-0000-0000-0000-000000000002'),
  'owner cancels the second udhaar bill');
select pg_temp.check((public.pos_customer_by_phone('9876543210') ->> 'balance_paise')::int = 50000, 'bill cancel removes it and its payment from the khata: ₹500 left');
select pg_temp.check(
  (select count(*) = 3 from public.customer_ledger where customer_id = :'ramesh' and status = 'cancelled'),
  'nothing deleted: cancelled entries stay in the history');
select pg_temp.check(
  (public.pos_save_customer(:'sunita', 'Sunita Patil', '9822012345', 'Ramnagar', 200000, 'pays on the 1st') ->> 'ok')::boolean,
  'owner edits a customer');
select pg_temp.check((select credit_limit_paise = 200000 and address = 'Ramnagar' from public.customers where id = :'sunita'), 'credit limit and address saved');
select pg_temp.check(
  (select (r ->> 'total')::int = 0 from public.pos_customers('ramnagar', 'all') r)
  and (select (r ->> 'total')::int = 1 from public.pos_customers('9822', 'all') r)
  and (select (r ->> 'total')::int = 1 from public.pos_customers('sunita', 'all') r),
  'search by name or mobile');
reset role;
