-- =====================================================================
-- UGA Arena 0019 : no separate "All Properties" welfare
--   Head Office and each property run their own welfare. People who can see
--   all properties still get combined totals through the property switcher.
--   Removes the All Properties entry (only if nothing was recorded under it).
-- =====================================================================
delete from public.properties p
 where p.kind = 'group'
   and not exists (select 1 from public.users where property_id = p.id)
   and not exists (select 1 from public.welfare_members where property_id = p.id)
   and not exists (select 1 from public.committee_terms where property_id = p.id)
   and not exists (select 1 from public.events where property_id = p.id)
   and not exists (select 1 from public.income_transactions where property_id = p.id)
   and not exists (select 1 from public.expense_transactions where property_id = p.id)
   and not exists (select 1 from public.orders where property_id = p.id)
   and not exists (select 1 from public.counter_stock_issues where property_id = p.id);
