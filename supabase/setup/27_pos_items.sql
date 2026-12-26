-- Vaishnavi Store setup — part 27: Counter billing (POS), step 1 — item master
-- Run in Supabase → SQL Editor. Safe to run again if it fails halfway.
--
-- Every shop item (from Trade Soft) is a product with one size (product_variant).
-- The counter and the website share the same row, so one stock number for both.
--   sku           = Trade Soft item code (already unique)
--   barcode       = what the scanner reads (not unique: some packs share one)
--   hsn_code, gst_rate, purchase_price_paise = for GST bills and profit

alter table public.product_variants add column if not exists barcode text;
alter table public.product_variants add column if not exists hsn_code text;
alter table public.product_variants add column if not exists gst_rate numeric(5,2) not null default 0;
alter table public.product_variants add column if not exists purchase_price_paise integer;

do $$ begin
  alter table public.product_variants add constraint variants_pos_checks check (
    (barcode is null or barcode ~ '^[A-Za-z0-9\-]{3,40}$')
    and (hsn_code is null or hsn_code ~ '^[0-9]{2,8}$')
    and gst_rate in (0, 0.25, 1.5, 3, 5, 12, 18, 28, 40)
    and (purchase_price_paise is null or purchase_price_paise >= 0)
    and (sku is null or length(sku) between 1 and 40));
exception when duplicate_object then null;
end $$;

-- Archive (part 35): items with no stock and no sale/purchase for a year are put away.
-- Nothing is deleted (bills and GST registers still point at them); restore any time.
alter table public.product_variants add column if not exists archived_at timestamptz;
alter table public.product_variants add column if not exists archived_online boolean not null default false;
comment on column public.product_variants.archived_at is 'Put away after a year with no stock and no movement. Null = in use.';
comment on column public.product_variants.archived_online is 'The product was on the website when this item was put away (restore shows it again).';
create index if not exists product_variants_archived_idx on public.product_variants (archived_at) where archived_at is not null;

create index if not exists product_variants_barcode_idx on public.product_variants (barcode) where barcode is not null;
create index if not exists product_variants_updated_idx on public.product_variants (updated_at, id);

-- Website visibility stays products.is_active. The counter can sell any item,
-- including ones not shown online, so it reads through the functions below.

-- ---------- Helpers ----------------------------------------------------
-- Brings a put-away item back (new stock arrived, or the owner restored it).
create or replace function private.pos_unarchive(p_variant_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_pid uuid; v_online boolean;
begin
  -- read the old flag first: RETURNING would give the new (cleared) value
  select product_id, archived_online into v_pid, v_online
    from public.product_variants where id = p_variant_id and archived_at is not null for update;
  if not found then return; end if;
  update public.product_variants set archived_at = null, archived_online = false where id = p_variant_id;
  if v_online then
    update public.products set is_active = true where id = v_pid and not is_active;
  end if;
end $$;
revoke all on function private.pos_unarchive(uuid) from public, anon, authenticated;

create or replace function private.pos_slug(p_name text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(trim(both '-' from regexp_replace(lower(p_name), '[^a-z0-9]+', '-', 'g')), ''), 'items')
$$;
revoke all on function private.pos_slug(text) from public, anon, authenticated;

-- Category by name (case-insensitive). A new one is hidden on the website unless
-- the import shows items online, so customers never see empty categories.
drop function if exists private.pos_category_for(text);
create or replace function private.pos_category_for(p_name text, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_name text := left(coalesce(nullif(regexp_replace(trim(p_name), '\s+', ' ', 'g'), ''), 'General'), 60);
  v_id uuid;
  v_slug text;
  v_try text;
  n integer := 1;
begin
  if length(v_name) < 2 then v_name := 'General'; end if;
  select id into v_id from public.categories where lower(name) = lower(v_name) order by created_at limit 1;
  if v_id is not null then return v_id; end if;
  v_slug := left(private.pos_slug(v_name), 50);
  v_try := v_slug;
  while exists (select 1 from public.categories where slug = v_try) loop
    n := n + 1;
    v_try := v_slug || '-' || n;
  end loop;
  insert into public.categories (name, slug, sort_order, is_active)
  values (v_name, v_try, 1000 + (select count(*) from public.categories), coalesce(p_active, false))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function private.pos_category_for(text, boolean) from public, anon, authenticated;

-- Price the customer pays now (same rule as the website quote).
create or replace function private.pos_price(v public.product_variants)
returns integer language sql stable set search_path = '' as $$
  select case when v.sale_price_paise is not null and (v.sale_ends_at is null or v.sale_ends_at > now())
              then v.sale_price_paise else v.price_paise end
$$;
revoke all on function private.pos_price(public.product_variants) from public, anon, authenticated;

-- ---------- Counter catalogue (cached on the billing computer) ---------
-- Keyset pages ordered by (changed_at, id). First call: p_since null → all items.
-- Later calls pass the last row's changed_at/id to get only what changed.
create or replace function public.pos_catalog(p_since timestamptz default null, p_after uuid default null, p_limit integer default 2000)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_rows jsonb;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.t, x.id), '[]'::jsonb) into v_rows
  from (
    select v.id, p.id as pid, p.name as n, p.name_local as nl, v.label as l,
           v.barcode as b, v.sku as c, private.pos_price(v) as p, v.mrp_paise as m,
           v.stock_qty as s, v.hsn_code as h, v.gst_rate as g,
           (v.is_active and p.is_active) as w,
           (v.archived_at is not null) as a,
           greatest(v.updated_at, p.updated_at) as t
    from public.product_variants v
    join public.products p on p.id = v.product_id
    where p_since is null
       or (greatest(v.updated_at, p.updated_at), v.id) > (p_since, coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid))
    order by greatest(v.updated_at, p.updated_at), v.id
    limit least(greatest(coalesce(p_limit, 2000), 1), 5000)
  ) x;
  return jsonb_build_object('rows', v_rows, 'server_time', now());
end $$;

-- ---------- Import from Trade Soft (owner) ----------------------------
-- p_rows: [{ code, name, barcode, hsn, gst, mrp, price, purchase, stock, group, label }]
-- money in paise. Matches existing items by code (sku); updates only what changed.
create or replace function public.pos_import_items(p_rows jsonb, p_show_online boolean default false, p_set_stock boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  i integer := 0;
  v_code text; v_name text; v_barcode text; v_hsn text; v_label text;
  v_gst numeric; v_mrp integer; v_price integer; v_buy integer; v_stock integer;
  v_cat uuid; v_pid uuid; v_vid uuid;
  v_ins integer := 0; v_upd integer := 0; v_same integer := 0;
  v_err jsonb := '[]'::jsonb;
  v_n integer;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can import items' using errcode = '42501';
  end if;
  -- Type first, length after: jsonb_array_length() fails on anything but a list.
  if p_rows is null or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Send the items as a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 1000 then
    raise exception 'Send 1 to 1000 rows at a time' using errcode = '22023';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    if jsonb_typeof(r) is distinct from 'object' then
      v_err := v_err || jsonb_build_object('row', i, 'reason', 'Not an item row');
      continue;
    end if;
    begin
      v_code := nullif(left(trim(r ->> 'code'), 40), '');
      v_name := left(regexp_replace(trim(coalesce(r ->> 'name', '')), '\s+', ' ', 'g'), 120);
      v_barcode := nullif(regexp_replace(coalesce(r ->> 'barcode', ''), '[^A-Za-z0-9\-]', '', 'g'), '');
      if v_barcode is not null and length(v_barcode) not between 3 and 40 then v_barcode := null; end if;
      v_hsn := nullif(regexp_replace(coalesce(r ->> 'hsn', ''), '[^0-9]', '', 'g'), '');
      if v_hsn is not null and length(v_hsn) not between 2 and 8 then v_hsn := null; end if;
      v_label := left(coalesce(nullif(trim(r ->> 'label'), ''), '1 pc'), 40);
      v_gst := coalesce(nullif(r ->> 'gst', '')::numeric, 0);
      v_price := nullif(r ->> 'price', '')::integer;
      v_mrp := nullif(r ->> 'mrp', '')::integer;
      v_buy := nullif(r ->> 'purchase', '')::integer;
      v_stock := greatest(coalesce(floor(nullif(r ->> 'stock', '')::numeric)::integer, 0), 0);

      if length(v_name) < 2 then
        v_err := v_err || jsonb_build_object('row', i, 'code', v_code, 'reason', 'Name missing');
        continue;
      end if;
      if v_price is null or v_price <= 0 then
        v_price := v_mrp;  -- many shops sell at MRP
      end if;
      if v_price is null or v_price <= 0 then
        v_err := v_err || jsonb_build_object('row', i, 'code', v_code, 'name', v_name, 'reason', 'Sale rate and MRP missing');
        continue;
      end if;
      if v_mrp is not null and v_mrp < v_price then v_mrp := null; end if;
      if v_gst not in (0, 0.25, 1.5, 3, 5, 12, 18, 28, 40) then
        v_err := v_err || jsonb_build_object('row', i, 'code', v_code, 'name', v_name, 'reason', 'GST % not valid: ' || v_gst);
        continue;
      end if;

      v_vid := null;
      if v_code is not null then
        select id, product_id into v_vid, v_pid from public.product_variants where sku = v_code;
      end if;

      if v_vid is null then
        v_cat := private.pos_category_for(r ->> 'group', p_show_online);
        insert into public.products (category_id, name, is_active)
        values (v_cat, v_name, p_show_online) returning id into v_pid;
        insert into public.product_variants (product_id, label, price_paise, mrp_paise, stock_qty, sku, barcode, hsn_code, gst_rate, purchase_price_paise)
        values (v_pid, v_label, v_price, v_mrp, v_stock, v_code, v_barcode, v_hsn, v_gst, v_buy);
        v_ins := v_ins + 1;
      else
        -- Stock is back for a put-away item: bring it back first (it may return to the website).
        if p_set_stock and v_stock > 0 then perform private.pos_unarchive(v_vid); end if;
        -- Items shown on the website keep the name written for customers (also while put away);
        -- counter-only items follow the Trade Soft name.
        update public.products p set name = v_name
          where p.id = v_pid and not p.is_active and p.name is distinct from v_name
            and not exists (select 1 from public.product_variants x where x.product_id = p.id and x.archived_online)
            -- a product with flavours/shades (part 41) keeps its own name
            and not exists (select 1 from public.product_variants x where x.product_id = p.id and x.id <> v_vid);
        update public.product_variants set
            price_paise = v_price,
            mrp_paise = v_mrp,
            sale_price_paise = case when sale_price_paise < v_price then sale_price_paise end,
            barcode = coalesce(v_barcode, barcode),
            hsn_code = coalesce(v_hsn, hsn_code),
            gst_rate = v_gst,
            purchase_price_paise = coalesce(v_buy, purchase_price_paise),
            stock_qty = case when p_set_stock then v_stock else stock_qty end
          where id = v_vid
            and (price_paise, mrp_paise, barcode, hsn_code, gst_rate, purchase_price_paise, stock_qty)
                is distinct from
                (v_price, v_mrp, coalesce(v_barcode, barcode), coalesce(v_hsn, hsn_code), v_gst,
                 coalesce(v_buy, purchase_price_paise), case when p_set_stock then v_stock else stock_qty end);
        get diagnostics v_n = row_count;
        if v_n > 0 then v_upd := v_upd + 1; else v_same := v_same + 1; end if;
      end if;
    exception when others then
      v_err := v_err || jsonb_build_object('row', i, 'code', v_code, 'name', v_name, 'reason', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('added', v_ins, 'updated', v_upd, 'unchanged', v_same,
    'skipped', jsonb_array_length(v_err), 'errors', v_err);
end $$;

-- ---------- Stock report (owner) --------------------------------------
-- p_filter: all | low | out | online | offline | archived ("all" leaves out put-away items)
create or replace function public.pos_stock_report(p_query text default null, p_filter text default 'all', p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := nullif(trim(p_query), '');
  v_low integer;
  v_rows jsonb;
  v_total integer;
  v_sum jsonb;
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select low_stock_threshold into v_low from public.store_settings where id = 1;

  with base as (
    select v.id, p.id as product_id, p.name, v.label, v.sku, v.barcode, v.stock_qty,
           private.pos_price(v) as price_paise, v.mrp_paise, v.purchase_price_paise, v.gst_rate,
           (v.is_active and p.is_active) as online, c.name as category, v.archived_at
    from public.product_variants v
    join public.products p on p.id = v.product_id
    join public.categories c on c.id = p.category_id
    where (v_q is null
           or v.sku = v_q or v.barcode = v_q
           or (p.name || ' ' || coalesce(p.search_keywords, '')) ilike '%' || v_q || '%')
      and (v.archived_at is null) = (coalesce(p_filter, 'all') <> 'archived')
      and case coalesce(p_filter, 'all')
            when 'low' then v.stock_qty between 1 and v_low
            when 'out' then v.stock_qty = 0
            when 'online' then v.is_active and p.is_active
            when 'offline' then not (v.is_active and p.is_active)
            else true end
  )
  select count(*)::integer,
         jsonb_build_object(
           'units', coalesce(sum(stock_qty), 0),
           'value_at_cost_paise', coalesce(sum(stock_qty::bigint * coalesce(purchase_price_paise, 0)), 0),
           'value_at_sale_paise', coalesce(sum(stock_qty::bigint * price_paise), 0)),
         coalesce((select jsonb_agg(to_jsonb(b) order by b.name, b.label)
                   from (select * from base order by name, label
                         offset greatest(coalesce(p_offset, 0), 0)
                         limit least(greatest(coalesce(p_limit, 50), 1), 500)) b), '[]'::jsonb)
    into v_total, v_sum, v_rows
  from base;

  return jsonb_build_object('total', v_total, 'summary', v_sum, 'rows', v_rows, 'low_at', v_low);
end $$;

-- Owner sets the exact stock after counting the shelf.
create or replace function public.pos_set_stock(p_variant_id uuid, p_qty integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_qty is null or p_qty < 0 or p_qty > 1000000 then
    raise exception 'Stock must be 0 or more' using errcode = '22023';
  end if;
  update public.product_variants set stock_qty = p_qty where id = p_variant_id;
end $$;

revoke execute on function public.pos_catalog(timestamptz, uuid, integer) from public, anon;
revoke execute on function public.pos_import_items(jsonb, boolean, boolean) from public, anon;
revoke execute on function public.pos_stock_report(text, text, integer, integer) from public, anon;
revoke execute on function public.pos_set_stock(uuid, integer) from public, anon;
grant execute on function public.pos_catalog(timestamptz, uuid, integer) to authenticated;
grant execute on function public.pos_import_items(jsonb, boolean, boolean) to authenticated;
grant execute on function public.pos_stock_report(text, text, integer, integer) to authenticated;
grant execute on function public.pos_set_stock(uuid, integer) to authenticated;
