-- Vaishnavi Store setup — part 36: add a new item from the billing screen
-- Run in Supabase → SQL Editor after parts 27–35. Safe to run again.
--
-- Owner and counter staff can add an item that is not in the system yet (a customer
-- brings it to the counter). It is added as a counter item: hidden on the website
-- unless the owner ticks "Show on website". Staff can only ADD, never change an
-- existing item. Every add is written to the audit log.
-- Same key twice (double tap, retry after a bad connection) adds the item only once.

alter table public.product_variants add column if not exists added_key uuid;
create unique index if not exists product_variants_added_key_idx on public.product_variants (added_key) where added_key is not null;

-- p_item: { name, label, code, barcode, hsn, gst, mrp, price, purchase, stock, group, online } (money in paise)
create or replace function public.pos_add_item(p_key uuid, p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner boolean := public.is_owner();
  v_name text; v_label text; v_code text; v_barcode text; v_hsn text;
  v_gst numeric; v_mrp integer; v_price integer; v_buy integer; v_stock integer;
  v_online boolean;
  v_cat uuid; v_pid uuid; v_vid uuid;
  v_dup record;
  v_hint text; v_msg text;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_key is null then
    return jsonb_build_object('ok', false, 'code', 'bad_input', 'message', 'Missing request id. Refresh the page and try again.');
  end if;
  if p_item is null or jsonb_typeof(p_item) is distinct from 'object' then
    return jsonb_build_object('ok', false, 'code', 'bad_input', 'message', 'Fill in the item details.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pos_add_item:' || p_key, 0));
  select v.id into v_vid from public.product_variants v where v.added_key = p_key;
  if found then
    return jsonb_build_object('ok', true, 'duplicate', true, 'item', private.pos_item_json(v_vid));
  end if;

  v_name := left(regexp_replace(trim(coalesce(p_item ->> 'name', '')), '\s+', ' ', 'g'), 120);
  v_label := left(coalesce(nullif(regexp_replace(trim(coalesce(p_item ->> 'label', '')), '\s+', ' ', 'g'), ''), '1 pc'), 40);
  v_code := nullif(trim(coalesce(p_item ->> 'code', '')), '');
  v_barcode := nullif(regexp_replace(coalesce(p_item ->> 'barcode', ''), '[^A-Za-z0-9\-]', '', 'g'), '');
  v_hsn := nullif(regexp_replace(coalesce(p_item ->> 'hsn', ''), '[^0-9]', '', 'g'), '');
  v_online := v_owner and coalesce((p_item ->> 'online')::boolean, false);

  if length(v_name) < 2 then
    raise exception 'Write the item name' using errcode = '22023', hint = 'bad_input';
  end if;
  if v_code is not null and length(v_code) > 40 then
    raise exception 'Item code is too long (max 40)' using errcode = '22023', hint = 'bad_input';
  end if;
  if v_barcode is not null and length(v_barcode) not between 3 and 40 then
    raise exception 'Barcode should be 3 to 40 letters or digits' using errcode = '22023', hint = 'bad_input';
  end if;
  if v_hsn is not null and length(v_hsn) not between 2 and 8 then
    raise exception 'HSN code should be 2 to 8 digits' using errcode = '22023', hint = 'bad_input';
  end if;
  if coalesce(p_item ->> 'gst', '0') !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$'
     or (p_item ->> 'gst')::numeric not in (0, 0.25, 1.5, 3, 5, 12, 18, 28, 40) then
    raise exception 'Choose a valid GST %%' using errcode = '22023', hint = 'bad_input';
  end if;
  v_gst := coalesce(nullif(p_item ->> 'gst', '')::numeric, 0);
  if coalesce(p_item ->> 'price', '') !~ '^[0-9]{1,9}$' or coalesce(p_item ->> 'mrp', '0') !~ '^[0-9]{1,9}$'
     or coalesce(p_item ->> 'purchase', '0') !~ '^[0-9]{1,9}$' or coalesce(p_item ->> 'stock', '0') !~ '^[0-9]{1,6}$' then
    raise exception 'Rate, MRP, purchase rate and stock must be numbers' using errcode = '22023', hint = 'bad_input';
  end if;
  v_price := (p_item ->> 'price')::integer;
  v_mrp := nullif((p_item ->> 'mrp')::integer, 0);
  v_buy := nullif((p_item ->> 'purchase')::integer, 0);
  v_stock := coalesce((p_item ->> 'stock')::integer, 0);
  if v_price is null or v_price < 1 or v_price > 100000000 then
    raise exception 'Write the sale rate' using errcode = '22023', hint = 'bad_input';
  end if;
  if v_mrp is not null and v_mrp < v_price then
    raise exception 'Sale rate is more than MRP' using errcode = '22023', hint = 'bad_input';
  end if;

  -- Already in the system? Say which item, so the counter bills that one instead.
  select v.id, p.name, v.label, v.archived_at into v_dup
  from public.product_variants v join public.products p on p.id = v.product_id
  where (v_code is not null and v.sku = v_code) or (v_barcode is not null and v.barcode = v_barcode)
  order by v.archived_at nulls first
  limit 1;
  if found then
    return jsonb_build_object('ok', false, 'code', 'exists',
      'message', case when v_dup.archived_at is not null
                      then 'This code or barcode belongs to a put-away item: ' || v_dup.name || ' ' || v_dup.label || '. The owner can restore it in Items & stock.'
                      else 'Already in the system: ' || v_dup.name || ' ' || v_dup.label end,
      'item', case when v_dup.archived_at is null then private.pos_item_json(v_dup.id) end);
  end if;

  v_cat := private.pos_category_for(p_item ->> 'group', v_online);
  insert into public.products (category_id, name, is_active) values (v_cat, v_name, v_online) returning id into v_pid;
  insert into public.product_variants (product_id, label, price_paise, mrp_paise, stock_qty, sku, barcode, hsn_code, gst_rate, purchase_price_paise, added_key)
  values (v_pid, v_label, v_price, v_mrp, v_stock, v_code, v_barcode, v_hsn, v_gst, v_buy, p_key)
  returning id into v_vid;

  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'add_item', 'product_variants', v_vid::text,
          jsonb_build_object('name', v_name, 'label', v_label, 'price', v_price, 'stock', v_stock, 'online', v_online));

  return jsonb_build_object('ok', true, 'duplicate', false, 'item', private.pos_item_json(v_vid));
exception when sqlstate '22023' then
  get stacked diagnostics v_hint = pg_exception_hint, v_msg = message_text;
  return jsonb_build_object('ok', false, 'code', coalesce(nullif(v_hint, ''), 'bad_input'), 'message', v_msg);
end $$;

-- One item in the same shape as pos_catalog rows, so the billing screen can use it at once.
create or replace function private.pos_item_json(p_variant_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', v.id, 'pid', p.id, 'n', p.name, 'nl', p.name_local, 'l', v.label,
    'b', v.barcode, 'c', v.sku, 'p', private.pos_price(v), 'm', v.mrp_paise,
    's', v.stock_qty, 'h', v.hsn_code, 'g', v.gst_rate,
    'w', v.is_active and p.is_active, 'a', v.archived_at is not null,
    't', greatest(v.updated_at, p.updated_at))
  from public.product_variants v join public.products p on p.id = v.product_id
  where v.id = p_variant_id
$$;
revoke all on function private.pos_item_json(uuid) from public, anon, authenticated;

revoke execute on function public.pos_add_item(uuid, jsonb) from public, anon;
grant execute on function public.pos_add_item(uuid, jsonb) to authenticated;
