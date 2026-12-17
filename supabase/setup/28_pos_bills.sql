-- Vaishnavi Store setup — part 28: Counter billing (POS), step 2 — bills
-- Run in Supabase → SQL Editor. Safe to run again if it fails halfway.
--
-- Counter bills live next to website orders and take stock from the same rows.
-- Prices are GST-inclusive (as printed on packs); the tax part is worked out per line.
-- Every bill carries a key made on the billing computer, so a bill saved while the
-- internet was down and sent again later is never counted twice.

create table if not exists public.pos_bills (
  id               uuid primary key default gen_random_uuid(),
  bill_no          bigint generated always as identity (start with 1) unique,
  idempotency_key  uuid not null unique,
  customer_name    text check (length(customer_name) <= 80),
  phone            text check (phone ~ '^[6-9][0-9]{9}$'),
  payment_mode     text not null check (payment_mode in ('cash', 'upi', 'card', 'credit')),  -- credit = udhaar (part 33)
  item_count       integer not null check (item_count >= 0),
  subtotal_paise   integer not null check (subtotal_paise >= 0),
  discount_paise   integer not null default 0 check (discount_paise >= 0 and discount_paise <= subtotal_paise),
  round_off_paise  integer not null default 0 check (round_off_paise between -50 and 50),
  total_paise      integer not null check (total_paise >= 0 and total_paise = subtotal_paise - discount_paise + round_off_paise),
  taxable_paise    integer not null default 0,
  tax_paise        integer not null default 0,
  status           text not null default 'done' check (status in ('done', 'cancelled')),
  cancel_reason    text check (length(cancel_reason) <= 200),
  cancelled_at     timestamptz,
  cancelled_by     uuid,
  billed_at        timestamptz not null default now(),  -- time on the billing computer
  created_at       timestamptz not null default now(),  -- time it reached the server
  created_by       uuid,
  offline          boolean not null default false
);
create index if not exists pos_bills_billed_idx on public.pos_bills (billed_at desc);

create table if not exists public.pos_bill_items (
  id               bigint generated always as identity primary key,
  bill_id          uuid not null references public.pos_bills (id) on delete cascade,
  variant_id       uuid references public.product_variants (id) on delete set null,
  product_name     text not null,
  variant_label    text,
  hsn_code         text,
  gst_rate         numeric(5,2) not null default 0,
  mrp_paise        integer,
  list_price_paise integer,           -- price in the system when billed
  unit_price_paise integer not null check (unit_price_paise > 0),
  qty              integer not null check (qty between 1 and 9999),
  line_total_paise integer not null check (line_total_paise = unit_price_paise * qty),
  discount_paise   integer not null default 0 check (discount_paise >= 0),  -- share of the bill discount
  taxable_paise    integer not null,
  tax_paise        integer not null
);
create index if not exists pos_bill_items_bill_idx on public.pos_bill_items (bill_id);
create index if not exists pos_bill_items_variant_idx on public.pos_bill_items (variant_id);

alter table public.pos_bills enable row level security;
alter table public.pos_bill_items enable row level security;

-- Owner sees all bills; counter staff see today's (India time). Writes only via functions.
drop policy if exists pos_bills_read on public.pos_bills;
create policy pos_bills_read on public.pos_bills for select to authenticated
  using (public.is_owner() or (public.is_team_member()
         and (billed_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date));
drop policy if exists pos_bill_items_read on public.pos_bill_items;
create policy pos_bill_items_read on public.pos_bill_items for select to authenticated
  using (exists (select 1 from public.pos_bills b where b.id = bill_id));

revoke all on public.pos_bills, public.pos_bill_items from anon;
revoke insert, update, delete on public.pos_bills, public.pos_bill_items from authenticated;
grant select on public.pos_bills, public.pos_bill_items to authenticated;

-- ---------- Bill as JSON (for printing) ---------------------------------
create or replace function private.pos_bill_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(b) || jsonb_build_object('items', coalesce((
    select jsonb_agg(to_jsonb(i) - 'bill_id' order by i.id) from public.pos_bill_items i where i.bill_id = b.id), '[]'::jsonb))
  from public.pos_bills b where b.id = p_id
$$;
revoke all on function private.pos_bill_json(uuid) from public, anon, authenticated;

-- ---------- Make a bill ------------------------------------------------
-- p_items: [{ variant_id, qty, price_paise? }]  or a loose item without variant:
--          [{ name, qty, price_paise, gst_rate? }]
-- Returns { ok, duplicate, bill, short: [{variant_id, name, had, sold}] }.
-- Stock never blocks a counter sale (the item is in the customer's hand); if the
-- system showed less, stock goes to 0 and the item is listed in "short" so the
-- owner can fix the count.
-- p_payment_mode 'credit' (udhaar, part 33) needs the customer's name and mobile; part of it
-- can be paid at once (p_paid_now_paise, by p_paid_mode). The rest goes on their khata.
drop function if exists public.pos_create_bill(uuid, jsonb, text, integer, text, text, timestamptz);
create or replace function public.pos_create_bill(
  p_key uuid,
  p_items jsonb,
  p_payment_mode text default 'cash',
  p_discount_paise integer default 0,
  p_customer_name text default null,
  p_phone text default null,
  p_billed_at timestamptz default null,
  p_paid_now_paise integer default 0,
  p_paid_mode text default 'cash')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_existing uuid;
  v_bill uuid;
  e jsonb;
  v public.product_variants;
  v_name text;
  v_lines jsonb := '[]'::jsonb;
  v_short jsonb := '[]'::jsonb;
  v_qty integer;
  v_unit integer;
  v_list integer;
  v_gst numeric;
  v_sub integer := 0;
  v_disc integer := greatest(coalesce(p_discount_paise, 0), 0);
  v_after integer;
  v_round integer;
  v_phone text := nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10), '');
  v_when timestamptz := coalesce(p_billed_at, now());
  l jsonb;
  k integer := 0;
  n integer;
  v_share integer;
  v_left integer;
  v_net integer;
  v_taxable integer;
  v_tax_total integer := 0;
  v_taxable_total integer := 0;
  v_count integer := 0;
  v_shares integer[] := '{}';
  v_big integer;
  v_big_val integer;
  v_err_hint text;
  v_err_msg text;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_key is null then
    raise exception 'Missing bill key' using errcode = '22023';
  end if;

  -- Same bill sent again (retry / offline queue): return the saved one.
  select id into v_existing from public.pos_bills where idempotency_key = p_key;
  if v_existing is not null then
    return jsonb_build_object('ok', true, 'duplicate', true, 'bill', private.pos_bill_json(v_existing), 'short', '[]'::jsonb);
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('ok', false, 'code', 'empty', 'message', 'Add at least one item.');
  end if;
  n := jsonb_array_length(p_items);
  if n > 300 then
    return jsonb_build_object('ok', false, 'code', 'too_many', 'message', 'Too many lines in one bill (max 300).');
  end if;
  if coalesce(p_payment_mode, '') not in ('cash', 'upi', 'card', 'credit') then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Choose cash, UPI, card or udhaar.');
  end if;
  if v_phone is not null and v_phone !~ '^[6-9][0-9]{9}$' then v_phone := null; end if;
  if p_payment_mode = 'credit' then
    if to_regprocedure('private.pos_ledger_for_bill(uuid, integer, text)') is null then
      return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Udhaar is not set up yet (run setup part 33).');
    end if;
    if v_phone is null or length(trim(coalesce(p_customer_name, ''))) < 2 then
      return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Udhaar needs the customer''s name and 10-digit mobile number.');
    end if;
    if coalesce(p_paid_mode, 'cash') not in ('cash', 'upi', 'card') then
      return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Paid-now mode must be cash, UPI or card.');
    end if;
  end if;
  -- Offline bills can arrive late; keep their time unless it is clearly wrong.
  if v_when > now() + interval '10 minutes' or v_when < now() - interval '7 days' then v_when := now(); end if;

  -- Lock the items in a fixed order so two counters can't deadlock.
  perform 1 from public.product_variants
    where id in (select (x ->> 'variant_id')::uuid from jsonb_array_elements(p_items) x
                 where x ->> 'variant_id' is not null)
    order by id for update;

  for e in select * from jsonb_array_elements(p_items) loop
    v_qty := (e ->> 'qty')::integer;
    if v_qty is null or v_qty < 1 or v_qty > 9999 then
      raise exception 'Quantity must be 1 to 9999.' using errcode = '22023', hint = 'invalid';
    end if;

    if e ->> 'variant_id' is not null then
      select * into v from public.product_variants where id = (e ->> 'variant_id')::uuid;
      if not found then
        raise exception 'An item was deleted. Remove it and add again.' using errcode = '22023', hint = 'missing_item';
      end if;
      select name into v_name from public.products where id = v.product_id;
      v_list := private.pos_price(v);
      v_unit := coalesce(nullif(e ->> 'price_paise', '')::integer, v_list);
      v_gst := v.gst_rate;
      if v.stock_qty < v_qty then
        v_short := v_short || jsonb_build_object('variant_id', v.id, 'name', v_name, 'had', v.stock_qty, 'sold', v_qty);
      end if;
      update public.product_variants set stock_qty = greatest(stock_qty - v_qty, 0) where id = v.id;
      v_lines := v_lines || jsonb_build_object('variant_id', v.id, 'name', v_name, 'label', v.label,
        'hsn', v.hsn_code, 'gst', v_gst, 'mrp', v.mrp_paise, 'list', v_list, 'unit', v_unit, 'qty', v_qty);
    else
      v_name := left(trim(coalesce(e ->> 'name', '')), 120);
      v_unit := nullif(e ->> 'price_paise', '')::integer;
      v_gst := coalesce(nullif(e ->> 'gst_rate', '')::numeric, 0);
      if length(v_name) < 1 then v_name := 'Item'; end if;
      if v_gst not in (0, 0.25, 1.5, 3, 5, 12, 18, 28, 40) then v_gst := 0; end if;
      v_lines := v_lines || jsonb_build_object('variant_id', null, 'name', v_name, 'label', null,
        'hsn', null, 'gst', v_gst, 'mrp', null, 'list', null, 'unit', v_unit, 'qty', v_qty);
    end if;

    if v_unit is null or v_unit <= 0 or v_unit > 10000000 then
      raise exception 'Rate must be more than ₹0 for %.', v_name using errcode = '22023', hint = 'invalid';
    end if;
    v_sub := v_sub + v_unit * v_qty;
    v_count := v_count + v_qty;
  end loop;

  if v_disc > v_sub then
    raise exception 'Discount is more than the bill.' using errcode = '22023', hint = 'invalid';
  end if;
  -- Round to the nearest rupee, as shops do.
  v_after := v_sub - v_disc;
  v_round := (round(v_after / 100.0) * 100)::integer - v_after;
  if p_payment_mode = 'credit' and (coalesce(p_paid_now_paise, 0) < 0 or coalesce(p_paid_now_paise, 0) > v_after + v_round) then
    raise exception 'Paid now must be between ₹0 and the bill total.' using errcode = '22023', hint = 'invalid';
  end if;

  begin
    insert into public.pos_bills (idempotency_key, customer_name, phone, payment_mode, item_count,
      subtotal_paise, discount_paise, round_off_paise, total_paise, billed_at, created_by, offline)
    values (p_key, nullif(left(trim(coalesce(p_customer_name, '')), 80), ''), v_phone, p_payment_mode, v_count,
      v_sub, v_disc, v_round, v_after + v_round, v_when, auth.uid(), v_when < now() - interval '2 minutes')
    returning id into v_bill;
  exception when unique_violation then
    -- Another tab saved the same bill a moment ago. Undo nothing: this whole call rolls back.
    raise exception 'Bill already saved, refresh' using errcode = '40001';
  end;

  -- Spread the bill discount over the lines (by value) so GST is on the real amount.
  -- Each line gets its rounded-down share; the few paise left go to the biggest line.
  for l in select * from jsonb_array_elements(v_lines) loop
    k := k + 1;
    v_net := (l ->> 'unit')::integer * (l ->> 'qty')::integer;
    v_shares[k] := case when v_sub = 0 then 0 else floor(v_disc::numeric * v_net / v_sub)::integer end;
    if v_big is null or v_net > v_big_val then v_big := k; v_big_val := v_net; end if;
  end loop;
  v_left := v_disc - coalesce((select sum(x) from unnest(v_shares) x), 0);
  if v_big is not null then v_shares[v_big] := v_shares[v_big] + v_left; end if;

  k := 0;
  for l in select * from jsonb_array_elements(v_lines) loop
    k := k + 1;
    v_share := v_shares[k];
    v_net := (l ->> 'unit')::integer * (l ->> 'qty')::integer - v_share;
    v_taxable := round(v_net * 100.0 / (100 + (l ->> 'gst')::numeric))::integer;
    v_taxable_total := v_taxable_total + v_taxable;
    v_tax_total := v_tax_total + (v_net - v_taxable);
    insert into public.pos_bill_items (bill_id, variant_id, product_name, variant_label, hsn_code, gst_rate,
      mrp_paise, list_price_paise, unit_price_paise, qty, line_total_paise, discount_paise, taxable_paise, tax_paise)
    values (v_bill, (l ->> 'variant_id')::uuid, l ->> 'name', l ->> 'label', l ->> 'hsn', (l ->> 'gst')::numeric,
      (l ->> 'mrp')::integer, (l ->> 'list')::integer, (l ->> 'unit')::integer, (l ->> 'qty')::integer,
      (l ->> 'unit')::integer * (l ->> 'qty')::integer, v_share, v_taxable, v_net - v_taxable);
  end loop;

  update public.pos_bills set taxable_paise = v_taxable_total, tax_paise = v_tax_total where id = v_bill;

  -- Udhaar: put the bill on the customer's khata (minus anything paid now).
  if p_payment_mode = 'credit' then
    perform private.pos_ledger_for_bill(v_bill, coalesce(p_paid_now_paise, 0), coalesce(p_paid_mode, 'cash'));
  end if;

  return jsonb_build_object('ok', true, 'duplicate', false, 'bill', private.pos_bill_json(v_bill), 'short', v_short);
exception when sqlstate '22023' then
  -- A refusal after stock was already touched: everything above is rolled back
  -- (no stock change, no bill, no khata entry) and the reason goes back to the counter.
  get stacked diagnostics v_err_hint = pg_exception_hint, v_err_msg = message_text;
  return jsonb_build_object('ok', false, 'code', coalesce(nullif(v_err_hint, ''), 'invalid'), 'message', v_err_msg);
end $$;

-- ---------- Cancel a bill (owner) ---------------------------------------
create or replace function public.pos_cancel_bill(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b public.pos_bills;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can cancel a bill' using errcode = '42501';
  end if;
  select * into b from public.pos_bills where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'Bill not found.');
  end if;
  if b.status = 'cancelled' then
    return jsonb_build_object('ok', true, 'bill', private.pos_bill_json(p_id));
  end if;
  update public.product_variants v set stock_qty = v.stock_qty + x.qty
    from (select variant_id, sum(qty)::integer as qty from public.pos_bill_items
          where bill_id = p_id and variant_id is not null group by variant_id) x
    where v.id = x.variant_id;
  update public.pos_bills set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
    cancel_reason = nullif(left(trim(coalesce(p_reason, '')), 200), '')
    where id = p_id;
  -- Udhaar bill: take it (and anything paid with it) off the customer's khata.
  if to_regprocedure('private.pos_ledger_cancel_bill(uuid)') is not null then
    perform private.pos_ledger_cancel_bill(p_id);
  end if;
  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'cancel', 'pos_bills', p_id::text, jsonb_build_object('bill_no', b.bill_no, 'total_paise', b.total_paise, 'reason', p_reason));
  return jsonb_build_object('ok', true, 'bill', private.pos_bill_json(p_id));
end $$;

-- ---------- Day summary ------------------------------------------------
-- Staff: today only. Owner: any day.
create or replace function public.pos_day_summary(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_day date := coalesce(p_day, v_today);
  v_from timestamptz;
  v_to timestamptz;
  v jsonb;
  v2 jsonb;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if v_day <> v_today and not public.is_owner() then
    raise exception 'Only the owner can see other days' using errcode = '42501';
  end if;
  v_from := v_day::timestamp at time zone 'Asia/Kolkata';
  v_to := (v_day + 1)::timestamp at time zone 'Asia/Kolkata';

  select jsonb_build_object(
    'day', v_day,
    'bills', count(*) filter (where status = 'done'),
    'cancelled', count(*) filter (where status = 'cancelled'),
    'total_paise', coalesce(sum(total_paise) filter (where status = 'done'), 0),
    'discount_paise', coalesce(sum(discount_paise) filter (where status = 'done'), 0),
    'tax_paise', coalesce(sum(tax_paise) filter (where status = 'done'), 0),
    'cash_paise', coalesce(sum(total_paise) filter (where status = 'done' and payment_mode = 'cash'), 0),
    'upi_paise', coalesce(sum(total_paise) filter (where status = 'done' and payment_mode = 'upi'), 0),
    'card_paise', coalesce(sum(total_paise) filter (where status = 'done' and payment_mode = 'card'), 0),
    'credit_paise', coalesce(sum(total_paise) filter (where status = 'done' and payment_mode = 'credit'), 0))
  into v
  from public.pos_bills where billed_at >= v_from and billed_at < v_to;

  -- Udhaar money received today (paid with a bill or later), by mode.
  if to_regclass('public.customer_ledger') is not null then
    execute $q$
      select jsonb_build_object(
        'received_cash_paise', coalesce(sum(-amount_paise) filter (where mode = 'cash'), 0),
        'received_upi_paise', coalesce(sum(-amount_paise) filter (where mode = 'upi'), 0),
        'received_card_paise', coalesce(sum(-amount_paise) filter (where mode = 'card'), 0))
      from public.customer_ledger
      where kind = 'payment' and status = 'done' and at >= $1 and at < $2 $q$
      into v2 using v_from, v_to;
    v := v || coalesce(v2, '{}'::jsonb);
  end if;

  return v || jsonb_build_object('gst', coalesce((
    select jsonb_agg(jsonb_build_object('rate', i.gst_rate, 'taxable_paise', sum_taxable, 'tax_paise', sum_tax) order by i.gst_rate)
    from (select i.gst_rate, sum(i.taxable_paise) as sum_taxable, sum(i.tax_paise) as sum_tax
          from public.pos_bill_items i join public.pos_bills b on b.id = i.bill_id
          where b.status = 'done' and b.billed_at >= v_from and b.billed_at < v_to
          group by i.gst_rate) i), '[]'::jsonb));
end $$;

revoke execute on function public.pos_create_bill(uuid, jsonb, text, integer, text, text, timestamptz, integer, text) from public, anon;
revoke execute on function public.pos_cancel_bill(uuid, text) from public, anon;
revoke execute on function public.pos_day_summary(date) from public, anon;
grant execute on function public.pos_create_bill(uuid, jsonb, text, integer, text, text, timestamptz, integer, text) to authenticated;
grant execute on function public.pos_cancel_bill(uuid, text) to authenticated;
grant execute on function public.pos_day_summary(date) to authenticated;
