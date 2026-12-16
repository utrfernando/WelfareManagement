-- =====================================================================
-- 0009: staff-entered ("counter") sales, departments, invoices and
-- office receipt numbering (e.g. HO-022), replacing the umbrella sales
-- spreadsheet. Online shop orders are unchanged.
--
--   create_counter_sale  staff records a sale for an employee; optionally
--                        takes cash now and/or hands the goods over now
--   record_cash_payment  counter orders get <prefix>-NNN receipt numbers
--   issue_invoice        assigns INV-YYYY-NNNNNN once; reprints reuse it
-- Counter orders are never auto-cancelled by expire_unpaid_orders().
-- =====================================================================

alter table public.customers add column if not exists department text;
alter table public.orders add column if not exists channel text not null default 'online' check (channel in ('online','counter'));
alter table public.orders add column if not exists department text;
alter table public.orders add column if not exists invoice_no text unique;
alter table public.orders add column if not exists invoice_issued_at timestamptz;
alter table public.orders add column if not exists legacy_ref text unique;   -- e.g. 'HO-SHEET-12' for imported rows
create index if not exists orders_channel_idx on public.orders (channel, created_at desc);

create sequence if not exists public.invoice_no_seq start 1;

insert into public.system_settings (key, value, is_public) values
  ('counter_receipt_prefix', '"HO"', false),
  ('counter_seller_name', '"Head Office (Uga Resorts)"', false)
on conflict (key) do nothing;

-- Next office receipt number: <prefix>-NNN, continuing from the highest one used
create or replace function public._next_counter_receipt() returns text
language plpgsql security definer set search_path = public as $$
declare v_prefix text := upper(coalesce((select value #>> '{}' from public.system_settings where key = 'counter_receipt_prefix'), 'HO'));
        v_next int;
begin
  perform pg_advisory_xact_lock(hashtext('counter_receipt:' || v_prefix));
  select coalesce(max(substring(receipt_no from length(v_prefix) + 2)::int), 0) + 1 into v_next
    from public.payments where receipt_no ~ ('^' || v_prefix || '-[0-9]+$');
  return v_prefix || '-' || lpad(v_next::text, 3, '0');
end $$;

-- ---------------------------------------------------------------------
-- Cash payment (same as before; counter orders use the office numbering)
-- ---------------------------------------------------------------------
create or replace function public.record_cash_payment(p_order uuid, p_amount numeric, p_collected_at timestamptz, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_o public.orders%rowtype; v_uid uuid := public._require('payments', 'create'); v_receipt text;
begin
  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if v_o.status = 'cancelled' then raise exception 'Order is cancelled'; end if;
  if v_o.payment_status in ('paid','pending_verification') then raise exception 'A payment is already recorded for this order'; end if;
  if round(p_amount, 2) <> v_o.total then raise exception 'Cash collected must equal the order total (Rs. %)', v_o.total; end if;
  v_receipt := case when v_o.channel = 'counter' then public._next_counter_receipt()
                    else 'RCT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.receipt_no_seq')::text, 6, '0') end;
  insert into public.payments (order_id, method, amount, status, collected_by, collected_at, verified_by, verified_at, remarks, receipt_no)
  values (p_order, 'cash', v_o.total, 'verified', v_uid, coalesce(p_collected_at, now()), v_uid, coalesce(p_collected_at, now()), p_remarks, v_receipt);
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set payment_status = 'paid', payment_method = 'cash' where id = p_order;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by) values (p_order, 'payment_verified', 'Cash collected · ' || v_receipt, v_uid);
  return v_receipt;
end $$;

-- ---------------------------------------------------------------------
-- Counter sale entered by staff
-- p = { customer: {full_name, email, phone?, department?}, items: [{variant_id, qty}],
--       notes?, paid?: bool, paid_at?: date, handed_over?: bool }
-- ---------------------------------------------------------------------
create or replace function public.create_counter_sale(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := public._require('orders', 'create');
  v_email   text := lower(trim(p->'customer'->>'email'));
  v_name    text := trim(p->'customer'->>'full_name');
  v_dept    text := nullif(trim(p->'customer'->>'department'), '');
  v_phone   text := nullif(trim(p->'customer'->>'phone'), '');
  v_cust    uuid;
  v_order   public.orders%rowtype;
  v_item    jsonb; v_var public.product_variants%rowtype; v_prod public.products%rowtype; v_qty int;
  v_gross   numeric := 0;
  v_receipt text;
  v_paid_at timestamptz := coalesce(nullif(p->>'paid_at', '')::date::timestamptz, now());
begin
  if coalesce(length(v_name), 0) < 2 then raise exception 'Name is required'; end if;
  if v_email is null or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'A valid email is required'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Add at least one item'; end if;
  if coalesce((p->>'handed_over')::boolean, false) and not coalesce((p->>'paid')::boolean, false) then
    raise exception 'Record the payment before handing the goods over';
  end if;

  -- reuse the guest customer record for the same name + email
  select id into v_cust from public.customers
   where lower(email) = v_email and lower(full_name) = lower(v_name) and auth_user_id is null order by created_at limit 1;
  if v_cust is null then
    insert into public.customers (full_name, email, phone, department, is_guest) values (v_name, v_email, v_phone, v_dept, true) returning id into v_cust;
  else
    update public.customers set department = coalesce(v_dept, department), phone = coalesce(v_phone, phone) where id = v_cust;
  end if;

  insert into public.orders (customer_id, channel, status, confirmed_at, payment_method, price_basis, gross_total, discount_total, total,
                             customer_name, customer_email, customer_phone, department, notes)
  values (v_cust, 'counter', 'confirmed', now(), 'cash', 'public', 0, 0, 0, v_name, v_email, v_phone, v_dept, left(p->>'notes', 1000))
  returning * into v_order;

  for v_item in select value from jsonb_array_elements(p->'items') order by value->>'variant_id' loop
    v_qty := (v_item->>'qty')::int;
    if v_qty is null or v_qty < 1 or v_qty > 100 then raise exception 'Invalid quantity'; end if;
    select * into v_var from public.product_variants where id = (v_item->>'variant_id')::uuid and is_active for update;
    if not found then raise exception 'Product not available'; end if;
    select * into v_prod from public.products where id = v_var.product_id;
    if v_prod.status = 'archived' then raise exception '% is archived', v_prod.name; end if;
    if v_var.stock_qty - v_var.reserved_qty < v_qty then
      raise exception 'Only % left of %', greatest(v_var.stock_qty - v_var.reserved_qty, 0), v_prod.name;
    end if;
    insert into public.order_items (order_id, variant_id, product_id, product_name, size, colour, qty, list_price, unit_price, line_gross, line_discount, line_total)
    values (v_order.id, v_var.id, v_prod.id, v_prod.name, v_var.size, v_var.colour, v_qty, v_prod.public_price, v_prod.public_price,
            v_prod.public_price * v_qty, 0, v_prod.public_price * v_qty);
    v_gross := v_gross + v_prod.public_price * v_qty;
    perform public._move_stock(v_var.id, 'reserve', 0, v_qty, null, v_order.id, 'Sale ' || v_order.order_no);
  end loop;

  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set gross_total = v_gross, total = v_gross where id = v_order.id returning * into v_order;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by) values (v_order.id, 'confirmed', 'Sale entered by staff', v_uid);

  if coalesce((p->>'paid')::boolean, false) then
    v_receipt := public.record_cash_payment(v_order.id, v_gross, v_paid_at, null);
  end if;
  if coalesce((p->>'handed_over')::boolean, false) then
    perform public.update_order_status(v_order.id, 'delivered', 'Handed over');
  end if;
  return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no, 'total', v_gross, 'receipt_no', v_receipt);
end $$;

-- Invoice number is assigned once; printing again reuses it
create or replace function public.issue_invoice(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_o public.orders%rowtype; v_uid uuid := public._require('orders', 'view');
begin
  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if v_o.invoice_no is not null then return v_o.invoice_no; end if;
  if v_o.status = 'cancelled' then raise exception 'Cancelled orders cannot be invoiced'; end if;
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set invoice_no = 'INV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.invoice_no_seq')::text, 6, '0'),
         invoice_issued_at = now() where id = p_order returning * into v_o;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by) values (p_order, 'invoice', 'Invoice ' || v_o.invoice_no || ' issued', v_uid);
  return v_o.invoice_no;
end $$;

-- Counter sales stay open until staff close them (employees pay later)
create or replace function public.expire_unpaid_orders() returns int
language plpgsql security definer set search_path = public as $$
declare v_hours int := coalesce((select (value)::int from public.system_settings where key = 'order_reservation_hours'), 72);
        r record; n int := 0;
begin
  for r in select id from public.orders
            where status = 'pending' and payment_status = 'unpaid' and channel = 'online'
              and created_at < now() - make_interval(hours => v_hours) loop
    perform public._cancel_order(r.id, format('Not paid within %s hours', v_hours), null);
    n := n + 1;
  end loop;
  return n;
end $$;

grant execute on function public.create_counter_sale(jsonb), public.issue_invoice(uuid) to authenticated;
revoke execute on function public._next_counter_receipt() from public, anon, authenticated;
