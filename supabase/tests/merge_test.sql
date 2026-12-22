-- Database tests: joining two reward accounts (part 38) and coupons by customer (part 39).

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
create or replace function pg_temp.bal(p_phone text) returns integer language sql as $$
  select private.loyalty_balance(private.loyalty_find(p_phone))
$$;
create or replace function pg_temp.mid(p_phone text) returns uuid language sql as $$
  select id from public.loyalty_members where phone = p_phone
$$;
create or replace function pg_temp.order_(p_id uuid, p_phone text, p_name text, p_email text, p_paise integer, p_coupon text, p_discount integer)
returns void language sql as $$
  insert into public.orders (id, idempotency_key, customer_name, phone, customer_email, address_line, pincode, subtotal_paise, delivery_fee_paise,
    discount_paise, total_paise, payment_method, status, settings_snapshot, coupon_code)
  values (p_id, gen_random_uuid(), p_name, p_phone, p_email, 'House 1 Main Rd', '442001', p_paise, 0, p_discount, p_paise - p_discount, 'cod', 'new', '{}', p_coupon);
  update public.orders set status = 'delivered', delivered_at = now() where id = p_id;
$$;

insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.admin_users (user_id, role, display_name) values
  ('11111111-1111-1111-1111-111111111111', 'owner', 'Owner'),
  ('22222222-2222-2222-2222-222222222222', 'staff', 'Counter');
select value as sec from private.secrets where name = 'notify' \gset
update public.store_settings set loyalty_enabled = true, loyalty_points_per_100 = 3, loyalty_redeem_points = 100,
  loyalty_redeem_paise = 2500, loyalty_min_redeem = 100, loyalty_max_bill_pct = 20, loyalty_expiry_months = 12 where id = 1;
insert into public.coupons (code, kind, value, description) values ('DIWALI50', 'flat', 5000, 'Diwali'), ('NEW10', 'percent', 10, 'New');

-- Same customer, two numbers, same email.
select pg_temp.order_('a2000000-0000-0000-0000-000000000001', '9876543210', 'Ravi Kumar', 'ravi@example.com', 400000, 'DIWALI50', 5000);
select pg_temp.order_('a2000000-0000-0000-0000-000000000002', '9123456780', 'Ravi K', 'Ravi@Example.com', 200000, 'DIWALI50', 5000);
select pg_temp.order_('a2000000-0000-0000-0000-000000000003', '9123456780', 'Ravi K', null, 100000, 'NEW10', 10000);
select pg_temp.order_('a2000000-0000-0000-0000-000000000004', '9822012345', 'Amit', 'amit@example.com', 100000, null, 0);
select pg_temp.check(pg_temp.bal('9876543210') = 118 and pg_temp.bal('9123456780') = 85, 'two accounts with points (118 and 85)');

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((select jsonb_array_length(r) = 1 and jsonb_array_length(r -> 0 -> 'members') = 2 and r -> 0 ->> 'email' = 'ravi@example.com'
  from public.loyalty_duplicates() r), 'same email on two numbers is suggested');

-- Coupons by customer ---------------------------------------------------------------
select pg_temp.check((select (r -> 'summary' ->> 'customers')::int = 2 and (r -> 'summary' ->> 'uses')::int = 3
  and (r -> 'summary' ->> 'discount_paise')::int = 20000 and (r ->> 'total')::int = 3 from public.coupon_customers() r),
  'coupons by customer: 2 customers, 3 uses, ₹200 off (Amit listed for points only)');
select pg_temp.check((select x ->> 'phone' = '9123456780' and (x ->> 'uses')::int = 2 and (x ->> 'discount_paise')::int = 15000
  and jsonb_array_length(x -> 'codes') = 2 and (x ->> 'points')::int = 85
  from public.coupon_customers() r, jsonb_array_elements(r -> 'rows') x where x ->> 'phone' = '9123456780'), 'per number: codes, discount and points');
select pg_temp.check((select (r ->> 'total')::int = 2 from public.coupon_customers(null, 'diwali50') r), 'who used one coupon');
select pg_temp.check((select (r ->> 'total')::int = 1 from public.coupon_customers('NEW1') r), 'search by coupon code');
select pg_temp.check((select (r ->> 'total')::int = 1 from public.coupon_customers('98220') r), 'search by number');
reset role;
update public.orders set status = 'cancelled' where id = 'a2000000-0000-0000-0000-000000000003';
set role authenticated;
select pg_temp.check((select (r -> 'summary' ->> 'uses')::int = 2 from public.coupon_customers() r), 'cancelled orders don''t count');

-- Merge ---------------------------------------------------------------------------------
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.loyalty_merge(pg_temp.mid('9876543210'), pg_temp.mid('9876543210')) r), 'can''t join a number to itself');
select pg_temp.check((select (r ->> 'ok')::boolean and (r ->> 'points')::int = 118 + 58 and (r ->> 'moved')::int = 58
  from public.loyalty_merge(pg_temp.mid('9876543210'), pg_temp.mid('9123456780')) r), 'joined: points add up');
reset role;
select pg_temp.check(pg_temp.bal('9123456780') = 176 and pg_temp.bal('9876543210') = 176, 'both numbers now show the same account');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((select (r ->> 'total')::int = 2 from public.loyalty_members_list() r), 'owner list shows one account for the two numbers');
select pg_temp.check((select (r ->> 'total')::int = 1 and r -> 'rows' -> 0 ->> 'phone' = '9876543210' from public.loyalty_members_list('91234') r),
  'searching the old number finds the kept account');
select pg_temp.check((select r -> 'other_phones' = '["9123456780"]'::jsonb and jsonb_array_length(r -> 'history') = 4 from public.loyalty_member_detail(pg_temp.mid('9876543210')) r),
  'history moved, old number listed');
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.loyalty_merge(pg_temp.mid('9822012345'), pg_temp.mid('9123456780')) r),
  'an already-joined number can''t be joined again');
select pg_temp.check((select count(*) = 1 from public.audit_log where action = 'loyalty_merge'), 'merge is audited');
select pg_temp.check((select jsonb_array_length(r) = 0 from public.loyalty_duplicates() r), 'no more duplicates');

reset role;
-- New order on the old number earns into the kept account.
select pg_temp.order_('a2000000-0000-0000-0000-000000000005', '9123456780', 'Ravi K', null, 100000, null, 0);
select pg_temp.check(pg_temp.bal('9876543210') = 206, 'old number keeps earning into the joined account');
select pg_temp.check((select count(*) = 0 from public.loyalty_ledger where member_id = pg_temp.mid('9123456780')), 'nothing left on the old account');
-- Codes and the counter work with the old number.
select pg_temp.check((select (r ->> 'ok')::boolean and r ->> 'email' like 'ra%' from public.loyalty_issue_code(:'sec', '9123456780') r), 'code by the old number goes to the account email');
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check((select (r -> 'card' ->> 'points')::int = 206 from public.pos_loyalty_info('9123456780') r), 'counter sees the joined points on the old number');
select pg_temp.check(pg_temp.fails($$select public.loyalty_merge(gen_random_uuid(), gen_random_uuid())$$), 'staff can''t join accounts');
select pg_temp.check(pg_temp.fails($$select public.coupon_customers()$$), 'staff can''t see coupons by customer');
reset role;
set role anon;
select pg_temp.check(pg_temp.fails($$select public.loyalty_duplicates()$$), 'public can''t see duplicates');
reset role;
