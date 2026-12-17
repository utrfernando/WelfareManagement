-- 0028 Each property sees the staff-sale stock Head Office sent it
--
-- Umbrellas sit in the Head Office store. When Head Office takes a batch from the stores for a
-- property (0027: counter_stock_issues.for_property_id), that row is the record that the batch
-- was given to that property. Staff at the property may now SEE those rows (date, quantity, note),
-- so they know how much they received. Read only: the stock is still Head Office's and only
-- take_from_stores() writes these rows.
--
-- Safe to run more than once.

drop policy if exists csi_read on public.counter_stock_issues;
create policy csi_read on public.counter_stock_issues for select to authenticated
  using ((public.has_permission('orders','view') or public.has_permission('inventory','view'))
         and (public.in_scope(property_id) or (for_property_id is not null and public.in_scope(for_property_id))));
