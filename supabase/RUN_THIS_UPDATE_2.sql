-- WelfareHub update 2: run this whole file once in the Supabase SQL Editor.
-- Migration 0011 (stock in hand for staff sales) + records the 40 umbrellas already taken from the stores.

-- ===== 0011_counter_stock_in_hand.sql =====
-- =====================================================================
-- 0011: stock in hand for staff (counter) sales.
-- Stock lives in the stores. Whoever runs staff sales takes a batch from
-- the stores, and hands buyers their items from that batch:
--   in hand  = taken from the stores - handed over to buyers
--   in stores = stock - in hand
-- A staff sale cannot be handed over unless enough is in hand.
-- =====================================================================
create table public.counter_stock_issues (
  id          uuid primary key default gen_random_uuid(),
  variant_id  uuid not null references public.product_variants(id),
  qty         int not null check (qty <> 0),          -- positive = taken from stores, negative = returned
  note        text,
  created_by  uuid references public.users(id),
  created_at  timestamptz not null default now()
);
create index counter_stock_issues_variant_idx on public.counter_stock_issues (variant_id);
alter table public.counter_stock_issues enable row level security;
-- read only; rows are written through take_from_stores() and are never edited or deleted
create policy csi_read on public.counter_stock_issues for select to authenticated
  using (public.has_permission('orders','view') or public.has_permission('inventory','view'));
grant select on public.counter_stock_issues to authenticated;
create trigger counter_stock_issues_audit after insert on public.counter_stock_issues for each row execute function public._audit_row();

-- quantity of a variant handed over to buyers through staff sales
create or replace function public._counter_handed(p_variant uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum(i.qty), 0)::int from public.order_items i join public.orders o on o.id = i.order_id
   where i.variant_id = p_variant and o.channel = 'counter' and o.status = 'delivered';
$$;

create or replace function public._counter_in_hand(p_variant uuid) returns int
language sql stable security definer set search_path = public as $$
  select (coalesce((select sum(qty) from public.counter_stock_issues where variant_id = p_variant), 0) - public._counter_handed(p_variant))::int;
$$;
revoke execute on function public._counter_handed(uuid), public._counter_in_hand(uuid) from public, anon, authenticated;

-- per variant: taken, handed over, in hand, in stores
create or replace function public.counter_stock() returns table (variant_id uuid, taken int, handed int, in_hand int, in_stores int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.has_permission('orders','view') or public.has_permission('inventory','view')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  return query
    select v.id,
           coalesce((select sum(s.qty) from public.counter_stock_issues s where s.variant_id = v.id), 0)::int,
           public._counter_handed(v.id),
           public._counter_in_hand(v.id),
           (v.stock_qty - greatest(public._counter_in_hand(v.id), 0))::int
      from public.product_variants v
     where exists (select 1 from public.counter_stock_issues s where s.variant_id = v.id)
        or exists (select 1 from public.order_items i join public.orders o on o.id = i.order_id where i.variant_id = v.id and o.channel = 'counter');
end $$;

-- record taking items from the stores (positive) or giving them back (negative)
create or replace function public.take_from_stores(p_variant uuid, p_qty int, p_note text default null) returns int
language plpgsql security definer set search_path = public as $$
declare v public.product_variants%rowtype; v_hand int;
begin
  if not (public.has_permission('orders','create') or public.has_permission('inventory','edit')) then
    raise exception 'Permission denied' using errcode = '42501';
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
  insert into public.counter_stock_issues (variant_id, qty, note, created_by)
  values (p_variant, p_qty, nullif(trim(p_note), ''), auth.uid());
  return v_hand + p_qty;
end $$;

-- a staff sale can only be handed over from what is in hand
create or replace function public._counter_handover_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare i record; v_hand int;
begin
  for i in select variant_id, sum(qty)::int qty, max(product_name) product_name from public.order_items where order_id = new.id group by variant_id loop
    v_hand := public._counter_in_hand(i.variant_id);   -- this order is not delivered yet, so not counted
    if v_hand < i.qty then
      raise exception 'Only % % in hand. Take more from the stores first.', greatest(v_hand, 0), i.product_name;
    end if;
  end loop;
  return new;
end $$;
create trigger orders_counter_handover_guard before update of status on public.orders
  for each row when (new.channel = 'counter' and new.status = 'delivered' and old.status is distinct from 'delivered')
  execute function public._counter_handover_guard();

grant execute on function public.counter_stock(), public.take_from_stores(uuid, int, text) to authenticated;


-- ===== umbrella_in_hand_40.sql =====
-- =====================================================================
-- One-off, after migration 0011: records the 40 umbrellas taken from the
-- stores before the system was used (31 handed over → 9 in hand).
-- Does nothing if anything has already been recorded for the umbrella.
-- =====================================================================
do $fix$
declare v_var uuid; v_sa uuid;
begin
  select id into v_var from public.product_variants where sku = 'UGA-UMB';
  if v_var is null then raise exception 'The umbrella sheet has not been imported yet'; end if;
  if exists (select 1 from public.counter_stock_issues where variant_id = v_var) then
    raise notice 'Already recorded: nothing to do'; return;
  end if;
  select u.id into v_sa from public.users u join public.system_roles sr on sr.id = u.system_role_id
   where sr.key = 'super_admin' and u.status = 'active' limit 1;
  insert into public.counter_stock_issues (variant_id, qty, note, created_by)
  values (v_var, 40, 'Taken from the stores before the system (umbrella sheet)', v_sa);
  raise notice 'Recorded 40 taken from the stores: % now in hand', public._counter_in_hand(v_var);
end
$fix$;
