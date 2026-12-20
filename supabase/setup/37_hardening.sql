-- Vaishnavi Store setup — part 37: security hardening (run after every other part)
-- Run in Supabase → SQL Editor. Safe to run again. Changes no data.
--
-- Found in the security check of December 2026:
--  1. Anyone (no login) could read every column of product_variants through the public
--     API, including the PURCHASE PRICE (shop's cost) and internal fields. Now the public
--     and staff read only the columns the website and billing need; the owner sees cost
--     through the owner-only reports, as before.
--  2. Supabase gives the public role write rights on new tables by default. Row Level
--     Security already blocked every write, but the rights are removed as well, so a
--     future mistake in a policy can't open a table.
--  3. TRUNCATE (empty a whole table) ignores Row Level Security. Nobody but the database
--     owner needs it; it is removed from the public and logged-in roles.

-- 1. Product sizes: only the columns the website and the billing screen use.
revoke select on public.product_variants from anon, authenticated;
grant select (id, product_id, label, price_paise, mrp_paise, sale_price_paise, sale_ends_at,
              stock_qty, is_active, sort_order, sku, barcode, hsn_code, gst_rate,
              archived_at, created_at, updated_at)
  on public.product_variants to anon, authenticated;
-- The owner still edits sizes from the product screen (RLS: owner only).
grant insert, update, delete on public.product_variants to authenticated;

-- 2 + 3. No writes for the public role, no TRUNCATE / TRIGGER / REFERENCES for anyone.
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;

-- Same for tables created later from the SQL Editor (which runs as "postgres").
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'postgres') then
    execute 'alter default privileges for role postgres in schema public revoke insert, update, delete, truncate, references, trigger on tables from anon';
    execute 'alter default privileges for role postgres in schema public revoke truncate, references, trigger on tables from authenticated';
  end if;
end $$;

-- The private schema (secrets, helpers) stays closed.
revoke all on schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;
