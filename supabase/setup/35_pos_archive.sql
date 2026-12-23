-- Vaishnavi Store setup — part 35: put away dead items, free photo space
-- Run in Supabase → SQL Editor after parts 27–34. Safe to run again.
--
-- 1. Items with NO stock and NO sale, website order or purchase for a year are
--    "put away" (archived): hidden from billing search and the website, but never
--    deleted, because old bills and GST registers point at them. Restore any time;
--    new stock (purchase, challan in, Trade Soft import) brings them back by itself.
--    This runs on its own once a day when the owner opens the admin.
-- 2. Photos of website products that sold nothing (counter or website) for a year
--    can be removed to save storage. The owner sees the list and the space first.
--
-- Uses the archived_at / archived_online columns and private.pos_unarchive from part 27.

create index if not exists order_items_variant_idx on public.order_items (variant_id);
create index if not exists stock_doc_items_variant_idx on public.stock_doc_items (variant_id);

-- When an item last sold. Kept on the item itself because old bills are deleted after a few
-- months (part 40); filled and kept up to date there.
alter table public.product_variants add column if not exists last_sold_at timestamptz;

-- Last time each item moved (sale on counter, website order, stock entry).
create or replace function private.pos_dead_items(p_days integer)
returns table (variant_id uuid) language sql stable security definer set search_path = '' as $$
  select v.id
  from public.product_variants v
  where v.archived_at is null
    and v.stock_qty <= 0
    and v.created_at < now() - make_interval(days => p_days)
    and (v.last_sold_at is null or v.last_sold_at < now() - make_interval(days => p_days))
    and not exists (select 1 from public.pos_bill_items bi join public.pos_bills b on b.id = bi.bill_id
                    where bi.variant_id = v.id and b.status = 'done' and b.billed_at >= now() - make_interval(days => p_days))
    and not exists (select 1 from public.order_items oi join public.orders o on o.id = oi.order_id
                    where oi.variant_id = v.id and o.created_at >= now() - make_interval(days => p_days))
    and not exists (select 1 from public.stock_doc_items si join public.stock_docs d on d.id = si.doc_id
                    where si.variant_id = v.id and d.status = 'done' and d.doc_date >= now() - make_interval(days => p_days))
$$;
revoke all on function private.pos_dead_items(integer) from public, anon, authenticated;

-- What would be put away (owner). Nothing changes.
create or replace function public.pos_archive_preview(p_days integer default 365)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_days integer := greatest(coalesce(p_days, 365), 90);
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'days', v_days,
      'count', count(*),
      'items', coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', p.name, 'label', v.label, 'sku', v.sku,
                                   'online', p.is_active and v.is_active) order by p.name, v.label)
                        filter (where rn <= 200), '[]'::jsonb))
    from (select d.variant_id, row_number() over () as rn from private.pos_dead_items(v_days) d) x
    join public.product_variants v on v.id = x.variant_id
    join public.products p on p.id = v.product_id);
end $$;

-- Put the dead items away now (owner). A product whose every item is put away
-- also leaves the website; restoring an item brings it back.
create or replace function public.pos_archive_items(p_days integer default 365)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_days integer := greatest(coalesce(p_days, 365), 90);
  v_n integer;
  v_hidden integer;
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pos_archive', 0));

  with dead as (select variant_id from private.pos_dead_items(v_days)),
  marked as (
    update public.product_variants v
       set archived_at = now(),
           archived_online = (select p.is_active from public.products p where p.id = v.product_id)
      from dead
     where v.id = dead.variant_id
    returning v.product_id
  )
  select count(*) into v_n from marked;

  -- Products with nothing left in use come off the website.
  with gone as (
    update public.products p set is_active = false
     where p.is_active
       and exists (select 1 from public.product_variants v where v.product_id = p.id and v.archived_at is not null)
       and not exists (select 1 from public.product_variants v where v.product_id = p.id and v.archived_at is null)
    returning p.id
  )
  select count(*) into v_hidden from gone;

  if v_n > 0 then
    insert into public.audit_log (actor, action, entity, entity_id, details)
    values (auth.uid(), 'archive_items', 'product_variants', null,
            jsonb_build_object('items', v_n, 'off_website', v_hidden, 'days', v_days));
  end if;
  return jsonb_build_object('archived', v_n, 'off_website', v_hidden);
end $$;

-- Once a day, by itself, when the owner opens the admin.
create table if not exists private.job_runs (
  name     text primary key,
  last_run timestamptz not null
);
revoke all on private.job_runs from public, anon, authenticated;

create or replace function public.pos_auto_archive()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_last timestamptz;
  v_res jsonb;
begin
  if not public.is_owner() then
    return jsonb_build_object('ran', false);
  end if;
  select last_run into v_last from private.job_runs where name = 'archive' for update;
  if v_last is not null and v_last > now() - interval '20 hours' then
    return jsonb_build_object('ran', false, 'last_run', v_last);
  end if;
  insert into private.job_runs (name, last_run) values ('archive', now())
  on conflict (name) do update set last_run = excluded.last_run;
  v_res := public.pos_archive_items(365);
  return v_res || jsonb_build_object('ran', true);
end $$;

-- Bring one item back (owner).
create or replace function public.pos_restore_item(p_variant_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.product_variants where id = p_variant_id) then
    return jsonb_build_object('ok', false, 'message', 'Item not found');
  end if;
  if not exists (select 1 from public.product_variants where id = p_variant_id and archived_at is not null) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  perform private.pos_unarchive(p_variant_id);
  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), 'restore_item', 'product_variants', p_variant_id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'already', false);
end $$;

-- ---------- Photos of products that sold nothing for a year ----------------
-- Returns the photos and their size. The browser removes the files from storage
-- (Supabase needs its storage API for that), then calls pos_photo_cleanup_done.
create or replace function public.pos_photo_cleanup_list(p_days integer default 365)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_days integer := greatest(coalesce(p_days, 365), 90);
  v_rows jsonb;
  v_sizes jsonb := '{}'::jsonb;
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  with idle as (
    select p.id, p.name
    from public.products p
    where p.created_at < now() - make_interval(days => v_days)
      and not exists (select 1 from public.product_variants v
                      where v.product_id = p.id and v.last_sold_at >= now() - make_interval(days => v_days))
      and not exists (select 1 from public.product_variants v
                      join public.pos_bill_items bi on bi.variant_id = v.id
                      join public.pos_bills b on b.id = bi.bill_id
                      where v.product_id = p.id and b.status = 'done' and b.billed_at >= now() - make_interval(days => v_days))
      and not exists (select 1 from public.product_variants v
                      join public.order_items oi on oi.variant_id = v.id
                      join public.orders o on o.id = oi.order_id
                      where v.product_id = p.id and o.status <> 'cancelled' and o.created_at >= now() - make_interval(days => v_days))
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'path', i.storage_path, 'product', idle.name, 'product_id', idle.id)
                            order by idle.name, i.sort_order), '[]'::jsonb)
    into v_rows
  from idle join public.product_images i on i.product_id = idle.id;

  -- File sizes from Supabase Storage, when available.
  if jsonb_array_length(v_rows) > 0
     and exists (select 1 from information_schema.columns
                 where table_schema = 'storage' and table_name = 'objects' and column_name = 'metadata') then
    execute $q$
      select coalesce(jsonb_object_agg(o.name, (o.metadata ->> 'size')::bigint), '{}'::jsonb)
      from storage.objects o
      where o.bucket_id = 'product-images'
        and o.name in (select r ->> 'path' from jsonb_array_elements($1) r)
        and o.metadata ? 'size'
    $q$ into v_sizes using v_rows;
  end if;

  return jsonb_build_object(
    'days', v_days,
    'photos', jsonb_array_length(v_rows),
    'products', (select count(distinct r ->> 'product_id') from jsonb_array_elements(v_rows) r),
    'bytes', (select coalesce(sum(value::bigint), 0) from jsonb_each_text(v_sizes)),
    'items', v_rows);
end $$;

-- After the files are gone: forget them (owner). Only photos that are still idle
-- are removed, so a product that sold in the meantime keeps its photos.
create or replace function public.pos_photo_cleanup_done(p_ids uuid[], p_days integer default 365)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_n integer;
  v_ok jsonb;
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    return jsonb_build_object('removed', 0);
  end if;
  v_ok := public.pos_photo_cleanup_list(p_days) -> 'items';
  delete from public.product_images i
   where i.id = any (p_ids)
     and i.id in (select (r ->> 'id')::uuid from jsonb_array_elements(v_ok) r);
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into public.audit_log (actor, action, entity, entity_id, details)
    values (auth.uid(), 'photo_cleanup', 'product_images', null, jsonb_build_object('photos', v_n));
  end if;
  return jsonb_build_object('removed', v_n);
end $$;

revoke execute on function public.pos_archive_preview(integer) from public, anon;
revoke execute on function public.pos_archive_items(integer) from public, anon;
revoke execute on function public.pos_auto_archive() from public, anon;
revoke execute on function public.pos_restore_item(uuid) from public, anon;
revoke execute on function public.pos_photo_cleanup_list(integer) from public, anon;
revoke execute on function public.pos_photo_cleanup_done(uuid[], integer) from public, anon;
grant execute on function public.pos_archive_preview(integer) to authenticated;
grant execute on function public.pos_archive_items(integer) to authenticated;
grant execute on function public.pos_auto_archive() to authenticated;
grant execute on function public.pos_restore_item(uuid) to authenticated;
grant execute on function public.pos_photo_cleanup_list(integer) to authenticated;
grant execute on function public.pos_photo_cleanup_done(uuid[], integer) to authenticated;
