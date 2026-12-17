-- 0027 Record which property staff-sale stock is taken from the stores for
--
-- Staff (umbrella) sales are a Head Office welfare project (0024). Items taken from the stores
-- to sell can now say which property's staff they are for (for example 6 umbrellas for Uga Riva).
-- This is for counting only: the stock movement still belongs to Head Office, and "in hand"
-- stays one Head Office total.
--
-- Safe to run more than once.

alter table public.counter_stock_issues add column if not exists for_property_id uuid references public.properties(id);
update public.counter_stock_issues set for_property_id = public._head_office() where for_property_id is null;

-- take items from the stores (positive) or givea them back (negative), for a property's staff
create or replace function public.take_from_stores(p_variant uuid, p_qty int, p_note text, p_for_property uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v public.product_variants%rowtype; v_hand int; v_for uuid := coalesce(p_for_property, public._head_office());
begin
  if not (public.has_permission('orders','create') or public.has_permission('inventory','edit')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  if not exists (select 1 from public.properties where id = v_for and is_active) then
    raise exception 'Choose which property these are for';
  end if;
  if p_qty is null or p_qty = 0 then raise exception 'Enter how many items'; end if;
  select * into v from public.product_variants where id = p_variant for update;
  if not found then raise exception 'Item not found'; end if;
  v_hand := public._counter_in_hand(p_variant);
  if p_qty > 0 and p_qty > v.stock_qty - v_hand then
    raise exception 'Only % left in the stores', greatest(v.stock_qty - v_hand, 0);
  end if;
  if p_qty < 0 and -p_qty > v_hand then
    raise exception 'You only have % in hand to return', greatest(v_hand, 0);
  end if;
  insert into public.counter_stock_issues (variant_id, qty, note, created_by, for_property_id)
  values (p_variant, p_qty, nullif(trim(p_note), ''), auth.uid(), v_for);
  return v_hand + p_qty;
end $$;

revoke execute on function public.take_from_stores(uuid, int, text, uuid) from public, anon;
grant execute on function public.take_from_stores(uuid, int, text, uuid) to authenticated;
