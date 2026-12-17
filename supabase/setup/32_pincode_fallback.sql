-- Vaishnavi Store setup — part 32: PIN code fallback for checkout
-- Run in Supabase → SQL Editor. Safe to run again.
--
-- Checkout fills city and state from the PIN code using India Post. When that service
-- is down, the website now uses the shop's own data instead: the city/state saved on
-- the delivery PIN code, or else the shop's own city/state.

alter table public.delivery_pincodes add column if not exists city text check (length(city) <= 60);
alter table public.delivery_pincodes add column if not exists state text check (length(state) <= 60);
alter table public.store_settings add column if not exists city text check (length(city) <= 60);
alter table public.store_settings add column if not exists state text check (length(state) <= 60);

-- Fill the shop's city/state once from its address (only if empty).
update public.store_settings set
  city = coalesce(city, case when address ilike '%wardha%' then 'Wardha' end),
  state = coalesce(state, case when address ilike '%maharashtra%' then 'Maharashtra' end)
where id = 1 and (city is null or state is null);
