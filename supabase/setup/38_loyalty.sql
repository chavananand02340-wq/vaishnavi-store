-- Vaishnavi Store setup — part 38: reward points
-- Run in Supabase → SQL Editor after parts 1–37. Safe to run again. Deletes nothing.
--
-- How it works
--  * A customer's points live on their MOBILE NUMBER (website orders, counter bills and
--    udhaar all use the number). The email is optional: it gets the order and points
--    emails, the code for using points, and offers if the customer ticked "send offers".
--  * Earn: every ₹100 of goods = N points (owner sets N; delivery fee doesn't count).
--      website order → when it is paid (online / UPI) or delivered (cash on delivery)
--      counter bill  → when the bill is saved (the udhaar part when it is paid back)
--    Cancelled orders and bills take their points back.
--  * Use: N points = ₹X off (owner sets), or a named reward from the owner's list
--    ("1 kg Shakkar = 500 points"). Always checked with a 6-digit code sent to the
--    customer's email; the owner can skip the code at the counter.
--      website → a one-time coupon only that customer can use (the checkout's coupon
--                code then handles discount and GST as for any coupon)
--      counter → a discount on the bill being made
--    A use that isn't followed by an order/bill within 2 hours (website) or 6 hours
--    (counter) gives the points back by itself.
--  * Points expire when the customer hasn't bought anything for N months (owner sets).
--  * Every change is a row in loyalty_ledger; nothing is ever deleted.

-- ---------- Settings (owner, Admin → Settings → Reward points) ----------
alter table public.store_settings add column if not exists loyalty_enabled boolean not null default false;
alter table public.store_settings add column if not exists loyalty_points_per_100 numeric(6,2) not null default 3
  check (loyalty_points_per_100 >= 0 and loyalty_points_per_100 <= 100);
alter table public.store_settings add column if not exists loyalty_redeem_points integer not null default 100
  check (loyalty_redeem_points between 1 and 100000);
alter table public.store_settings add column if not exists loyalty_redeem_paise integer not null default 2500
  check (loyalty_redeem_paise between 1 and 10000000);
alter table public.store_settings add column if not exists loyalty_min_redeem integer not null default 100
  check (loyalty_min_redeem between 1 and 100000);
alter table public.store_settings add column if not exists loyalty_max_bill_pct integer not null default 20
  check (loyalty_max_bill_pct between 1 and 100);
alter table public.store_settings add column if not exists loyalty_expiry_months integer not null default 12
  check (loyalty_expiry_months between 0 and 120);   -- 0 = never
alter table public.store_settings add column if not exists loyalty_on_web boolean not null default true;
alter table public.store_settings add column if not exists loyalty_on_counter boolean not null default true;
alter table public.store_settings add column if not exists loyalty_on_credit boolean not null default true;

-- ---------- Members (one per mobile number) ----------------------------------
create table if not exists public.loyalty_members (
  id               uuid primary key default gen_random_uuid(),
  phone            text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  name             text check (length(name) <= 80),
  email            text check (email is null or (length(email) <= 120 and email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')),
  promo_ok         boolean not null default false,       -- ticked "send me offers"
  promo_changed_at timestamptz,
  unsub_token      uuid not null default gen_random_uuid() unique,
  otp_hash         text,
  otp_expires_at   timestamptz,
  otp_tries        integer not null default 0,
  otp_sent_at      timestamptz,
  otp_sent_count   integer not null default 0,           -- codes sent in the current hour
  session_hash     text,                                  -- after the code: 15 minutes to use points
  session_expires_at timestamptz,
  last_activity_at timestamptz not null default now(),   -- last earn or use (expiry clock)
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists loyalty_members_email_idx on public.loyalty_members (lower(email));
drop trigger if exists loyalty_members_updated_at on public.loyalty_members;
create trigger loyalty_members_updated_at before update on public.loyalty_members
  for each row execute function public.tg_set_updated_at();

create table if not exists public.loyalty_ledger (
  id           bigint generated always as identity primary key,
  member_id    uuid not null references public.loyalty_members (id) on delete restrict,
  kind         text not null check (kind in ('earn', 'redeem', 'reverse', 'expire', 'adjust')),
  points       integer not null check (points <> 0),
  order_id     uuid references public.orders (id) on delete restrict,
  bill_id      uuid references public.pos_bills (id) on delete restrict,
  udhaar_id    bigint references public.customer_ledger (id) on delete restrict,
  bill_key     uuid,              -- counter use: the bill being made (linked when it is saved)
  coupon_code  text,              -- website use: the one-time coupon
  hold_until   timestamptz,       -- a use not linked to an order/bill by then gives points back
  value_paise  integer check (value_paise >= 0),
  reward_name  text check (length(reward_name) <= 80),
  reverses     bigint references public.loyalty_ledger (id),
  note         text check (length(note) <= 200),
  at           timestamptz not null default now(),
  notified_at  timestamptz,       -- points email sent
  created_by   uuid,
  constraint loyalty_sign check (
    (kind = 'earn' and points > 0) or (kind in ('redeem', 'expire') and points < 0) or kind in ('reverse', 'adjust'))
);
create index if not exists loyalty_ledger_member_idx on public.loyalty_ledger (member_id, at);
create index if not exists loyalty_ledger_order_idx on public.loyalty_ledger (order_id) where order_id is not null;
create index if not exists loyalty_ledger_bill_idx on public.loyalty_ledger (bill_id) where bill_id is not null;
create index if not exists loyalty_ledger_key_idx on public.loyalty_ledger (bill_key) where bill_key is not null;
create index if not exists loyalty_ledger_coupon_idx on public.loyalty_ledger (coupon_code) where coupon_code is not null;
-- Each order, bill and udhaar payment earns once.
create unique index if not exists loyalty_earn_order_once on public.loyalty_ledger (order_id) where kind = 'earn' and order_id is not null;
create unique index if not exists loyalty_earn_bill_once on public.loyalty_ledger (bill_id) where kind = 'earn' and bill_id is not null;
create unique index if not exists loyalty_earn_udhaar_once on public.loyalty_ledger (udhaar_id) where kind = 'earn' and udhaar_id is not null;
-- Each entry is reversed at most once.
create unique index if not exists loyalty_reverse_once on public.loyalty_ledger (reverses) where reverses is not null;

create table if not exists public.loyalty_rewards (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(name) between 2 and 80),
  points      integer not null check (points between 1 and 1000000),
  value_paise integer not null check (value_paise between 1 and 10000000),  -- discount it gives
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

-- One-time coupons made from points are marked so they can be found and returned.
alter table public.coupons add column if not exists loyalty boolean not null default false;
alter table public.loyalty_members add column if not exists session_hash text;
alter table public.loyalty_members add column if not exists session_expires_at timestamptz;
-- Two numbers of one customer: the owner merges them; the old number's points go to the kept one.
alter table public.loyalty_members add column if not exists merged_into uuid references public.loyalty_members (id) on delete restrict;
create index if not exists loyalty_members_merged_idx on public.loyalty_members (merged_into) where merged_into is not null;

alter table public.loyalty_members enable row level security;
alter table public.loyalty_ledger enable row level security;
alter table public.loyalty_rewards enable row level security;
drop policy if exists loyalty_members_owner on public.loyalty_members;
create policy loyalty_members_owner on public.loyalty_members for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
drop policy if exists loyalty_ledger_owner_read on public.loyalty_ledger;
create policy loyalty_ledger_owner_read on public.loyalty_ledger for select to authenticated using (public.is_owner());
drop policy if exists loyalty_rewards_read on public.loyalty_rewards;
create policy loyalty_rewards_read on public.loyalty_rewards for select to anon, authenticated using (is_active or public.is_owner());
drop policy if exists loyalty_rewards_owner on public.loyalty_rewards;
create policy loyalty_rewards_owner on public.loyalty_rewards for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
revoke all on public.loyalty_members, public.loyalty_ledger from anon;
revoke insert, update, delete, truncate on public.loyalty_ledger from authenticated;  -- only through functions
revoke insert, update, delete, truncate on public.loyalty_rewards from anon;
grant select on public.loyalty_rewards to anon, authenticated;
grant insert, update, delete on public.loyalty_rewards to authenticated;
-- The owner reads and corrects members (RLS: owner only); codes and tokens never leave the database.
revoke select, update on public.loyalty_members from authenticated;
grant select (id, phone, name, email, promo_ok, promo_changed_at, last_activity_at, created_at, updated_at, merged_into)
  on public.loyalty_members to authenticated;
grant update (name, email, promo_ok, promo_changed_at) on public.loyalty_members to authenticated;
grant select on public.loyalty_ledger to authenticated;

-- ---------- Helpers ---------------------------------------------------------
-- Points that count now: uses that were never followed by an order/bill are back.
create or replace function private.loyalty_balance(p_member uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.points), 0)::integer
  from public.loyalty_ledger l
  where l.member_id = p_member
    and not (l.kind = 'redeem' and l.order_id is null and l.bill_id is null
             and l.hold_until is not null and l.hold_until < now())
    -- a use that lapsed must not be cancelled out twice by its own "reverse"
    and not (l.kind = 'reverse' and exists (
             select 1 from public.loyalty_ledger r where r.id = l.reverses and r.kind = 'redeem'
               and r.order_id is null and r.bill_id is null and r.hold_until is not null and r.hold_until < now()))
$$;

create or replace function private.loyalty_points_for(p_paise bigint)
returns integer language sql stable security definer set search_path = '' as $$
  select greatest(0, floor(greatest(p_paise, 0) * s.loyalty_points_per_100 / 10000.0))::integer
  from public.store_settings s where s.id = 1
$$;

-- The account a mobile number belongs to (follows a merge).
create or replace function private.loyalty_find(p_phone text)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(merged_into, id) from public.loyalty_members where phone = p_phone
$$;

-- Find or make the member for a mobile number; fills name and email when given.
create or replace function private.loyalty_member(p_phone text, p_name text default null, p_email text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  if p_phone is null or p_phone !~ '^[6-9][0-9]{9}$' then return null; end if;
  if v_email is not null and (length(v_email) > 120 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') then
    v_email := null;
  end if;
  insert into public.loyalty_members (phone, name, email)
  values (p_phone, left(nullif(trim(coalesce(p_name, '')), ''), 80), v_email)
  on conflict (phone) do update
    set name = coalesce(excluded.name, public.loyalty_members.name),
        email = coalesce(excluded.email, public.loyalty_members.email)
  returning coalesce(merged_into, id) into v_id;
  -- A merged number: fill the kept account's empty name/email.
  update public.loyalty_members k
     set name = coalesce(k.name, left(nullif(trim(coalesce(p_name, '')), ''), 80)), email = coalesce(k.email, v_email)
   where k.id = v_id and k.phone <> p_phone and (k.name is null or k.email is null);
  return v_id;
end $$;

-- Expire points of customers who haven't bought for the set months.
create or replace function private.loyalty_settle(p_member uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_months integer;
  v_last timestamptz;
  v_bal integer;
begin
  select loyalty_expiry_months into v_months from public.store_settings where id = 1;
  if coalesce(v_months, 0) = 0 then return; end if;
  select last_activity_at into v_last from public.loyalty_members where id = p_member for update;
  if v_last is null or v_last > now() - make_interval(months => v_months) then return; end if;
  v_bal := private.loyalty_balance(p_member);
  if v_bal > 0 then
    insert into public.loyalty_ledger (member_id, kind, points, note)
    values (p_member, 'expire', -v_bal, format('No purchase for %s months', v_months));
  end if;
end $$;

create or replace function private.loyalty_earn(p_member uuid, p_points integer, p_order uuid, p_bill uuid, p_udhaar bigint, p_value bigint, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_member is null or coalesce(p_points, 0) <= 0 then return; end if;
  perform private.loyalty_settle(p_member);   -- old points expire before new ones count
  insert into public.loyalty_ledger (member_id, kind, points, order_id, bill_id, udhaar_id, value_paise, note)
  values (p_member, 'earn', p_points, p_order, p_bill, p_udhaar, least(p_value, 2147483647)::integer, p_note)
  on conflict do nothing;
  if found then
    update public.loyalty_members set last_activity_at = now() where id = p_member;
  end if;
end $$;

-- Undo everything an order / bill / udhaar payment did (points earned come back off,
-- points used come back on). Each entry is undone once.
create or replace function private.loyalty_undo(p_order uuid, p_bill uuid, p_udhaar bigint, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.loyalty_ledger (member_id, kind, points, order_id, bill_id, udhaar_id, reverses, note)
  select l.member_id, 'reverse', -l.points, l.order_id, l.bill_id, l.udhaar_id, l.id, p_note
  from public.loyalty_ledger l
  where l.kind in ('earn', 'redeem')
    and ((p_order is not null and l.order_id = p_order)
      or (p_bill is not null and l.bill_id = p_bill)
      or (p_udhaar is not null and l.udhaar_id = p_udhaar))
    and not exists (select 1 from public.loyalty_ledger r where r.reverses = l.id)
  on conflict do nothing;
end $$;

-- ---------- Website orders ---------------------------------------------------
create or replace function private.tg_loyalty_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s public.store_settings;
  v_member uuid;
  v_goods bigint;
begin
  select * into s from public.store_settings where id = 1;

  if tg_op = 'INSERT' then
    -- The order used a points coupon: tie the use to this order (it no longer lapses).
    if new.coupon_code is not null then
      update public.loyalty_ledger set order_id = new.id, hold_until = null
       where coupon_code = new.coupon_code and kind = 'redeem' and order_id is null;
    end if;
    if s.loyalty_enabled then
      perform private.loyalty_member(new.phone, new.customer_name, new.customer_email);
    end if;
    return new;
  end if;

  -- Cancelled: earned points off, used points back, the points coupon can't be used again.
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    perform private.loyalty_undo(new.id, null, null, 'Order cancelled');
    if new.coupon_code is not null then
      update public.coupons set is_active = false where code = new.coupon_code and loyalty;
    end if;
    return new;
  end if;

  -- Paid (online / UPI) or delivered (cash on delivery): earn once.
  if s.loyalty_enabled and s.loyalty_on_web and new.status <> 'cancelled'
     and ((new.payment_status = 'paid' and old.payment_status is distinct from 'paid')
       or (new.status = 'delivered' and old.status is distinct from 'delivered')) then
    v_member := private.loyalty_member(new.phone, new.customer_name, new.customer_email);
    v_goods := new.subtotal_paise - coalesce(new.discount_paise, 0);
    perform private.loyalty_earn(v_member, private.loyalty_points_for(v_goods), new.id, null, null, v_goods,
                                 'Website order #' || new.order_no);
  end if;
  return new;
end $$;
drop trigger if exists orders_loyalty_ins on public.orders;
create trigger orders_loyalty_ins after insert on public.orders
  for each row execute function private.tg_loyalty_order();
drop trigger if exists orders_loyalty_upd on public.orders;
create trigger orders_loyalty_upd after update of status, payment_status on public.orders
  for each row execute function private.tg_loyalty_order();

-- ---------- Counter bills ----------------------------------------------------
-- Runs at the end of the bill's transaction (deferred) so the udhaar part is known.
create or replace function private.tg_loyalty_bill()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s public.store_settings;
  v_member uuid;
  v_credit bigint := 0;
  v_paid bigint;
begin
  if tg_op = 'UPDATE' then
    if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
      perform private.loyalty_undo(null, new.id, null, 'Bill cancelled');
    end if;
    return new;
  end if;

  -- Points used on this bill: tie them to it.
  update public.loyalty_ledger set bill_id = new.id, hold_until = null
   where bill_key = new.idempotency_key and kind = 'redeem' and bill_id is null;

  select * into s from public.store_settings where id = 1;
  if not (s.loyalty_enabled and s.loyalty_on_counter) or new.phone is null or new.status <> 'done' then
    return new;
  end if;
  if to_regclass('public.customer_ledger') is not null then
    execute 'select coalesce(sum(amount_paise), 0) from public.customer_ledger where bill_id = $1 and kind = ''sale'' and status = ''done'''
      into v_credit using new.id;
  end if;
  v_paid := new.total_paise - v_credit;   -- the udhaar part earns when it is paid back
  v_member := private.loyalty_member(new.phone, new.customer_name, null);
  perform private.loyalty_earn(v_member, private.loyalty_points_for(v_paid), null, new.id, null, v_paid,
                               'Counter bill #' || new.bill_no);
  return new;
end $$;
drop trigger if exists pos_bills_loyalty_ins on public.pos_bills;
create constraint trigger pos_bills_loyalty_ins after insert on public.pos_bills
  deferrable initially deferred for each row execute function private.tg_loyalty_bill();
drop trigger if exists pos_bills_loyalty_upd on public.pos_bills;
create trigger pos_bills_loyalty_upd after update of status on public.pos_bills
  for each row execute function private.tg_loyalty_bill();

-- ---------- Udhaar paid back --------------------------------------------------
create or replace function private.tg_loyalty_udhaar()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s public.store_settings;
  v_phone text; v_name text;
begin
  if tg_op = 'UPDATE' then
    if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
      perform private.loyalty_undo(null, null, new.id, 'Udhaar payment cancelled');
    end if;
    return new;
  end if;
  if new.kind <> 'payment' or new.status <> 'done' then return new; end if;
  select * into s from public.store_settings where id = 1;
  if not (s.loyalty_enabled and s.loyalty_on_counter and s.loyalty_on_credit) then return new; end if;
  select phone, name into v_phone, v_name from public.customers where id = new.customer_id;
  perform private.loyalty_earn(private.loyalty_member(v_phone, v_name, null),
    private.loyalty_points_for(-new.amount_paise), null, null, new.id, -new.amount_paise, 'Udhaar paid');
  return new;
end $$;
drop trigger if exists customer_ledger_loyalty on public.customer_ledger;
create trigger customer_ledger_loyalty after insert or update of status on public.customer_ledger
  for each row execute function private.tg_loyalty_udhaar();

-- ---------- Codes (email) ------------------------------------------------------
-- Server only (needs the notify secret): makes a 6-digit code for the number and gives
-- it back with the email to send it to. At most 1 a minute and 5 an hour per number.
create or replace function public.loyalty_issue_code(p_secret text, p_phone text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  m public.loyalty_members;
  v_code text;
begin
  if p_secret is null or p_secret <> (select value from private.secrets where name = 'notify') then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  select * into m from public.loyalty_members where id = private.loyalty_find(p_phone) for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_member', 'message', 'No points on this number yet.');
  end if;
  if m.email is null then
    return jsonb_build_object('ok', false, 'code', 'no_email', 'message', 'No email on this number. Add your email on your next order, or ask at the shop.');
  end if;
  if m.otp_sent_at > now() - interval '60 seconds' then
    return jsonb_build_object('ok', false, 'code', 'wait', 'message', 'A code was just sent. Wait a minute before asking again.');
  end if;
  if m.otp_sent_at > now() - interval '1 hour' and m.otp_sent_count >= 5 then
    return jsonb_build_object('ok', false, 'code', 'wait', 'message', 'Too many codes. Try again in an hour.');
  end if;
  v_code := lpad((floor(random() * 1000000))::integer::text, 6, '0');
  update public.loyalty_members
     set otp_hash = encode(sha256(convert_to(m.id::text || ':' || v_code, 'UTF8')), 'hex'),
         otp_expires_at = now() + interval '10 minutes',
         otp_tries = 0,
         otp_sent_count = case when m.otp_sent_at > now() - interval '1 hour' then m.otp_sent_count + 1 else 1 end,
         otp_sent_at = now()
   where id = m.id;
  return jsonb_build_object('ok', true, 'email', m.email, 'name', m.name, 'otp', v_code);
end $$;

-- True if the code is right (and uses it up). 5 wrong tries end the code.
create or replace function private.loyalty_check_code(p_member uuid, p_code text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  m public.loyalty_members;
begin
  select * into m from public.loyalty_members where id = p_member for update;
  if m.otp_hash is null or m.otp_expires_at < now() or m.otp_tries >= 5 then return false; end if;
  if coalesce(p_code, '') ~ '^[0-9]{6}$'
     and encode(sha256(convert_to(m.id::text || ':' || p_code, 'UTF8')), 'hex') = m.otp_hash then
    update public.loyalty_members set otp_hash = null, otp_expires_at = null, otp_tries = 0 where id = m.id;
    return true;
  end if;
  update public.loyalty_members set otp_tries = otp_tries + 1 where id = m.id;
  return false;
end $$;

-- What can be done with the points: discount steps and rewards that fit.
create or replace function private.loyalty_card(p_member uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with s as (select * from public.store_settings where id = 1),
       b as (select private.loyalty_balance(p_member) as bal)
  select jsonb_build_object(
    'points', b.bal,
    'value_paise', (b.bal / s.loyalty_redeem_points) * s.loyalty_redeem_paise,
    'redeem_points', s.loyalty_redeem_points, 'redeem_paise', s.loyalty_redeem_paise,
    'min_redeem', s.loyalty_min_redeem, 'max_bill_pct', s.loyalty_max_bill_pct,
    'points_per_100', s.loyalty_points_per_100, 'expiry_months', s.loyalty_expiry_months,
    'rewards', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'points', r.points, 'value_paise', r.value_paise)
                                          order by r.points, r.sort_order)
                         from public.loyalty_rewards r where r.is_active), '[]'::jsonb))
  from s, b
$$;

-- Points for a use: either a discount (multiple of the step) or one reward.
create or replace function private.loyalty_quote_use(p_member uuid, p_points integer, p_reward uuid, p_bill_paise bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.store_settings;
  r public.loyalty_rewards;
  v_bal integer := private.loyalty_balance(p_member);
  v_points integer; v_paise integer; v_name text;
begin
  select * into s from public.store_settings where id = 1;
  if not s.loyalty_enabled then
    return jsonb_build_object('ok', false, 'code', 'off', 'message', 'Reward points are switched off.');
  end if;
  if p_reward is not null then
    select * into r from public.loyalty_rewards where id = p_reward and is_active;
    if not found then return jsonb_build_object('ok', false, 'code', 'bad_reward', 'message', 'This reward is not available.'); end if;
    v_points := r.points; v_paise := r.value_paise; v_name := r.name;
  else
    v_points := coalesce(p_points, 0);
    if v_points < s.loyalty_min_redeem then
      return jsonb_build_object('ok', false, 'code', 'too_few', 'message', format('Use at least %s points.', s.loyalty_min_redeem));
    end if;
    v_points := (v_points / s.loyalty_redeem_points) * s.loyalty_redeem_points;   -- whole steps only
    if v_points < s.loyalty_redeem_points then
      return jsonb_build_object('ok', false, 'code', 'too_few', 'message', format('Points are used in steps of %s.', s.loyalty_redeem_points));
    end if;
    v_paise := (v_points / s.loyalty_redeem_points) * s.loyalty_redeem_paise;
  end if;
  if v_points > v_bal then
    return jsonb_build_object('ok', false, 'code', 'not_enough', 'message', format('Only %s points available.', v_bal));
  end if;
  if p_bill_paise is not null and v_paise > floor(p_bill_paise * s.loyalty_max_bill_pct / 100.0) then
    return jsonb_build_object('ok', false, 'code', 'too_much', 'message',
      format('Points can pay up to %s%% of the bill (Rs %s here).', s.loyalty_max_bill_pct,
             rtrim(rtrim(to_char(floor(p_bill_paise * s.loyalty_max_bill_pct / 100.0) / 100.0, 'FM9999990.00'), '0'), '.')));
  end if;
  return jsonb_build_object('ok', true, 'points', v_points, 'value_paise', v_paise, 'reward', v_name);
end $$;

-- ---------- Customer (website) ---------------------------------------------------
create or replace function private.loyalty_check_session(p_member uuid, p_session uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_session is not null and m.session_expires_at > now()
     and m.session_hash = encode(sha256(convert_to(p_session::text, 'UTF8')), 'hex')
  from public.loyalty_members m where m.id = p_member
$$;

-- Balance, history and rewards, after the email code. Also gives a 15-minute session
-- so the customer can use points on the same screen without a second code.
create or replace function public.loyalty_open(p_phone text, p_code text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  m public.loyalty_members;
  v_session uuid := gen_random_uuid();
begin
  select * into m from public.loyalty_members where id = private.loyalty_find(p_phone);
  if not found or not private.loyalty_check_code(m.id, p_code) then
    return jsonb_build_object('ok', false, 'code', 'bad_code', 'message', 'Wrong or expired code.');
  end if;
  perform private.loyalty_settle(m.id);
  update public.loyalty_members
     set session_hash = encode(sha256(convert_to(v_session::text, 'UTF8')), 'hex'), session_expires_at = now() + interval '15 minutes'
   where id = m.id;
  return jsonb_build_object('ok', true, 'session', v_session, 'name', m.name, 'email', m.email, 'promo_ok', m.promo_ok,
    'card', private.loyalty_card(m.id),
    'history', coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'kind', l.kind, 'points', l.points, 'note', coalesce(l.reward_name, l.note))
                                          order by l.at desc)
                         from (select * from public.loyalty_ledger where member_id = m.id order by at desc limit 50) l), '[]'::jsonb));
end $$;

-- Use points on the website: makes a one-time coupon for this number (2 hours).
-- The checkout then applies it like any coupon (discount and GST already handled there).
create or replace function public.loyalty_use_web(p_phone text, p_session uuid, p_points integer, p_reward uuid, p_cart_paise integer)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  m public.loyalty_members;
  q jsonb;
  v_coupon text;
  s public.store_settings;
begin
  select * into s from public.store_settings where id = 1;
  if not (s.loyalty_enabled and s.loyalty_on_web) then
    return jsonb_build_object('ok', false, 'code', 'off', 'message', 'Points can''t be used on the website right now.');
  end if;
  select * into m from public.loyalty_members where id = private.loyalty_find(p_phone) for update;
  if not found or not private.loyalty_check_session(m.id, p_session) then
    return jsonb_build_object('ok', false, 'code', 'bad_code', 'message', 'Please enter the email code again.');
  end if;
  perform private.loyalty_settle(m.id);
  q := private.loyalty_quote_use(m.id, p_points, p_reward, greatest(coalesce(p_cart_paise, 0), 0));
  if not (q ->> 'ok')::boolean then return q; end if;

  v_coupon := 'PT' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.coupons (code, description, kind, value, min_order_paise, usage_limit, per_phone_limit,
                              show_in_checkout, is_active, ends_at, loyalty)
  values (v_coupon, coalesce(q ->> 'reward', (q ->> 'points') || ' reward points'), 'flat', (q ->> 'value_paise')::integer,
          -- keeps "points pay at most N% of the bill" true even if the cart changes
          ceil((q ->> 'value_paise')::numeric * 100 / s.loyalty_max_bill_pct)::integer,
          1, 1, false, true, now() + interval '2 hours', true);
  insert into public.loyalty_ledger (member_id, kind, points, coupon_code, hold_until, value_paise, reward_name, note)
  values (m.id, 'redeem', -(q ->> 'points')::integer, v_coupon, now() + interval '2 hours', (q ->> 'value_paise')::integer,
          q ->> 'reward', 'Used on website');
  update public.loyalty_members set last_activity_at = now() where id = m.id;
  return q || jsonb_build_object('coupon', v_coupon, 'balance', private.loyalty_balance(m.id));
end $$;

-- After an order: remember "send me offers" (and the email) for the order's number.
create or replace function public.loyalty_join(p_token uuid, p_promo boolean)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  o public.orders;
  v_member uuid;
begin
  select * into o from public.orders where public_token = p_token and created_at > now() - interval '1 day';
  if not found then return false; end if;
  v_member := private.loyalty_member(o.phone, o.customer_name, o.customer_email);
  if v_member is null then return false; end if;
  update public.loyalty_members
     set promo_ok = coalesce(p_promo, false) and email is not null,
         promo_changed_at = case when promo_ok is distinct from (coalesce(p_promo, false) and email is not null) then now() else promo_changed_at end
   where id = v_member;
  return true;
end $$;

-- "Unsubscribe" link in offer emails.
create or replace function public.loyalty_unsubscribe(p_token uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  update public.loyalty_members set promo_ok = false, promo_changed_at = now()
   where unsub_token = p_token
  returning true
$$;

-- Server only: points earned that haven't been emailed yet (marks them as emailed).
-- Find the customer by number, or by a website order's tracking token.
drop function if exists public.loyalty_for_notify(text, text);
create or replace function public.loyalty_for_notify(p_secret text, p_phone text, p_token uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  m public.loyalty_members;
  v_phone text := p_phone;
  v_new jsonb;
  v_next jsonb;
  v_bal integer;
begin
  if p_secret is null or p_secret <> (select value from private.secrets where name = 'notify') then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  if v_phone is null and p_token is not null then
    select phone into v_phone from public.orders where public_token = p_token;
  end if;
  select * into m from public.loyalty_members where id = private.loyalty_find(v_phone) for update;
  if not found or m.email is null then return jsonb_build_object('ok', false, 'code', 'no_email'); end if;
  with picked as (
    update public.loyalty_ledger set notified_at = now()
     where member_id = m.id and kind = 'earn' and notified_at is null and at > now() - interval '3 days'
       and not exists (select 1 from public.loyalty_ledger r where r.reverses = loyalty_ledger.id)
    returning points, note, value_paise
  )
  select jsonb_agg(jsonb_build_object('points', points, 'note', note, 'value_paise', value_paise)) into v_new from picked;
  if v_new is null then return jsonb_build_object('ok', false, 'code', 'nothing'); end if;
  v_bal := private.loyalty_balance(m.id);
  select jsonb_build_object('name', r.name, 'points', r.points, 'need', r.points - v_bal) into v_next
    from public.loyalty_rewards r where r.is_active and r.points > v_bal order by r.points limit 1;
  return jsonb_build_object('ok', true, 'email', m.email, 'name', m.name, 'earned', v_new, 'balance', v_bal,
    'card', private.loyalty_card(m.id), 'next_reward', v_next, 'unsub_token', case when m.promo_ok then m.unsub_token end);
end $$;

-- ---------- Counter ----------------------------------------------------------------
-- Points of a number while billing (team).
create or replace function public.pos_loyalty_info(p_phone text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  m public.loyalty_members;
begin
  if not public.is_team_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not (select loyalty_enabled from public.store_settings where id = 1) then
    return jsonb_build_object('ok', false, 'code', 'off');
  end if;
  select * into m from public.loyalty_members where id = private.loyalty_find(p_phone);
  if not found then return jsonb_build_object('ok', true, 'member', false, 'card', null); end if;
  perform private.loyalty_settle(m.id);
  return jsonb_build_object('ok', true, 'member', true, 'name', m.name,
    'email', case when m.email is null then null
                  else left(split_part(m.email, '@', 1), 2) || '•••@' || split_part(m.email, '@', 2) end,
    'card', private.loyalty_card(m.id));
end $$;

-- Use points on the bill being made (p_key = that bill's key). Staff needs the email
-- code; the owner may skip it. Using again with the same key replaces the earlier use.
create or replace function public.pos_loyalty_use(p_key uuid, p_phone text, p_points integer, p_reward uuid, p_bill_paise integer, p_code text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  m public.loyalty_members;
  q jsonb;
begin
  if not public.is_team_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_key is null then return jsonb_build_object('ok', false, 'code', 'bad_input', 'message', 'Missing bill key.'); end if;
  if not (select loyalty_enabled and loyalty_on_counter from public.store_settings where id = 1) then
    return jsonb_build_object('ok', false, 'code', 'off', 'message', 'Reward points are switched off at the counter.');
  end if;
  if exists (select 1 from public.pos_bills where idempotency_key = p_key) then
    return jsonb_build_object('ok', false, 'code', 'saved', 'message', 'This bill is already saved.');
  end if;
  select * into m from public.loyalty_members where id = private.loyalty_find(p_phone) for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'no_member', 'message', 'No points on this number.'); end if;
  if not public.is_owner() then
    if m.email is null then
      return jsonb_build_object('ok', false, 'code', 'need_owner', 'message', 'No email on this number, so no code can be sent. Ask the owner to use the points.');
    end if;
    if not private.loyalty_check_code(m.id, p_code) then
      return jsonb_build_object('ok', false, 'code', 'bad_code', 'message', 'Wrong or expired code.');
    end if;
  end if;
  perform private.loyalty_settle(m.id);
  -- Replace an earlier use on this same bill.
  insert into public.loyalty_ledger (member_id, kind, points, bill_key, reverses, note, created_by)
  select l.member_id, 'reverse', -l.points, p_key, l.id, 'Changed on the bill', auth.uid()
  from public.loyalty_ledger l
  where l.bill_key = p_key and l.kind = 'redeem' and l.bill_id is null
    and not exists (select 1 from public.loyalty_ledger r where r.reverses = l.id);
  q := private.loyalty_quote_use(m.id, p_points, p_reward, greatest(coalesce(p_bill_paise, 0), 0));
  if not (q ->> 'ok')::boolean then return q; end if;
  insert into public.loyalty_ledger (member_id, kind, points, bill_key, hold_until, value_paise, reward_name, note, created_by)
  values (m.id, 'redeem', -(q ->> 'points')::integer, p_key, now() + interval '6 hours', (q ->> 'value_paise')::integer,
          q ->> 'reward', 'Used at the counter', auth.uid());
  update public.loyalty_members set last_activity_at = now() where id = m.id;
  return q || jsonb_build_object('balance', private.loyalty_balance(m.id));
end $$;

-- Take the points off the bill again before saving it.
create or replace function public.pos_loyalty_unuse(p_key uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_n integer;
begin
  if not public.is_team_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.loyalty_ledger (member_id, kind, points, bill_key, reverses, note, created_by)
  select l.member_id, 'reverse', -l.points, p_key, l.id, 'Removed from the bill', auth.uid()
  from public.loyalty_ledger l
  where l.bill_key = p_key and l.kind = 'redeem' and l.bill_id is null
    and not exists (select 1 from public.loyalty_ledger r where r.reverses = l.id);
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'removed', v_n);
end $$;

-- Email typed at the counter (and "send offers").
create or replace function public.pos_loyalty_member(p_phone text, p_name text, p_email text, p_promo boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.is_team_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_id := private.loyalty_member(p_phone, p_name, p_email);
  if v_id is null then return jsonb_build_object('ok', false, 'message', 'Check the mobile number.'); end if;
  if p_promo is not null then
    update public.loyalty_members set promo_ok = p_promo and email is not null, promo_changed_at = now()
     where id = v_id and promo_ok is distinct from (p_promo and email is not null);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Owner ----------------------------------------------------------------
create or replace function public.loyalty_members_list(p_query text default null, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := nullif(trim(coalesce(p_query, '')), '');
  s public.store_settings;
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into s from public.store_settings where id = 1;
  return (
    with b as (
      select m.id, m.phone, m.name, m.email, m.promo_ok, m.last_activity_at, private.loyalty_balance(m.id) as points
      from public.loyalty_members m
      where m.merged_into is null and (v_q is null or m.phone like '%' || regexp_replace(v_q, '\D', '', 'g') || '%' and regexp_replace(v_q, '\D', '', 'g') <> ''
         or m.name ilike '%' || v_q || '%' or m.email ilike '%' || v_q || '%'
         or exists (select 1 from public.loyalty_members o where o.merged_into = m.id and v_q ~ '^[0-9 +-]{3,}$' and o.phone like '%' || regexp_replace(v_q, '\D', '', 'g') || '%'))
    )
    select jsonb_build_object(
      'total', (select count(*) from b),
      'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.points desc, x.last_activity_at desc)
                        from (select * from b order by points desc, last_activity_at desc
                              offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb),
      'summary', jsonb_build_object(
        'members', (select count(*) from public.loyalty_members where merged_into is null),
        'with_email', (select count(*) from public.loyalty_members where merged_into is null and email is not null),
        'promo_ok', (select count(*) from public.loyalty_members where merged_into is null and promo_ok),
        'points_out', (select coalesce(sum(points), 0) from b where v_q is null),
        'value_out_paise', (select coalesce(sum(points), 0) from b where v_q is null) / s.loyalty_redeem_points * s.loyalty_redeem_paise,
        'earned_30d', (select coalesce(sum(points), 0) from public.loyalty_ledger where kind = 'earn' and at > now() - interval '30 days'),
        'used_30d', (select coalesce(-sum(points), 0) from public.loyalty_ledger where kind = 'redeem' and at > now() - interval '30 days'
                       and (order_id is not null or bill_id is not null))))
  );
end $$;

create or replace function public.loyalty_member_detail(p_member uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select jsonb_build_object('id', m.id, 'phone', m.phone, 'name', m.name, 'email', m.email, 'promo_ok', m.promo_ok,
            'last_activity_at', m.last_activity_at, 'points', private.loyalty_balance(m.id), 'merged_into', m.merged_into,
            'other_phones', coalesce((select jsonb_agg(o.phone order by o.phone) from public.loyalty_members o where o.merged_into = m.id), '[]'::jsonb),
            'history', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'kind', l.kind, 'points', l.points,
                                   'note', coalesce(l.reward_name, l.note), 'order_id', l.order_id, 'bill_id', l.bill_id,
                                   'lapsed', l.kind = 'redeem' and l.order_id is null and l.bill_id is null and l.hold_until < now())
                                   order by l.at desc, l.id desc)
                                 from public.loyalty_ledger l where l.member_id = m.id), '[]'::jsonb))
          from public.loyalty_members m where m.id = p_member);
end $$;

-- Owner gives or takes points by hand (written in the audit log).
create or replace function public.loyalty_adjust(p_member uuid, p_points integer, p_note text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_bal integer;
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(p_points, 0) = 0 or abs(p_points) > 100000 then
    return jsonb_build_object('ok', false, 'message', 'Enter points between -100000 and 100000.');
  end if;
  if length(trim(coalesce(p_note, ''))) < 3 then
    return jsonb_build_object('ok', false, 'message', 'Write why (at least 3 letters).');
  end if;
  v_bal := private.loyalty_balance(p_member);
  if v_bal + p_points < 0 then
    return jsonb_build_object('ok', false, 'message', format('Only %s points to take.', v_bal));
  end if;
  insert into public.loyalty_ledger (member_id, kind, points, note, created_by)
  values (p_member, 'adjust', p_points, left(trim(p_note), 200), auth.uid());
  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'loyalty_adjust', 'loyalty_members', p_member::text, jsonb_build_object('points', p_points, 'note', p_note));
  return jsonb_build_object('ok', true, 'points', private.loyalty_balance(p_member));
end $$;

-- Owner joins two accounts of one customer: all points and history move to p_keep.
-- The other number keeps working: its future points land on p_keep too.
create or replace function public.loyalty_merge(p_keep uuid, p_drop uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  k public.loyalty_members;
  d public.loyalty_members;
  v_moved integer;
  v_points integer;
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_keep is null or p_drop is null or p_keep = p_drop then
    return jsonb_build_object('ok', false, 'message', 'Pick two different customers.');
  end if;
  -- Lock in a fixed order so two merges at once can't deadlock.
  perform 1 from public.loyalty_members where id in (p_keep, p_drop) order by id for update;
  select * into k from public.loyalty_members where id = p_keep;
  select * into d from public.loyalty_members where id = p_drop;
  if k.id is null or d.id is null then return jsonb_build_object('ok', false, 'message', 'Customer not found.'); end if;
  if k.merged_into is not null or d.merged_into is not null then
    return jsonb_build_object('ok', false, 'message', 'One of these numbers is already joined to another.');
  end if;
  v_points := private.loyalty_balance(d.id);
  update public.loyalty_ledger set member_id = k.id where member_id = d.id;
  get diagnostics v_moved = row_count;
  update public.loyalty_members set merged_into = k.id where merged_into = d.id;
  update public.loyalty_members
     set name = coalesce(k.name, d.name),
         email = coalesce(k.email, d.email),
         promo_ok = case when k.email is null and d.email is not null then d.promo_ok else k.promo_ok end,
         promo_changed_at = case when k.email is null and d.email is not null then d.promo_changed_at else k.promo_changed_at end,
         last_activity_at = greatest(k.last_activity_at, d.last_activity_at)
   where id = k.id;
  update public.loyalty_members
     set merged_into = k.id, email = null, promo_ok = false, otp_hash = null, otp_expires_at = null,
         session_hash = null, session_expires_at = null
   where id = d.id;
  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'loyalty_merge', 'loyalty_members', k.id::text,
          jsonb_build_object('kept_phone', k.phone, 'joined_phone', d.phone, 'joined_email', d.email, 'points_moved', v_points, 'entries_moved', v_moved));
  return jsonb_build_object('ok', true, 'points', private.loyalty_balance(k.id), 'moved', v_points);
end $$;

-- Customers who gave the same email on two or more numbers (owner can join them).
create or replace function public.loyalty_duplicates()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(g order by g ->> 'email')
    from (
      select jsonb_build_object('email', lower(m.email),
               'members', jsonb_agg(jsonb_build_object('id', m.id, 'phone', m.phone, 'name', m.name,
                                     'points', private.loyalty_balance(m.id), 'last_activity_at', m.last_activity_at)
                                   order by m.last_activity_at desc)) as g
      from public.loyalty_members m
      where m.merged_into is null and m.email is not null
      group by lower(m.email)
      having count(*) > 1
      limit 100
    ) x), '[]'::jsonb);
end $$;

-- Emails of customers who said yes to offers (for the owner's promotion list).
create or replace function public.loyalty_promo_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', name, 'email', email, 'phone', phone, 'since', promo_changed_at) order by name)
                   from public.loyalty_members where merged_into is null and promo_ok and email is not null), '[]'::jsonb);
end $$;

-- ---------- Permissions -----------------------------------------------------------
revoke all on function private.loyalty_balance(uuid) from public, anon, authenticated;
revoke all on function private.loyalty_points_for(bigint) from public, anon, authenticated;
revoke all on function private.loyalty_member(text, text, text) from public, anon, authenticated;
revoke all on function private.loyalty_find(text) from public, anon, authenticated;
revoke all on function private.loyalty_settle(uuid) from public, anon, authenticated;
revoke all on function private.loyalty_earn(uuid, integer, uuid, uuid, bigint, bigint, text) from public, anon, authenticated;
revoke all on function private.loyalty_undo(uuid, uuid, bigint, text) from public, anon, authenticated;
revoke all on function private.loyalty_check_code(uuid, text) from public, anon, authenticated;
revoke all on function private.loyalty_check_session(uuid, uuid) from public, anon, authenticated;
revoke all on function private.loyalty_card(uuid) from public, anon, authenticated;
revoke all on function private.loyalty_quote_use(uuid, integer, uuid, bigint) from public, anon, authenticated;
revoke all on function private.tg_loyalty_order() from public, anon, authenticated;
revoke all on function private.tg_loyalty_bill() from public, anon, authenticated;
revoke all on function private.tg_loyalty_udhaar() from public, anon, authenticated;

revoke execute on function public.loyalty_issue_code(text, text) from public;
revoke execute on function public.loyalty_open(text, text) from public;
revoke execute on function public.loyalty_use_web(text, uuid, integer, uuid, integer) from public;
revoke execute on function public.loyalty_join(uuid, boolean) from public;
revoke execute on function public.loyalty_unsubscribe(uuid) from public;
revoke execute on function public.loyalty_for_notify(text, text, uuid) from public;
revoke execute on function public.pos_loyalty_info(text) from public, anon;
revoke execute on function public.pos_loyalty_use(uuid, text, integer, uuid, integer, text) from public, anon;
revoke execute on function public.pos_loyalty_unuse(uuid) from public, anon;
revoke execute on function public.pos_loyalty_member(text, text, text, boolean) from public, anon;
revoke execute on function public.loyalty_members_list(text, integer, integer) from public, anon;
revoke execute on function public.loyalty_member_detail(uuid) from public, anon;
revoke execute on function public.loyalty_adjust(uuid, integer, text) from public, anon;
revoke execute on function public.loyalty_promo_list() from public, anon;
revoke execute on function public.loyalty_merge(uuid, uuid) from public, anon;
revoke execute on function public.loyalty_duplicates() from public, anon;

-- Customer-facing (the code or the server secret protects them).
grant execute on function public.loyalty_issue_code(text, text) to anon, authenticated;
grant execute on function public.loyalty_open(text, text) to anon, authenticated;
grant execute on function public.loyalty_use_web(text, uuid, integer, uuid, integer) to anon, authenticated;
grant execute on function public.loyalty_join(uuid, boolean) to anon, authenticated;
grant execute on function public.loyalty_unsubscribe(uuid) to anon, authenticated;
grant execute on function public.loyalty_for_notify(text, text, uuid) to anon, authenticated;
-- Team / owner (each checks the role inside).
grant execute on function public.pos_loyalty_info(text) to authenticated;
grant execute on function public.pos_loyalty_use(uuid, text, integer, uuid, integer, text) to authenticated;
grant execute on function public.pos_loyalty_unuse(uuid) to authenticated;
grant execute on function public.pos_loyalty_member(text, text, text, boolean) to authenticated;
grant execute on function public.loyalty_members_list(text, integer, integer) to authenticated;
grant execute on function public.loyalty_member_detail(uuid) to authenticated;
grant execute on function public.loyalty_adjust(uuid, integer, text) to authenticated;
grant execute on function public.loyalty_promo_list() to authenticated;
grant execute on function public.loyalty_merge(uuid, uuid) to authenticated;
grant execute on function public.loyalty_duplicates() to authenticated;
