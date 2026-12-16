-- =====================================================================
-- ONLY needed if you ran the earlier RUN_THIS_UPDATE.sql that loaded
-- 147 umbrellas. The real number received is 200: this adds the
-- missing 53 to stock. It checks first and does nothing if the
-- opening stock is already 200, so running it twice is harmless.
-- =====================================================================
do $fix$
declare v_var uuid; v_opening int;
begin
  select v.id into v_var from public.product_variants v where v.sku = 'UGA-UMB';
  if v_var is null then raise exception 'The umbrella sheet has not been imported yet: run RUN_THIS_UPDATE.sql instead'; end if;
  select coalesce(sum(qty_change), 0) into v_opening from public.inventory_movements
   where variant_id = v_var and movement_type = 'stock_in' and reason like 'Opening stock from the umbrella sales sheet%';
  if v_opening >= 200 then raise notice 'Opening stock is already %: nothing to do', v_opening; return; end if;
  perform public._move_stock(v_var, 'stock_in', 200 - v_opening, 0, 1271, null,
    'Opening stock from the umbrella sales sheet (correction: 200 received)');
  raise notice 'Added % umbrellas: opening stock is now 200', 200 - v_opening;
end
$fix$;
