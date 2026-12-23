-- Vaishnavi Store setup — part 31: GST / HSN and item-wise profit reports (owner)
-- Run in Supabase → SQL Editor. Safe to run again.
--
-- Counter bills: GST rate and taxable value are saved on each line when billed (exact).
-- Website orders: each order line now keeps the item's GST % and HSN from the moment the
--   order was placed. Orders placed before this part was run got the item's GST % at that
--   time (marked gst_from_order = false and counted as "estimated" in the report).
--   Coupon discounts are shared over the lines by value before working out GST.
--   Delivery charges are shown separately (ask your CA how to treat them).
-- Purchases: IGST when the supplier's GSTIN is from another state, else CGST + SGST.

alter table public.order_items add column if not exists gst_rate numeric(5,2);
alter table public.order_items add column if not exists hsn_code text;
alter table public.order_items add column if not exists gst_from_order boolean not null default true;

create or replace function private.tg_order_item_gst()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.gst_rate is null then
    select v.gst_rate, v.hsn_code into new.gst_rate, new.hsn_code
    from public.product_variants v where v.id = new.variant_id;
    new.gst_rate := coalesce(new.gst_rate, 0);
  end if;
  return new;
end $$;
revoke all on function private.tg_order_item_gst() from public, anon, authenticated;
drop trigger if exists order_items_gst on public.order_items;
create trigger order_items_gst before insert on public.order_items
  for each row execute function private.tg_order_item_gst();

-- One-time fill for orders placed before this part (only rows still empty; safe to re-run).
update public.order_items oi
   set gst_rate = coalesce(v.gst_rate, 0), hsn_code = v.hsn_code, gst_from_order = false
  from public.order_items x
  left join public.product_variants v on v.id = x.variant_id
 where x.id = oi.id and oi.gst_rate is null;

-- Delivered website order lines with the coupon shared out, for the GST report.
-- The coupon is capped at the value actually delivered (items marked unavailable are left
-- out), each line gets its rounded-down share and the few paise left go to the biggest
-- line, so line values add up exactly and are never negative.
create or replace function private.online_lines(p_from timestamptz, p_to timestamptz)
returns table (order_id uuid, rate numeric, hsn text, qty integer, net bigint, from_order boolean)
language sql stable security definer set search_path = '' as $$
  with l as (
    select o.id as order_id, i.id as item_id, coalesce(i.gst_rate, 0) as rate, i.hsn_code as hsn, i.qty,
           i.line_total_paise::bigint as line, i.gst_from_order as from_order,
           sum(i.line_total_paise::bigint) over (partition by o.id) as delivered,
           least(o.discount_paise::bigint, sum(i.line_total_paise::bigint) over (partition by o.id)) as coupon,
           row_number() over (partition by o.id order by i.line_total_paise desc, i.id) as rank_in_order
    from public.orders o
    join public.order_items i on i.order_id = o.id and not i.is_unavailable
    where o.status = 'delivered' and o.delivered_at >= p_from and o.delivered_at < p_to
  ), s as (
    select l.*, case when delivered > 0 then floor(coupon::numeric * line / delivered)::bigint else 0 end as share
    from l
  ), f as (
    select s.*, coupon - sum(share) over (partition by order_id) as leftover from s
  )
  select order_id, rate, hsn, qty, line - share - case when rank_in_order = 1 then leftover else 0 end, from_order
  from f
$$;
revoke all on function private.online_lines(timestamptz, timestamptz) from public, anon, authenticated;

-- The Drive backup (part 40) runs these two reports with its own key: it sets
-- app.trusted_report for its own transaction only. Nobody can set it from outside.
create or replace function private.trusted()
returns boolean language sql stable set search_path = '' as $$ select coalesce(current_setting('app.trusted_report', true), '') = 'on' $$;
revoke all on function private.trusted() from public, anon, authenticated;

create or replace function public.pos_gst_report(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  if not (public.is_owner() or private.trusted()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'Choose a period of up to 13 months' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'counter', (
      select jsonb_build_object(
        'bills', count(*) filter (where status = 'done'),
        'cancelled', count(*) filter (where status = 'cancelled'),
        'total_paise', coalesce(sum(total_paise) filter (where status = 'done'), 0),
        'discount_paise', coalesce(sum(discount_paise) filter (where status = 'done'), 0),
        'round_off_paise', coalesce(sum(round_off_paise) filter (where status = 'done'), 0),
        'cash_paise', coalesce(sum(total_paise) filter (where status = 'done' and payment_mode = 'cash'), 0),
        'upi_paise', coalesce(sum(total_paise) filter (where status = 'done' and payment_mode = 'upi'), 0),
        'card_paise', coalesce(sum(total_paise) filter (where status = 'done' and payment_mode = 'card'), 0),
        'credit_paise', coalesce(sum(total_paise) filter (where status = 'done' and payment_mode = 'credit'), 0))
      from public.pos_bills where billed_at >= v_from and billed_at < v_to),
    'sales_by_rate', coalesce((
      select jsonb_agg(jsonb_build_object('rate', rate, 'taxable_paise', taxable, 'tax_paise', tax) order by rate)
      from (select i.gst_rate as rate, sum(i.taxable_paise)::bigint as taxable, sum(i.tax_paise)::bigint as tax
            from public.pos_bill_items i join public.pos_bills b on b.id = i.bill_id
            where b.status = 'done' and b.billed_at >= v_from and b.billed_at < v_to
            group by i.gst_rate) x), '[]'::jsonb),
    'hsn', coalesce((
      select jsonb_agg(jsonb_build_object('hsn', hsn, 'rate', rate, 'qty', qty, 'taxable_paise', taxable, 'tax_paise', tax) order by hsn, rate)
      from (select coalesce(i.hsn_code, '') as hsn, i.gst_rate as rate, sum(i.qty)::bigint as qty,
                   sum(i.taxable_paise)::bigint as taxable, sum(i.tax_paise)::bigint as tax
            from public.pos_bill_items i join public.pos_bills b on b.id = i.bill_id
            where b.status = 'done' and b.billed_at >= v_from and b.billed_at < v_to
            group by 1, 2) x), '[]'::jsonb),
    'online', (
      select jsonb_build_object(
        'orders', count(*),
        'items_paise', coalesce(sum(items), 0),
        'discount_paise', coalesce(sum(discount_paise), 0),
        'delivery_paise', coalesce(sum(delivery_fee_paise), 0),
        'total_paise', coalesce(sum(total_paise), 0))
      from (select o.id, o.discount_paise, o.delivery_fee_paise, o.total_paise,
                   (select coalesce(sum(i.line_total_paise), 0) from public.order_items i where i.order_id = o.id and not i.is_unavailable) as items
            from public.orders o
            where o.status = 'delivered' and o.delivered_at >= v_from and o.delivered_at < v_to) q),
    'online_by_rate', coalesce((
      select jsonb_agg(jsonb_build_object('rate', rate, 'taxable_paise', taxable, 'tax_paise', net - taxable, 'estimated_lines', est) order by rate)
      from (select l.rate, sum(l.net)::bigint as net, sum(round(l.net * 100.0 / (100 + l.rate)))::bigint as taxable,
                   count(*) filter (where not l.from_order) as est
            from private.online_lines(v_from, v_to) l
            group by l.rate) r), '[]'::jsonb),
    'online_hsn', coalesce((
      select jsonb_agg(jsonb_build_object('hsn', hsn, 'rate', rate, 'qty', qty, 'taxable_paise', taxable, 'tax_paise', net - taxable) order by hsn, rate)
      from (select coalesce(l.hsn, '') as hsn, l.rate, sum(l.qty)::bigint as qty,
                   sum(l.net)::bigint as net, sum(round(l.net * 100.0 / (100 + l.rate)))::bigint as taxable
            from private.online_lines(v_from, v_to) l
            group by 1, 2) h), '[]'::jsonb),
    'purchases', (
      select jsonb_build_object(
        'docs', count(*),
        'taxable_paise', coalesce(sum(taxable_paise), 0),
        'tax_paise', coalesce(sum(tax_paise), 0),
        'igst_paise', coalesce(sum(tax_paise) filter (where igst), 0),
        'total_paise', coalesce(sum(total_paise), 0))
      from public.stock_docs where kind = 'purchase' and status = 'done' and doc_date >= v_from and doc_date < v_to),
    'purchases_by_rate', coalesce((
      select jsonb_agg(jsonb_build_object('rate', rate, 'taxable_paise', taxable, 'tax_paise', tax, 'igst_paise', igst) order by rate)
      from (select i.gst_rate as rate, sum(i.taxable_paise)::bigint as taxable, sum(i.tax_paise)::bigint as tax,
                   coalesce(sum(i.tax_paise) filter (where d.igst), 0)::bigint as igst
            from public.stock_doc_items i join public.stock_docs d on d.id = i.doc_id
            where d.kind = 'purchase' and d.status = 'done' and d.doc_date >= v_from and d.doc_date < v_to
            group by i.gst_rate) x), '[]'::jsonb)
  );
end $$;

-- Item-wise sales and profit at the counter for a period.
-- Both sides WITHOUT GST: sales = taxable value (after the bill discount share),
-- cost = purchase rate (without GST) when sold × qty. GST itself is not profit.
create or replace function public.pos_item_profit(p_from date, p_to date, p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  if not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.sales_paise desc)
      from (select i.variant_id, min(i.product_name) as name, min(i.variant_label) as label,
                   sum(i.qty)::bigint as qty,
                   sum(i.taxable_paise)::bigint as sales_paise,
                   sum(i.cost_paise::bigint * i.qty) filter (where i.cost_paise is not null)::bigint as cost_paise,
                   sum(i.taxable_paise) filter (where i.cost_paise is not null)::bigint as costed_sales_paise,
                   bool_or(i.cost_paise is null) as missing_cost
            from public.pos_bill_items i join public.pos_bills b on b.id = i.bill_id
            where b.status = 'done' and b.billed_at >= v_from and b.billed_at < v_to
            group by i.variant_id, case when i.variant_id is null then i.product_name end
            order by 5 desc
            limit least(greatest(coalesce(p_limit, 200), 1), 2000)) x), '[]'::jsonb),
    'totals', (
      select jsonb_build_object(
        'sales_paise', coalesce(sum(i.taxable_paise), 0),
        'cost_paise', coalesce(sum(i.cost_paise::bigint * i.qty) filter (where i.cost_paise is not null), 0),
        'costed_sales_paise', coalesce(sum(i.taxable_paise) filter (where i.cost_paise is not null), 0),
        -- Lines sold with no purchase rate known at that moment (left out of profit, never guessed).
        'missing_cost_lines', count(*) filter (where i.cost_paise is null),
        'missing_cost_sales_paise', coalesce(sum(i.taxable_paise) filter (where i.cost_paise is null), 0))
      from public.pos_bill_items i join public.pos_bills b on b.id = i.bill_id
      where b.status = 'done' and b.billed_at >= v_from and b.billed_at < v_to));
end $$;

-- Bill-by-bill registers for the CA: counter bills, delivered website orders, purchases.
create or replace function public.pos_gst_registers(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  if not (public.is_owner() or private.trusted()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'Choose a period of up to 13 months' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'bills', coalesce((
      select jsonb_agg(jsonb_build_object('no', b.bill_no, 'at', b.billed_at, 'customer', b.customer_name, 'phone', b.phone,
               'payment', b.payment_mode, 'status', b.status, 'taxable_paise', b.taxable_paise, 'tax_paise', b.tax_paise,
               'discount_paise', b.discount_paise, 'round_off_paise', b.round_off_paise, 'total_paise', b.total_paise) order by b.bill_no)
      from public.pos_bills b where b.billed_at >= v_from and b.billed_at < v_to), '[]'::jsonb),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object('no', o.order_no, 'at', o.delivered_at, 'customer', o.customer_name, 'phone', o.phone,
               'payment', o.payment_method, 'discount_paise', o.discount_paise, 'delivery_paise', o.delivery_fee_paise,
               'total_paise', o.total_paise) order by o.order_no)
      from public.orders o where o.status = 'delivered' and o.delivered_at >= v_from and o.delivered_at < v_to), '[]'::jsonb),
    'purchases', coalesce((
      select jsonb_agg(jsonb_build_object('no', d.doc_no, 'at', d.doc_date, 'supplier', d.party_name, 'gstin', d.party_gstin,
               'bill_no', d.ref_no, 'bill_date', d.ref_date, 'igst', d.igst, 'status', d.status,
               'taxable_paise', d.taxable_paise, 'tax_paise', d.tax_paise, 'total_paise', d.total_paise) order by d.doc_no)
      from public.stock_docs d where d.kind = 'purchase' and d.doc_date >= v_from and d.doc_date < v_to), '[]'::jsonb));
end $$;

revoke execute on function public.pos_gst_registers(date, date) from public, anon;
grant execute on function public.pos_gst_registers(date, date) to authenticated;
revoke execute on function public.pos_gst_report(date, date) from public, anon;
revoke execute on function public.pos_item_profit(date, date, integer) from public, anon;
grant execute on function public.pos_gst_report(date, date) to authenticated;
grant execute on function public.pos_item_profit(date, date, integer) to authenticated;
