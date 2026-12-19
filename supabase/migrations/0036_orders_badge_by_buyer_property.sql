-- =====================================================================
-- 0036: the Orders count follows whose staff bought
--
-- Staff (counter) sales always belong to Head Office, so a property's own
-- open staff sales never showed in its Orders count: a property sales
-- person saw nothing to do. Open orders now count a staff sale for the
-- property whose staff bought it, as well as for Head Office.
-- Otherwise dashboard_stats is unchanged from 0018.
-- =====================================================================

create or replace function public.dashboard_stats(p_property uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); r jsonb := '{}'::jsonb;
begin
  if not public.is_active_user() then raise exception 'Account inactive' using errcode = '42501'; end if;
  perform public._check_property_filter(p_property);
  r := r || jsonb_build_object(
    'active_events',   (select count(*) from public.events e where e.status = 'ongoing' and public._has_event_permission(v_uid, e.id, 'view')
                          and (p_property is null or e.property_id = p_property)),
    'upcoming_events', (select count(*) from public.events e where e.status in ('planning','upcoming') and e.start_date >= current_date
                          and public._has_event_permission(v_uid, e.id, 'view') and (p_property is null or e.property_id = p_property)),
    'my_pending_expenses', (select count(*) from public.expense_transactions where submitted_by = v_uid and status in ('pending','reviewed')),
    'to_review',  case when public._has_permission(v_uid, 'financial_management', 'approve')
                       then (select count(*) from public.expense_transactions x where x.status = 'pending' and x.submitted_by <> v_uid
                               and public._in_report(x.property_id, p_property)) end,
    'to_approve', case when public._has_permission(v_uid, 'expense_approvals', 'approve')
                       then (select count(*) from public.expense_transactions x where x.status = 'reviewed' and x.submitted_by <> v_uid
                               and x.reviewed_by is distinct from v_uid and public._in_report(x.property_id, p_property)) end,
    'members',    case when public._has_permission(v_uid, 'members', 'view')
                       then (select count(*) from public.welfare_members m where m.status = 'active' and public._in_report(m.property_id, p_property)) end,
    'open_orders', case when public._has_permission(v_uid, 'orders', 'view')
                        then (select count(*) from public.orders o where o.status not in ('delivered','cancelled')
                                and (public._in_report(o.property_id, p_property)
                                  or (o.channel = 'counter' and o.buyer_property_id is not null
                                      and public._in_report(o.buyer_property_id, p_property)))) end,
    'payments_to_verify', case when public._has_permission(v_uid, 'payments', 'approve')
                               then (select count(*) from public.payments p join public.orders o on o.id = p.order_id
                                      where p.status = 'pending' and public._in_report(o.property_id, p_property)) end,
    'low_stock', case when public._has_permission(v_uid, 'inventory', 'view')
                      then (select count(*) from public.product_variants v join public.products p on p.id = v.product_id
                             where v.is_active and p.status = 'active'
                               and v.stock_qty - v.reserved_qty <= coalesce(v.low_stock_threshold, p.low_stock_threshold)) end);
  return r;
end $$;
