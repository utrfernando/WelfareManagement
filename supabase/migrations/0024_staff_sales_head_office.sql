-- 0024 Staff sales are a Head Office welfare project
--
-- Staff (counter) sales such as the UGA umbrellas are run by Head Office welfare. Employees from
-- any property may buy, but the money always belongs to Head Office. Until now a sale took the
-- property of whoever recorded it, so a sale keyed in by someone at another property would have
-- been filed under that property.
--
-- From here on every staff-sale order and every "take from stores" record is filed under Head
-- Office, whoever records it. Only people who work for Head Office, or who can see every
-- property (and the Super Admin), can record them. Online shop orders are unchanged.
--
-- Safe to run more than once.

create or replace function public._staff_sale_head_office() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ho uuid := public._head_office();
begin
  if tg_table_name = 'orders' then
    -- only staff (counter) sales; online shop orders keep their own property
    if new.channel is distinct from 'counter' then return new; end if;
  end if;
  if tg_op = 'INSERT' and v_uid is not null and exists (select 1 from public.users where id = v_uid)
     and not public._in_scope(v_uid, v_ho) then
    raise exception 'Staff sales are a Head Office welfare project. Ask Head Office welfare to record this sale.'
      using errcode = '42501';
  end if;
  new.property_id := v_ho;
  return new;
end $$;

-- "a0_" sorts before "b_property_guard", so the guard checks the Head Office property set here
drop trigger if exists a0_staff_sale_head_office on public.orders;
create trigger a0_staff_sale_head_office before insert or update of property_id, channel on public.orders
  for each row execute function public._staff_sale_head_office();

drop trigger if exists a0_staff_sale_head_office on public.counter_stock_issues;
create trigger a0_staff_sale_head_office before insert or update of property_id on public.counter_stock_issues
  for each row execute function public._staff_sale_head_office();

revoke execute on function public._staff_sale_head_office() from public, anon, authenticated;

-- Check (should return no rows): staff sales or stock records filed under another property.
-- select 'orders' as tbl, id from public.orders where channel = 'counter' and property_id <> public._head_office()
-- union all
-- select 'counter_stock_issues', id from public.counter_stock_issues where property_id <> public._head_office();
