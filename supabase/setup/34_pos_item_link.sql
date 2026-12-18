-- Vaishnavi Store setup — part 34: link website items to Trade Soft item codes
-- Run in Supabase → SQL Editor after parts 27–33. Safe to run again.
--
-- Why: the import (part 27) finds items by their Trade Soft code (sku). Items that
-- were added on the website first have no code, so importing would add them a second
-- time. Before importing, the owner's browser compares the Trade Soft list with these
-- items (barcode, then name + size), the owner checks the list, and the chosen pairs
-- get the code here. The import then updates those items instead of adding new ones.
--
-- Nothing is deleted. Linking only fills an empty code (and an empty barcode).

-- ---------- What to compare against (owner) ----------------------------
-- p_codes: the item codes in the file. Returns which of them are already in the system
-- (those rows need no matching) and every item that has no code yet.
create or replace function public.pos_match_candidates(p_codes jsonb default '[]'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_known jsonb;
  v_items jsonb;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can link items' using errcode = '42501';
  end if;
  if p_codes is null or jsonb_typeof(p_codes) is distinct from 'array' then
    raise exception 'Send the item codes as a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_codes) > 50000 then
    raise exception 'Send at most 50,000 codes' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(distinct v.sku), '[]'::jsonb) into v_known
  from jsonb_array_elements(p_codes) c
  join public.product_variants v on v.sku = left(trim(c #>> '{}'), 40)
  where jsonb_typeof(c) in ('string', 'number');

  select coalesce(jsonb_agg(jsonb_build_object(
           'v', v.id, 'n', p.name, 'l', v.label, 'b', v.barcode,
           'm', v.mrp_paise, 'p', v.price_paise,
           'on', p.is_active and v.is_active) order by p.name, v.label), '[]'::jsonb)
    into v_items
  from public.product_variants v
  join public.products p on p.id = v.product_id
  where v.sku is null;

  return jsonb_build_object('known', v_known, 'items', v_items);
end $$;

-- ---------- Give website items their Trade Soft code (owner) -----------
-- p_links: [{ variant_id, code, barcode? }], 1 to 1000 at a time.
-- Each pair is checked on its own: a refused pair does not stop the others.
-- Linking the same pair again is fine (reported as "already").
create or replace function public.pos_link_items(p_links jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  i integer := 0;
  v_id uuid; v_code text; v_barcode text;
  v_cur text; v_other text;
  v_linked integer := 0; v_already integer := 0;
  v_refused jsonb := '[]'::jsonb;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can link items' using errcode = '42501';
  end if;
  if p_links is null or jsonb_typeof(p_links) is distinct from 'array' then
    raise exception 'Send the pairs as a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_links) not between 1 and 1000 then
    raise exception 'Send 1 to 1000 pairs at a time' using errcode = '22023';
  end if;

  for r in select * from jsonb_array_elements(p_links) loop
    i := i + 1;
    v_code := null;
    if jsonb_typeof(r) is distinct from 'object'
       or coalesce(r ->> 'variant_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_refused := v_refused || jsonb_build_object('row', i, 'reason', 'Not a valid pair');
      continue;
    end if;
    v_id := (r ->> 'variant_id')::uuid;
    v_code := nullif(trim(coalesce(r ->> 'code', '')), '');
    if v_code is null or length(v_code) > 40 then
      v_refused := v_refused || jsonb_build_object('row', i, 'reason', 'Item code missing or too long');
      continue;
    end if;
    v_barcode := nullif(regexp_replace(coalesce(r ->> 'barcode', ''), '[^A-Za-z0-9\-]', '', 'g'), '');
    if v_barcode is not null and length(v_barcode) not between 3 and 40 then v_barcode := null; end if;

    begin
      select sku into v_cur from public.product_variants where id = v_id for update;
      if not found then
        v_refused := v_refused || jsonb_build_object('row', i, 'code', v_code, 'reason', 'Website item not found');
        continue;
      end if;
      if v_cur = v_code then
        v_already := v_already + 1;
        continue;
      end if;
      if v_cur is not null then
        v_refused := v_refused || jsonb_build_object('row', i, 'code', v_code, 'reason', 'Already linked to code ' || v_cur);
        continue;
      end if;
      select p.name || ' ' || v.label into v_other
      from public.product_variants v join public.products p on p.id = v.product_id
      where v.sku = v_code;
      if found then
        v_refused := v_refused || jsonb_build_object('row', i, 'code', v_code, 'reason', 'Code already used by ' || v_other);
        continue;
      end if;

      update public.product_variants
         set sku = v_code, barcode = coalesce(barcode, v_barcode)
       where id = v_id;
      v_linked := v_linked + 1;
    exception when unique_violation then
      v_refused := v_refused || jsonb_build_object('row', i, 'code', v_code, 'reason', 'Code already used by another item');
    end;
  end loop;

  if v_linked > 0 then
    insert into public.audit_log (actor, action, entity, entity_id, details)
    values (auth.uid(), 'link_codes', 'product_variants', null,
            jsonb_build_object('linked', v_linked, 'refused', jsonb_array_length(v_refused)));
  end if;

  return jsonb_build_object('linked', v_linked, 'already', v_already,
    'refused', jsonb_array_length(v_refused), 'errors', v_refused);
end $$;

-- ---------- Undo a wrong link (owner) ----------------------------------
-- Clears the code. The next import then adds that Trade Soft item as a new item.
create or replace function public.pos_unlink_item(p_variant_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_cur text;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can unlink items' using errcode = '42501';
  end if;
  select sku into v_cur from public.product_variants where id = p_variant_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'Item not found');
  end if;
  if v_cur is null then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  update public.product_variants set sku = null where id = p_variant_id;
  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'unlink_code', 'product_variants', p_variant_id::text, jsonb_build_object('code', v_cur));
  return jsonb_build_object('ok', true, 'already', false, 'code', v_cur);
end $$;

revoke execute on function public.pos_match_candidates(jsonb) from public, anon;
revoke execute on function public.pos_link_items(jsonb) from public, anon;
revoke execute on function public.pos_unlink_item(uuid) from public, anon;
grant execute on function public.pos_match_candidates(jsonb) to authenticated;
grant execute on function public.pos_link_items(jsonb) to authenticated;
grant execute on function public.pos_unlink_item(uuid) to authenticated;
