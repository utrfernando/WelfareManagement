-- 0045 Staff-sale stock: Head Office's hand, the properties and the stores counted separately
--
-- "In hand" used to be everything that had left the stores and was not handed over yet, including
-- the batches sent to properties (0027). Now:
--   in hand        what Head Office itself holds
--   at properties  what was sent to properties and not handed to their staff yet
--   in the stores  the rest of the stock
-- A property's order is handed over from that property's batch first, then from Head Office's hand.
--
-- Safe to run more than once.

-- Until now people read the old figure as their own hand. Keep each figure as it is, so the batches
-- at the properties come off the stores figure instead. Runs only the first time.
do $$
begin
  if to_regprocedure('public._office_in_hand(uuid)') is null then
    insert into public.counter_stock_issues (variant_id, qty, note, for_property_id)
    select x.id, x.n, 'Count correction: stock at properties is now counted separately from Head Office''s hand', public._head_office()
      from (select v.id, least((select coalesce(sum(greatest(public._property_in_hand(v.id, p.id), 0)), 0) from public.properties p where p.id <> public._head_office()),
                               v.stock_qty - public._counter_in_hand(v.id))::int n
              from public.product_variants v) x
     where x.n > 0;
  end if;
end $$;

-- sent to properties and still there
create or replace function public._at_properties(p_variant uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum(greatest(public._property_in_hand(p_variant, p.id), 0)), 0)::int from public.properties p where p.id <> public._head_office();
$$;

-- held by Head Office itself; _counter_in_hand() stays the total that is out of the stores
create or replace function public._office_in_hand(p_variant uuid) returns int
language sql stable security definer set search_path = public as $$
  select public._counter_in_hand(p_variant) - public._at_properties(p_variant);
$$;
revoke execute on function public._at_properties(uuid), public._office_in_hand(uuid) from public, anon, authenticated;

drop function if exists public.counter_stock();
create function public.counter_stock() returns table (variant_id uuid, taken int, handed int, in_hand int, in_stores int, at_properties int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.has_permission('orders','view') or public.has_permission('inventory','view')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  return query
    select v.id,
           coalesce((select sum(s.qty) from public.counter_stock_issues s where s.variant_id = v.id), 0)::int,
           public._counter_handed(v.id),
           public._office_in_hand(v.id),
           (v.stock_qty - greatest(public._counter_in_hand(v.id), 0))::int,
           public._at_properties(v.id)
      from public.product_variants v
     where exists (select 1 from public.counter_stock_issues s where s.variant_id = v.id)
        or exists (select 1 from public.order_items i join public.orders o on o.id = i.order_id where i.variant_id = v.id and o.channel = 'counter');
end $$;
revoke execute on function public.counter_stock() from public, anon;
grant execute on function public.counter_stock() to authenticated;

-- take items from the stores (positive) or give them back (negative); whoever gives back must have them.
-- Returns what Head Office, or the chosen property, then has.
create or replace function public.take_from_stores(p_variant uuid, p_qty int, p_note text, p_for_property uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v public.product_variants%rowtype; v_has int; v_left int; v_ho uuid := public._head_office(); v_for uuid := coalesce(p_for_property, public._head_office());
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
  v_has := case when v_for = v_ho then public._office_in_hand(p_variant) else public._property_in_hand(p_variant, v_for) end;
  v_left := v.stock_qty - public._counter_in_hand(p_variant);
  if p_qty > 0 and p_qty > v_left then
    raise exception 'Only % left in the stores', greatest(v_left, 0);
  end if;
  if p_qty < 0 and -p_qty > v_has then
    if v_for = v_ho then raise exception 'You only have % in hand to return', greatest(v_has, 0); end if;
    raise exception 'This property only has % to return', greatest(v_has, 0);
  end if;
  insert into public.counter_stock_issues (variant_id, qty, note, created_by, for_property_id)
  values (p_variant, p_qty, nullif(trim(p_note), ''), auth.uid(), v_for);
  return v_has + p_qty;
end $$;

create or replace function public.take_from_stores(p_variant uuid, p_qty int, p_note text default null) returns int
language sql security definer set search_path = public as $$
  select public.take_from_stores(p_variant, p_qty, p_note, null::uuid);
$$;
revoke execute on function public.take_from_stores(uuid, int, text), public.take_from_stores(uuid, int, text, uuid) from public, anon;
grant execute on function public.take_from_stores(uuid, int, text), public.take_from_stores(uuid, int, text, uuid) to authenticated;

-- a sale can only be handed over from what is there: a property uses what it received; Head Office
-- uses the buyer's property's batch first, then its own hand
create or replace function public._counter_handover_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare i record; v_hand int; v_uid uuid := auth.uid(); v_ho uuid := public._head_office();
        v_property boolean := v_uid is not null and new.buyer_property_id is not null
                              and not public._in_scope(v_uid, public._head_office());
begin
  for i in select variant_id, sum(qty)::int qty, max(product_name) product_name from public.order_items where order_id = new.id group by variant_id loop
    -- this order is not delivered yet, so it is not counted
    v_hand := case when new.buyer_property_id is distinct from v_ho then greatest(coalesce(public._property_in_hand(i.variant_id, new.buyer_property_id), 0), 0) else 0 end;
    if v_property then
      if v_hand < i.qty then
        raise exception 'Only % % received from Head Office and not yet handed over. Ask Head Office to send more.', v_hand, i.product_name;
      end if;
      continue;
    end if;
    v_hand := v_hand + greatest(public._office_in_hand(i.variant_id), 0);
    if v_hand < i.qty then
      raise exception 'Only % % in hand. Take more from the stores first.', v_hand, i.product_name;
    end if;
  end loop;
  return new;
end $$;
