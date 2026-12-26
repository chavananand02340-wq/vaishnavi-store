-- Part 41: Flavours, shades and other options inside one product.
--
-- Before: every flavour of a chips packet or shade of a cream came in as its own product.
-- Now one product can have options in two rows on the website:
--     Flavour: Magic Masala · Classic Salted        (product_variants.option_value, + swatch colour for shades)
--     Size:    52g · 90g                             (product_variants.size_label)
-- Each option stays its own item for billing, stock and barcode. Its `label` keeps the full
-- text ("Magic Masala 52g"), so bills, orders, counter search and reports are unchanged.
--
-- products_join   joins separate products into one (owner); old product links redirect.
-- products_split  takes one option back out into its own product (owner).
-- Needs parts 03, 27 and 37. Safe to run again.

-- 1. Columns ---------------------------------------------------------------------------------
alter table public.products add column if not exists option_name text;
do $$ begin
  alter table public.products add constraint products_option_name_check check (option_name is null or length(option_name) between 1 and 20);
exception when duplicate_object then null; end $$;

alter table public.product_variants add column if not exists option_value text;
alter table public.product_variants add column if not exists size_label text;
alter table public.product_variants add column if not exists swatch text;
do $$ begin
  alter table public.product_variants add constraint product_variants_options_check check (
    (option_value is null or length(option_value) between 1 and 40)
    and (size_label is null or length(size_label) between 1 and 20)
    and (swatch is null or swatch ~ '^#[0-9a-fA-F]{6}$'));
exception when duplicate_object then null; end $$;

-- Full label ("Crushed Almond & Mango Butter 298 gram") needs more than 40 letters.
alter table public.product_variants drop constraint if exists product_variants_label_check;
alter table public.product_variants add constraint product_variants_label_check check (length(label) between 1 and 80);

-- A photo can belong to one option (shown when the customer picks it).
alter table public.product_images add column if not exists variant_id uuid references public.product_variants (id) on delete set null;
create index if not exists product_images_variant_idx on public.product_images (variant_id) where variant_id is not null;

-- The website reads the new columns (part 37 lists the readable ones).
grant select (option_value, size_label, swatch) on public.product_variants to anon, authenticated;

-- Old links of joined products open the joined one.
create table if not exists public.product_redirects (
  old_id uuid primary key,
  new_id uuid not null references public.products (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists product_redirects_new_idx on public.product_redirects (new_id);
alter table public.product_redirects enable row level security;
drop policy if exists product_redirects_read on public.product_redirects;
create policy product_redirects_read on public.product_redirects for select to anon, authenticated using (true);
revoke all on public.product_redirects from anon, authenticated;
grant select on public.product_redirects to anon, authenticated;

-- 2. Join ------------------------------------------------------------------------------------
-- p_keep:    product that stays (its link, category, description).
-- p_join:    other products to move into it.
-- p_name:    name of the joined product ("Asian 2pm Stix").
-- p_option:  what the options are called ("Flavour", "Shade").
-- p_values:  [{ "variant_id", "value", "size", "swatch" }] for the variants of every product
--            involved; value = flavour/shade, size = pack size. Variants not listed keep theirs.
create or replace function public.products_join(p_keep uuid, p_join uuid[], p_name text, p_option text, p_values jsonb default '[]'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_all uuid[];
  v_moved integer;
  v_name text := left(nullif(trim(coalesce(p_name, '')), ''), 120);
  v_option text := left(nullif(trim(coalesce(p_option, '')), ''), 20);
  v_keywords text;
  r record;
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  p_join := array(select distinct x from unnest(coalesce(p_join, '{}')) x where x is not null and x <> p_keep);
  if p_keep is null or cardinality(p_join) = 0 then return jsonb_build_object('ok', false, 'message', 'Pick at least two products.'); end if;
  if cardinality(p_join) > 60 then return jsonb_build_object('ok', false, 'message', 'Join at most 60 products at a time.'); end if;
  if v_name is null or length(v_name) < 2 then return jsonb_build_object('ok', false, 'message', 'Give the joined product a name.'); end if;
  v_all := array_append(p_join, p_keep);

  -- Lock in a fixed order (two joins at once can't deadlock).
  perform 1 from public.products where id = any (v_all) order by id for update;
  if (select count(*) from public.products where id = any (v_all)) <> cardinality(v_all) then
    return jsonb_build_object('ok', false, 'message', 'A product was not found (deleted?). Refresh and try again.');
  end if;

  -- Names of the joined products stay searchable ("lemon mint" still finds it).
  select left(string_agg(distinct w, ' '), 300) into v_keywords
  from (
    select regexp_split_to_table(lower(concat_ws(' ', p.name, p.search_keywords)), '\s+') w
    from public.products p where p.id = any (v_all)
  ) t where length(w) >= 2;

  -- Photos of each joined product belong to its options (first option if it had several).
  for r in select p.id, (select v.id from public.product_variants v where v.product_id = p.id order by v.sort_order, v.price_paise limit 1) as first_variant
           from public.products p where p.id = any (v_all) loop
    update public.product_images set product_id = p_keep, variant_id = coalesce(variant_id, r.first_variant) where product_id = r.id;
  end loop;

  update public.product_variants set product_id = p_keep where product_id = any (p_join);
  get diagnostics v_moved = row_count;

  -- Option and size of each variant; the full label is "<value> <size>".
  update public.product_variants v
     set option_value = left(nullif(trim(x.value), ''), 40),
         size_label = left(coalesce(nullif(trim(x.size), ''), v.size_label, v.label), 20),
         swatch = case when x.swatch ~ '^#[0-9a-fA-F]{6}$' then lower(x.swatch) end,
         label = left(trim(concat_ws(' ', nullif(trim(x.value), ''), coalesce(nullif(trim(x.size), ''), v.size_label, v.label))), 80)
    from jsonb_to_recordset(coalesce(p_values, '[]'::jsonb)) as x(variant_id uuid, value text, size text, swatch text)
   where v.id = x.variant_id and v.product_id = p_keep;

  -- Options together, sizes small → big.
  with o as (
    select id, row_number() over (order by coalesce(option_value, ''), price_paise, label) as n
    from public.product_variants where product_id = p_keep
  )
  update public.product_variants v set sort_order = o.n from o where v.id = o.id;

  update public.products k
     set name = v_name, option_name = v_option,
         search_keywords = v_keywords,
         is_featured = k.is_featured or exists (select 1 from public.products j where j.id = any (p_join) and j.is_featured),
         is_active = true, updated_at = now()
   where k.id = p_keep;

  -- Links to the old products open the joined one.
  update public.product_redirects set new_id = p_keep where new_id = any (p_join);
  insert into public.product_redirects (old_id, new_id) select x, p_keep from unnest(p_join) x
  on conflict (old_id) do update set new_id = excluded.new_id;
  delete from public.product_redirects where old_id = p_keep;
  delete from public.products where id = any (p_join);

  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'products_join', 'products', p_keep::text,
          jsonb_build_object('joined', to_jsonb(p_join), 'name', v_name, 'option', v_option, 'variants_moved', v_moved));
  return jsonb_build_object('ok', true, 'product_id', p_keep, 'variants', (select count(*) from public.product_variants where product_id = p_keep));
end $$;

-- 3. Split one option back into its own product ----------------------------------------------
create or replace function public.products_split(p_variant uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.product_variants;
  p public.products;
  v_new uuid;
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into v from public.product_variants where id = p_variant for update;
  if v.id is null then return jsonb_build_object('ok', false, 'message', 'Not found.'); end if;
  select * into p from public.products where id = v.product_id for update;
  if (select count(*) from public.product_variants where product_id = p.id) < 2 then
    return jsonb_build_object('ok', false, 'message', 'This product has only one option.');
  end if;
  insert into public.products (category_id, name, description, search_keywords, is_active, is_featured)
  values (p.category_id, left(trim(concat_ws(' ', p.name, v.option_value)), 120), p.description, p.search_keywords, p.is_active, false)
  returning id into v_new;
  update public.product_variants set product_id = v_new, option_value = null, swatch = null,
         label = left(coalesce(v.size_label, v.label), 80), sort_order = 0
   where id = v.id;
  update public.product_images set product_id = v_new, variant_id = null where variant_id = v.id;
  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'products_split', 'products', v_new::text, jsonb_build_object('from', p.id, 'variant', v.id));
  return jsonb_build_object('ok', true, 'product_id', v_new);
end $$;

revoke execute on function public.products_join(uuid, uuid[], text, text, jsonb) from public, anon;
revoke execute on function public.products_split(uuid) from public, anon;
grant execute on function public.products_join(uuid, uuid[], text, text, jsonb) to authenticated;
grant execute on function public.products_split(uuid) to authenticated;

notify pgrst, 'reload schema';
