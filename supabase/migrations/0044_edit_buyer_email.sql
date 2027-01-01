-- 0044 Correct the buyer's email of a staff sale
--
-- Changes the address on the sale and, when asked, on the same buyer's other staff sales that carry
-- the same address. The buyer's own record follows once no sale is left with the old one.
-- Online orders are not touched: there the address belongs to the customer.
--
-- Safe to run more than once.
create or replace function public.set_sale_email(p_order uuid, p_email text, p_all boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('orders', 'edit'); o public.orders%rowtype; v_old text; v_email text := lower(trim(p_email)); v_ids uuid[];
begin
  select * into o from public.orders where id = p_order for update;
  if not found or not public._may_write_property(v_uid, o.property_id, to_jsonb(o)) then raise exception 'Order not found'; end if;
  if o.channel <> 'counter' then raise exception 'The email of an online order belongs to the customer and cannot be changed here'; end if;
  if v_email is null or length(v_email) > 254 or v_email !~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$' then raise exception 'A valid email is required'; end if;
  v_old := lower(trim(o.customer_email));
  if v_email = v_old then return 0; end if;

  select array_agg(x.id) into v_ids from public.orders x
   where x.id = o.id or (p_all and x.customer_id = o.customer_id and x.channel = 'counter' and lower(trim(x.customer_email)) = v_old
                         and public._may_write_property(v_uid, x.property_id, to_jsonb(x)));
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set customer_email = v_email where id = any(v_ids);
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by)
  select unnest(v_ids), 'email_corrected', v_old || ' → ' || v_email, v_uid;

  update public.customers c set email = v_email
   where c.id = o.customer_id and c.auth_user_id is null and lower(trim(c.email)) = v_old
     and not exists (select 1 from public.orders x where x.customer_id = c.id and lower(trim(x.customer_email)) = v_old);
  return cardinality(v_ids);
end $$;
revoke execute on function public.set_sale_email(uuid, text, boolean) from public, anon;
grant execute on function public.set_sale_email(uuid, text, boolean) to authenticated;
