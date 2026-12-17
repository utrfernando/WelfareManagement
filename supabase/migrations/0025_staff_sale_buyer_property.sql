-- 0025 Which property bought each staff sale
--
-- Staff (umbrella) sales are a Head Office welfare project (0024): the sale, the money, the cost
-- and the profit always belong to Head Office. Employees of every property buy, though, so each
-- sale now also records the BUYER'S property. It is used only to count who bought what
-- ("Jungle Beach bought 8"). It never moves money to that property.
--
-- Safe to run more than once.

alter table public.orders add column if not exists buyer_property_id uuid references public.properties(id);
create index if not exists orders_buyer_property_idx on public.orders (buyer_property_id) where channel = 'counter';

-- staff sales already in the system came from the Head Office sheet: Head Office buyers
do $$
begin
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set buyer_property_id = public._head_office()
   where channel = 'counter' and buyer_property_id is null;
  perform set_config('welfarehub.order_rpc', 'off', true);
end $$;

create or replace function public._check_buyer_property(p_property uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if p_property is null then return public._head_office(); end if;
  if not exists (select 1 from public.properties where id = p_property and is_active) then
    raise exception 'Choose the buyer''s property';
  end if;
  return p_property;
end $$;

-- record a staff sale and who (which property) bought it; same input as create_counter_sale
-- plus buyer_property_id (empty = Head Office)
create or replace function public.create_staff_sale(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_buyer uuid := public._check_buyer_property(nullif(p->>'buyer_property_id', '')::uuid); v jsonb;
begin
  v := public.create_counter_sale(p);
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set buyer_property_id = v_buyer where id = (v->>'order_id')::uuid;
  perform set_config('welfarehub.order_rpc', 'off', true);
  return v || jsonb_build_object('buyer_property_id', v_buyer);
end $$;

-- correct the buyer's property of a staff sale (counting only; the money stays with Head Office)
create or replace function public.set_staff_sale_buyer(p_order uuid, p_property uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('orders', 'edit'); v_o public.orders%rowtype; v_buyer uuid := public._check_buyer_property(p_property);
begin
  select * into v_o from public.orders where id = p_order for update;
  if not found or v_o.channel <> 'counter' then raise exception 'Staff sale not found'; end if;
  if v_o.buyer_property_id is not distinct from v_buyer then return; end if;
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set buyer_property_id = v_buyer where id = p_order;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by)
  values (p_order, 'note', 'Buyer''s property set to ' || (select name from public.properties where id = v_buyer), v_uid);
end $$;

revoke execute on function public._check_buyer_property(uuid) from public, anon, authenticated;
revoke execute on function public.create_staff_sale(jsonb), public.set_staff_sale_buyer(uuid, uuid) from public, anon;
grant execute on function public.create_staff_sale(jsonb), public.set_staff_sale_buyer(uuid, uuid) to authenticated;
