-- Database tests for linking website items to Trade Soft codes (part 34).
-- Run on a throwaway database after supabase_stubs.sql + supabase/setup/*.sql (CI does this).

create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'TEST FAILED: %', what; end if;
  raise notice 'ok - %', what;
end $$;
create or replace function pg_temp.fails(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;

insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.admin_users (user_id, role, display_name) values
  ('11111111-1111-1111-1111-111111111111', 'owner', 'Owner'),
  ('22222222-2222-2222-2222-222222222222', 'staff', 'Counter');

-- Website items added by hand (no code), like the live shop's 703 items.
insert into public.categories (id, name, slug) values ('c0000000-0000-0000-0000-000000000001', 'Grocery', 'grocery');
insert into public.products (id, category_id, name, is_active) values
  ('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Tata Salt (Iodised)', true),
  ('a0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'Amul Butter', true),
  ('a0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'Hidden Item', false);
insert into public.product_variants (id, product_id, label, price_paise, mrp_paise, stock_qty, sale_price_paise) values
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '1 kg', 2700, 2800, 5, null),
  ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', '500 g', 1400, 1500, 5, null),
  ('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000002', '100 g', 6000, 6000, 2, 5800),
  ('b0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000003', '1 pc', 1000, null, 0, null);
insert into public.product_variants (product_id, label, price_paise, sku) values
  ('a0000000-0000-0000-0000-000000000003', 'big', 1000, 'T-USED');

set role authenticated;

-- Owner only --------------------------------------------------------------
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.fails($$select public.pos_match_candidates('[]')$$), 'staff cannot list items to match');
select pg_temp.check(pg_temp.fails($$select public.pos_link_items('[{"variant_id":"b0000000-0000-0000-0000-000000000001","code":"X"}]')$$), 'staff cannot link');
select pg_temp.check(pg_temp.fails($$select public.pos_unlink_item('b0000000-0000-0000-0000-000000000001')$$), 'staff cannot unlink');
reset role;
set role anon;
select pg_temp.check(pg_temp.fails($$select public.pos_match_candidates('[]')$$), 'anon cannot list items to match');
reset role;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

-- Candidates ---------------------------------------------------------------
select pg_temp.check(
  (select jsonb_array_length(r -> 'items') = 4 and r -> 'known' = '["T-USED"]'::jsonb
   from public.pos_match_candidates('["T1", "T-USED", "T-USED", 123, null, {"x":1}]') r),
  'lists the 4 items without a code and which file codes already exist');
select pg_temp.check(
  (select (e ->> 'on')::boolean = false from public.pos_match_candidates('[]') r, jsonb_array_elements(r -> 'items') e
   where e ->> 'v' = 'b0000000-0000-0000-0000-000000000004'),
  'says which items are hidden on the website');
select pg_temp.check(pg_temp.fails($$select public.pos_match_candidates('{"a":1}')$$), 'codes must be a list');
select pg_temp.check(pg_temp.fails($$select public.pos_match_candidates(null)$$), 'codes cannot be null');

-- Linking -----------------------------------------------------------------
select pg_temp.check(pg_temp.fails($$select public.pos_link_items('[]')$$), 'empty list refused');
select pg_temp.check(pg_temp.fails($$select public.pos_link_items('"x"')$$), 'text instead of a list refused');
select pg_temp.check(
  (select (r ->> 'linked')::int = 2 and (r ->> 'refused')::int = 5
   from public.pos_link_items('[
     {"variant_id":"b0000000-0000-0000-0000-000000000001","code":"T1","barcode":"8904043901015"},
     {"variant_id":"b0000000-0000-0000-0000-000000000003","code":"T3"},
     {"variant_id":"b0000000-0000-0000-0000-000000000002","code":"T-USED"},
     {"variant_id":"b0000000-0000-0000-0000-00000000dead","code":"T9"},
     {"variant_id":"not-a-uuid","code":"T9"},
     {"variant_id":"b0000000-0000-0000-0000-000000000004","code":"  "},
     7
   ]') r),
  'links good pairs, refuses each bad one on its own');
select pg_temp.check((select sku = 'T1' and barcode = '8904043901015' from public.product_variants where id = 'b0000000-0000-0000-0000-000000000001'),
  'link fills the code and an empty barcode');
select pg_temp.check((select sku is null from public.product_variants where id = 'b0000000-0000-0000-0000-000000000002'),
  'a code already used elsewhere is not copied');
select pg_temp.check(
  (select (r ->> 'linked')::int = 0 and (r ->> 'already')::int = 1 and (r ->> 'refused')::int = 1
   from public.pos_link_items('[
     {"variant_id":"b0000000-0000-0000-0000-000000000001","code":"T1"},
     {"variant_id":"b0000000-0000-0000-0000-000000000001","code":"T2"}
   ]') r),
  'linking again is a no-op; an item never gets a second code');
select pg_temp.check((select count(*) = 1 from public.audit_log where action = 'link_codes'), 'one audit row per call that linked something');

-- Import after linking updates the website item instead of adding it -------
select pg_temp.check(
  (select (r ->> 'added')::int = 1 and (r ->> 'updated')::int = 2
   from public.pos_import_items('[
     {"code":"T1","name":"TATA SALT 1KG","gst":0,"mrp":2800,"price":2650,"stock":40,"group":"Grocery"},
     {"code":"T3","name":"AMUL BTR 100G","gst":12,"mrp":6200,"price":6200,"stock":9},
     {"code":"T5","name":"NEW THING","price":500,"stock":1}
   ]', false, true) r),
  'import updates the 2 linked website items and adds only the new one');
select pg_temp.check(
  (select p.name = 'Tata Salt (Iodised)' and v.label = '1 kg' and v.price_paise = 2650 and v.stock_qty = 40
   from public.product_variants v join public.products p on p.id = v.product_id where v.id = 'b0000000-0000-0000-0000-000000000001'),
  'website item keeps its name and size, takes rate and stock from Trade Soft');
select pg_temp.check((select p.is_active from public.products p where p.id = 'a0000000-0000-0000-0000-000000000001'),
  'website item stays on the website');
select pg_temp.check((select sale_price_paise = 5800 and price_paise = 6200 from public.product_variants where id = 'b0000000-0000-0000-0000-000000000003'),
  'website offer below the new rate is kept, rate takes the Trade Soft value');
select pg_temp.check((select count(*) from public.products where name = 'TATA SALT 1KG') = 0, 'no duplicate Tata Salt was created');

-- Counter-only items still follow the Trade Soft name
select public.pos_import_items('[{"code":"T5","name":"NEW THING RENAMED","price":500,"stock":1}]', false, true);
select pg_temp.check((select count(*) = 1 from public.products where name = 'NEW THING RENAMED'), 'counter-only item renamed from Trade Soft');

-- Unlink -------------------------------------------------------------------
select pg_temp.check((select (r ->> 'code') = 'T1' from public.pos_unlink_item('b0000000-0000-0000-0000-000000000001') r), 'unlink removes the code');
select pg_temp.check((select (r ->> 'already')::boolean from public.pos_unlink_item('b0000000-0000-0000-0000-000000000001') r), 'unlink again is a no-op');
select pg_temp.check((select sku is null and stock_qty = 40 from public.product_variants where id = 'b0000000-0000-0000-0000-000000000001'),
  'unlink keeps everything else');
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.pos_unlink_item('b0000000-0000-0000-0000-00000000dead') r), 'unknown item reported');

reset role;
