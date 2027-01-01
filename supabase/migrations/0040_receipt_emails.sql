-- 0040 Payment receipts are emailed to the buyer
--
-- When a payment is recorded (or a bank transfer is verified) the website asks its mail sender
-- (api/send-receipt.js) to email the receipt. The sender acts as the signed-in person: it has no
-- database key of its own. These two functions decide who may send, to which address, and make
-- sure an automatic receipt goes out once only. Every attempt is kept in receipt_emails.
--
-- Safe to run more than once.

create table if not exists public.receipt_emails (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.orders(id) on delete restrict,
  payment_id   uuid not null references public.payments(id) on delete restrict,
  receipt_no   text not null,
  email        text not null,
  status       text not null default 'sending' check (status in ('sending','sent','failed')),
  error        text,
  requested_by uuid references public.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index if not exists receipt_emails_order_idx on public.receipt_emails (order_id, created_at desc);
alter table public.receipt_emails enable row level security;
revoke all on public.receipt_emails from anon, authenticated;
grant select on public.receipt_emails to authenticated;
-- read only; rows are written by the two functions below. Seen by whoever sees the payment.
drop policy if exists receipt_emails_read on public.receipt_emails;
create policy receipt_emails_read on public.receipt_emails for select to authenticated
  using (public.has_permission('payments','view') and exists (select 1 from public.payments p where p.id = payment_id));

-- Start sending the receipt of an order. Returns everything the receipt shows.
--   p_resend  false = the automatic email: does nothing if this receipt was already emailed
--   p_email   a corrected address; it is saved on a staff sale so later copies show it too
create or replace function public.claim_receipt_email(p_order uuid, p_resend boolean default false, p_email text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); o public.orders%rowtype; p public.payments%rowtype; v_email text; v_id uuid; v_old text;
begin
  if not (public.has_permission('payments','create') or public.has_permission('payments','approve')) then
    raise exception 'Permission denied: payments.create' using errcode = '42501';
  end if;
  select * into o from public.orders where id = p_order for update;
  if not found or not public._may_write_property(v_uid, o.property_id, to_jsonb(o)) then raise exception 'Order not found'; end if;
  if o.status = 'cancelled' then raise exception 'This order is cancelled'; end if;
  select * into p from public.payments where order_id = o.id and status = 'verified' and receipt_no is not null;
  if not found then raise exception 'No payment has been recorded for this order yet'; end if;
  if o.payment_status <> 'paid' then raise exception 'This payment was refunded, so its receipt is not sent'; end if;

  v_old := lower(trim(o.customer_email));
  v_email := coalesce(nullif(lower(trim(p_email)), ''), v_old);
  if v_email is null or length(v_email) > 254 or v_email !~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$' then raise exception 'A valid email is required'; end if;

  if not p_resend and exists (select 1 from public.receipt_emails where payment_id = p.id
                               and (status = 'sent' or (status = 'sending' and created_at > now() - interval '2 minutes'))) then
    return jsonb_build_object('already', true);
  end if;
  if (select count(*) from public.receipt_emails where order_id = o.id and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'This receipt was sent several times in the last hour. Please wait before sending it again.';
  end if;

  if v_email <> v_old then
    if o.channel <> 'counter' then raise exception 'The email of an online order belongs to the customer and cannot be changed here'; end if;
    perform set_config('welfarehub.order_rpc', 'on', true);
    update public.orders set customer_email = v_email where id = o.id;
    perform set_config('welfarehub.order_rpc', 'off', true);
    insert into public.order_status_history (order_id, status, note, changed_by) values (o.id, 'email_corrected', v_old || ' → ' || v_email, v_uid);
  end if;

  insert into public.receipt_emails (order_id, payment_id, receipt_no, email, requested_by)
  values (o.id, p.id, p.receipt_no, v_email, v_uid) returning id into v_id;
  return jsonb_build_object(
    'id', v_id, 'email', v_email, 'receipt_no', p.receipt_no, 'order_no', o.order_no, 'customer', o.customer_name, 'department', o.department,
    'method', p.method, 'amount', p.amount, 'paid_at', coalesce(p.collected_at, p.verified_at),
    'received_by', (select full_name from public.users where id = p.collected_by),
    'org_name', (select value #>> '{}' from public.system_settings where key = 'org_name'),
    'seller', case when o.channel = 'counter' then (select value #>> '{}' from public.system_settings where key = 'counter_seller_name') end,
    'items', (select jsonb_agg(jsonb_build_object('name', product_name, 'size', size, 'colour', colour, 'qty', qty, 'unit', unit_price, 'total', line_total) order by product_name, id)
                from public.order_items where order_id = o.id));
end $$;

-- Record how it went. Only the person who started it, and only once.
create or replace function public.finish_receipt_email(p_id uuid, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r public.receipt_emails%rowtype;
begin
  update public.receipt_emails set status = case when p_ok then 'sent' else 'failed' end, error = case when p_ok then null else left(p_error, 300) end, finished_at = now()
   where id = p_id and requested_by = auth.uid() and status = 'sending' returning * into r;
  if not found then raise exception 'Nothing to finish'; end if;
  if p_ok then
    insert into public.order_status_history (order_id, status, note, changed_by)
    values (r.order_id, 'receipt_emailed', r.receipt_no || ' sent to ' || r.email, auth.uid());
  end if;
end $$;

revoke execute on function public.claim_receipt_email(uuid, boolean, text), public.finish_receipt_email(uuid, boolean, text) from public, anon;
grant execute on function public.claim_receipt_email(uuid, boolean, text), public.finish_receipt_email(uuid, boolean, text) to authenticated;
