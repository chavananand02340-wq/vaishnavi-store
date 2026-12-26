-- Database tests: flavours/shades in one product (part 41).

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
insert into public.categories (id, name, slug, is_active) values ('c0000000-0000-0000-0000-000000000001', 'Chips', 'chips', true);

-- Three products that are really one: Asian 2pm … Stix, each with its own photo; one has two sizes.
insert into public.products (id, category_id, name, is_active, is_featured) values
  ('d1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Asian 2pm Lemon Mint Stix', true, false),
  ('d1000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'Asian 2pm Masala Munch Stix', true, true),
  ('d1000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'Asian 2pm Hot n Spicy Stix', true, false);
insert into public.product_variants (id, product_id, label, price_paise, stock_qty, sku, sort_order) values
  ('e1000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', '80g', 6000, 5, 'S1', 0),
  ('e1000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002', '80g', 6000, 3, 'S2', 0),
  ('e1000000-0000-0000-0000-000000000003', 'd1000000-0000-0000-0000-000000000002', '160g', 11000, 2, 'S3', 1),
  ('e1000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000003', '70g', 6000, 0, 'S4', 0);
insert into public.product_images (product_id, storage_path, sort_order) values
  ('d1000000-0000-0000-0000-000000000001', 'p/lemon.jpg', 0),
  ('d1000000-0000-0000-0000-000000000002', 'p/masala.jpg', 0),
  ('d1000000-0000-0000-0000-000000000003', 'p/hot.jpg', 0);
-- Sold before the join: the bill keeps its own text.
with o as (
  insert into public.orders (idempotency_key, customer_name, phone, address_line, pincode, subtotal_paise, delivery_fee_paise, discount_paise, total_paise, payment_method, status, settings_snapshot)
  values (gen_random_uuid(), 'Ravi', '9876543210', 'House 1 Main Rd', '442001', 6000, 0, 0, 6000, 'cod', 'new', '{}') returning id)
insert into public.order_items (order_id, variant_id, product_name, variant_label, unit_price_paise, qty, line_total_paise)
select o.id, 'e1000000-0000-0000-0000-000000000002', 'Asian 2pm Masala Munch Stix', '80g', 6000, 1, 6000 from o;

-- Who can join ------------------------------------------------------------------------------
set role anon;
select pg_temp.check(pg_temp.fails($$select public.products_join('d1000000-0000-0000-0000-000000000001', array['d1000000-0000-0000-0000-000000000002']::uuid[], 'x y', 'Flavour')$$), 'public can''t join');
reset role;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.fails($$select public.products_join('d1000000-0000-0000-0000-000000000001', array['d1000000-0000-0000-0000-000000000002']::uuid[], 'x y', 'Flavour')$$), 'staff can''t join');
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.products_join('d1000000-0000-0000-0000-000000000001', '{}'::uuid[], 'Asian 2pm Stix', 'Flavour') r), 'needs two products');
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.products_join('d1000000-0000-0000-0000-000000000001', array['d1000000-0000-0000-0000-000000000002']::uuid[], ' ', 'Flavour') r), 'needs a name');

-- Join ----------------------------------------------------------------------------------------
select pg_temp.check((select (r ->> 'ok')::boolean and (r ->> 'variants')::int = 4
  from public.products_join('d1000000-0000-0000-0000-000000000001',
         array['d1000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000003']::uuid[], 'Asian 2pm Stix', 'Flavour',
         '[{"variant_id":"e1000000-0000-0000-0000-000000000001","value":"Lemon Mint","size":"80g"},
           {"variant_id":"e1000000-0000-0000-0000-000000000002","value":"Masala Munch","size":"80g"},
           {"variant_id":"e1000000-0000-0000-0000-000000000003","value":"Masala Munch","size":"160g"},
           {"variant_id":"e1000000-0000-0000-0000-000000000004","value":"Hot n Spicy","size":"70g","swatch":"#FF0000"}]') r),
  'three products joined: 4 options');
reset role;

select pg_temp.check((select count(*) = 1 from public.products), 'one product left');
select pg_temp.check((select name = 'Asian 2pm Stix' and option_name = 'Flavour' and is_featured and search_keywords like '%lemon%' and search_keywords like '%munch%'
  from public.products), 'name, option name, featured kept, old names searchable');
select pg_temp.check((select array_agg(label order by sort_order) = array['Hot n Spicy 70g', 'Lemon Mint 80g', 'Masala Munch 80g', 'Masala Munch 160g']
  from public.product_variants), 'full labels for bills, options together, small size first');
select pg_temp.check((select option_value = 'Masala Munch' and size_label = '160g' and stock_qty = 2 and sku = 'S3' and price_paise = 11000
  from public.product_variants where id = 'e1000000-0000-0000-0000-000000000003'), 'stock, price and code of each option unchanged');
select pg_temp.check((select swatch = '#ff0000' from public.product_variants where id = 'e1000000-0000-0000-0000-000000000004'), 'colour dot saved');
select pg_temp.check((select count(*) = 3 and bool_and(product_id = 'd1000000-0000-0000-0000-000000000001')
  and max(variant_id::text) filter (where storage_path = 'p/masala.jpg') = 'e1000000-0000-0000-0000-000000000002'
  and max(variant_id::text) filter (where storage_path = 'p/lemon.jpg') = 'e1000000-0000-0000-0000-000000000001'
  from public.product_images), 'each photo moved and belongs to its flavour');
select pg_temp.check((select count(*) = 2 and bool_and(new_id = 'd1000000-0000-0000-0000-000000000001') from public.product_redirects), 'old links redirect');
select pg_temp.check((select product_name = 'Asian 2pm Masala Munch Stix' and variant_label = '80g' from public.order_items), 'old order keeps its text');
select pg_temp.check((select count(*) = 1 from public.audit_log where action = 'products_join'), 'join is logged');

-- The website can read the new columns and the redirects.
set role anon;
select pg_temp.check((select count(*) = 4 and count(option_value) = 4 from public.product_variants), 'public reads options');
select pg_temp.check((select count(*) = 2 from public.product_redirects), 'public reads redirects');
select pg_temp.check(pg_temp.fails($$select purchase_price_paise from public.product_variants$$), 'purchase price still hidden');
reset role;

-- A long label fits now.
update public.product_variants set label = 'Crushed Almond & Mango Butter Exfoliating 298 gram' where id = 'e1000000-0000-0000-0000-000000000004';
select pg_temp.check((select length(label) > 40 from public.product_variants where id = 'e1000000-0000-0000-0000-000000000004'), 'labels up to 80 letters');
update public.product_variants set label = 'Hot n Spicy 70g' where id = 'e1000000-0000-0000-0000-000000000004';
select pg_temp.check(pg_temp.fails($$update public.product_variants set swatch = 'red' where id = 'e1000000-0000-0000-0000-000000000004'$$), 'bad colour refused');

-- Joining again into another product moves the redirects along.
insert into public.products (id, category_id, name, is_active) values ('d1000000-0000-0000-0000-000000000009', 'c0000000-0000-0000-0000-000000000001', 'Asian 2pm Stix Box', true);
insert into public.product_variants (id, product_id, label, price_paise, stock_qty, sku) values ('e1000000-0000-0000-0000-000000000009', 'd1000000-0000-0000-0000-000000000009', 'Box', 30000, 1, 'S9');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((select (r ->> 'ok')::boolean from public.products_join('d1000000-0000-0000-0000-000000000009', array['d1000000-0000-0000-0000-000000000001']::uuid[], 'Asian 2pm Stix', 'Flavour') r), 'join into a new keeper');
reset role;
select pg_temp.check((select count(*) = 3 and bool_and(new_id = 'd1000000-0000-0000-0000-000000000009') from public.product_redirects), 'all old links follow');
select pg_temp.check((select option_value = 'Lemon Mint' from public.product_variants where id = 'e1000000-0000-0000-0000-000000000001'), 'options not listed are kept');

-- Split one option back out -------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select (public.products_split('e1000000-0000-0000-0000-000000000004') ->> 'product_id') as split \gset
reset role;
select pg_temp.check((select p.name = 'Asian 2pm Stix Hot n Spicy' and v.label = '70g' and v.option_value is null and v.stock_qty = 0 and v.sku = 'S4'
  from public.products p join public.product_variants v on v.product_id = p.id where p.id = :'split'), 'split: own product, own photo, same code');
select pg_temp.check((select product_id = :'split' and variant_id is null from public.product_images where storage_path = 'p/hot.jpg'), 'split: photo goes with it');
set role authenticated;
select pg_temp.check((select (r ->> 'ok')::boolean = false from public.products_split('e1000000-0000-0000-0000-000000000004') r), 'can''t split a product with one option');
reset role;

-- Trade Soft import keeps the name of a product with options.
update public.products set is_active = false where id = 'd1000000-0000-0000-0000-000000000009';
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.pos_import_items('[{"code":"S2","name":"ASIAN 2PM MASALA STIX 80G","gst":12,"mrp":6000,"price":6000,"stock":4}]');
reset role;
select pg_temp.check((select name = 'Asian 2pm Stix' from public.products where id = 'd1000000-0000-0000-0000-000000000009'), 'import does not rename a product with options');
select pg_temp.check((select stock_qty = 4 from public.product_variants where sku = 'S2'), 'import still updates its stock');
