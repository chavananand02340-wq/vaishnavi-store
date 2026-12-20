-- Vaishnavi Store setup — part 30: Purchase entry and challans (stock in / out)
-- Run in Supabase → SQL Editor. Safe to run again.
--
-- One table for every stock document:
--   purchase     supplier bill: stock in, purchase rate saved (GST input)
--   challan_in   goods received without a bill yet (stock in)
--   challan_out  goods sent out / returned / damaged (stock out)
-- Rates on these documents are WITHOUT GST (as on supplier invoices); GST is added on top.

create table if not exists public.parties (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 2 and 120),
  phone      text check (phone ~ '^[6-9][0-9]{9}$'),
  gstin      text check (gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  address    text check (length(address) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists parties_name_key on public.parties (lower(name));
drop trigger if exists parties_updated_at on public.parties;
create trigger parties_updated_at before update on public.parties
  for each row execute function public.tg_set_updated_at();

create table if not exists public.stock_docs (
  id              uuid primary key default gen_random_uuid(),
  doc_no          bigint generated always as identity (start with 1) unique,
  idempotency_key uuid not null unique,
  kind            text not null check (kind in ('purchase', 'challan_in', 'challan_out')),
  party_id        uuid references public.parties (id) on delete set null,
  party_name      text check (length(party_name) <= 120),
  ref_no          text check (length(ref_no) <= 40),       -- supplier bill / challan number
  ref_date        date,
  doc_date        timestamptz not null default now(),
  item_count      integer not null default 0,
  taxable_paise   bigint not null default 0,
  tax_paise       bigint not null default 0,
  total_paise     bigint not null default 0,
  notes           text check (length(notes) <= 300),
  party_gstin     text,
  igst            boolean not null default false,  -- supplier in another state: IGST instead of CGST + SGST
  status          text not null default 'done' check (status in ('done', 'cancelled')),
  cancel_reason   text check (length(cancel_reason) <= 200),
  cancelled_at    timestamptz,
  created_by      uuid,
  created_at      timestamptz not null default now()
);
create index if not exists stock_docs_date_idx on public.stock_docs (doc_date desc);
alter table public.stock_docs add column if not exists party_gstin text;
alter table public.stock_docs add column if not exists igst boolean not null default false;

create table if not exists public.stock_doc_items (
  id            bigint generated always as identity primary key,
  doc_id        uuid not null references public.stock_docs (id) on delete cascade,
  variant_id    uuid references public.product_variants (id) on delete set null,
  product_name  text not null,
  variant_label text,
  hsn_code      text,
  gst_rate      numeric(5,2) not null default 0,
  qty           integer not null check (qty between 1 and 100000),
  rate_paise    integer not null default 0 check (rate_paise >= 0),   -- per unit, without GST
  taxable_paise bigint not null,
  tax_paise     bigint not null
);
create index if not exists stock_doc_items_doc_idx on public.stock_doc_items (doc_id);
create index if not exists stock_doc_items_variant_idx on public.stock_doc_items (variant_id);

alter table public.parties enable row level security;
alter table public.stock_docs enable row level security;
alter table public.stock_doc_items enable row level security;
drop policy if exists parties_owner on public.parties;
create policy parties_owner on public.parties for select to authenticated using (public.is_owner());
drop policy if exists stock_docs_owner on public.stock_docs;
create policy stock_docs_owner on public.stock_docs for select to authenticated using (public.is_owner());
drop policy if exists stock_doc_items_owner on public.stock_doc_items;
create policy stock_doc_items_owner on public.stock_doc_items for select to authenticated using (public.is_owner());
revoke all on public.parties, public.stock_docs, public.stock_doc_items from anon;
revoke insert, update, delete on public.parties, public.stock_docs, public.stock_doc_items from authenticated;
grant select on public.parties, public.stock_docs, public.stock_doc_items to authenticated;

-- Cost of each counter sale = purchase rate at that moment (for item-wise profit).
alter table public.pos_bill_items add column if not exists cost_paise integer;
create or replace function private.tg_pos_item_cost()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.cost_paise is null and new.variant_id is not null then
    select purchase_price_paise into new.cost_paise from public.product_variants where id = new.variant_id;
  end if;
  return new;
end $$;
revoke all on function private.tg_pos_item_cost() from public, anon, authenticated;
drop trigger if exists pos_bill_items_cost on public.pos_bill_items;
create trigger pos_bill_items_cost before insert on public.pos_bill_items
  for each row execute function private.tg_pos_item_cost();

-- ---------- Document as JSON ------------------------------------------
create or replace function private.stock_doc_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(d) || jsonb_build_object('items', coalesce((
    select jsonb_agg(to_jsonb(i) - 'doc_id' order by i.id) from public.stock_doc_items i where i.doc_id = d.id), '[]'::jsonb))
  from public.stock_docs d where d.id = p_id
$$;
revoke all on function private.stock_doc_json(uuid) from public, anon, authenticated;

-- ---------- Save a purchase / challan (owner) ---------------------------
-- p_items: [{ variant_id, qty, rate_paise, gst_rate?, mrp_paise?, sale_price_paise? }]
--   gst_rate: if given, also saved on the item. mrp / sale price: if given (purchase
--   or challan in), the item's MRP / selling rate are updated too.
-- Order: checks → one lock per key → read and check every line → write. Any refusal
-- rolls back the whole call (no stock change, no supplier, no document).
create or replace function public.pos_save_stock_doc(
  p_key uuid,
  p_kind text,
  p_items jsonb,
  p_party_name text default null,
  p_party_gstin text default null,
  p_ref_no text default null,
  p_ref_date date default null,
  p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_gst constant numeric[] := array[0, 0.25, 1.5, 3, 5, 12, 18, 28, 40];
  v_existing public.stock_docs;
  v_doc uuid;
  v_party uuid;
  v_pname text := nullif(left(regexp_replace(trim(coalesce(p_party_name, '')), '\s+', ' ', 'g'), 120), '');
  v_gstin text := nullif(upper(regexp_replace(coalesce(p_party_gstin, ''), '\s', '', 'g')), '');
  e jsonb;
  v public.product_variants;
  v_name text;
  v_qty integer;
  v_rate integer;
  v_gst numeric;
  v_mrp integer;
  v_sale integer;
  v_taxable bigint;
  v_tax bigint;
  t_taxable bigint := 0;
  t_tax bigint := 0;
  t_count integer := 0;
  v_in boolean := p_kind in ('purchase', 'challan_in');
  v_store_gstin text;
  v_igst boolean := false;
  v_short text;
  k integer := 0;
  v_err_msg text;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can enter purchases and challans' using errcode = '42501';
  end if;
  if p_key is null then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Missing entry key. Refresh the page and try again.');
  end if;
  if coalesce(p_kind, '') not in ('purchase', 'challan_in', 'challan_out') then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Choose purchase, challan in or challan out.');
  end if;

  -- One key at a time; the same entry sent twice is saved once.
  perform pg_advisory_xact_lock(hashtextextended('stock_doc:' || p_key::text, 0));
  select * into v_existing from public.stock_docs where idempotency_key = p_key;
  if found then
    if v_existing.kind <> p_kind or v_existing.party_name is distinct from v_pname then
      return jsonb_build_object('ok', false, 'code', 'key_reused',
        'message', 'This entry key was already used for a different entry. Refresh the page and try again.');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'doc', private.stock_doc_json(v_existing.id));
  end if;

  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Add at least one item.');
  end if;
  if jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Add at least one item.');
  end if;
  if jsonb_array_length(p_items) > 500 then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Too many lines (max 500).');
  end if;
  if p_kind = 'purchase' and (v_pname is null or length(v_pname) < 2) then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Write the supplier name.');
  end if;
  if v_gstin is not null and v_gstin !~ '^[0-9]{2}[A-Z0-9]{13}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'GSTIN should be 15 letters/numbers.');
  end if;

  -- Read and check every line before anything is written.
  for e in select * from jsonb_array_elements(p_items) loop
    k := k + 1;
    if jsonb_typeof(e) is distinct from 'object' then
      raise exception 'Line %: not an item.', k using errcode = '22023';
    end if;
    if coalesce(e ->> 'variant_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Line %: item not found. Remove it and add again.', k using errcode = '22023';
    end if;
    if coalesce(e ->> 'qty', '') !~ '^[0-9]{1,6}$' or (e ->> 'qty')::integer not between 1 and 100000 then
      raise exception 'Line %: quantity must be a whole number from 1 to 1,00,000.', k using errcode = '22023';
    end if;
    if coalesce(e ->> 'rate_paise', '0') !~ '^[0-9]{1,9}$'
       or coalesce(e ->> 'mrp_paise', '0') !~ '^[0-9]{1,9}$'
       or coalesce(e ->> 'sale_price_paise', '0') !~ '^[0-9]{1,9}$' then
      raise exception 'Line %: rates must be whole paise.', k using errcode = '22023';
    end if;
    if e ? 'gst_rate' and jsonb_typeof(e -> 'gst_rate') <> 'null'
       and (jsonb_typeof(e -> 'gst_rate') <> 'number' or (e ->> 'gst_rate')::numeric <> all (c_gst)) then
      raise exception 'Line %: GST % is not a valid rate.', k, e ->> 'gst_rate' using errcode = '22023';
    end if;
  end loop;

  -- Lock the items in a fixed order (no deadlocks with the counter or the website).
  perform 1 from public.product_variants
    where id in (select (x ->> 'variant_id')::uuid from jsonb_array_elements(p_items) x)
    order by id for update;

  k := 0;
  for e in select * from jsonb_array_elements(p_items) loop
    k := k + 1;
    select * into v from public.product_variants where id = (e ->> 'variant_id')::uuid;
    if not found then
      raise exception 'Line %: an item was deleted. Remove it and try again.', k using errcode = '22023';
    end if;
    if p_kind = 'purchase' and coalesce((e ->> 'rate_paise')::integer, 0) = 0 then
      select name into v_name from public.products where id = v.product_id;
      raise exception 'Write the purchase rate for %', v_name using errcode = '22023';
    end if;
  end loop;

  -- Challan out can't send more than the system has (the same item on several lines is added up).
  -- Counter sales are different: the item is in the customer's hand, so they are never blocked.
  if p_kind = 'challan_out' then
    select string_agg(format('%s: stock %s, entered %s', p.name, v2.stock_qty, x.qty), '; ' order by p.name)
      into v_short
    from (select (e2 ->> 'variant_id')::uuid as variant_id, sum((e2 ->> 'qty')::integer) as qty
          from jsonb_array_elements(p_items) e2 group by 1) x
    join public.product_variants v2 on v2.id = x.variant_id
    join public.products p on p.id = v2.product_id
    where x.qty > v2.stock_qty;
    if v_short is not null then
      raise exception 'More than the stock in the system. %', v_short using errcode = '22023';
    end if;
  end if;

  -- Write ---------------------------------------------------------------------------
  -- Supplier: find by name (any case), create if new, keep the GSTIN. Safe if two entries add it at once.
  if v_pname is not null and length(v_pname) >= 2 then
    insert into public.parties (name, gstin) values (v_pname, v_gstin)
      on conflict ((lower(name))) do nothing
      returning id into v_party;
    if v_party is null then
      select id into v_party from public.parties where lower(name) = lower(v_pname);
      if v_gstin is not null then
        update public.parties set gstin = v_gstin where id = v_party and gstin is distinct from v_gstin;
      end if;
    end if;
  end if;

  -- Supplier in another state (first 2 digits of GSTIN differ): IGST.
  select upper(nullif(trim(gstin), '')) into v_store_gstin from public.store_settings where id = 1;
  v_igst := p_kind = 'purchase' and v_gstin is not null and v_store_gstin is not null and left(v_gstin, 2) <> left(v_store_gstin, 2);

  insert into public.stock_docs (idempotency_key, kind, party_id, party_name, party_gstin, igst, ref_no, ref_date, notes, created_by)
  values (p_key, p_kind, v_party, v_pname, v_gstin, v_igst, nullif(left(trim(coalesce(p_ref_no, '')), 40), ''), p_ref_date,
          nullif(left(trim(coalesce(p_notes, '')), 300), ''), auth.uid())
  returning id into v_doc;

  for e in select * from jsonb_array_elements(p_items) loop
    select * into v from public.product_variants where id = (e ->> 'variant_id')::uuid;
    select name into v_name from public.products where id = v.product_id;
    v_qty := (e ->> 'qty')::integer;
    v_rate := coalesce((e ->> 'rate_paise')::integer, 0);
    v_gst := coalesce((e ->> 'gst_rate')::numeric, v.gst_rate);
    v_mrp := (e ->> 'mrp_paise')::integer;
    v_sale := (e ->> 'sale_price_paise')::integer;

    v_taxable := v_rate::bigint * v_qty;
    v_tax := round(v_taxable * v_gst / 100.0)::bigint;
    t_taxable := t_taxable + v_taxable;
    t_tax := t_tax + v_tax;
    t_count := t_count + v_qty;

    insert into public.stock_doc_items (doc_id, variant_id, product_name, variant_label, hsn_code, gst_rate, qty, rate_paise, taxable_paise, tax_paise)
    values (v_doc, v.id, v_name, v.label, v.hsn_code, v_gst, v_qty, v_rate, v_taxable, v_tax);

    if v_in then
      perform private.pos_unarchive(v.id);  -- new stock for a put-away item brings it back
      update public.product_variants set
        stock_qty = stock_qty + v_qty,
        purchase_price_paise = case when p_kind = 'purchase' and v_rate > 0 then v_rate else purchase_price_paise end,
        gst_rate = v_gst,
        mrp_paise = case when v_mrp is not null and v_mrp >= coalesce(v_sale, price_paise) then v_mrp else mrp_paise end,
        price_paise = case when v_sale is not null and v_sale > 0
                            and v_sale <= coalesce(case when v_mrp >= coalesce(v_sale, price_paise) then v_mrp end, mrp_paise, v_sale)
                           then v_sale else price_paise end,
        sale_price_paise = case when v_sale is not null and v_sale > 0 and sale_price_paise >= v_sale then null else sale_price_paise end
      where id = v.id;
    else
      update public.product_variants set stock_qty = stock_qty - v_qty where id = v.id;  -- checked above, never below 0
    end if;
  end loop;

  update public.stock_docs set item_count = t_count, taxable_paise = t_taxable, tax_paise = t_tax,
    total_paise = t_taxable + t_tax where id = v_doc;

  return jsonb_build_object('ok', true, 'duplicate', false, 'doc', private.stock_doc_json(v_doc));
exception when sqlstate '22023' then
  get stacked diagnostics v_err_msg = message_text;
  return jsonb_build_object('ok', false, 'code', 'invalid', 'message', v_err_msg);
end $$;

-- ---------- Cancel (owner) ------------------------------------------------
-- challan_out: stock comes back (always safe).
-- purchase / challan_in: the stock must still be there. If some was already sold or sent
-- out, the cancel is refused with the items and their stock, so the owner can decide
-- (e.g. challan out the rest, or correct the count first). Stock is never forced to 0.
-- Item prices changed by the purchase (MRP, sale rate, purchase rate) are not reverted.
-- Cancelling again changes nothing and writes no audit row.
create or replace function public.pos_cancel_stock_doc(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.stock_docs;
  v_short text;
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into d from public.stock_docs where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'Not found.');
  end if;
  if d.status = 'cancelled' then
    return jsonb_build_object('ok', true, 'already', true, 'doc', private.stock_doc_json(p_id));
  end if;

  perform 1 from public.product_variants
    where id in (select variant_id from public.stock_doc_items where doc_id = p_id and variant_id is not null)
    order by id for update;

  if d.kind in ('purchase', 'challan_in') then
    select string_agg(format('%s: stock %s, this entry added %s', p.name, v.stock_qty, x.qty), '; ' order by p.name)
      into v_short
    from (select variant_id, sum(qty)::integer as qty from public.stock_doc_items
          where doc_id = p_id and variant_id is not null group by variant_id) x
    join public.product_variants v on v.id = x.variant_id
    join public.products p on p.id = v.product_id
    where v.stock_qty < x.qty;
    if v_short is not null then
      return jsonb_build_object('ok', false, 'code', 'stock_used',
        'message', 'Can''t cancel: some of this stock is already sold or sent out. ' || v_short);
    end if;
  end if;

  update public.product_variants v
    set stock_qty = case when d.kind = 'challan_out' then v.stock_qty + x.qty else v.stock_qty - x.qty end
    from (select variant_id, sum(qty)::integer as qty from public.stock_doc_items
          where doc_id = p_id and variant_id is not null group by variant_id) x
    where v.id = x.variant_id;
  update public.stock_docs set status = 'cancelled', cancelled_at = now(),
    cancel_reason = nullif(left(trim(coalesce(p_reason, '')), 200), '') where id = p_id;
  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'cancel', 'stock_docs', p_id::text, jsonb_build_object('kind', d.kind, 'doc_no', d.doc_no, 'reason', p_reason));
  return jsonb_build_object('ok', true, 'doc', private.stock_doc_json(p_id));
end $$;

-- ---------- List (owner) ------------------------------------------------
create or replace function public.pos_list_stock_docs(p_from date, p_to date, p_kind text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(private.stock_doc_json(d.id) order by d.doc_date desc)
    from (select id, doc_date from public.stock_docs
          where doc_date >= p_from::timestamp at time zone 'Asia/Kolkata'
            and doc_date < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
            and (p_kind is null or kind = p_kind)
          order by doc_date desc limit 500) d), '[]'::jsonb);
end $$;

-- Supplier names for the entry form.
create or replace function public.pos_list_parties()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when public.is_owner() then coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'gstin', gstin) order by name) from public.parties), '[]'::jsonb)
  else '[]'::jsonb end
$$;

revoke execute on function public.pos_save_stock_doc(uuid, text, jsonb, text, text, text, date, text) from public, anon;
revoke execute on function public.pos_cancel_stock_doc(uuid, text) from public, anon;
revoke execute on function public.pos_list_stock_docs(date, date, text) from public, anon;
revoke execute on function public.pos_list_parties() from public, anon;
grant execute on function public.pos_save_stock_doc(uuid, text, jsonb, text, text, text, date, text) to authenticated;
grant execute on function public.pos_cancel_stock_doc(uuid, text) to authenticated;
grant execute on function public.pos_list_stock_docs(date, date, text) to authenticated;
grant execute on function public.pos_list_parties() to authenticated;
