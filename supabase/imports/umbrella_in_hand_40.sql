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
