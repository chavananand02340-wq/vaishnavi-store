-- Part 40: Google Drive backup + keeping the database small (₹0 Supabase plan, 500 MB).
--
--  • Every day a Google Apps Script (in the shop's Gmail) saves yesterday's bills and website
--    orders to Google Drive, and on the 1st of a month the GST report of the month before.
--    It calls the drive_* functions below with a secret key (shown to the owner in Settings).
--  • Bills and orders older than N months (default 3) are then deleted from the database —
--    only days that Drive has confirmed saved. Their totals are added to sales_quarters,
--    which is kept for ever (a few rows a year).
--  • Never deleted: bills with udhaar entries (the khata needs them), website orders that used
--    a coupon (per-customer coupon limits count them), orders still open.
--  • Items remember when they last sold (product_variants.last_sold_at), so "not sold for a
--    year" checks keep working after old bills are gone.
-- Needs parts 28 (bills), 31 (reports), 33 (udhaar), 35 (archive), 38 (points). Safe to run again.

-- 1. When each item last sold ---------------------------------------------------------------
alter table public.product_variants add column if not exists last_sold_at timestamptz;   -- also in part 35

update public.product_variants v set last_sold_at = x.at
from (
  select variant_id, max(at) as at from (
    select bi.variant_id, b.billed_at as at from public.pos_bill_items bi join public.pos_bills b on b.id = bi.bill_id where b.status = 'done'
    union all
    select oi.variant_id, o.created_at from public.order_items oi join public.orders o on o.id = oi.order_id where o.status <> 'cancelled'
  ) s where variant_id is not null group by variant_id
) x
where v.id = x.variant_id and (v.last_sold_at is null or v.last_sold_at < x.at);

create or replace function private.tg_last_sold_bill()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.product_variants v
     set last_sold_at = greatest(coalesce(v.last_sold_at, '-infinity'::timestamptz), coalesce(b.billed_at, now()))
    from public.pos_bills b
   where b.id = new.bill_id and b.status = 'done' and v.id = new.variant_id;
  return null;
end $$;
drop trigger if exists pos_bill_items_last_sold on public.pos_bill_items;
create trigger pos_bill_items_last_sold after insert on public.pos_bill_items
  for each row when (new.variant_id is not null) execute function private.tg_last_sold_bill();

create or replace function private.tg_last_sold_order()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.product_variants set last_sold_at = now() where id = new.variant_id;
  return null;
end $$;
drop trigger if exists order_items_last_sold on public.order_items;
create trigger order_items_last_sold after insert on public.order_items
  for each row when (new.variant_id is not null) execute function private.tg_last_sold_order();

-- 2. Settings, totals kept for ever, what Drive has saved ---------------------------------
alter table public.store_settings add column if not exists keep_bills_months integer not null default 3;
alter table public.store_settings add column if not exists bill_cleanup_enabled boolean not null default false;
do $$ begin
  alter table public.store_settings add constraint store_settings_keep_bills_months_check check (keep_bills_months between 3 and 72);
exception when duplicate_object then null; end $$;

create table if not exists public.sales_quarters (
  quarter_start date not null,                 -- 1 Jan / 1 Apr / 1 Jul / 1 Oct
  source text not null check (source in ('counter', 'website')),
  bills integer not null default 0,
  sales_paise bigint not null default 0,
  tax_paise bigint not null default 0,
  discount_paise bigint not null default 0,
  cash_paise bigint not null default 0,        -- cash at the counter, cash on delivery
  online_paise bigint not null default 0,      -- UPI / card / online payment
  credit_paise bigint not null default 0,      -- udhaar
  updated_at timestamptz not null default now(),
  primary key (quarter_start, source)
);
alter table public.sales_quarters enable row level security;
drop policy if exists sales_quarters_owner on public.sales_quarters;
create policy sales_quarters_owner on public.sales_quarters for select to authenticated using (public.is_owner());
revoke all on public.sales_quarters from anon;
grant select on public.sales_quarters to authenticated;

create table if not exists public.backup_log (
  kind text not null check (kind in ('day', 'gst')),
  period date not null,                        -- the day, or the first of the month for GST
  bills integer not null default 0,
  orders integer not null default 0,
  file text,
  saved_at timestamptz not null default now(),
  primary key (kind, period)
);
alter table public.backup_log enable row level security;
drop policy if exists backup_log_owner on public.backup_log;
create policy backup_log_owner on public.backup_log for select to authenticated using (public.is_owner());
revoke all on public.backup_log from anon;
grant select on public.backup_log to authenticated;

insert into private.secrets (name, value)
values ('drive', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

create or replace function private.drive_ok(p_secret text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.secrets where name = 'drive' and value = p_secret and length(coalesce(p_secret, '')) >= 32)
$$;

create or replace function private.ist_day(p_at timestamptz)
returns date language sql immutable set search_path = '' as $$ select (p_at at time zone 'Asia/Kolkata')::date $$;

-- 3. What the Drive script calls ---------------------------------------------------------

-- Days not yet in Drive (oldest first, up to yesterday). Rows count by the day they were
-- saved in the database (created_at), so a bill that syncs late is never missed.
create or replace function public.drive_pending_days(p_secret text, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.ist_day(now());
  v_first date;
begin
  if not private.drive_ok(p_secret) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select least((select min(private.ist_day(created_at)) from public.pos_bills),
               (select min(private.ist_day(created_at)) from public.orders)) into v_first;
  if v_first is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(d order by d)
    from (
      select g::date as d
      from generate_series(greatest(v_first, v_today - 400), v_today - 1, interval '1 day') g
      where not exists (select 1 from public.backup_log l where l.kind = 'day' and l.period = g::date)
      order by 1
      limit least(greatest(coalesce(p_limit, 20), 1), 60)
    ) x), '[]'::jsonb);
end $$;

-- One day's bills and orders, with their items, for the Drive sheet.
create or replace function public.drive_export_day(p_secret text, p_day date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz := p_day::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  if not private.drive_ok(p_secret) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_day is null or p_day >= private.ist_day(now()) then raise exception 'Only finished days' using errcode = '22023'; end if;
  return jsonb_build_object(
    'day', p_day,
    'bills', coalesce((
      select jsonb_agg(jsonb_build_object(
               'no', b.bill_no, 'at', b.billed_at, 'customer', b.customer_name, 'phone', b.phone, 'payment', b.payment_mode,
               'status', b.status, 'subtotal_paise', b.subtotal_paise, 'discount_paise', b.discount_paise, 'round_off_paise', b.round_off_paise,
               'total_paise', b.total_paise, 'taxable_paise', b.taxable_paise, 'tax_paise', b.tax_paise, 'offline', b.offline,
               'items', coalesce((select jsonb_agg(jsonb_build_object(
                          'name', i.product_name, 'size', i.variant_label, 'hsn', i.hsn_code, 'gst', i.gst_rate, 'mrp_paise', i.mrp_paise,
                          'price_paise', i.unit_price_paise, 'qty', i.qty, 'total_paise', i.line_total_paise,
                          'taxable_paise', i.taxable_paise, 'tax_paise', i.tax_paise) order by i.id)
                        from public.pos_bill_items i where i.bill_id = b.id), '[]'::jsonb))
             order by b.bill_no)
      from public.pos_bills b where b.created_at >= v_from and b.created_at < v_to), '[]'::jsonb),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
               'no', o.order_no, 'at', o.created_at, 'customer', o.customer_name, 'phone', o.phone, 'email', o.customer_email,
               'address', concat_ws(', ', o.address_line, o.landmark, o.pincode), 'payment', o.payment_method, 'paid', o.payment_status,
               'status', o.status, 'subtotal_paise', o.subtotal_paise, 'delivery_paise', o.delivery_fee_paise, 'discount_paise', o.discount_paise,
               'coupon', o.coupon_code, 'total_paise', o.total_paise,
               'items', coalesce((select jsonb_agg(jsonb_build_object(
                          'name', i.product_name, 'size', i.variant_label, 'hsn', i.hsn_code, 'gst', i.gst_rate,
                          'price_paise', i.unit_price_paise, 'qty', i.qty, 'total_paise', i.line_total_paise, 'unavailable', i.is_unavailable) order by i.id)
                        from public.order_items i where i.order_id = o.id), '[]'::jsonb))
             order by o.order_no)
      from public.orders o where o.created_at >= v_from and o.created_at < v_to), '[]'::jsonb));
end $$;

-- Months whose GST report is not in Drive yet (finished months only, oldest first).
create or replace function public.drive_pending_months(p_secret text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_this date := date_trunc('month', private.ist_day(now()))::date;
  v_first date;
begin
  if not private.drive_ok(p_secret) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select date_trunc('month', least((select min(private.ist_day(billed_at)) from public.pos_bills),
                                   (select min(private.ist_day(created_at)) from public.orders)))::date into v_first;
  if v_first is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(m order by m)
    from (
      select g::date as m from generate_series(greatest(v_first, (v_this - interval '12 months')::date), v_this - interval '1 month', interval '1 month') g
      where not exists (select 1 from public.backup_log l where l.kind = 'gst' and l.period = g::date)
    ) x), '[]'::jsonb);
end $$;

-- A month's GST report (same as Reports → GST in the panel).
create or replace function public.drive_gst_month(p_secret text, p_month date)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_out jsonb;
begin
  if not private.drive_ok(p_secret) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_month is null or v_to >= private.ist_day(now()) then raise exception 'Only finished months' using errcode = '22023'; end if;
  perform set_config('app.trusted_report', 'on', true);
  v_out := jsonb_build_object('month', v_from, 'summary', public.pos_gst_report(v_from, v_to), 'registers', public.pos_gst_registers(v_from, v_to));
  perform set_config('app.trusted_report', '', true);
  return v_out;
end $$;

-- The script saved a day (or a month's GST) in Drive.
create or replace function public.drive_saved(p_secret text, p_kind text, p_period date, p_bills integer, p_orders integer, p_file text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.drive_ok(p_secret) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_kind not in ('day', 'gst') or p_period is null or p_period >= private.ist_day(now()) then
    raise exception 'Bad period' using errcode = '22023';
  end if;
  insert into public.backup_log (kind, period, bills, orders, file)
  values (p_kind, case when p_kind = 'gst' then date_trunc('month', p_period)::date else p_period end,
          greatest(coalesce(p_bills, 0), 0), greatest(coalesce(p_orders, 0), 0), left(p_file, 300))
  on conflict (kind, period) do update set bills = excluded.bills, orders = excluded.orders, file = excluded.file, saved_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- 4. Clean-up: delete old bills/orders that Drive has, keep their totals --------------------
create or replace function private.retention_purge(p_batch integer default 3000)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  s public.store_settings;
  v_cutoff date;
  v_bills uuid[];
  v_orders uuid[];
begin
  select * into s from public.store_settings where id = 1;
  if not coalesce(s.bill_cleanup_enabled, false) then
    return jsonb_build_object('ok', true, 'skipped', 'Clean-up is off');
  end if;
  v_cutoff := (private.ist_day(now()) - make_interval(months => greatest(coalesce(s.keep_bills_months, 3), 3)))::date;
  -- Only one clean-up at a time.
  if not pg_try_advisory_xact_lock(hashtext('retention_purge')) then
    return jsonb_build_object('ok', true, 'skipped', 'Already running');
  end if;

  -- Counter bills: old, saved in Drive, no udhaar entry.
  select coalesce(array_agg(id), '{}') into v_bills from (
    select b.id from public.pos_bills b
    where b.created_at < v_cutoff::timestamp at time zone 'Asia/Kolkata'
      and b.billed_at < v_cutoff::timestamp at time zone 'Asia/Kolkata'
      and exists (select 1 from public.backup_log l where l.kind = 'day' and l.period = private.ist_day(b.created_at))
      and not exists (select 1 from public.customer_ledger c where c.bill_id = b.id)
    order by b.created_at
    limit greatest(coalesce(p_batch, 3000), 1)
    for update skip locked
  ) x;

  insert into public.sales_quarters as q (quarter_start, source, bills, sales_paise, tax_paise, discount_paise, cash_paise, online_paise, credit_paise)
  select date_trunc('quarter', private.ist_day(b.billed_at))::date, 'counter', count(*), sum(b.total_paise), sum(b.tax_paise), sum(b.discount_paise),
         coalesce(sum(b.total_paise) filter (where b.payment_mode = 'cash'), 0),
         coalesce(sum(b.total_paise) filter (where b.payment_mode in ('upi', 'card')), 0),
         coalesce(sum(b.total_paise) filter (where b.payment_mode = 'credit'), 0)
  from public.pos_bills b where b.id = any (v_bills) and b.status = 'done'
  group by 1
  on conflict (quarter_start, source) do update set
    bills = q.bills + excluded.bills, sales_paise = q.sales_paise + excluded.sales_paise, tax_paise = q.tax_paise + excluded.tax_paise,
    discount_paise = q.discount_paise + excluded.discount_paise, cash_paise = q.cash_paise + coalesce(excluded.cash_paise, 0),
    online_paise = q.online_paise + coalesce(excluded.online_paise, 0), credit_paise = q.credit_paise + coalesce(excluded.credit_paise, 0),
    updated_at = now();

  -- Points history stays; a used-points entry stays "used" (hold_until cleared so it can't lapse).
  update public.loyalty_ledger set bill_id = null, hold_until = null where bill_id = any (v_bills);
  delete from public.pos_bills where id = any (v_bills);   -- bill items go with it

  -- Website orders: old, finished, saved in Drive, no coupon.
  select coalesce(array_agg(id), '{}') into v_orders from (
    select o.id from public.orders o
    where o.created_at < v_cutoff::timestamp at time zone 'Asia/Kolkata'
      and o.status in ('delivered', 'cancelled')
      and o.coupon_code is null
      and exists (select 1 from public.backup_log l where l.kind = 'day' and l.period = private.ist_day(o.created_at))
    order by o.created_at
    limit greatest(coalesce(p_batch, 3000), 1)
    for update skip locked
  ) x;

  insert into public.sales_quarters as q (quarter_start, source, bills, sales_paise, tax_paise, discount_paise, cash_paise, online_paise, credit_paise)
  select date_trunc('quarter', private.ist_day(o.created_at))::date, 'website', count(*), sum(o.total_paise),
         coalesce(sum((select sum(round(i.line_total_paise * coalesce(i.gst_rate, 0) / (100 + coalesce(i.gst_rate, 0))))
                       from public.order_items i where i.order_id = o.id and not i.is_unavailable)), 0),
         sum(o.discount_paise),
         coalesce(sum(o.total_paise) filter (where o.payment_method = 'cod'), 0),
         coalesce(sum(o.total_paise) filter (where o.payment_method <> 'cod'), 0),
         0
  from public.orders o where o.id = any (v_orders) and o.status = 'delivered'
  group by 1
  on conflict (quarter_start, source) do update set
    bills = q.bills + excluded.bills, sales_paise = q.sales_paise + excluded.sales_paise, tax_paise = q.tax_paise + excluded.tax_paise,
    discount_paise = q.discount_paise + excluded.discount_paise, cash_paise = q.cash_paise + coalesce(excluded.cash_paise, 0),
    online_paise = q.online_paise + coalesce(excluded.online_paise, 0), updated_at = now();

  update public.loyalty_ledger set order_id = null, hold_until = null where order_id = any (v_orders);
  delete from public.orders where id = any (v_orders);   -- order items and status history go with it

  if cardinality(v_bills) + cardinality(v_orders) > 0 then
    insert into public.audit_log (actor, action, entity, entity_id, details)
    values (auth.uid(), 'retention_purge', 'pos_bills', v_cutoff::text,
            jsonb_build_object('bills', cardinality(v_bills), 'orders', cardinality(v_orders), 'before', v_cutoff));
  end if;
  return jsonb_build_object('ok', true, 'bills', cardinality(v_bills), 'orders', cardinality(v_orders), 'before', v_cutoff);
end $$;

-- Called by the Drive script after a backup.
create or replace function public.drive_cleanup(p_secret text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.drive_ok(p_secret) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return private.retention_purge(3000);
end $$;

-- 5. For the owner ----------------------------------------------------------------------------

-- Database size, last Drive backup, clean-up state.
create or replace function public.backup_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.store_settings;
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into s from public.store_settings where id = 1;
  return jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'limit_bytes', 500 * 1024 * 1024,
    'last_day', (select max(period) from public.backup_log where kind = 'day'),
    'last_saved_at', (select max(saved_at) from public.backup_log),
    'last_gst', (select max(period) from public.backup_log where kind = 'gst'),
    'days_saved', (select count(*) from public.backup_log where kind = 'day'),
    'cleanup_enabled', s.bill_cleanup_enabled,
    'keep_months', s.keep_bills_months,
    'oldest_bill', (select min(billed_at) from public.pos_bills),
    'oldest_order', (select min(created_at) from public.orders),
    'bills', (select count(*) from public.pos_bills),
    'orders', (select count(*) from public.orders));
end $$;

-- The secret the Drive script needs (owner copies it once).
create or replace function public.drive_key()
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select value from private.secrets where name = 'drive');
end $$;

-- New key (if the old one leaked): the script must be given the new one.
create or replace function public.drive_new_key()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update private.secrets set value = v where name = 'drive';
  insert into public.audit_log (actor, action, entity, entity_id, details) values (auth.uid(), 'drive_new_key', 'secrets', 'drive', '{}'::jsonb);
  return v;
end $$;

-- Sales by quarter: totals kept for deleted bills + bills still in the database.
create or replace function public.sales_by_quarter()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('quarter', quarter_start, 'source', source, 'bills', bills, 'sales_paise', sales_paise, 'tax_paise', tax_paise,
                                        'discount_paise', discount_paise, 'cash_paise', cash_paise, 'online_paise', online_paise, 'credit_paise', credit_paise)
                     order by quarter_start desc, source)
    from (
      select quarter_start, source, sum(bills)::int as bills, sum(sales_paise)::bigint as sales_paise, sum(tax_paise)::bigint as tax_paise,
             sum(discount_paise)::bigint as discount_paise, sum(cash_paise)::bigint as cash_paise, sum(online_paise)::bigint as online_paise,
             sum(credit_paise)::bigint as credit_paise
      from (
        select quarter_start, source, bills, sales_paise, tax_paise, discount_paise, cash_paise, online_paise, credit_paise from public.sales_quarters
        union all
        select date_trunc('quarter', private.ist_day(b.billed_at))::date, 'counter', count(*), sum(b.total_paise), sum(b.tax_paise), sum(b.discount_paise),
               coalesce(sum(b.total_paise) filter (where b.payment_mode = 'cash'), 0),
               coalesce(sum(b.total_paise) filter (where b.payment_mode in ('upi', 'card')), 0),
               coalesce(sum(b.total_paise) filter (where b.payment_mode = 'credit'), 0)
        from public.pos_bills b where b.status = 'done' group by 1
        union all
        select date_trunc('quarter', private.ist_day(o.created_at))::date, 'website', count(*), sum(o.total_paise),
               coalesce(sum((select sum(round(i.line_total_paise * coalesce(i.gst_rate, 0) / (100 + coalesce(i.gst_rate, 0))))
                             from public.order_items i where i.order_id = o.id and not i.is_unavailable)), 0),
               sum(o.discount_paise),
               coalesce(sum(o.total_paise) filter (where o.payment_method = 'cod'), 0),
               coalesce(sum(o.total_paise) filter (where o.payment_method <> 'cod'), 0), 0
        from public.orders o where o.status = 'delivered' group by 1
      ) all_rows
      group by quarter_start, source
    ) q), '[]'::jsonb);
end $$;

-- 6. Permissions --------------------------------------------------------------------------
revoke all on function private.tg_last_sold_bill() from public, anon, authenticated;
revoke all on function private.tg_last_sold_order() from public, anon, authenticated;
revoke all on function private.drive_ok(text) from public, anon, authenticated;
revoke all on function private.retention_purge(integer) from public, anon, authenticated;

revoke execute on function public.drive_pending_days(text, integer) from public;
revoke execute on function public.drive_export_day(text, date) from public;
revoke execute on function public.drive_pending_months(text) from public;
revoke execute on function public.drive_gst_month(text, date) from public;
revoke execute on function public.drive_saved(text, text, date, integer, integer, text) from public;
revoke execute on function public.drive_cleanup(text) from public;
-- The Drive script uses the public (anon) key plus the secret.
grant execute on function public.drive_pending_days(text, integer) to anon, authenticated;
grant execute on function public.drive_export_day(text, date) to anon, authenticated;
grant execute on function public.drive_pending_months(text) to anon, authenticated;
grant execute on function public.drive_gst_month(text, date) to anon, authenticated;
grant execute on function public.drive_saved(text, text, date, integer, integer, text) to anon, authenticated;
grant execute on function public.drive_cleanup(text) to anon, authenticated;

revoke execute on function public.backup_status() from public, anon;
revoke execute on function public.drive_key() from public, anon;
revoke execute on function public.drive_new_key() from public, anon;
revoke execute on function public.sales_by_quarter() from public, anon;
grant execute on function public.backup_status() to authenticated;
grant execute on function public.drive_key() to authenticated;
grant execute on function public.drive_new_key() to authenticated;
grant execute on function public.sales_by_quarter() to authenticated;

notify pgrst, 'reload schema';
