-- 0029 Every property sees all staff sales (read only)
--
-- Staff (umbrella) sales are a Head Office welfare project. Anyone at any property who may view
-- orders now sees every staff sale (all properties' buyers), their items, status history and
-- payments, and every batch taken from the Head Office store or sent to a property.
-- This replaces 0026 (own staff only) and 0028 (own batches only).
--
-- Read only: the sales and stock still belong to Head Office, so the property guard (0018) keeps
-- refusing changes from property staff. Other orders (the online shop) are unchanged.
--
-- Safe to run more than once.

drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select to authenticated
  using ((public.has_permission('orders','view') and (public.in_scope(property_id) or channel = 'counter'))
         or customer_id in (select id from public.customers where auth_user_id = auth.uid()));

drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments for select to authenticated
  using ((public.has_permission('payments','view') and exists (select 1 from public.orders o where o.id = order_id
            and (public.in_scope(o.property_id) or o.channel = 'counter')))
         or exists (select 1 from public.orders o join public.customers c on c.id = o.customer_id
                     where o.id = order_id and c.auth_user_id = auth.uid()));

drop policy if exists csi_read on public.counter_stock_issues;
create policy csi_read on public.counter_stock_issues for select to authenticated
  using (public.has_permission('orders','view') or public.has_permission('inventory','view'));
