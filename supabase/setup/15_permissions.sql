-- Vaishnavi Store setup — part 15 of 15: Table and function permissions (run last)
-- Run in Supabase → SQL Editor. Safe to run again if it fails halfway.

-- Explicit table privileges. Supabase normally grants these automatically,
-- but newer projects can turn that off, so we state them here. Row Level
-- Security still decides which rows each role can see or change.

grant usage on schema public to anon, authenticated;

-- Public catalogue + settings: customers read, the owner writes (RLS checks owner).
grant select on public.store_settings, public.delivery_pincodes, public.categories,
  public.products, public.product_variants, public.product_images to anon, authenticated;
grant insert, update, delete on public.delivery_pincodes, public.categories,
  public.products, public.product_variants, public.product_images to authenticated;
grant update on public.store_settings to authenticated;

-- Team-only reads. Orders are changed only through functions.
grant select on public.admin_users, public.orders, public.order_items,
  public.order_status_history, public.audit_log to authenticated;
grant insert, update, delete on public.admin_users to authenticated;

grant usage, select on all sequences in schema public to authenticated;

-- ---------- Function privileges --------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
do $$ begin if to_regprocedure('public.store_is_open()') is not null then execute 'grant execute on function public.store_is_open() to anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.quote_cart(jsonb, text)') is not null then execute 'grant execute on function public.quote_cart(jsonb, text) to anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.place_order(uuid, text, text, text, text, public.payment_method, jsonb, integer, text, text, text)') is not null then execute 'grant execute on function public.place_order(uuid, text, text, text, text, public.payment_method, jsonb, integer, text, text, text) to anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.get_order_by_token(uuid)') is not null then execute 'grant execute on function public.get_order_by_token(uuid) to anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.app_role()') is not null then execute 'grant execute on function public.app_role() to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.is_owner()') is not null then execute 'grant execute on function public.is_owner() to anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.is_team_member()') is not null then execute 'grant execute on function public.is_team_member() to anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.staff_can_see(public.order_status, timestamptz)') is not null then execute 'grant execute on function public.staff_can_see(public.order_status, timestamptz) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.update_order_status(uuid, public.order_status, text, integer)') is not null then execute 'grant execute on function public.update_order_status(uuid, public.order_status, text, integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.set_payment_status(uuid, public.payment_status)') is not null then execute 'grant execute on function public.set_payment_status(uuid, public.payment_status) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.mark_item_unavailable(uuid, bigint)') is not null then execute 'revoke execute on function public.mark_item_unavailable(uuid, bigint) from public, anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.submit_upi_utr(uuid, text)') is not null then execute 'revoke execute on function public.submit_upi_utr(uuid, text) from public, anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.search_products(text, integer)') is not null then execute 'revoke execute on function public.search_products(text, integer) from public, anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.mark_item_unavailable(uuid, bigint)') is not null then execute 'grant execute on function public.mark_item_unavailable(uuid, bigint) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.submit_upi_utr(uuid, text)') is not null then execute 'grant execute on function public.submit_upi_utr(uuid, text) to anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.search_products(text, integer)') is not null then execute 'grant execute on function public.search_products(text, integer) to anon, authenticated'; end if; end $$;
-- Functions added in parts 18-21 (skipped if not run yet)
do $$ begin if to_regprocedure('public.quote_cart(jsonb, text, text)') is not null then execute 'grant execute on function public.quote_cart(jsonb, text, text) to anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.place_order(uuid, text, text, text, text, public.payment_method, jsonb, integer, text, text, text, text, text)') is not null then execute 'grant execute on function public.place_order(uuid, text, text, text, text, public.payment_method, jsonb, integer, text, text, text, text, text) to anon, authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.order_for_notify(uuid, text)') is not null then execute 'grant execute on function public.order_for_notify(uuid, text) to anon, authenticated'; end if; end $$;
-- Counter billing, parts 27-28 (skipped if not run yet)
do $$ begin if to_regprocedure('public.pos_catalog(timestamptz, uuid, integer)') is not null then execute 'grant execute on function public.pos_catalog(timestamptz, uuid, integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_import_items(jsonb, boolean, boolean)') is not null then execute 'grant execute on function public.pos_import_items(jsonb, boolean, boolean) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_stock_report(text, text, integer, integer)') is not null then execute 'grant execute on function public.pos_stock_report(text, text, integer, integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_set_stock(uuid, integer)') is not null then execute 'grant execute on function public.pos_set_stock(uuid, integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_create_bill(uuid, jsonb, text, integer, text, text, timestamptz, integer, text)') is not null then execute 'grant execute on function public.pos_create_bill(uuid, jsonb, text, integer, text, text, timestamptz, integer, text) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_cancel_bill(uuid, text)') is not null then execute 'grant execute on function public.pos_cancel_bill(uuid, text) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_day_summary(date)') is not null then execute 'grant execute on function public.pos_day_summary(date) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_list_bills(date)') is not null then execute 'grant execute on function public.pos_list_bills(date) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_customer_by_phone(text)') is not null then execute 'grant execute on function public.pos_customer_by_phone(text) to authenticated'; end if; end $$;
-- Purchases, challans and reports, parts 30-31
do $$ begin if to_regprocedure('public.pos_save_stock_doc(uuid, text, jsonb, text, text, text, date, text)') is not null then execute 'grant execute on function public.pos_save_stock_doc(uuid, text, jsonb, text, text, text, date, text) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_cancel_stock_doc(uuid, text)') is not null then execute 'grant execute on function public.pos_cancel_stock_doc(uuid, text) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_list_stock_docs(date, date, text)') is not null then execute 'grant execute on function public.pos_list_stock_docs(date, date, text) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_list_parties()') is not null then execute 'grant execute on function public.pos_list_parties() to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_gst_report(date, date)') is not null then execute 'grant execute on function public.pos_gst_report(date, date) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_item_profit(date, date, integer)') is not null then execute 'grant execute on function public.pos_item_profit(date, date, integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_gst_registers(date, date)') is not null then execute 'grant execute on function public.pos_gst_registers(date, date) to authenticated'; end if; end $$;
-- Udhaar, part 33
do $$ begin if to_regprocedure('public.pos_customers(text, text, integer, integer)') is not null then execute 'grant execute on function public.pos_customers(text, text, integer, integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_customer_statement(uuid)') is not null then execute 'grant execute on function public.pos_customer_statement(uuid) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_receive_payment(uuid, uuid, integer, text, text)') is not null then execute 'grant execute on function public.pos_receive_payment(uuid, uuid, integer, text, text) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_ledger_entry(uuid, uuid, text, integer, text)') is not null then execute 'grant execute on function public.pos_ledger_entry(uuid, uuid, text, integer, text) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_cancel_ledger_entry(bigint, text)') is not null then execute 'grant execute on function public.pos_cancel_ledger_entry(bigint, text) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_save_customer(uuid, text, text, text, integer, text)') is not null then execute 'grant execute on function public.pos_save_customer(uuid, text, text, text, integer, text) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_match_candidates(jsonb)') is not null then execute 'grant execute on function public.pos_match_candidates(jsonb) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_link_items(jsonb)') is not null then execute 'grant execute on function public.pos_link_items(jsonb) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_unlink_item(uuid)') is not null then execute 'grant execute on function public.pos_unlink_item(uuid) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_archive_preview(integer)') is not null then execute 'grant execute on function public.pos_archive_preview(integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_archive_items(integer)') is not null then execute 'grant execute on function public.pos_archive_items(integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_auto_archive()') is not null then execute 'grant execute on function public.pos_auto_archive() to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_restore_item(uuid)') is not null then execute 'grant execute on function public.pos_restore_item(uuid) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_photo_cleanup_list(integer)') is not null then execute 'grant execute on function public.pos_photo_cleanup_list(integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_photo_cleanup_done(uuid[], integer)') is not null then execute 'grant execute on function public.pos_photo_cleanup_done(uuid[], integer) to authenticated'; end if; end $$;
do $$ begin if to_regprocedure('public.pos_add_item(uuid, jsonb)') is not null then execute 'grant execute on function public.pos_add_item(uuid, jsonb) to authenticated'; end if; end $$;
-- Reward points (part 38), so running this part again keeps them working.
do $$ begin if to_regprocedure('public.loyalty_open(text, text)') is not null then
  execute 'grant execute on function public.loyalty_issue_code(text, text), public.loyalty_open(text, text), public.loyalty_use_web(text, uuid, integer, uuid, integer), public.loyalty_join(uuid, boolean), public.loyalty_unsubscribe(uuid), public.loyalty_for_notify(text, text, uuid) to anon, authenticated';
  execute 'grant execute on function public.pos_loyalty_info(text), public.pos_loyalty_use(uuid, text, integer, uuid, integer, text), public.pos_loyalty_unuse(uuid), public.pos_loyalty_member(text, text, text, boolean), public.loyalty_members_list(text, integer, integer), public.loyalty_member_detail(uuid), public.loyalty_adjust(uuid, integer, text), public.loyalty_promo_list() to authenticated';
  if to_regprocedure('public.loyalty_merge(uuid, uuid)') is not null then
    execute 'grant execute on function public.loyalty_merge(uuid, uuid), public.loyalty_duplicates() to authenticated';
  end if;
end if; end $$;
