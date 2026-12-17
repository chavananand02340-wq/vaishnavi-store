-- Vaishnavi Store setup — part 29: Counter billing (POS), step 3 — bill list + customer lookup
-- Run in Supabase → SQL Editor. Safe to run again.

-- Bills of one day (India time), newest first, with their items.
-- Staff: today only. Owner: any day.
create or replace function public.pos_list_bills(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_day date := coalesce(p_day, v_today);
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if v_day <> v_today and not public.is_owner() then
    raise exception 'Only the owner can see other days' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(private.pos_bill_json(b.id) order by b.billed_at desc)
    from (select id, billed_at from public.pos_bills
          where billed_at >= v_day::timestamp at time zone 'Asia/Kolkata'
            and billed_at < (v_day + 1)::timestamp at time zone 'Asia/Kolkata'
          order by billed_at desc limit 500) b), '[]'::jsonb);
end $$;

-- Name last used with this mobile number (fills the customer name at the counter).
-- Part 33 replaces this with a version that also returns the udhaar balance.
create or replace function public.pos_customer_by_phone(p_phone text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v jsonb;
begin
  if not public.is_team_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if v_phone !~ '^[6-9][0-9]{9}$' then
    return null;
  end if;
  select jsonb_build_object(
           'name', (select customer_name from public.pos_bills
                    where phone = v_phone and customer_name is not null
                    order by billed_at desc limit 1),
           'bills', count(*),
           'total_paise', coalesce(sum(total_paise), 0),
           'last_at', max(billed_at))
    into v
  from public.pos_bills where phone = v_phone and status = 'done';
  if (v ->> 'bills')::integer = 0 then
    -- Maybe a website customer: use the name from their latest order.
    select jsonb_build_object('name', customer_name, 'bills', 0, 'total_paise', 0, 'last_at', null)
      into v
    from public.orders where phone = v_phone order by created_at desc limit 1;
  end if;
  return v;
end $$;

revoke execute on function public.pos_list_bills(date) from public, anon;
revoke execute on function public.pos_customer_by_phone(text) from public, anon;
grant execute on function public.pos_list_bills(date) to authenticated;
grant execute on function public.pos_customer_by_phone(text) to authenticated;
