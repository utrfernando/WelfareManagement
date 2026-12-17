-- 0026 Each property sees the staff sales its own employees bought
--
-- Staff (umbrella) sales belong to Head Office welfare (0024); each one records the buyer's
-- property (0025). Staff at a property (for example The Bay's accountant) may now SEE the staff
-- sales bought by their own employees, with their items, status history and payments, so they
-- know how many their people ordered, paid for and still have to collect.
--
-- Read only: the sales still belong to Head Office, so the property guard (0018) keeps refusing
-- any change from property staff. Head Office finance figures are unchanged.
--
-- Safe to run more than once.

drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select to authenticated
  using ((public.has_permission('orders','view') and public.in_scope(property_id))
         or (channel = 'counter' and buyer_property_id is not null
             and public.has_permission('orders','view') and public.in_scope(buyer_property_id))
         or customer_id in (select id from public.customers where auth_user_id = auth.uid()));

drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments for select to authenticated
  using ((public.has_permission('payments','view') and exists (select 1 from public.orders o where o.id = order_id
            and (public.in_scope(o.property_id) or (o.channel = 'counter' and public.in_scope(o.buyer_property_id)))))
         or exists (select 1 from public.orders o join public.customers c on c.id = o.customer_id
                     where o.id = order_id and c.auth_user_id = auth.uid()));
