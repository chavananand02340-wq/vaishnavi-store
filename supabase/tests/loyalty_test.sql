-- Database tests for reward points (part 38).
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
create or replace function pg_temp.bal(p_phone text) returns integer language sql as $$
  select private.loyalty_balance(id) from public.loyalty_members where phone = p_phone
$$;

insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.admin_users (user_id, role, display_name) values
  ('11111111-1111-1111-1111-111111111111', 'owner', 'Owner'),
  ('22222222-2222-2222-2222-222222222222', 'staff', 'Counter');
select value as sec from private.secrets where name = 'notify' \gset

insert into public.categories (id, name, slug, is_active) values ('c0000000-0000-0000-0000-000000000001', 'Grocery', 'grocery', true);
insert into public.products (id, category_id, name, is_active) values ('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Toor Dal', true);
insert into public.product_variants (id, product_id, label, price_paise, stock_qty, sku, gst_rate)
values ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '1 kg', 20000, 500, 'T1', 0);

-- Off by default: nothing happens.
insert into public.orders (id, idempotency_key, customer_name, phone, address_line, pincode, subtotal_paise, delivery_fee_paise,
  discount_paise, total_paise, payment_method, status, settings_snapshot)
values ('a1000000-0000-0000-0000-000000000000', gen_random_uuid(), 'Early Bird', '9000000000', 'House 1 Main Rd', '442001',
  100000, 0, 0, 100000, 'cod', 'new', '{}');
update public.orders set status = 'delivered', delivered_at = now() where id = 'a1000000-0000-0000-0000-000000000000';
select pg_temp.check((select count(*) = 0 from public.loyalty_ledger), 'switched off: no points');

update public.store_settings set loyalty_enabled = true, loyalty_points_per_100 = 3, loyalty_redeem_points = 100,
  loyalty_redeem_paise = 2500, loyalty_min_redeem = 100, loyalty_max_bill_pct = 20, loyalty_expiry_months = 12, razorpay_enabled = true where id = 1;
insert into public.loyalty_rewards (id, name, points, value_paise) values ('f0000000-0000-0000-0000-000000000001', '1 kg Shakkar', 150, 5000);

-- ---------- Website: cash on delivery earns when delivered -------------------
insert into public.orders (id, idempotency_key, customer_name, phone, customer_email, address_line, pincode, subtotal_paise, delivery_fee_paise,
  discount_paise, total_paise, payment_method, status, settings_snapshot)
values ('a1000000-0000-0000-0000-000000000001', gen_random_uuid(), 'Ravi Kumar', '9876543210', 'Ravi@Example.com', 'House 12 Main Rd', '442001',
  100000, 3000, 0, 103000, 'cod', 'new', '{}');
select pg_temp.check((select name = 'Ravi Kumar' and email = 'ravi@example.com' from public.loyalty_members where phone = '9876543210'),
  'order makes the member with name and email');
select pg_temp.check(pg_temp.bal('9876543210') = 0, 'nothing earned before delivery');
update public.orders set status = 'confirmed' where id = 'a1000000-0000-0000-0000-000000000001';
update public.orders set status = 'delivered', delivered_at = now() where id = 'a1000000-0000-0000-0000-000000000001';
select pg_temp.check(pg_temp.bal('9876543210') = 30, '₹1000 of goods = 30 points (delivery fee not counted)');
update public.orders set payment_status = 'paid' where id = 'a1000000-0000-0000-0000-000000000001';
select pg_temp.check(pg_temp.bal('9876543210') = 30, 'marking it paid later does not earn twice');

-- Online: earns when paid; coupon discount doesn't earn.
insert into public.orders (id, idempotency_key, customer_name, phone, address_line, pincode, subtotal_paise, delivery_fee_paise,
  discount_paise, total_paise, payment_method, status, settings_snapshot)
values ('a1000000-0000-0000-0000-000000000002', gen_random_uuid(), 'Ravi', '9876543210', 'House 12 Main Rd', '442001',
  50000, 0, 10000, 40000, 'online', 'new', '{}');
update public.orders set payment_status = 'paid', paid_at = now() where id = 'a1000000-0000-0000-0000-000000000002';
select pg_temp.check(pg_temp.bal('9876543210') = 42, 'online paid order: ₹400 after coupon = 12 points');
update public.orders set status = 'cancelled' where id = 'a1000000-0000-0000-0000-000000000002';
select pg_temp.check(pg_temp.bal('9876543210') = 30, 'cancelled order takes its points back');
update public.orders set status = 'cancelled' where id = 'a1000000-0000-0000-0000-000000000002';
select pg_temp.check(pg_temp.bal('9876543210') = 30, 'cancelling twice takes them back once');

-- ---------- Counter -----------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check((select (r ->> 'ok')::boolean from public.pos_create_bill('e0000000-0000-0000-0000-000000000001',
  jsonb_build_array(jsonb_build_object('variant_id', 'b0000000-0000-0000-0000-000000000001', 'qty', 5)), 'cash', 0, 'Ravi', '9876543210', null) r),
  'counter bill ₹1000 saved');
reset role;
select pg_temp.check(pg_temp.bal('9876543210') = 60, 'counter bill earns 30 points');
-- Bill without a number earns nothing.
set role authenticated;
select public.pos_create_bill('e0000000-0000-0000-0000-000000000002',
  jsonb_build_array(jsonb_build_object('variant_id', 'b0000000-0000-0000-0000-000000000001', 'qty', 1)), 'cash', 0, null, null, null);
reset role;
select pg_temp.check((select count(*) = 1 from public.loyalty_ledger where bill_id is not null), 'no number, no points');

-- Udhaar: the credit part earns when it is paid back.
insert into public.customers (id, name, phone) values ('d0000000-0000-0000-0000-000000000001', 'Sunita', '9123456780');
set role authenticated;
select pg_temp.check((select (r ->> 'ok')::boolean from public.pos_create_bill('e0000000-0000-0000-0000-000000000003',
  jsonb_build_array(jsonb_build_object('variant_id', 'b0000000-0000-0000-0000-000000000001', 'qty', 5)), 'credit', 0, 'Sunita', '9123456780', null, 20000, 'cash') r),
  'udhaar bill ₹1000 with ₹200 paid now');
reset role;
select pg_temp.check(pg_temp.bal('9123456780') = 6, 'only the ₹200 paid now earns (6 points)');
set role authenticated;
select public.pos_receive_payment('d1000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 50000, 'cash', 'part');
reset role;
select pg_temp.check(pg_temp.bal('9123456780') = 21, 'paying ₹500 of the udhaar earns 15 more');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.pos_cancel_ledger_entry((select id from public.customer_ledger where idempotency_key = 'd1000000-0000-0000-0000-000000000001'), 'typo');
reset role;
select pg_temp.check(pg_temp.bal('9123456780') = 6, 'cancelled payment takes its points back');

-- ---------- Codes ---------------------------------------------------------------
select pg_temp.check((select (r ->> 'code') = 'forbidden' from public.loyalty_issue_code('wrong', '9876543210') r), 'code needs the server secret');
select pg_temp.check((select (r ->> 'code') = 'no_email' from public.loyalty_issue_code(:'sec', '9123456780') r), 'no email, no code');
select pg_temp.check((select (r ->> 'code') = 'no_member' from public.loyalty_issue_code(:'sec', '9999999999') r), 'unknown number');
select public.loyalty_issue_code(:'sec', '9876543210') ->> 'otp' as otp \gset
select pg_temp.check(:'otp' ~ '^[0-9]{6}$', '6-digit code made');
select pg_temp.check((select (r ->> 'code') = 'wait' from public.loyalty_issue_code(:'sec', '9876543210') r), 'second code within a minute refused');
select pg_temp.check((select otp_hash <> :'otp' from public.loyalty_members where phone = '9876543210'), 'code is stored only as a hash');

set role anon;
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.loyalty_open('9876543210', '000000') r), 'wrong code refused');
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.loyalty_open('9876543210', 'abc') r), 'junk code refused');
select public.loyalty_open('9876543210', :'otp') as opened \gset
reset role;
select pg_temp.check((:'opened'::jsonb ->> 'ok')::boolean and (:'opened'::jsonb -> 'card' ->> 'points')::int = 60
  and jsonb_array_length(:'opened'::jsonb -> 'history') = 4, 'right code shows balance and history (4 entries)');
select (:'opened'::jsonb ->> 'session') as sess \gset
set role anon;
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.loyalty_open('9876543210', :'otp') r), 'a code works once');

-- ---------- Use on the website -----------------------------------------------------
select pg_temp.check((select (r ->> 'code') = 'too_few' from public.loyalty_use_web('9876543210', :'sess'::uuid, 50, null, 100000) r), 'below the minimum refused');
select pg_temp.check((select (r ->> 'code') = 'bad_code' from public.loyalty_use_web('9876543210', gen_random_uuid(), 100, null, 100000) r), 'wrong session refused');
reset role;
-- Need more points for the rest of the tests.
update public.loyalty_members set name = name where phone = '9876543210';
insert into public.loyalty_ledger (member_id, kind, points, note) select id, 'adjust', 240, 'test top-up' from public.loyalty_members where phone = '9876543210';
set role anon;
select pg_temp.check((select (r ->> 'code') = 'too_much' from public.loyalty_use_web('9876543210', :'sess'::uuid, 300, null, 10000) r),
  'points pay at most 20% of the cart');
select public.loyalty_use_web('9876543210', :'sess'::uuid, 250, null, 100000) as used \gset
reset role;
select pg_temp.check((:'used'::jsonb ->> 'points')::int = 200 and (:'used'::jsonb ->> 'value_paise')::int = 5000,
  '250 points asked → 200 used (steps of 100) = ₹50');
select (:'used'::jsonb ->> 'coupon') as cpn \gset
select pg_temp.check(pg_temp.bal('9876543210') = 100, 'balance drops while the coupon waits');
select pg_temp.check((select kind = 'flat' and value = 5000 and usage_limit = 1 and not show_in_checkout and loyalty and min_order_paise = 25000
  from public.coupons where code = :'cpn'), 'one-time hidden coupon, ₹50, needs a ₹250 cart (20%)');
select pg_temp.check((public.quote_cart(jsonb_build_array(jsonb_build_object('variant_id', 'b0000000-0000-0000-0000-000000000001', 'qty', 2)), '442001', :'cpn')
  -> 'coupon' ->> 'discount_paise')::int = 5000, 'checkout price check accepts the points coupon');

-- Not used within 2 hours: points come back by themselves.
update public.loyalty_ledger set hold_until = now() - interval '1 minute' where coupon_code = :'cpn';
select pg_temp.check(pg_temp.bal('9876543210') = 300, 'unused coupon: points back after 2 hours');
update public.loyalty_ledger set hold_until = now() + interval '1 hour' where coupon_code = :'cpn';

-- Used on an order: tied to it; cancelling the order gives the points back.
insert into public.orders (id, idempotency_key, customer_name, phone, address_line, pincode, subtotal_paise, delivery_fee_paise,
  discount_paise, total_paise, payment_method, status, settings_snapshot, coupon_code)
values ('a1000000-0000-0000-0000-000000000003', gen_random_uuid(), 'Ravi', '9876543210', 'House 12 Main Rd', '442001',
  40000, 0, 5000, 35000, 'cod', 'new', '{}', :'cpn');
update public.loyalty_ledger set hold_until = now() - interval '1 minute' where coupon_code = :'cpn' and hold_until is not null;
select pg_temp.check((select order_id = 'a1000000-0000-0000-0000-000000000003' and hold_until is null from public.loyalty_ledger where coupon_code = :'cpn'),
  'use is tied to the order (never lapses)');
select pg_temp.check(pg_temp.bal('9876543210') = 100, 'balance stays down after ordering');
update public.orders set status = 'cancelled' where id = 'a1000000-0000-0000-0000-000000000003';
select pg_temp.check(pg_temp.bal('9876543210') = 300, 'cancelled order gives the used points back');
select pg_temp.check((select not is_active from public.coupons where code = :'cpn'), 'and its points coupon is switched off');

-- ---------- Use at the counter ---------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check((select (r ->> 'card')::jsonb ->> 'points' = '300' and r ->> 'email' = 'ra•••@example.com' from public.pos_loyalty_info('9876543210') r),
  'counter sees points and a masked email');
select pg_temp.check((select (r ->> 'code') = 'bad_code' from public.pos_loyalty_use('e0000000-0000-0000-0000-000000000010', '9876543210', 100, null, 100000, '123456') r),
  'staff needs the email code');
select pg_temp.check((select (r ->> 'code') = 'need_owner' from public.pos_loyalty_use('e0000000-0000-0000-0000-000000000010', '9123456780', 100, null, 100000, null) r),
  'no email: staff must ask the owner');
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((select (r ->> 'value_paise')::int = 5000 and r ->> 'reward' = '1 kg Shakkar'
  from public.pos_loyalty_use('e0000000-0000-0000-0000-000000000010', '9876543210', null, 'f0000000-0000-0000-0000-000000000001', 100000, null) r),
  'owner uses a reward without a code');
select pg_temp.check((select (r ->> 'value_paise')::int = 2500
  from public.pos_loyalty_use('e0000000-0000-0000-0000-000000000010', '9876543210', 100, null, 100000, null) r),
  'changing it on the same bill replaces the earlier use');
reset role;
select pg_temp.check(pg_temp.bal('9876543210') = 200, 'only the latest use counts (100 points)');
set role authenticated;
select pg_temp.check((select (r ->> 'ok')::boolean from public.pos_create_bill('e0000000-0000-0000-0000-000000000010',
  jsonb_build_array(jsonb_build_object('variant_id', 'b0000000-0000-0000-0000-000000000001', 'qty', 5)), 'cash', 2500, 'Ravi', '9876543210', null) r),
  'bill saved with ₹25 points discount');
reset role;
select pg_temp.check((select count(*) = 2 from public.loyalty_ledger l join public.pos_bills b on b.id = l.bill_id
  where b.idempotency_key = 'e0000000-0000-0000-0000-000000000010' and l.kind = 'redeem'), 'uses tied to the saved bill');
select pg_temp.check(pg_temp.bal('9876543210') = 229, 'bill of ₹975 earns 29 points on top');
set role authenticated;
select public.pos_cancel_bill((select id from public.pos_bills where idempotency_key = 'e0000000-0000-0000-0000-000000000010'), 'wrong');
reset role;
select pg_temp.check(pg_temp.bal('9876543210') = 300, 'cancelled bill: earned points off, used points back');
set role authenticated;
select pg_temp.check((select (r ->> 'code') = 'saved' from public.pos_loyalty_use('e0000000-0000-0000-0000-000000000010', '9876543210', 100, null, 100000, null) r),
  'a saved bill can''t get points');
select public.pos_loyalty_use('e0000000-0000-0000-0000-000000000011', '9876543210', 100, null, 100000, null);
select pg_temp.check((select (r ->> 'removed')::int = 1 from public.pos_loyalty_unuse('e0000000-0000-0000-0000-000000000011') r), 'points taken off a bill');
reset role;
select pg_temp.check(pg_temp.bal('9876543210') = 300, 'and back in the balance');

-- ---------- Email after earning ------------------------------------------------
select public.loyalty_for_notify(:'sec', '9876543210') as n1 \gset
select pg_temp.check((:'n1'::jsonb ->> 'ok')::boolean and :'n1'::jsonb ->> 'email' = 'ravi@example.com'
  and (:'n1'::jsonb ->> 'balance')::int = 300 and jsonb_typeof(:'n1'::jsonb -> 'next_reward') = 'null', 'points email data (no reward left to reach)');
select pg_temp.check((select (public.loyalty_for_notify(:'sec', '9876543210') ->> 'code') = 'nothing'), 'each earning is emailed once');
select pg_temp.check((select (public.loyalty_for_notify('x', '9876543210') ->> 'code') = 'forbidden'), 'email data needs the secret');

-- ---------- Expiry ---------------------------------------------------------------
update public.loyalty_members set last_activity_at = now() - interval '13 months' where phone = '9123456780';
set role authenticated;
select pg_temp.check((select (r -> 'card' ->> 'points')::int = 0 from public.pos_loyalty_info('9123456780') r), 'no purchase for 12 months: points expire');
reset role;
select pg_temp.check((select count(*) = 1 from public.loyalty_ledger l join public.loyalty_members m on m.id = l.member_id
  where m.phone = '9123456780' and l.kind = 'expire' and l.points = -6), 'expiry is written down');

-- ---------- Owner -------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((select (r -> 'summary' ->> 'members')::int = 2 and (r -> 'summary' ->> 'points_out')::int = 300
  and (r -> 'summary' ->> 'value_out_paise')::int = 7500 from public.loyalty_members_list() r), 'owner list: members and points outstanding (₹75)');
select pg_temp.check((select (r ->> 'total')::int = 1 from public.loyalty_members_list('ravi') r), 'search by name');
select pg_temp.check((select (r ->> 'total')::int = 1 from public.loyalty_members_list('91234') r), 'search by number');
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.loyalty_adjust((select id from public.loyalty_members where phone = '9123456780'), -5, 'oops') r),
  'can''t take more than the balance');
select pg_temp.check((select (r ->> 'points')::int = 310 from public.loyalty_adjust((select id from public.loyalty_members where phone = '9876543210'), 10, 'Diwali gift') r),
  'owner gives points with a reason');
select pg_temp.check((select count(*) = 1 from public.audit_log where action = 'loyalty_adjust'), 'audited');
update public.loyalty_members set email = 'new@example.com' where phone = '9123456780';
select pg_temp.check((select email = 'new@example.com' from public.loyalty_members where phone = '9123456780'), 'owner corrects an email');
select pg_temp.check(pg_temp.fails($$select otp_hash from public.loyalty_members$$), 'owner can''t read code hashes');
select pg_temp.check(pg_temp.fails($$insert into public.loyalty_ledger (member_id, kind, points) select id, 'adjust', 999 from public.loyalty_members limit 1$$),
  'nobody writes points directly');

-- Staff and strangers -------------------------------------------------------------------
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check((select count(*) = 0 from public.loyalty_members), 'staff can''t list members');
select pg_temp.check(pg_temp.fails($$select public.loyalty_members_list()$$), 'staff can''t open the owner list');
select pg_temp.check(pg_temp.fails($$select public.loyalty_adjust((select id from public.loyalty_members limit 1), 100, 'mine now')$$), 'staff can''t give points');
reset role;
set role anon;
select pg_temp.check(pg_temp.fails($$select * from public.loyalty_members$$), 'public can''t read members');
select pg_temp.check(pg_temp.fails($$select * from public.loyalty_ledger$$), 'public can''t read points');
select pg_temp.check(pg_temp.fails($$select public.pos_loyalty_info('9876543210')$$), 'public can''t look up a number');
select pg_temp.check((select count(*) = 1 from public.loyalty_rewards), 'public sees the reward list');

-- Offers: yes after the order, and unsubscribe.
reset role;
select public_token as tok from public.orders where id = 'a1000000-0000-0000-0000-000000000001' \gset
set role anon;
select pg_temp.check((select public.loyalty_join(:'tok'::uuid, true)), 'customer says yes to offers');
reset role;
select pg_temp.check((select promo_ok from public.loyalty_members where phone = '9876543210'), 'promo yes saved');
select unsub_token as unsub from public.loyalty_members where phone = '9876543210' \gset
set role anon;
select pg_temp.check((select public.loyalty_unsubscribe(:'unsub'::uuid)), 'unsubscribe link works');
reset role;
select pg_temp.check((select not promo_ok from public.loyalty_members where phone = '9876543210'), 'no more offers');
