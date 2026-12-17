-- Vaishnavi Store setup — part 33: Udhaar (customer khata / credit ledger)
-- Run in Supabase → SQL Editor AFTER part 28. Safe to run again.
--
-- Each customer (by mobile number) has a khata. Entries:
--   sale     udhaar bill at the counter            (+ amount: customer owes more)
--   payment  money received (with a bill or later)  (− amount)
--   opening  balance carried over from the old register / Trade Soft (+ or −)
--   adjust   owner correction, e.g. rounding off a small balance (+ or −)
-- Balance = sum of all entries that are not cancelled. Nothing is ever deleted:
-- a wrong entry is cancelled (with a reason) so the history stays complete.

-- Counter bills may now be udhaar.
alter table public.pos_bills drop constraint if exists pos_bills_payment_mode_check;
alter table public.pos_bills add constraint pos_bills_payment_mode_check
  check (payment_mode in ('cash', 'upi', 'card', 'credit'));

create table if not exists public.customers (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (length(name) between 2 and 80),
  phone              text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  address            text check (length(address) <= 300),
  credit_limit_paise integer check (credit_limit_paise >= 0),   -- null = no limit
  notes              text check (length(notes) <= 300),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
drop trigger if exists customers_updated_at on public.customers;
create trigger customers_updated_at before update on public.customers
  for each row execute function public.tg_set_updated_at();

create table if not exists public.customer_ledger (
  id              bigint generated always as identity primary key,
  idempotency_key uuid unique,
  customer_id     uuid not null references public.customers (id) on delete restrict,
  kind            text not null check (kind in ('sale', 'payment', 'opening', 'adjust')),
  amount_paise    integer not null check (amount_paise <> 0),
  mode            text check (mode in ('cash', 'upi', 'card')),   -- payments only
  bill_id         uuid references public.pos_bills (id) on delete restrict,
  note            text check (length(note) <= 200),
  at              timestamptz not null default now(),
  status          text not null default 'done' check (status in ('done', 'cancelled')),
  cancel_reason   text check (length(cancel_reason) <= 200),
  cancelled_at    timestamptz,
  created_by      uuid,
  constraint ledger_kind_sign check (
    (kind = 'sale' and amount_paise > 0 and bill_id is not null)
    or (kind = 'payment' and amount_paise < 0 and mode is not null)
    or kind in ('opening', 'adjust'))
);
create index if not exists customer_ledger_customer_idx on public.customer_ledger (customer_id, at);
create index if not exists customer_ledger_bill_idx on public.customer_ledger (bill_id);
create index if not exists customer_ledger_at_idx on public.customer_ledger (at);

alter table public.customers enable row level security;
alter table public.customer_ledger enable row level security;
drop policy if exists customers_team on public.customers;
create policy customers_team on public.customers for select to authenticated using (public.is_team_member());
drop policy if exists customer_ledger_team on public.customer_ledger;
create policy customer_ledger_team on public.customer_ledger for select to authenticated using (public.is_team_member());
revoke all on public.customers, public.customer_ledger from anon;
revoke insert, update, delete on public.customers, public.customer_ledger from authenticated;
grant select on public.customers, public.customer_ledger to authenticated;

-- ---------- Helpers -----------------------------------------------------
create or replace function private.customer_balance(p_customer uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount_paise), 0)::bigint from public.customer_ledger where customer_id = p_customer and status = 'done'
$$;
revoke all on function private.customer_balance(uuid) from public, anon, authenticated;

-- Customer by mobile; created if new, name updated if it was blank-ish.
create or replace function private.customer_for(p_phone text, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_name text := left(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), 80);
  v_id uuid;
begin
  if v_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'Mobile number must be 10 digits' using errcode = '22023';
  end if;
  select id into v_id from public.customers where phone = v_phone;
  if v_id is null then
    if length(v_name) < 2 then
      raise exception 'Write the customer''s name' using errcode = '22023';
    end if;
    insert into public.customers (name, phone) values (v_name, v_phone)
    on conflict (phone) do nothing
    returning id into v_id;
    if v_id is null then select id into v_id from public.customers where phone = v_phone; end if;
  end if;
  return v_id;
end $$;
revoke all on function private.customer_for(text, text) from public, anon, authenticated;

-- Called by pos_create_bill for an udhaar bill (same transaction).
create or replace function private.pos_ledger_for_bill(p_bill uuid, p_paid_now integer, p_paid_mode text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.pos_bills;
  v_customer uuid;
begin
  select * into b from public.pos_bills where id = p_bill;
  v_customer := private.customer_for(b.phone, b.customer_name);
  if b.total_paise > 0 then
    insert into public.customer_ledger (customer_id, kind, amount_paise, bill_id, note, at, created_by)
    values (v_customer, 'sale', b.total_paise, b.id, 'Bill C-' || b.bill_no, b.billed_at, auth.uid());
  end if;
  if p_paid_now > 0 then
    insert into public.customer_ledger (customer_id, kind, amount_paise, mode, bill_id, note, at, created_by)
    values (v_customer, 'payment', -p_paid_now, p_paid_mode, b.id, 'Paid with bill C-' || b.bill_no, b.billed_at, auth.uid());
  end if;
end $$;
revoke all on function private.pos_ledger_for_bill(uuid, integer, text) from public, anon, authenticated;

-- Called by pos_cancel_bill: the bill (and money paid with it) leaves the khata.
create or replace function private.pos_ledger_cancel_bill(p_bill uuid)
returns void language sql security definer set search_path = '' as $$
  update public.customer_ledger set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Bill cancelled'
  where bill_id = p_bill and status = 'done'
$$;
revoke all on function private.pos_ledger_cancel_bill(uuid) from public, anon, authenticated;

-- ---------- Lists -------------------------------------------------------
-- Customers with their balance. p_filter: due (owes money) | all | advance (paid extra)
create or replace function public.pos_customers(p_query text default null, p_filter text default 'due', p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := nullif(trim(p_query), '');
  r jsonb;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  with b as (
    select c.id, c.name, c.phone, c.address, c.credit_limit_paise, c.notes,
           coalesce(sum(l.amount_paise) filter (where l.status = 'done'), 0)::bigint as balance_paise,
           max(l.at) filter (where l.status = 'done') as last_at,
           max(l.at) filter (where l.status = 'done' and l.kind = 'payment') as last_payment_at
    from public.customers c
    left join public.customer_ledger l on l.customer_id = c.id
    where v_q is null or c.name ilike '%' || v_q || '%'
       or (length(regexp_replace(v_q, '\D', '', 'g')) >= 3 and c.phone like '%' || regexp_replace(v_q, '\D', '', 'g') || '%')
    group by c.id
  ), f as (
    select * from b where case coalesce(p_filter, 'due')
      when 'due' then balance_paise > 0
      when 'advance' then balance_paise < 0
      else true end
  )
  select jsonb_build_object(
    'total', (select count(*) from f),
    'due_paise', (select coalesce(sum(balance_paise) filter (where balance_paise > 0), 0) from b),
    'due_customers', (select count(*) filter (where balance_paise > 0) from b),
    'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.balance_paise desc, x.name)
                      from (select * from f order by balance_paise desc, name
                            offset greatest(coalesce(p_offset, 0), 0)
                            limit least(greatest(coalesce(p_limit, 50), 1), 500)) x), '[]'::jsonb))
  into r;
  return r;
end $$;

-- One customer's khata with a running balance (oldest first).
create or replace function public.pos_customer_statement(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into c from public.customers where id = p_customer;
  if not found then
    return null;
  end if;
  return to_jsonb(c) || jsonb_build_object(
    'balance_paise', private.customer_balance(c.id),
    'entries', coalesce((
      select jsonb_agg(to_jsonb(e) order by e.at, e.id)
      from (select l.id, l.kind, l.amount_paise, l.mode, l.bill_id, b.bill_no, l.note, l.at, l.status, l.cancel_reason,
                   sum(l.amount_paise) filter (where l.status = 'done') over (order by l.at, l.id) as running_paise
            from public.customer_ledger l
            left join public.pos_bills b on b.id = l.bill_id
            where l.customer_id = c.id
            order by l.at, l.id) e), '[]'::jsonb));
end $$;

-- ---------- Money received / owner entries ------------------------------
-- Every entry carries a key made on the phone/computer. One key = one entry:
--   * the same key sent again (double tap, retry, second tab) returns the saved entry;
--   * the same key with a different customer, kind, amount or mode is refused (key_reused);
--   * two sends of one key at the same moment are serialised by a lock on the key.

-- Anyone at the counter can record money received.
create or replace function public.pos_receive_payment(p_key uuid, p_customer uuid, p_amount_paise integer, p_mode text default 'cash', p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.customer_ledger;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_key is null then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Missing payment key. Refresh the page and try again.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ledger:' || p_key::text, 0));
  select * into x from public.customer_ledger where idempotency_key = p_key;
  if found then
    if x.customer_id is distinct from p_customer or x.kind <> 'payment'
       or x.amount_paise is distinct from -p_amount_paise or x.mode is distinct from p_mode then
      return jsonb_build_object('ok', false, 'code', 'key_reused',
        'message', 'This payment key was already used for a different entry. Refresh the page and try again.');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'balance_paise', private.customer_balance(p_customer));
  end if;
  if coalesce(p_amount_paise, 0) <= 0 or p_amount_paise > 100000000 then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Write the amount received (up to ₹10 lakh).');
  end if;
  if coalesce(p_mode, '') not in ('cash', 'upi', 'card') then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Choose cash, UPI or card.');
  end if;
  if p_customer is null or not exists (select 1 from public.customers where id = p_customer) then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Customer not found.');
  end if;
  insert into public.customer_ledger (idempotency_key, customer_id, kind, amount_paise, mode, note, created_by)
  values (p_key, p_customer, 'payment', -p_amount_paise, p_mode, nullif(left(trim(coalesce(p_note, '')), 200), ''), auth.uid());
  return jsonb_build_object('ok', true, 'duplicate', false, 'balance_paise', private.customer_balance(p_customer));
end $$;

-- Owner: opening balance from the old register, or a correction. Amount may be + or −.
create or replace function public.pos_ledger_entry(p_key uuid, p_customer uuid, p_kind text, p_amount_paise integer, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.customer_ledger;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can add opening balances or corrections' using errcode = '42501';
  end if;
  if p_key is null then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Missing entry key. Refresh the page and try again.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ledger:' || p_key::text, 0));
  select * into x from public.customer_ledger where idempotency_key = p_key;
  if found then
    if x.customer_id is distinct from p_customer or x.kind is distinct from p_kind or x.amount_paise is distinct from p_amount_paise then
      return jsonb_build_object('ok', false, 'code', 'key_reused',
        'message', 'This entry key was already used for a different entry. Refresh the page and try again.');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'balance_paise', private.customer_balance(p_customer));
  end if;
  if coalesce(p_kind, '') not in ('opening', 'adjust') then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Choose opening balance or correction.');
  end if;
  if coalesce(p_amount_paise, 0) = 0 or abs(p_amount_paise::bigint) > 100000000 then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Write the amount (up to ₹10 lakh).');
  end if;
  if p_kind = 'adjust' and length(trim(coalesce(p_note, ''))) < 3 then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Write why you are correcting the balance.');
  end if;
  if p_customer is null or not exists (select 1 from public.customers where id = p_customer) then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Customer not found.');
  end if;
  insert into public.customer_ledger (idempotency_key, customer_id, kind, amount_paise, note, created_by)
  values (p_key, p_customer, p_kind, p_amount_paise, nullif(left(trim(coalesce(p_note, '')), 200), ''), auth.uid());
  return jsonb_build_object('ok', true, 'duplicate', false, 'balance_paise', private.customer_balance(p_customer));
end $$;

-- Owner: cancel a wrong payment / opening / correction (udhaar bills are cancelled from the bill).
create or replace function public.pos_cancel_ledger_entry(p_id bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.customer_ledger;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can cancel khata entries' using errcode = '42501';
  end if;
  select * into e from public.customer_ledger where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'Entry not found.');
  end if;
  if e.status = 'cancelled' then
    -- Already cancelled (double tap / second tab): nothing to do, no second audit entry.
    return jsonb_build_object('ok', true, 'already', true, 'balance_paise', private.customer_balance(e.customer_id));
  end if;
  if e.kind = 'sale' or e.bill_id is not null then
    return jsonb_build_object('ok', false, 'message', 'This came with a bill. Cancel the bill instead (Bills → Cancel bill).');
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    return jsonb_build_object('ok', false, 'message', 'Write why you are cancelling it.');
  end if;
  update public.customer_ledger set status = 'cancelled', cancelled_at = now(), cancel_reason = left(trim(p_reason), 200)
  where id = p_id and status = 'done';
  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'cancel', 'customer_ledger', p_id::text, jsonb_build_object('kind', e.kind, 'amount_paise', e.amount_paise, 'reason', p_reason));
  return jsonb_build_object('ok', true, 'balance_paise', private.customer_balance(e.customer_id));
end $$;

-- Owner: edit a customer (name, address, credit limit, notes). Anyone at the counter can add one.
create or replace function public.pos_save_customer(p_id uuid, p_name text, p_phone text, p_address text default null, p_credit_limit_paise integer default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_name text := left(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), 80);
  v_id uuid := p_id;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_id is not null and not public.is_owner() then
    raise exception 'Only the owner can edit a customer' using errcode = '42501';
  end if;
  if length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'message', 'Write the customer''s name.');
  end if;
  if v_phone !~ '^[6-9][0-9]{9}$' then
    return jsonb_build_object('ok', false, 'message', 'Mobile number must be 10 digits.');
  end if;
  if exists (select 1 from public.customers where phone = v_phone and id is distinct from p_id) then
    return jsonb_build_object('ok', false, 'message', 'Another customer already has this mobile number.');
  end if;
  if p_credit_limit_paise is not null and p_credit_limit_paise < 0 then
    return jsonb_build_object('ok', false, 'message', 'Udhaar limit can''t be below ₹0.');
  end if;
  begin
    if p_id is null then
      insert into public.customers (name, phone, address, credit_limit_paise, notes)
      values (v_name, v_phone, nullif(trim(coalesce(p_address, '')), ''), case when public.is_owner() then p_credit_limit_paise end, nullif(trim(coalesce(p_notes, '')), ''))
      returning id into v_id;
    else
      update public.customers set name = v_name, phone = v_phone, address = nullif(trim(coalesce(p_address, '')), ''),
        credit_limit_paise = p_credit_limit_paise, notes = nullif(trim(coalesce(p_notes, '')), '')
      where id = p_id;
      if not found then
        return jsonb_build_object('ok', false, 'message', 'Customer not found.');
      end if;
    end if;
  exception when unique_violation then
    -- Someone added the same mobile a moment ago.
    return jsonb_build_object('ok', false, 'message', 'Another customer already has this mobile number.');
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Counter: mobile number typed → name, bills and udhaar balance (replaces part 29's version).
create or replace function public.pos_customer_by_phone(p_phone text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v jsonb;
  c public.customers;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if v_phone !~ '^[6-9][0-9]{9}$' then
    return null;
  end if;
  select * into c from public.customers where phone = v_phone;
  select jsonb_build_object(
           'name', coalesce(c.name, (select customer_name from public.pos_bills
                    where phone = v_phone and customer_name is not null order by billed_at desc limit 1)),
           'bills', count(*),
           'total_paise', coalesce(sum(total_paise), 0),
           'last_at', max(billed_at))
    into v
  from public.pos_bills where phone = v_phone and status = 'done';
  if c.id is not null then
    v := v || jsonb_build_object('customer_id', c.id, 'balance_paise', private.customer_balance(c.id), 'credit_limit_paise', c.credit_limit_paise);
  elsif (v ->> 'bills')::integer = 0 then
    select jsonb_build_object('name', customer_name, 'bills', 0, 'total_paise', 0, 'last_at', null)
      into v
    from public.orders where phone = v_phone order by created_at desc limit 1;
  end if;
  return v;
end $$;

revoke execute on function public.pos_customers(text, text, integer, integer) from public, anon;
revoke execute on function public.pos_customer_statement(uuid) from public, anon;
revoke execute on function public.pos_receive_payment(uuid, uuid, integer, text, text) from public, anon;
revoke execute on function public.pos_ledger_entry(uuid, uuid, text, integer, text) from public, anon;
revoke execute on function public.pos_cancel_ledger_entry(bigint, text) from public, anon;
revoke execute on function public.pos_save_customer(uuid, text, text, text, integer, text) from public, anon;
revoke execute on function public.pos_customer_by_phone(text) from public, anon;
grant execute on function public.pos_customers(text, text, integer, integer) to authenticated;
grant execute on function public.pos_customer_statement(uuid) to authenticated;
grant execute on function public.pos_receive_payment(uuid, uuid, integer, text, text) to authenticated;
grant execute on function public.pos_ledger_entry(uuid, uuid, text, integer, text) to authenticated;
grant execute on function public.pos_cancel_ledger_entry(bigint, text) to authenticated;
grant execute on function public.pos_save_customer(uuid, text, text, text, integer, text) to authenticated;
grant execute on function public.pos_customer_by_phone(text) to authenticated;
