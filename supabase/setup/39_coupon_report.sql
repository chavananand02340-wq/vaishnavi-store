-- Part 39: Coupons by customer (owner).
-- For each mobile number: which coupons were used, how often, how much discount,
-- points used on the website and points left. Needs parts 17 (coupons) and 38 (reward points).
-- Safe to run again.

create or replace function public.coupon_customers(p_query text default null, p_code text default null, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := nullif(trim(coalesce(p_query, '')), '');
  v_digits text := case when coalesce(p_query, '') ~ '^[0-9 +-]{3,}$' then regexp_replace(p_query, '\D', '', 'g') else '' end;
  v_code text := nullif(upper(trim(coalesce(p_code, ''))), '');
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (
    with used as (   -- orders that used a coupon, not cancelled
      select o.phone, o.customer_name, o.customer_email, o.coupon_code, o.discount_paise, o.created_at,
             coalesce(c.loyalty, o.coupon_code ~ '^PT[0-9A-F]{10}$') as is_points
      from public.orders o
      left join public.coupons c on c.code = o.coupon_code
      where o.coupon_code is not null and o.status <> 'cancelled'
        and (v_code is null or o.coupon_code = v_code)
    ),
    per_code as (
      select phone, coupon_code, count(*) as n, sum(discount_paise) as paise
      from used where not is_points group by phone, coupon_code
    ),
    by_phone as (
      select u.phone,
             (array_agg(u.customer_name order by u.created_at desc))[1] as name,
             (array_agg(u.customer_email order by u.created_at desc) filter (where u.customer_email is not null))[1] as email,
             count(*) filter (where not u.is_points) as uses,
             coalesce(sum(u.discount_paise) filter (where not u.is_points), 0) as discount_paise,
             coalesce(sum(u.discount_paise) filter (where u.is_points), 0) as points_paise,
             max(u.created_at) as last_at
      from used u group by u.phone
    ),
    members as (   -- reward-point customers who never used a coupon (all list only)
      select m.phone, m.name, m.email, 0::bigint as uses, 0::bigint as discount_paise, 0::bigint as points_paise, null::timestamptz as last_at
      from public.loyalty_members m
      where v_code is null and m.merged_into is null and not exists (select 1 from by_phone b where b.phone = m.phone)
    ),
    rows as (
      select r.*, private.loyalty_find(r.phone) as member_id
      from (select * from by_phone union all select * from members) r
    ),
    hit as (
      select r.*, coalesce(m.email, r.email) as any_email,
             case when r.member_id is null then null else private.loyalty_balance(r.member_id) end as points
      from rows r left join public.loyalty_members m on m.id = r.member_id
      where v_q is null
         or (v_digits <> '' and r.phone like '%' || v_digits || '%')
         or r.name ilike '%' || v_q || '%'
         or coalesce(m.email, r.email) ilike '%' || v_q || '%'
         or exists (select 1 from per_code pc where pc.phone = r.phone and pc.coupon_code ilike '%' || v_q || '%')
    )
    select jsonb_build_object(
      'total', (select count(*) from hit),
      'summary', jsonb_build_object(
        'customers', (select count(*) from hit where uses > 0),
        'uses', (select coalesce(sum(uses), 0) from hit),
        'discount_paise', (select coalesce(sum(discount_paise), 0) from hit),
        'points_paise', (select coalesce(sum(points_paise), 0) from hit)),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'phone', h.phone, 'name', h.name, 'email', h.any_email, 'uses', h.uses, 'discount_paise', h.discount_paise,
                 'points_used_paise', h.points_paise, 'points', h.points, 'member_id', h.member_id, 'last_at', h.last_at,
                 'codes', coalesce((select jsonb_agg(jsonb_build_object('code', pc.coupon_code, 'n', pc.n, 'paise', pc.paise) order by pc.n desc, pc.coupon_code)
                                    from per_code pc where pc.phone = h.phone), '[]'::jsonb))
               order by h.last_at desc nulls last, h.points desc nulls last, h.phone)
        from (select * from hit order by last_at desc nulls last, points desc nulls last, phone
              offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 50), 1), 200)) h), '[]'::jsonb)
    ));
end $$;

revoke execute on function public.coupon_customers(text, text, integer, integer) from public, anon;
grant execute on function public.coupon_customers(text, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
