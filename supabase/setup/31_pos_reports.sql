-- Vaishnavi Store setup — part 31: GST / HSN and item-wise profit reports (owner)
-- Run in Supabase → SQL Editor. Safe to run again.

-- One period (India dates, both days included). Counter bills are exact (GST worked
-- out per line when billed). Website orders use each item's current GST % and ignore
-- coupons/delivery fee, so treat them as an estimate and check with your CA.
create or replace function public.pos_gst_report(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  if not public.is_owner() then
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
        'card_paise', coalesce(sum(total_paise) filter (where status = 'done' and payment_mode = 'card'), 0))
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
        'orders', count(distinct o.id),
        'items_paise', coalesce(sum(oi.line_total_paise), 0),
        'taxable_paise', coalesce(sum(round(oi.line_total_paise * 100.0 / (100 + coalesce(v.gst_rate, 0)))), 0)::bigint,
        'by_rate', coalesce((
          select jsonb_agg(jsonb_build_object('rate', rate, 'taxable_paise', taxable, 'tax_paise', total - taxable) order by rate)
          from (select coalesce(v2.gst_rate, 0) as rate, sum(oi2.line_total_paise)::bigint as total,
                       sum(round(oi2.line_total_paise * 100.0 / (100 + coalesce(v2.gst_rate, 0))))::bigint as taxable
                from public.orders o2
                join public.order_items oi2 on oi2.order_id = o2.id and not oi2.is_unavailable
                left join public.product_variants v2 on v2.id = oi2.variant_id
                where o2.status <> 'cancelled' and o2.created_at >= v_from and o2.created_at < v_to
                group by 1) r), '[]'::jsonb))
      from public.orders o
      join public.order_items oi on oi.order_id = o.id and not oi.is_unavailable
      left join public.product_variants v on v.id = oi.variant_id
      where o.status <> 'cancelled' and o.created_at >= v_from and o.created_at < v_to),
    'purchases', (
      select jsonb_build_object(
        'docs', count(*),
        'taxable_paise', coalesce(sum(taxable_paise), 0),
        'tax_paise', coalesce(sum(tax_paise), 0),
        'total_paise', coalesce(sum(total_paise), 0))
      from public.stock_docs where kind = 'purchase' and status = 'done' and doc_date >= v_from and doc_date < v_to),
    'purchases_by_rate', coalesce((
      select jsonb_agg(jsonb_build_object('rate', rate, 'taxable_paise', taxable, 'tax_paise', tax) order by rate)
      from (select i.gst_rate as rate, sum(i.taxable_paise)::bigint as taxable, sum(i.tax_paise)::bigint as tax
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
        'costed_sales_paise', coalesce(sum(i.taxable_paise) filter (where i.cost_paise is not null), 0))
      from public.pos_bill_items i join public.pos_bills b on b.id = i.bill_id
      where b.status = 'done' and b.billed_at >= v_from and b.billed_at < v_to));
end $$;

revoke execute on function public.pos_gst_report(date, date) from public, anon;
revoke execute on function public.pos_item_profit(date, date, integer) from public, anon;
grant execute on function public.pos_gst_report(date, date) to authenticated;
grant execute on function public.pos_item_profit(date, date, integer) to authenticated;
