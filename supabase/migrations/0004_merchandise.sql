-- =====================================================================
-- WelfareHub 0004 : merchandise marketplace, inventory, orders, payments
--
-- Stock policy (consistent everywhere):
--   placing an order   -> RESERVE   (available = stock - reserved falls)
--   cancelling          -> RELEASE   (reservation returned)
--   delivering          -> SALE      (stock and reservation both fall; COGS captured)
-- Reservations are taken inside a row lock, so overselling is impossible.
-- Unpaid pending orders older than `order_reservation_hours` are released
-- by expire_unpaid_orders().
-- =====================================================================

create table public.product_categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text not null unique,
  sort_order  int not null default 100,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.products (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique check (code ~ '^[A-Z0-9-]{2,30}$'),
  name                text not null,
  slug                text not null unique,
  category_id         uuid not null references public.product_categories(id),
  description         text,
  purchase_cost       numeric(14,2) not null default 0 check (purchase_cost >= 0),
  public_price        numeric(14,2) not null check (public_price > 0),
  member_price        numeric(14,2) check (member_price is null or member_price > 0),
  promo_price         numeric(14,2) check (promo_price is null or promo_price > 0),
  promo_start         date,
  promo_end           date,
  status              text not null default 'draft' check (status in ('draft','active','archived')),
  event_id            uuid references public.events(id) on delete set null,
  low_stock_threshold int not null default 5 check (low_stock_threshold >= 0),
  created_by          uuid references public.users(id) on delete set null default auth.uid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (promo_end is null or promo_start is null or promo_end >= promo_start)
);

create table public.product_images (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  url        text not null,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create table public.product_variants (
  id                  uuid primary key default gen_random_uuid(),
  product_id          uuid not null references public.products(id) on delete cascade,
  sku                 text not null unique,
  size                text,
  colour              text,
  stock_qty           int not null default 0 check (stock_qty >= 0),
  reserved_qty        int not null default 0 check (reserved_qty >= 0),
  avg_cost            numeric(14,2) not null default 0 check (avg_cost >= 0),
  low_stock_threshold int check (low_stock_threshold is null or low_stock_threshold >= 0),
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  check (reserved_qty <= stock_qty)
);
create unique index product_variants_combo_uq on public.product_variants (product_id, coalesce(lower(size), ''), coalesce(lower(colour), ''));

create sequence public.order_no_seq start 1;
create sequence public.receipt_no_seq start 1;
create sequence public.payment_no_seq start 1;

create table public.orders (
  id              uuid primary key default gen_random_uuid(),
  order_no        text not null unique default ('ORD-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.order_no_seq')::text, 6, '0')),
  customer_id     uuid not null references public.customers(id),
  tracking_token  uuid not null default gen_random_uuid(),
  status          text not null default 'pending' check (status in ('pending','confirmed','processing','ready_for_collection','delivered','cancelled')),
  payment_method  text not null check (payment_method in ('cash','bank_transfer')),
  payment_status  text not null default 'unpaid' check (payment_status in ('unpaid','pending_verification','paid','refunded','partially_refunded')),
  price_basis     text not null default 'public' check (price_basis in ('public','member')),
  gross_total     numeric(14,2) not null check (gross_total >= 0),
  discount_total  numeric(14,2) not null default 0 check (discount_total >= 0),
  total           numeric(14,2) not null check (total >= 0),
  customer_name   text not null,
  customer_email  text not null,
  customer_phone  text,
  notes           text,
  cancel_reason   text,
  confirmed_at    timestamptz,
  delivered_at    timestamptz,
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (total = gross_total - discount_total)
);
create index orders_customer_idx on public.orders (customer_id, created_at desc);
create index orders_status_idx on public.orders (status, created_at desc);

create table public.order_items (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references public.orders(id) on delete restrict,
  variant_id    uuid not null references public.product_variants(id),
  product_id    uuid not null references public.products(id),
  product_name  text not null,
  size          text,
  colour        text,
  qty           int not null check (qty between 1 and 100),
  list_price    numeric(14,2) not null,   -- public price at time of order
  unit_price    numeric(14,2) not null,   -- price charged
  line_gross    numeric(14,2) not null,
  line_discount numeric(14,2) not null default 0,
  line_total    numeric(14,2) not null,
  unit_cost     numeric(14,2),            -- captured at delivery (COGS)
  check (line_total = line_gross - line_discount)
);

create table public.order_status_history (
  id         bigserial primary key,
  order_id   uuid not null references public.orders(id) on delete restrict,
  status     text not null,
  note       text,
  changed_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.payments (
  id                 uuid primary key default gen_random_uuid(),
  payment_no         text not null unique default ('PAY-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.payment_no_seq')::text, 6, '0')),
  order_id           uuid not null references public.orders(id) on delete restrict,
  method             text not null check (method in ('cash','bank_transfer')),
  amount             numeric(14,2) not null check (amount > 0),
  status             text not null default 'pending' check (status in ('pending','verified','rejected')),
  transfer_reference text,
  slip_path          text,
  collected_by       uuid references public.users(id),
  collected_at       timestamptz,
  verified_by        uuid references public.users(id),
  verified_at        timestamptz,
  remarks            text,
  receipt_no         text unique,
  created_at         timestamptz not null default now(),
  check (method <> 'cash' or collected_by is not null),
  check (status <> 'verified' or (receipt_no is not null and verified_by is not null))
);
-- one live payment per order -> no duplicate payment records
create unique index payments_one_live_uq on public.payments (order_id) where status in ('pending','verified');
create unique index payments_reference_uq on public.payments (lower(transfer_reference)) where transfer_reference is not null and status <> 'rejected';

create table public.order_refunds (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders(id) on delete restrict,
  payment_id  uuid not null references public.payments(id),
  amount      numeric(14,2) not null check (amount > 0),
  method      text not null check (method in ('cash','bank_transfer')),
  reason      text not null,
  refunded_by uuid not null references public.users(id),
  refunded_at timestamptz not null default now()
);

create table public.inventory_movements (
  id              bigserial primary key,
  variant_id      uuid not null references public.product_variants(id) on delete restrict,
  movement_type   text not null check (movement_type in ('stock_in','adjustment','reserve','release','sale','return')),
  qty_change      int not null default 0,   -- change to on-hand stock
  reserved_change int not null default 0,   -- change to reserved stock
  unit_cost       numeric(14,2),
  stock_after     int not null,
  reserved_after  int not null,
  order_id        uuid references public.orders(id) on delete restrict,
  reason          text,
  user_id         uuid references public.users(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index inventory_movements_variant_idx on public.inventory_movements (variant_id, created_at desc);
create trigger inventory_movements_immutable before update or delete on public.inventory_movements
  for each row execute function public._immutable_row();
create trigger order_status_history_immutable before update or delete on public.order_status_history
  for each row execute function public._immutable_row();

-- ---------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------
create or replace function public._protect_variant_stock() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('welfarehub.stock_rpc', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' and (new.stock_qty <> 0 or new.reserved_qty <> 0) then
    raise exception 'New variants start at zero stock. Use Add stock.';
  end if;
  if tg_op = 'UPDATE' and (new.stock_qty, new.reserved_qty, new.avg_cost) is distinct from (old.stock_qty, old.reserved_qty, old.avg_cost) then
    raise exception 'Stock can only change through stock movements';
  end if;
  return new;
end $$;
create trigger variants_protect before insert or update on public.product_variants
  for each row execute function public._protect_variant_stock();

create or replace function public._protect_money_rows() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception '% cannot be deleted', tg_table_name; end if;
  if coalesce(current_setting('welfarehub.order_rpc', true), '') <> 'on' then
    raise exception '% can only change through the order workflow', tg_table_name;
  end if;
  return new;
end $$;
create trigger orders_protect   before update or delete on public.orders   for each row execute function public._protect_money_rows();
create trigger items_protect    before update or delete on public.order_items for each row execute function public._protect_money_rows();
create trigger payments_protect before update or delete on public.payments for each row execute function public._protect_money_rows();
create trigger refunds_protect  before update or delete on public.order_refunds for each row execute function public._protect_money_rows();

create trigger products_touch before update on public.products for each row execute function public._touch_updated_at();
create trigger orders_touch before update on public.orders for each row execute function public._touch_updated_at();
create trigger products_audit after insert or update or delete on public.products for each row execute function public._audit_row();
create trigger payments_audit after insert or update on public.payments for each row execute function public._audit_row();
create trigger refunds_audit after insert on public.order_refunds for each row execute function public._audit_row();

-- ---------------------------------------------------------------------
-- Stock helpers
-- ---------------------------------------------------------------------
create or replace function public._move_stock(p_variant uuid, p_type text, p_qty int, p_reserved int,
                                              p_unit_cost numeric, p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.product_variants%rowtype; v_threshold int; v_name text; v_avail int;
begin
  select * into v from public.product_variants where id = p_variant for update;
  if not found then raise exception 'Variant not found'; end if;
  if v.stock_qty + p_qty < 0 then raise exception 'Not enough stock for %', v.sku; end if;
  if v.reserved_qty + p_reserved < 0 then raise exception 'Reservation underflow for %', v.sku; end if;
  if (v.reserved_qty + p_reserved) > (v.stock_qty + p_qty) then raise exception 'Only % available for %', v.stock_qty - v.reserved_qty, v.sku; end if;
  perform set_config('welfarehub.stock_rpc', 'on', true);
  update public.product_variants set
    stock_qty = stock_qty + p_qty,
    reserved_qty = reserved_qty + p_reserved,
    avg_cost = case when p_type = 'stock_in' and p_qty > 0 and p_unit_cost is not null
                    then round(((v.stock_qty * v.avg_cost) + (p_qty * p_unit_cost)) / (v.stock_qty + p_qty), 2)
                    else avg_cost end
  where id = p_variant
  returning * into v;
  perform set_config('welfarehub.stock_rpc', 'off', true);
  insert into public.inventory_movements (variant_id, movement_type, qty_change, reserved_change, unit_cost, stock_after, reserved_after, order_id, reason, user_id)
  values (p_variant, p_type, p_qty, p_reserved, coalesce(p_unit_cost, v.avg_cost), v.stock_qty, v.reserved_qty, p_order, p_reason,
          (select id from public.users where id = auth.uid()));

  -- low stock alert (once per variant per day)
  select coalesce(v.low_stock_threshold, p.low_stock_threshold), p.name into v_threshold, v_name
    from public.products p where p.id = v.product_id;
  v_avail := v.stock_qty - v.reserved_qty;
  if v_avail <= v_threshold and (p_qty < 0 or p_reserved > 0) then
    perform public._notify_permission('inventory', 'view', 'stock', 'Low stock: ' || v_name,
      format('%s has %s available (threshold %s)', v.sku, v_avail, v_threshold), '/admin/inventory',
      'lowstock:' || v.id || ':' || current_date);
  end if;
end $$;

create or replace function public.adjust_stock(p_variant uuid, p_type text, p_qty int, p_unit_cost numeric, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_type = 'stock_in' then
    perform public._require('inventory', 'create');
    if p_qty <= 0 then raise exception 'Quantity must be positive'; end if;
    if p_unit_cost is null or p_unit_cost < 0 then raise exception 'Unit purchase cost is required'; end if;
  elsif p_type = 'adjustment' then
    perform public._require('inventory', 'edit');
    if p_qty = 0 then raise exception 'Quantity cannot be zero'; end if;
    if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required for adjustments'; end if;
  else
    raise exception 'Use stock_in or adjustment';
  end if;
  perform public._move_stock(p_variant, p_type, p_qty, 0, p_unit_cost, null, p_reason);
  if p_type = 'stock_in' then
    update public.products p set purchase_cost = p_unit_cost
     where p.id = (select product_id from public.product_variants where id = p_variant);
  end if;
end $$;

-- Customer price: member price only for VERIFIED members with active membership; promo if cheaper
create or replace function public._unit_price(p_product public.products, p_is_member boolean) returns numeric
language sql stable as $$
  select least(
    case when p_is_member and p_product.member_price is not null then p_product.member_price else p_product.public_price end,
    case when p_product.promo_price is not null
          and (p_product.promo_start is null or p_product.promo_start <= current_date)
          and (p_product.promo_end is null or p_product.promo_end >= current_date)
         then p_product.promo_price else p_product.public_price end);
$$;

create or replace function public._customer_is_member(p_customer uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.customers c join public.welfare_members m on m.id = c.welfare_member_id
                  where c.id = p_customer and c.member_verified_at is not null and m.status = 'active'
                    and (m.membership_end is null or m.membership_end >= current_date));
$$;

-- ---------------------------------------------------------------------
-- Ordering (callable by guests and registered customers)
-- ---------------------------------------------------------------------
create or replace function public.place_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_customer  public.customers%rowtype;
  v_email     text := lower(trim(p->'customer'->>'email'));
  v_name      text := trim(p->'customer'->>'full_name');
  v_method    text := p->>'payment_method';
  v_is_member boolean;
  v_order     public.orders%rowtype;
  v_item      jsonb;
  v_var       public.product_variants%rowtype;
  v_prod      public.products%rowtype;
  v_qty       int;
  v_unit      numeric;
  v_gross     numeric := 0;
  v_disc      numeric := 0;
begin
  if v_method not in ('cash','bank_transfer') then raise exception 'Choose Cash or Bank Transfer'; end if;
  if v_email is null or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'A valid email is required'; end if;
  if coalesce(length(v_name), 0) < 2 then raise exception 'Your name is required'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 or jsonb_array_length(p->'items') > 30 then
    raise exception 'Your cart is empty or too large';
  end if;
  -- rate limit: 5 orders per email per hour
  if (select count(*) from public.orders where customer_email = v_email and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many orders. Please try again later.';
  end if;

  if auth.uid() is not null then
    select * into v_customer from public.customers where auth_user_id = auth.uid();
  end if;
  if v_customer.id is null then
    insert into public.customers (full_name, email, phone, address, is_guest)
    values (v_name, v_email, nullif(trim(p->'customer'->>'phone'), ''), nullif(trim(p->'customer'->>'address'), ''), true)
    returning * into v_customer;
  else
    update public.customers set phone = coalesce(nullif(trim(p->'customer'->>'phone'), ''), phone),
           address = coalesce(nullif(trim(p->'customer'->>'address'), ''), address)
     where id = v_customer.id;
  end if;
  v_is_member := public._customer_is_member(v_customer.id);

  insert into public.orders (customer_id, payment_method, price_basis, gross_total, discount_total, total,
                             customer_name, customer_email, customer_phone, notes)
  values (v_customer.id, v_method, case when v_is_member then 'member' else 'public' end, 0, 0, 0,
          v_name, v_email, nullif(trim(p->'customer'->>'phone'), ''), left(p->>'notes', 1000))
  returning * into v_order;

  -- lock variants in a stable order to avoid deadlocks
  for v_item in select value from jsonb_array_elements(p->'items') order by value->>'variant_id' loop
    v_qty := (v_item->>'qty')::int;
    if v_qty is null or v_qty < 1 or v_qty > 100 then raise exception 'Invalid quantity'; end if;
    select * into v_var from public.product_variants where id = (v_item->>'variant_id')::uuid and is_active for update;
    if not found then raise exception 'A product in your cart is no longer available'; end if;
    select * into v_prod from public.products where id = v_var.product_id;
    if v_prod.status <> 'active' then raise exception '% is no longer available', v_prod.name; end if;
    if v_var.stock_qty - v_var.reserved_qty < v_qty then
      raise exception 'Only % left of % %', greatest(v_var.stock_qty - v_var.reserved_qty, 0), v_prod.name,
        coalesce('(' || nullif(concat_ws(' / ', v_var.size, v_var.colour), '') || ')', '');
    end if;
    v_unit := public._unit_price(v_prod, v_is_member);
    insert into public.order_items (order_id, variant_id, product_id, product_name, size, colour, qty, list_price, unit_price,
                                    line_gross, line_discount, line_total)
    values (v_order.id, v_var.id, v_prod.id, v_prod.name, v_var.size, v_var.colour, v_qty, v_prod.public_price, v_unit,
            v_prod.public_price * v_qty, (v_prod.public_price - v_unit) * v_qty, v_unit * v_qty);
    v_gross := v_gross + v_prod.public_price * v_qty;
    v_disc  := v_disc + (v_prod.public_price - v_unit) * v_qty;
    perform public._move_stock(v_var.id, 'reserve', 0, v_qty, null, v_order.id, 'Order ' || v_order.order_no);
  end loop;

  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set gross_total = v_gross, discount_total = v_disc, total = v_gross - v_disc where id = v_order.id
  returning * into v_order;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note) values (v_order.id, 'pending', 'Order placed');

  perform public._notify_permission('orders', 'view', 'order', 'New order ' || v_order.order_no,
    format('%s · Rs. %s · %s', v_name, to_char(v_order.total, 'FM999,999,990.00'), replace(v_method, '_', ' ')),
    '/admin/orders/' || v_order.id);
  return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no, 'tracking_token', v_order.tracking_token,
                            'total', v_order.total, 'price_basis', v_order.price_basis);
end $$;

-- Guests track by order number + email (or token); registered customers see their own
create or replace function public.track_order(p_order_no text, p_email text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_o public.orders%rowtype;
begin
  select * into v_o from public.orders where order_no = upper(trim(p_order_no)) and customer_email = lower(trim(p_email));
  if not found then return null; end if;
  return to_jsonb(v_o) - 'customer_id' || jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_object('product_name', product_name, 'size', size, 'colour', colour, 'qty', qty,
                                                  'unit_price', unit_price, 'line_total', line_total)) from public.order_items where order_id = v_o.id),
    'history', (select jsonb_agg(jsonb_build_object('status', status, 'note', note, 'at', created_at) order by created_at)
                  from public.order_status_history where order_id = v_o.id),
    'payments', (select jsonb_agg(jsonb_build_object('payment_no', payment_no, 'method', method, 'amount', amount, 'status', status,
                                                     'receipt_no', receipt_no, 'remarks', case when status = 'rejected' then remarks end,
                                                     'verified_at', verified_at) order by created_at)
                  from public.payments where order_id = v_o.id));
end $$;

create or replace function public.submit_bank_transfer(p_order_no text, p_email text, p_reference text, p_slip_path text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders%rowtype;
begin
  select * into v_o from public.orders where order_no = upper(trim(p_order_no)) and customer_email = lower(trim(p_email)) for update;
  if not found then raise exception 'Order not found'; end if;
  if v_o.payment_method <> 'bank_transfer' then raise exception 'This order is not set to bank transfer'; end if;
  if v_o.status = 'cancelled' then raise exception 'This order was cancelled'; end if;
  if v_o.payment_status in ('paid','pending_verification') then raise exception 'A payment is already recorded for this order'; end if;
  if coalesce(trim(p_reference), '') = '' then raise exception 'Transfer reference is required'; end if;
  if p_slip_path is null or p_slip_path !~ ('^' || v_o.order_no || '/') then raise exception 'Upload the payment slip first'; end if;
  insert into public.payments (order_id, method, amount, status, transfer_reference, slip_path)
  values (v_o.id, 'bank_transfer', v_o.total, 'pending', trim(p_reference), p_slip_path);
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set payment_status = 'pending_verification' where id = v_o.id;
  perform set_config('welfarehub.order_rpc', 'off', true);
  -- NOTE: a slip never confirms payment by itself; staff must verify against the bank statement
  perform public._notify_permission('payments', 'approve', 'payment', 'Bank transfer to verify',
    format('%s · Rs. %s · ref %s', v_o.order_no, to_char(v_o.total, 'FM999,999,990.00'), trim(p_reference)), '/admin/payments');
end $$;

create or replace function public.verify_payment(p_payment uuid, p_decision text, p_remarks text) returns void
language plpgsql security definer set search_path = public as $$
declare v_p public.payments%rowtype; v_uid uuid := public._require('payments', 'approve');
begin
  if p_decision not in ('verified','rejected') then raise exception 'Invalid decision'; end if;
  if p_decision = 'rejected' and coalesce(trim(p_remarks), '') = '' then raise exception 'Remarks are required when rejecting'; end if;
  select * into v_p from public.payments where id = p_payment for update;
  if not found or v_p.status <> 'pending' then raise exception 'Payment is not pending'; end if;
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.payments set status = p_decision, verified_by = v_uid, verified_at = now(), remarks = p_remarks,
         receipt_no = case when p_decision = 'verified'
                           then 'RCT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.receipt_no_seq')::text, 6, '0') end
   where id = p_payment;
  update public.orders set payment_status = case when p_decision = 'verified' then 'paid' else 'unpaid' end where id = v_p.order_id;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by)
  values (v_p.order_id, 'payment_' || p_decision, coalesce(p_remarks, 'Bank transfer ' || p_decision), v_uid);
end $$;

create or replace function public.record_cash_payment(p_order uuid, p_amount numeric, p_collected_at timestamptz, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_o public.orders%rowtype; v_uid uuid := public._require('payments', 'create'); v_receipt text;
begin
  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if v_o.status = 'cancelled' then raise exception 'Order is cancelled'; end if;
  if v_o.payment_status in ('paid','pending_verification') then raise exception 'A payment is already recorded for this order'; end if;
  if round(p_amount, 2) <> v_o.total then raise exception 'Cash collected must equal the order total (Rs. %)', v_o.total; end if;
  v_receipt := 'RCT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.receipt_no_seq')::text, 6, '0');
  insert into public.payments (order_id, method, amount, status, collected_by, collected_at, verified_by, verified_at, remarks, receipt_no)
  values (p_order, 'cash', v_o.total, 'verified', v_uid, coalesce(p_collected_at, now()), v_uid, now(), p_remarks, v_receipt);
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set payment_status = 'paid', payment_method = 'cash' where id = p_order;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by) values (p_order, 'payment_verified', 'Cash collected · ' || v_receipt, v_uid);
  return v_receipt;
end $$;

create or replace function public._cancel_order(p_order uuid, p_reason text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders%rowtype; i record;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.status in ('delivered','cancelled') then raise exception 'This order can no longer be cancelled'; end if;
  for i in select variant_id, qty from public.order_items where order_id = p_order order by variant_id loop
    perform public._move_stock(i.variant_id, 'release', 0, -i.qty, null, p_order, 'Cancelled ' || v_o.order_no);
  end loop;
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason where id = p_order;
  -- a pending (unverified) bank transfer is closed when the order is cancelled
  update public.payments set status = 'rejected', remarks = 'Order cancelled', verified_at = now(), verified_by = p_by
   where order_id = p_order and status = 'pending' and p_by is not null;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by) values (p_order, 'cancelled', p_reason, p_by);
end $$;

create or replace function public.cancel_my_order(p_order_no text, p_email text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders%rowtype; v_allowed jsonb := coalesce((select value from public.system_settings where key = 'customer_cancel_statuses'), '["pending"]');
begin
  select * into v_o from public.orders where order_no = upper(trim(p_order_no)) and customer_email = lower(trim(p_email));
  if not found then raise exception 'Order not found'; end if;
  if not (v_allowed ? v_o.status) then raise exception 'This order can no longer be cancelled online. Please contact us.'; end if;
  if v_o.payment_status in ('paid','pending_verification') then raise exception 'Paid orders must be cancelled by our staff so the refund is recorded.'; end if;
  perform public._cancel_order(v_o.id, coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer'), null);
end $$;

create or replace function public.update_order_status(p_order uuid, p_status text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders%rowtype; v_uid uuid := public._require('orders', 'edit'); i record; v_cost numeric;
begin
  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if p_status = 'cancelled' then
    if coalesce(trim(p_note), '') = '' then raise exception 'A reason is required'; end if;
    perform public._cancel_order(p_order, p_note, v_uid);
    return;
  end if;
  if not ((v_o.status = 'pending' and p_status = 'confirmed')
       or (v_o.status = 'confirmed' and p_status = 'processing')
       or (v_o.status in ('confirmed','processing') and p_status = 'ready_for_collection')
       or (v_o.status in ('confirmed','processing','ready_for_collection') and p_status = 'delivered')) then
    raise exception 'Cannot move an order from % to %', v_o.status, p_status;
  end if;
  if p_status = 'delivered' then
    if v_o.payment_status <> 'paid' then raise exception 'Record or verify payment before delivering'; end if;
    for i in select id, variant_id, qty from public.order_items where order_id = p_order order by variant_id loop
      select avg_cost into v_cost from public.product_variants where id = i.variant_id;
      perform public._move_stock(i.variant_id, 'sale', -i.qty, -i.qty, v_cost, p_order, 'Delivered ' || v_o.order_no);
      perform set_config('welfarehub.order_rpc', 'on', true);
      update public.order_items set unit_cost = v_cost where id = i.id;
    end loop;
  end if;
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set status = p_status,
         confirmed_at = case when p_status = 'confirmed' then now() else confirmed_at end,
         delivered_at = case when p_status = 'delivered' then now() else delivered_at end
   where id = p_order;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by) values (p_order, p_status, p_note, v_uid);
end $$;

create or replace function public.refund_order(p_order uuid, p_amount numeric, p_method text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders%rowtype; v_p public.payments%rowtype; v_uid uuid := public._require('payments', 'approve'); v_done numeric;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  select * into v_p from public.payments where order_id = p_order and status = 'verified';
  if not found then raise exception 'No verified payment to refund'; end if;
  select coalesce(sum(amount), 0) into v_done from public.order_refunds where order_id = p_order;
  if round(p_amount, 2) <= 0 or v_done + round(p_amount, 2) > v_p.amount then
    raise exception 'Refund exceeds the amount paid (Rs. % already refunded)', v_done;
  end if;
  insert into public.order_refunds (order_id, payment_id, amount, method, reason, refunded_by)
  values (p_order, v_p.id, round(p_amount, 2), p_method, trim(p_reason), v_uid);
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.orders set payment_status = case when v_done + round(p_amount, 2) = v_p.amount then 'refunded' else 'partially_refunded' end
   where id = p_order;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_status_history (order_id, status, note, changed_by)
  values (p_order, 'refund', format('Rs. %s refunded: %s', round(p_amount, 2), p_reason), v_uid);
end $$;

-- Release stock held by unpaid orders past the reservation window
create or replace function public.expire_unpaid_orders() returns int
language plpgsql security definer set search_path = public as $$
declare v_hours int := coalesce((select (value)::int from public.system_settings where key = 'order_reservation_hours'), 72);
        r record; n int := 0;
begin
  for r in select id from public.orders
            where status = 'pending' and payment_status = 'unpaid' and created_at < now() - make_interval(hours => v_hours) loop
    perform public._cancel_order(r.id, format('Not paid within %s hours', v_hours), null);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.verify_customer_member(p_customer uuid, p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('members', 'approve');
begin
  if p_member is not null and not exists (select 1 from public.welfare_members where id = p_member and status = 'active') then
    raise exception 'Member is not active';
  end if;
  update public.customers set welfare_member_id = p_member,
         member_verified_at = case when p_member is null then null else now() end,
         member_verified_by = case when p_member is null then null else v_uid end
   where id = p_customer;
  if not found then raise exception 'Customer not found'; end if;
  perform public._log('customer.member_verification', 'customers', p_customer::text,
    case when p_member is null then 'Member link removed' else 'Verified as welfare member' end);
end $$;

create or replace function public.update_my_customer_profile(p_full_name text, p_phone text, p_address text, p_member_claim text) returns void
language sql security definer set search_path = public as $$
  update public.customers set full_name = coalesce(nullif(trim(p_full_name), ''), full_name), phone = nullif(trim(p_phone), ''),
         address = nullif(trim(p_address), ''), member_claim = nullif(trim(p_member_claim), '')
   where auth_user_id = auth.uid();
$$;

-- ---------------------------------------------------------------------
-- Public storefront views (no cost prices)
-- ---------------------------------------------------------------------
create view public.store_products as
  select p.id, p.code, p.name, p.slug, p.description, c.name as category, c.slug as category_slug,
         p.public_price, p.member_price,
         case when p.promo_price is not null and (p.promo_start is null or p.promo_start <= current_date)
                   and (p.promo_end is null or p.promo_end >= current_date) then p.promo_price end as promo_price,
         p.event_id,
         (select url from public.product_images i where i.product_id = p.id order by sort_order limit 1) as image_url,
         (select coalesce(jsonb_agg(url order by sort_order), '[]') from public.product_images i where i.product_id = p.id) as images,
         (select coalesce(sum(greatest(v.stock_qty - v.reserved_qty, 0)), 0) from public.product_variants v where v.product_id = p.id and v.is_active) as available,
         p.created_at
    from public.products p join public.product_categories c on c.id = p.category_id
   where p.status = 'active' and c.is_active;

create view public.store_variants as
  select v.id, v.product_id, v.size, v.colour, least(greatest(v.stock_qty - v.reserved_qty, 0), 100) as available
    from public.product_variants v join public.products p on p.id = v.product_id
   where v.is_active and p.status = 'active';

create view public.store_categories as
  select id, name, slug, sort_order from public.product_categories where is_active;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.product_categories   enable row level security;
alter table public.products             enable row level security;
alter table public.product_images       enable row level security;
alter table public.product_variants     enable row level security;
alter table public.orders               enable row level security;
alter table public.order_items          enable row level security;
alter table public.order_status_history enable row level security;
alter table public.payments             enable row level security;
alter table public.order_refunds        enable row level security;
alter table public.inventory_movements  enable row level security;

create policy pc_read  on public.product_categories for select to authenticated using (public.has_permission('merchandise','view'));
create policy pc_write on public.product_categories for all to authenticated
  using (public.has_permission('merchandise','edit')) with check (public.has_permission('merchandise','edit'));

create policy products_read   on public.products for select to authenticated
  using (public.has_permission('merchandise','view') or public.has_permission('inventory','view') or public.has_permission('orders','view'));
create policy products_insert on public.products for insert to authenticated with check (public.has_permission('merchandise','create'));
create policy products_update on public.products for update to authenticated
  using (public.has_permission('merchandise','edit')) with check (public.has_permission('merchandise','edit'));
create policy products_delete on public.products for delete to authenticated
  using (public.has_permission('merchandise','delete') and not exists (select 1 from public.order_items i where i.product_id = products.id));

create policy pimg_read  on public.product_images for select to authenticated using (public.has_permission('merchandise','view'));
create policy pimg_write on public.product_images for all to authenticated
  using (public.has_permission('merchandise','edit')) with check (public.has_permission('merchandise','edit'));

create policy variants_read  on public.product_variants for select to authenticated
  using (public.has_permission('merchandise','view') or public.has_permission('inventory','view') or public.has_permission('orders','view'));
create policy variants_write on public.product_variants for insert to authenticated with check (public.has_permission('merchandise','edit'));
create policy variants_update on public.product_variants for update to authenticated
  using (public.has_permission('merchandise','edit')) with check (public.has_permission('merchandise','edit'));
create policy variants_delete on public.product_variants for delete to authenticated
  using (public.has_permission('merchandise','delete') and stock_qty = 0
         and not exists (select 1 from public.inventory_movements m where m.variant_id = product_variants.id));

create policy orders_read on public.orders for select to authenticated
  using (public.has_permission('orders','view') or customer_id in (select id from public.customers where auth_user_id = auth.uid()));
create policy items_read on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));
create policy osh_read on public.order_status_history for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));
create policy payments_read on public.payments for select to authenticated
  using (public.has_permission('payments','view')
         or exists (select 1 from public.orders o join public.customers c on c.id = o.customer_id
                     where o.id = order_id and c.auth_user_id = auth.uid()));
create policy refunds_read on public.order_refunds for select to authenticated
  using (public.has_permission('payments','view') or public.has_permission('financial_management','view'));
create policy movements_read on public.inventory_movements for select to authenticated using (public.has_permission('inventory','view'));
