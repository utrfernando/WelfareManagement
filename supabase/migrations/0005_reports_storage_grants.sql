-- =====================================================================
-- WelfareHub 0005 : reporting RPCs, reminders, storage, privileges
-- =====================================================================

-- ---------------------------------------------------------------------
-- Finance summary (official totals = approved / verified records only)
-- ---------------------------------------------------------------------
create or replace function public.finance_summary(p_from date, p_to date, p_event uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  r jsonb;
  v_inc jsonb; v_exp jsonb; v_merch jsonb; v_pending jsonb; v_cash numeric;
begin
  if p_event is null then
    if not (public._has_permission(v_uid, 'financial_management', 'view') or public._has_permission(v_uid, 'reports', 'view')) then
      raise exception 'Permission denied' using errcode = '42501';
    end if;
  elsif not public._has_event_permission(v_uid, p_event, 'view_finance') then
    raise exception 'Permission denied' using errcode = '42501';
  end if;

  select jsonb_build_object(
           'event',      coalesce(sum(i.amount) filter (where c.ledger = 'event'), 0),
           'general',    coalesce(sum(i.amount) filter (where c.ledger = 'general'), 0),
           'membership', coalesce(sum(i.amount) filter (where c.ledger = 'membership'), 0),
           'total',      coalesce(sum(i.amount), 0))
    into v_inc
    from public.income_transactions i join public.transaction_categories c on c.id = i.category_id
   where i.status = 'approved' and i.txn_date between p_from and p_to and (p_event is null or i.event_id = p_event);

  select jsonb_build_object(
           'event',                 coalesce(sum(e.amount) filter (where c.ledger = 'event'), 0),
           'general',               coalesce(sum(e.amount) filter (where c.ledger = 'general'), 0),
           'merchandise_operating', coalesce(sum(e.amount) filter (where c.ledger = 'merchandise_operating'), 0),
           'inventory_purchase',    coalesce(sum(e.amount) filter (where c.ledger = 'inventory_purchase'), 0),
           'total',                 coalesce(sum(e.amount), 0))
    into v_exp
    from public.expense_transactions e join public.transaction_categories c on c.id = e.category_id
   where e.status = 'approved' and e.expense_date between p_from and p_to and (p_event is null or e.event_id = p_event);

  select jsonb_build_object(
           'count',  count(*) filter (where status = 'pending'),
           'amount', coalesce(sum(amount) filter (where status in ('pending','reviewed')), 0),
           'reviewed', count(*) filter (where status = 'reviewed'))
    into v_pending
    from public.expense_transactions where (p_event is null or event_id = p_event);

  -- Merchandise: sales recognised when payment is verified; COGS when delivered
  with paid as (
    select o.id, p.verified_at::date as d from public.orders o
      join public.payments p on p.order_id = o.id and p.status = 'verified'
     where p.verified_at::date between p_from and p_to),
  lines as (
    select i.* from public.order_items i join paid on paid.id = i.order_id
      join public.products pr on pr.id = i.product_id
     where p_event is null or pr.event_id = p_event)
  select jsonb_build_object(
           'gross_sales', coalesce((select sum(line_gross) from lines), 0),
           'discounts',   coalesce((select sum(line_discount) from lines), 0),
           'refunds',     coalesce((select sum(rf.amount) from public.order_refunds rf
                                      join public.orders o on o.id = rf.order_id
                                     where rf.refunded_at::date between p_from and p_to
                                       and (p_event is null or exists (select 1 from public.order_items oi join public.products pr on pr.id = oi.product_id
                                                                        where oi.order_id = o.id and pr.event_id = p_event))), 0),
           'cogs',        coalesce((select sum(i.qty * i.unit_cost) from public.order_items i join public.orders o on o.id = i.order_id
                                      join public.products pr on pr.id = i.product_id
                                     where o.status = 'delivered' and o.delivered_at::date between p_from and p_to
                                       and (p_event is null or pr.event_id = p_event)), 0),
           'orders',      (select count(distinct order_id) from lines))
    into v_merch;
  v_merch := v_merch || jsonb_build_object(
    'net_sales', (v_merch->>'gross_sales')::numeric - (v_merch->>'discounts')::numeric - (v_merch->>'refunds')::numeric);
  v_merch := v_merch || jsonb_build_object(
    'gross_profit', (v_merch->>'net_sales')::numeric - (v_merch->>'cogs')::numeric,
    'operating_profit', (v_merch->>'net_sales')::numeric - (v_merch->>'cogs')::numeric - (v_exp->>'merchandise_operating')::numeric);

  -- Cash balance up to p_to (welfare-wide only)
  if p_event is null then
    select coalesce((select sum(amount) from public.income_transactions where status = 'approved' and txn_date <= p_to), 0)
         + coalesce((select sum(amount) from public.payments where status = 'verified' and verified_at::date <= p_to), 0)
         - coalesce((select sum(amount) from public.order_refunds where refunded_at::date <= p_to), 0)
         - coalesce((select sum(amount) from public.expense_transactions where status = 'approved' and expense_date <= p_to), 0)
      into v_cash;
  end if;

  r := jsonb_build_object('from', p_from, 'to', p_to, 'event_id', p_event,
         'income', v_inc, 'expenses', v_exp, 'merchandise', v_merch, 'pending_expenses', v_pending,
         -- welfare income counts merchandise ONCE, as net sales
         'total_income', (v_inc->>'total')::numeric + (v_merch->>'net_sales')::numeric,
         'total_expenses', (v_exp->>'total')::numeric,
         'net_result', (v_inc->>'total')::numeric + (v_merch->>'net_sales')::numeric - (v_exp->>'total')::numeric,
         'cash_balance', v_cash);
  if p_event is not null then
    r := r || (select jsonb_build_object('budget', allocated_budget, 'expected_income', expected_income,
                 'remaining_budget', allocated_budget - (v_exp->>'total')::numeric,
                 'budget_used_pct', case when allocated_budget > 0 then round(100 * (v_exp->>'total')::numeric / allocated_budget, 1) end,
                 'sponsors', (select count(*) from public.sponsors where event_id = p_event),
                 'sponsor_pledged', (select coalesce(sum(pledged_amount), 0) from public.sponsors where event_id = p_event),
                 'participants', (select count(*) from public.participants where event_id = p_event and participation_status <> 'withdrawn'))
               from public.events where id = p_event);
  end if;
  return r;
end $$;

create or replace function public.monthly_trend(p_from date, p_to date) returns table (month date, income numeric, expenses numeric, merchandise numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not (public._has_permission(auth.uid(), 'financial_management', 'view') or public._has_permission(auth.uid(), 'reports', 'view')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  return query
  with months as (select generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')::date as m)
  select m,
    coalesce((select sum(amount) from public.income_transactions where status = 'approved' and date_trunc('month', txn_date) = m), 0),
    coalesce((select sum(amount) from public.expense_transactions where status = 'approved' and date_trunc('month', expense_date) = m), 0),
    coalesce((select sum(amount) from public.payments where status = 'verified' and date_trunc('month', verified_at) = m), 0)
    - coalesce((select sum(amount) from public.order_refunds where date_trunc('month', refunded_at) = m), 0)
  from months order by m;
end $$;

create or replace function public.event_financials(p_from date, p_to date)
returns table (event_id uuid, name text, kind text, status text, start_date date, budget numeric, expected_income numeric,
               income numeric, expenses numeric, pending_expenses numeric, remaining_budget numeric, surplus numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  select e.id, e.name, e.kind, e.status, e.start_date, e.allocated_budget, e.expected_income,
         coalesce(i.amt, 0), coalesce(x.amt, 0), coalesce(px.amt, 0),
         e.allocated_budget - coalesce(x.amt, 0), coalesce(i.amt, 0) - coalesce(x.amt, 0)
    from public.events e
    left join lateral (select sum(amount) amt from public.income_transactions where event_id = e.id and status = 'approved'
                        and txn_date between p_from and p_to) i on true
    left join lateral (select sum(amount) amt from public.expense_transactions where event_id = e.id and status = 'approved'
                        and expense_date between p_from and p_to) x on true
    left join lateral (select sum(amount) amt from public.expense_transactions where event_id = e.id and status in ('pending','reviewed')) px on true
   where public._has_event_permission(auth.uid(), e.id, 'view_finance')
     and (e.start_date <= p_to and e.end_date >= p_from)
   order by e.start_date desc;
end $$;

create or replace function public.merchandise_performance(p_from date, p_to date)
returns table (product_id uuid, code text, name text, category text, qty_sold bigint, gross numeric, discounts numeric,
               net numeric, cogs numeric, stock_on_hand bigint, stock_value numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not (public._has_permission(auth.uid(), 'reports', 'view') or public._has_permission(auth.uid(), 'merchandise', 'view')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  return query
  select p.id, p.code, p.name, c.name,
         coalesce(sum(i.qty) filter (where pay.id is not null), 0)::bigint,
         coalesce(sum(i.line_gross) filter (where pay.id is not null), 0),
         coalesce(sum(i.line_discount) filter (where pay.id is not null), 0),
         coalesce(sum(i.line_total) filter (where pay.id is not null), 0),
         coalesce(sum(i.qty * i.unit_cost) filter (where o.status = 'delivered' and o.delivered_at::date between p_from and p_to), 0),
         (select coalesce(sum(stock_qty), 0) from public.product_variants v where v.product_id = p.id)::bigint,
         (select coalesce(sum(stock_qty * avg_cost), 0) from public.product_variants v where v.product_id = p.id)
    from public.products p
    join public.product_categories c on c.id = p.category_id
    left join public.order_items i on i.product_id = p.id
    left join public.orders o on o.id = i.order_id
    left join public.payments pay on pay.order_id = o.id and pay.status = 'verified' and pay.verified_at::date between p_from and p_to
   group by p.id, p.code, p.name, c.name
   order by 7 desc nulls last;
end $$;

create or replace function public.dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); r jsonb := '{}'::jsonb;
begin
  if not public.is_active_user() then raise exception 'Account inactive' using errcode = '42501'; end if;
  r := r || jsonb_build_object(
    'active_events',   (select count(*) from public.events e where e.status = 'ongoing' and public._has_event_permission(v_uid, e.id, 'view')),
    'upcoming_events', (select count(*) from public.events e where e.status in ('planning','upcoming') and e.start_date >= current_date
                          and public._has_event_permission(v_uid, e.id, 'view')),
    'my_pending_expenses', (select count(*) from public.expense_transactions where submitted_by = v_uid and status in ('pending','reviewed')),
    'to_review',  case when public._has_permission(v_uid, 'financial_management', 'approve')
                       then (select count(*) from public.expense_transactions where status = 'pending' and submitted_by <> v_uid) end,
    'to_approve', case when public._has_permission(v_uid, 'expense_approvals', 'approve')
                       then (select count(*) from public.expense_transactions where status = 'reviewed' and submitted_by <> v_uid
                               and reviewed_by is distinct from v_uid) end,
    'members',    case when public._has_permission(v_uid, 'members', 'view')
                       then (select count(*) from public.welfare_members where status = 'active') end,
    'open_orders', case when public._has_permission(v_uid, 'orders', 'view')
                        then (select count(*) from public.orders where status not in ('delivered','cancelled')) end,
    'payments_to_verify', case when public._has_permission(v_uid, 'payments', 'approve')
                               then (select count(*) from public.payments where status = 'pending') end,
    'low_stock', case when public._has_permission(v_uid, 'inventory', 'view')
                      then (select count(*) from public.product_variants v join public.products p on p.id = v.product_id
                             where v.is_active and p.status = 'active'
                               and v.stock_qty - v.reserved_qty <= coalesce(v.low_stock_threshold, p.low_stock_threshold)) end);
  return r;
end $$;

-- Daily housekeeping, triggered by staff sign-in (idempotent via dedupe keys)
create or replace function public.run_daily_checks() returns void
language plpgsql security definer set search_path = public as $$
declare e record; t record;
begin
  if not public.is_active_user() then return; end if;
  for e in select id, name, kind, start_date from public.events
            where status in ('planning','upcoming') and start_date between current_date and current_date + 7 loop
    perform public._notify_permission(public.event_module(e.kind), 'view', 'event', 'Upcoming: ' || e.name,
      'Starts ' || to_char(e.start_date, 'DD Mon YYYY'), '/admin/events/' || e.id, 'event_soon:' || e.id);
  end loop;
  for t in select id, name, end_date from public.committee_terms
            where status = 'active' and end_date between current_date and current_date + 30 loop
    perform public._notify_permission('committees', 'view', 'committee', 'Committee term ending',
      t.name || ' ends on ' || to_char(t.end_date, 'DD Mon YYYY'), '/admin/committees', 'term_end:' || t.id);
  end loop;
  perform public.expire_unpaid_orders();
end $$;

-- Slip uploads are only accepted into the folder of an unpaid bank-transfer order
create or replace function public._order_accepts_slip(p_order_no text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.orders where order_no = p_order_no and payment_method = 'bank_transfer'
                   and status <> 'cancelled' and payment_status = 'unpaid');
$$;

-- ---------------------------------------------------------------------
-- Storage buckets & policies
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars',        'avatars',        true,  2097152, array['image/jpeg','image/png','image/webp']),
  ('event-banners',  'event-banners',  true,  5242880, array['image/jpeg','image/png','image/webp']),
  ('product-images', 'product-images', true,  5242880, array['image/jpeg','image/png','image/webp']),
  ('documents',      'documents',      false, 10485760, array['image/jpeg','image/png','image/webp','application/pdf']),
  ('payment-slips',  'payment-slips',  false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;

create policy "avatars upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'avatars' and public.is_active_user() and (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.has_permission('members','edit') or public.has_permission('user_management','edit')));
create policy "banners upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'event-banners' and (public.has_permission('events','create') or public.has_permission('events','edit')
    or public.has_permission('awurudu','edit') or public.has_permission('uga_battle','edit')));
create policy "product images upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'product-images' and public.has_permission('merchandise','edit'));
create policy "documents upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'documents' and public.is_active_user() and (storage.foldername(name))[1] = auth.uid()::text);
create policy "documents read" on storage.objects for select to authenticated using (
  bucket_id = 'documents' and (owner = auth.uid() or public.has_permission('financial_management','view')
    or public.has_permission('expense_approvals','view') or public.has_permission('expense_transactions','view')
    or public.has_permission('financial_management','approve')));
create policy "slips upload" on storage.objects for insert to anon, authenticated with check (
  bucket_id = 'payment-slips' and public._order_accepts_slip((storage.foldername(name))[1]));
create policy "slips read" on storage.objects for select to authenticated using (
  bucket_id = 'payment-slips' and public.has_permission('payments','view'));

-- ---------------------------------------------------------------------
-- Privileges: nothing is callable unless listed here
-- ---------------------------------------------------------------------
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- RLS helpers (evaluated inside policies)
grant execute on function
  public.is_active_user(), public.is_super_admin(), public.has_permission(text, text),
  public.has_event_permission(uuid, text), public.can_event_module(text, text), public.event_module(text),
  public._order_accepts_slip(text)
to anon, authenticated;

-- Storefront (guests)
grant execute on function
  public.email_for_login(text), public.place_order(jsonb), public.track_order(text, text),
  public.submit_bank_transfer(text, text, text, text), public.cancel_my_order(text, text, text)
to anon, authenticated;
grant select on public.store_products, public.store_variants, public.store_categories, public.public_events, public.system_settings to anon;

-- Signed-in staff / customers (each function checks permissions itself)
grant execute on function
  public.my_access(), public.touch_last_login(), public.update_my_profile(text, text, text), public.username_available(text),
  public.admin_update_user(uuid, text, text, text, uuid, uuid, text, text), public.log_password_reset(uuid),
  public.upsert_role(uuid, text, text, text, int, boolean),
  public.upsert_position(uuid, text, text, uuid, int, int, boolean), public.reorder_positions(uuid[]),
  public.set_role_permissions(uuid, uuid, uuid[]), public.set_user_permission(uuid, uuid, text, timestamptz, text),
  public.user_effective_permissions(uuid),
  public.upsert_member(uuid, jsonb), public.import_members(jsonb),
  public.upsert_committee_term(uuid, text, date, date, text), public.assign_committee_member(uuid, uuid, uuid, date, date, text),
  public.remove_committee_member(uuid), public.activate_committee_term(uuid), public.archive_committee_term(uuid),
  public.update_setting(text, jsonb), public.mark_notifications_read(uuid[]), public.record_export(text, text),
  public.initiate_sa_transfer(uuid), public.accept_sa_transfer(uuid), public.cancel_sa_transfer(uuid),
  public.set_event_assignment(uuid, uuid, text[], text), public.duplicate_event(uuid, text, date, date),
  public.record_result(uuid, int, uuid, uuid, text, text, text),
  public.upsert_transaction_category(uuid, text, text, text, boolean), public.set_event_budget(uuid, numeric, numeric),
  public.record_income(jsonb), public.decide_income(uuid, text, text),
  public.submit_expense(jsonb), public.review_expense(uuid, text, text), public.approve_expense(uuid, text, text),
  public.withdraw_expense(uuid), public.submit_correction(text, uuid, jsonb, text),
  public.adjust_stock(uuid, text, int, numeric, text), public.verify_payment(uuid, text, text),
  public.record_cash_payment(uuid, numeric, timestamptz, text), public.update_order_status(uuid, text, text),
  public.refund_order(uuid, numeric, text, text), public.expire_unpaid_orders(),
  public.verify_customer_member(uuid, uuid), public.update_my_customer_profile(text, text, text, text),
  public.finance_summary(date, date, uuid), public.monthly_trend(date, date), public.event_financials(date, date),
  public.merchandise_performance(date, date), public.dashboard_stats(), public.run_daily_checks()
to authenticated;

-- make_super_admin and every _internal function stay owner-only (SQL editor).
