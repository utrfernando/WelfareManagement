-- 0032 A property's sales person sells umbrellas to their own staff
--
-- Staff (umbrella) sales stay a Head Office welfare project (0024): every sale, its money, cost
-- and profit belong to Head Office. Until now only Head Office could record them. A sales person
-- at a property (for example Jungle Beach) may now:
--   * record a staff sale for an employee of THEIR property (the buyer's property is always theirs),
--   * take the cash (Head Office's office receipt numbering), and
--   * hand the umbrella over, from the umbrellas Head Office sent to their property.
-- They cannot sell to another property's staff, change another property's sales, or take stock
-- from the Head Office store. Head Office keeps doing everything it did before.
--
-- Safe to run more than once.

-- a staff sale started by create_staff_sale() carries its buyer's property from the first insert,
-- so the checks below can see whose sale it is
create or replace function public._staff_sale_head_office() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ho uuid := public._head_office(); v_buyer uuid;
begin
  if tg_table_name = 'orders' then
    -- only staff (counter) sales; online shop orders keep their own property
    if new.channel is distinct from 'counter' then return new; end if;
    if tg_op = 'INSERT' and new.buyer_property_id is null then
      new.buyer_property_id := nullif(current_setting('arena.staff_sale_buyer', true), '')::uuid;
    end if;
    v_buyer := new.buyer_property_id;
  end if;
  if tg_op = 'INSERT' and v_uid is not null and exists (select 1 from public.users where id = v_uid)
     and not public._in_scope(v_uid, v_ho)
     and not (v_buyer is not null and public._in_scope(v_uid, v_buyer)) then
    raise exception 'Staff sales are a Head Office welfare project. You can only record sales to your own property''s staff.'
      using errcode = '42501';
  end if;
  new.property_id := v_ho;
  return new;
end $$;

-- the property guard (0018) lets a property's people work on staff sales bought by their own staff
create or replace function public._may_write_property(p_user uuid, p_property uuid, p_row jsonb) returns boolean
language sql stable security definer set search_path = public as $$
  select public._in_scope(p_user, p_property)
      or (p_row ? 'event_id' and p_row->>'event_id' is not null
          and public._has_event_permission(p_user, (p_row->>'event_id')::uuid, 'view'))
      or (p_row->>'channel' = 'counter' and p_row->>'buyer_property_id' is not null
          and public._in_scope(p_user, (p_row->>'buyer_property_id')::uuid));
$$;

-- record a staff sale; people outside Head Office always sell to their own property's staff
create or replace function public.create_staff_sale(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_buyer uuid := public._check_buyer_property(nullif(p->>'buyer_property_id', '')::uuid); v jsonb;
begin
  if v_uid is not null and not public._in_scope(v_uid, public._head_office()) then
    select property_id into v_buyer from public.users where id = v_uid;
  end if;
  perform set_config('arena.staff_sale_buyer', coalesce(v_buyer::text, ''), true);
  v := public.create_counter_sale(p);
  perform set_config('arena.staff_sale_buyer', '', true);
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set buyer_property_id = v_buyer where id = (v->>'order_id')::uuid;
  perform set_config('welfarehub.order_rpc', 'off', true);
  return v || jsonb_build_object('buyer_property_id', v_buyer);
end $$;

-- umbrellas a property has to hand over: sent to it by Head Office, less those already handed to its staff
create or replace function public._property_in_hand(p_variant uuid, p_property uuid) returns int
language sql stable security definer set search_path = public as $$
  select (coalesce((select sum(qty) from public.counter_stock_issues where variant_id = p_variant and for_property_id = p_property), 0)
        - coalesce((select sum(i.qty) from public.order_items i join public.orders o on o.id = i.order_id
                     where i.variant_id = p_variant and o.channel = 'counter' and o.status = 'delivered' and o.buyer_property_id = p_property), 0))::int;
$$;
revoke execute on function public._property_in_hand(uuid, uuid) from public, anon, authenticated;

-- a sale can only be handed over from what is in hand; a property hands over from what it received
create or replace function public._counter_handover_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare i record; v_hand int; v_uid uuid := auth.uid();
        v_property boolean := v_uid is not null and new.buyer_property_id is not null
                              and not public._in_scope(v_uid, public._head_office());
begin
  for i in select variant_id, sum(qty)::int qty, max(product_name) product_name from public.order_items where order_id = new.id group by variant_id loop
    if v_property then
      v_hand := public._property_in_hand(i.variant_id, new.buyer_property_id);   -- this order is not delivered yet
      if v_hand < i.qty then
        raise exception 'Only % % received from Head Office and not yet handed over. Ask Head Office to send more.', greatest(v_hand, 0), i.product_name;
      end if;
    end if;
    v_hand := public._counter_in_hand(i.variant_id);
    if v_hand < i.qty then
      raise exception 'Only % % in hand. Take more from the stores first.', greatest(v_hand, 0), i.product_name;
    end if;
  end loop;
  return new;
end $$;

-- stock in hand per property, for the property's own page
create or replace function public.property_counter_stock(p_property uuid) returns table (variant_id uuid, received int, handed int, in_hand int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.has_permission('orders','view') or public.has_permission('inventory','view')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  return query
    select v.id,
           coalesce((select sum(s.qty) from public.counter_stock_issues s where s.variant_id = v.id and s.for_property_id = p_property), 0)::int,
           coalesce((select sum(i.qty) from public.order_items i join public.orders o on o.id = i.order_id
                      where i.variant_id = v.id and o.channel = 'counter' and o.status = 'delivered' and o.buyer_property_id = p_property), 0)::int,
           public._property_in_hand(v.id, p_property)
      from public.product_variants v
     where exists (select 1 from public.counter_stock_issues s where s.variant_id = v.id and s.for_property_id = p_property)
        or exists (select 1 from public.order_items i join public.orders o on o.id = i.order_id
                    where i.variant_id = v.id and o.channel = 'counter' and o.buyer_property_id = p_property);
end $$;

revoke execute on function public.property_counter_stock(uuid) from public, anon;
grant execute on function public.property_counter_stock(uuid) to authenticated;
