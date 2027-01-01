-- 0043 A sponsor (such as Head Office) pays part of an order
--
-- The buyer is billed a lower amount, for example the cost price. The rest is the sponsor's share:
-- it comes off the buyer's bill and stays listed as owed until the sponsor pays. That payment is
-- recorded in Finance as "Company Sponsorship", following the usual income approval.
--
-- Safe to run more than once.
-- money from the company, shown apart from the welfare fund's own income (see 0014)
insert into public.transaction_categories (type, name, ledger, is_company_funding) values ('income', 'Company Sponsorship', 'general', true)
on conflict (type, lower(name)) do nothing;

create table if not exists public.order_sponsorships (
  order_id   uuid primary key references public.orders(id) on delete restrict,
  sponsor    text not null check (length(sponsor) between 2 and 40),
  amount     numeric(14,2) not null check (amount > 0),
  lines      jsonb not null,                    -- order item id -> the part taken off it, so it can be undone
  income_id  uuid unique references public.income_transactions(id) on delete restrict,
  created_by uuid not null references public.users(id),
  created_at timestamptz not null default now()
);
alter table public.order_sponsorships enable row level security;
revoke all on public.order_sponsorships from anon, authenticated;   -- read and changed only through the functions below
drop trigger if exists order_sponsorships_audit on public.order_sponsorships;
create trigger order_sponsorships_audit after insert or update or delete on public.order_sponsorships
  for each row execute function public._audit_row();

-- The shares a person may see, and whether the sponsor has paid. A rejected payment counts as not paid.
create or replace function public.sponsor_shares(p_order uuid default null)
returns table (order_id uuid, order_no text, customer_name text, sponsor text, amount numeric, buyer_total numeric, paid boolean, paid_on date, txn_no text, txn_status text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._has_permission(auth.uid(), 'orders', 'view') then raise exception 'Permission denied' using errcode = '42501'; end if;
  return query
    select o.id, o.order_no, o.customer_name, s.sponsor, s.amount, o.total, i.id is not null, i.txn_date, i.txn_no, i.status
      from public.order_sponsorships s join public.orders o on o.id = s.order_id
      left join public.income_transactions i on i.id = s.income_id and i.status <> 'rejected'
     where (p_order is null or o.id = p_order) and o.status <> 'cancelled'
       and (o.channel = 'counter' or public._in_scope(auth.uid(), o.property_id))
     order by o.created_at;
end $$;

-- What the items of an order cost us (at today's average cost until they are handed over)
create or replace function public.order_cost(p_order uuid) returns numeric
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require('payments', 'approve');
  return (select round(sum(i.qty * coalesce(i.unit_cost, v.avg_cost)), 2)
            from public.order_items i join public.product_variants v on v.id = i.variant_id join public.orders o on o.id = i.order_id
           where o.id = p_order and public._may_write_property(auth.uid(), o.property_id, to_jsonb(o)));
end $$;

create or replace function public.set_order_sponsor(p_order uuid, p_sponsor text, p_buyer_total numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('payments', 'approve'); o public.orders%rowtype; i record; v_share numeric; v_left numeric; v_part numeric; v_lines jsonb := '{}';
        v_name text := trim(p_sponsor); v_buyer numeric := round(p_buyer_total, 2);
begin
  select * into o from public.orders where id = p_order for update;
  if not found or not public._may_write_property(v_uid, o.property_id, to_jsonb(o)) then raise exception 'Order not found'; end if;
  if o.status = 'cancelled' then raise exception 'This order is cancelled'; end if;
  if o.payment_status <> 'unpaid' then raise exception 'The buyer''s payment is already recorded, so the amount cannot be changed'; end if;
  if exists (select 1 from public.order_sponsorships where order_id = o.id) then raise exception 'This order already has a sponsor. Remove it first.'; end if;
  if v_name is null or length(v_name) not between 2 and 40 then raise exception 'Enter who is paying the rest (2 to 40 letters)'; end if;
  if v_buyer is null or v_buyer <= 0 or v_buyer >= o.total then raise exception 'The buyer''s part must be more than zero and less than Rs. %', o.total; end if;

  v_share := o.total - v_buyer; v_left := v_share;
  perform set_config('welfarehub.order_rpc', 'on', true);
  -- spread over the items by value; the last one takes the rounding
  for i in select id, line_total, row_number() over (order by line_total, id) = count(*) over () as is_last from public.order_items where order_id = o.id order by line_total, id loop
    v_part := case when i.is_last then v_left else trunc(v_share * i.line_total / o.total, 2) end;
    update public.order_items set line_discount = line_discount + v_part, line_total = line_total - v_part where id = i.id;
    v_lines := v_lines || jsonb_build_object(i.id::text, v_part); v_left := v_left - v_part;
  end loop;
  update public.orders set discount_total = discount_total + v_share, total = total - v_share where id = o.id;
  perform set_config('welfarehub.order_rpc', 'off', true);
  insert into public.order_sponsorships (order_id, sponsor, amount, lines, created_by) values (o.id, v_name, v_share, v_lines, v_uid);
  insert into public.order_status_history (order_id, status, note, changed_by)
  values (o.id, 'sponsor_added', format('%s pays Rs. %s; the buyer pays Rs. %s', v_name, to_char(v_share, 'FM999,999,990.00'), to_char(v_buyer, 'FM999,999,990.00')), v_uid);
end $$;

-- Undo it: the buyer owes the full amount again. Only before anyone has paid.
create or replace function public.remove_order_sponsor(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('payments', 'approve'); o public.orders%rowtype; s public.order_sponsorships%rowtype;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or not public._may_write_property(v_uid, o.property_id, to_jsonb(o)) then raise exception 'Order not found'; end if;
  select * into s from public.order_sponsorships where order_id = o.id for update;
  if not found then raise exception 'This order has no sponsor'; end if;
  if o.payment_status <> 'unpaid' then raise exception 'The buyer''s payment is already recorded, so the amount cannot be changed'; end if;
  if exists (select 1 from public.income_transactions where id = s.income_id and status <> 'rejected') then raise exception 'The sponsor''s payment is already recorded'; end if;
  perform set_config('welfarehub.order_rpc', 'on', true);
  update public.order_items i set line_discount = i.line_discount - (s.lines ->> i.id::text)::numeric, line_total = i.line_total + (s.lines ->> i.id::text)::numeric
   where i.order_id = o.id and s.lines ? i.id::text;
  update public.orders set discount_total = discount_total - s.amount, total = total + s.amount where id = o.id;
  perform set_config('welfarehub.order_rpc', 'off', true);
  delete from public.order_sponsorships where order_id = o.id;
  insert into public.order_status_history (order_id, status, note, changed_by) values (o.id, 'sponsor_removed', s.sponsor || ' no longer pays a part; the buyer pays the full amount', v_uid);
end $$;

-- The sponsor paid its share: an income entry (Company Sponsorship) for the whole share
create or replace function public.record_sponsor_payment(p_order uuid, p_date date, p_method text, p_reference text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('payments', 'create'); o public.orders%rowtype; s public.order_sponsorships%rowtype; v_cat uuid; v_id uuid; v_no text; v_status text;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or not public._may_write_property(v_uid, o.property_id, to_jsonb(o)) then raise exception 'Order not found'; end if;
  if o.status = 'cancelled' then raise exception 'This order is cancelled'; end if;
  select * into s from public.order_sponsorships where order_id = o.id for update;
  if not found then raise exception 'This order has no sponsor'; end if;
  if exists (select 1 from public.income_transactions where id = s.income_id and status <> 'rejected') then raise exception 'The sponsor''s payment is already recorded'; end if;
  if p_date is null or p_date > current_date + 1 then raise exception 'Enter the date it was paid'; end if;
  select id into v_cat from public.transaction_categories where type = 'income' and name = 'Company Sponsorship' and is_active;
  if v_cat is null then raise exception 'The income category "Company Sponsorship" is missing or switched off'; end if;
  v_id := public.record_income(jsonb_build_object('category_id', v_cat, 'amount', s.amount, 'txn_date', p_date, 'payment_method', p_method, 'reference', p_reference, 'property_id', o.property_id,
    'description', format('%s share of %s (%s)', s.sponsor, o.order_no, o.customer_name), 'idempotency_key', gen_random_uuid(), 'confirm_duplicate', true));
  update public.order_sponsorships set income_id = v_id where order_id = o.id;
  select txn_no, status into v_no, v_status from public.income_transactions where id = v_id;
  insert into public.order_status_history (order_id, status, note, changed_by)
  values (o.id, 'sponsor_paid', format('%s paid Rs. %s · %s%s', s.sponsor, to_char(s.amount, 'FM999,999,990.00'), v_no, case when v_status = 'pending' then ' (awaiting approval)' else '' end), v_uid);
  return v_no;
end $$;

revoke execute on function public.sponsor_shares(uuid), public.order_cost(uuid), public.set_order_sponsor(uuid, text, numeric), public.remove_order_sponsor(uuid), public.record_sponsor_payment(uuid, date, text, text) from public, anon;
grant execute on function public.sponsor_shares(uuid), public.order_cost(uuid), public.set_order_sponsor(uuid, text, numeric), public.remove_order_sponsor(uuid), public.record_sponsor_payment(uuid, date, text, text) to authenticated;
