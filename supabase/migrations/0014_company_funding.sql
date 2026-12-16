-- =====================================================================
-- UGA Arena 0014 : company funding is shown apart from welfare income
--   * income categories flagged is_company_funding (Company Contribution, Company Grant)
--   * "income" / total_income now mean the fund's OWN income only
--   * company_funding is reported separately; the available balance still counts it,
--     because that money really paid the bills
-- =====================================================================

alter table public.transaction_categories add column if not exists is_company_funding boolean not null default false;
update public.transaction_categories set is_company_funding = true
 where type = 'income' and name in ('Company Contribution', 'Company Grant');

-- ---------------------------------------------------------------------
create or replace function public.finance_summary(p_from date, p_to date, p_event uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  r jsonb;
  v_inc jsonb; v_exp jsonb; v_merch jsonb; v_pending jsonb; v_cash numeric; v_company numeric;
begin
  if p_event is null then
    if not (public._has_permission(v_uid, 'financial_management', 'view') or public._has_permission(v_uid, 'reports', 'view')) then
      raise exception 'Permission denied' using errcode = '42501';
    end if;
  elsif not public._has_event_permission(v_uid, p_event, 'view_finance') then
    raise exception 'Permission denied' using errcode = '42501';
  end if;

  -- own income by ledger (company funding excluded) + company funding on its own
  select jsonb_build_object(
           'event',      coalesce(sum(i.amount) filter (where c.ledger = 'event' and not c.is_company_funding), 0),
           'general',    coalesce(sum(i.amount) filter (where c.ledger = 'general' and not c.is_company_funding), 0),
           'membership', coalesce(sum(i.amount) filter (where c.ledger = 'membership' and not c.is_company_funding), 0),
           'company',    coalesce(sum(i.amount) filter (where c.is_company_funding), 0),
           'total',      coalesce(sum(i.amount) filter (where not c.is_company_funding), 0))
    into v_inc
    from public.income_transactions i join public.transaction_categories c on c.id = i.category_id
   where i.status = 'approved' and i.txn_date between p_from and p_to and (p_event is null or i.event_id = p_event);
  v_company := (v_inc->>'company')::numeric;

  select jsonb_build_object(
           'event',                 coalesce(sum(e.amount) filter (where c.ledger = 'event'), 0),
           'general',               coalesce(sum(e.amount) filter (where c.ledger = 'general'), 0),
           'merchandise_operating', coalesce(sum(e.amount) filter (where c.ledger = 'merchandise_operating'), 0),
           'inventory_purchase',    coalesce(sum(e.amount) filter (where c.ledger = 'inventory_purchase'), 0),
           'total',                 coalesce(sum(e.amount), 0))
    into v_exp
    from public.expense_transactions e join public.transaction_categories c on c.id = e.category_id
   where e.status = 'approved' and e.expense_date between p_from and p_to and (p_event is null or e.event_id = p_event);

  select jsonb_build_object(
           'count',  count(*) filter (where x.status = 'pending'),
           'amount', coalesce(sum(x.amount) filter (where x.status in ('pending','reviewed')), 0),
           'reviewed', count(*) filter (where x.status = 'reviewed'))
    into v_pending
    from public.expense_transactions x where (p_event is null or x.event_id = p_event);

  with paid as (
    select o.id, p.verified_at::date as d from public.orders o
      join public.payments p on p.order_id = o.id and p.status = 'verified'
     where p.verified_at::date between p_from and p_to),
  lines as (
    select i.* from public.order_items i join paid on paid.id = i.order_id
      join public.products pr on pr.id = i.product_id
     where p_event is null or pr.event_id = p_event)
  select jsonb_build_object(
           'gross_sales', coalesce((select sum(line_gross) from lines), 0),
           'discounts',   coalesce((select sum(line_discount) from lines), 0),
           'refunds',     coalesce((select sum(rf.amount) from public.order_refunds rf
                                      join public.orders o on o.id = rf.order_id
                                     where rf.refunded_at::date between p_from and p_to
                                       and (p_event is null or exists (select 1 from public.order_items oi join public.products pr on pr.id = oi.product_id
                                                                        where oi.order_id = o.id and pr.event_id = p_event))), 0),
           'cogs',        coalesce((select sum(i.qty * i.unit_cost) from public.order_items i join public.orders o on o.id = i.order_id
                                      join public.products pr on pr.id = i.product_id
                                     where o.status = 'delivered' and o.delivered_at::date between p_from and p_to
                                       and (p_event is null or pr.event_id = p_event)), 0),
           'orders',      (select count(distinct order_id) from lines))
    into v_merch;
  v_merch := v_merch || jsonb_build_object(
    'net_sales', (v_merch->>'gross_sales')::numeric - (v_merch->>'discounts')::numeric - (v_merch->>'refunds')::numeric);
  v_merch := v_merch || jsonb_build_object(
    'gross_profit', (v_merch->>'net_sales')::numeric - (v_merch->>'cogs')::numeric,
    'operating_profit', (v_merch->>'net_sales')::numeric - (v_merch->>'cogs')::numeric - (v_exp->>'merchandise_operating')::numeric);

  -- Cash balance up to p_to (welfare-wide only): all money in, company funding included
  if p_event is null then
    select coalesce((select sum(t.amount) from public.income_transactions t where t.status = 'approved' and t.txn_date <= p_to), 0)
         + coalesce((select sum(p.amount) from public.payments p where p.status = 'verified' and p.verified_at::date <= p_to), 0)
         - coalesce((select sum(rf.amount) from public.order_refunds rf where rf.refunded_at::date <= p_to), 0)
         - coalesce((select sum(x.amount) from public.expense_transactions x where x.status = 'approved' and x.expense_date <= p_to), 0)
      into v_cash;
  end if;

  r := jsonb_build_object('from', p_from, 'to', p_to, 'event_id', p_event,
         'income', v_inc, 'expenses', v_exp, 'merchandise', v_merch, 'pending_expenses', v_pending,
         -- the fund's own income: approved income (not company) + merchandise net sales
         'total_income', (v_inc->>'total')::numeric + (v_merch->>'net_sales')::numeric,
         'company_funding', v_company,
         'total_expenses', (v_exp->>'total')::numeric,
         -- what the expenses cost the welfare fund after company funding
         'welfare_cost', greatest((v_exp->>'total')::numeric - v_company, 0),
         'net_result', (v_inc->>'total')::numeric + (v_merch->>'net_sales')::numeric + v_company - (v_exp->>'total')::numeric,
         'cash_balance', v_cash);
  if p_event is not null then
    r := r || (select jsonb_build_object('budget', ev.allocated_budget, 'expected_income', ev.expected_income,
                 'remaining_budget', ev.allocated_budget - (v_exp->>'total')::numeric,
                 'budget_used_pct', case when ev.allocated_budget > 0 then round(100 * (v_exp->>'total')::numeric / ev.allocated_budget, 1) end,
                 'sponsors', (select count(*) from public.sponsors s where s.event_id = p_event),
                 'sponsor_pledged', (select coalesce(sum(s.pledged_amount), 0) from public.sponsors s where s.event_id = p_event),
                 'participants', (select count(*) from public.participants pt where pt.event_id = p_event and pt.participation_status <> 'withdrawn'))
               from public.events ev where ev.id = p_event);
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------
drop function if exists public.monthly_trend(date, date);
create function public.monthly_trend(p_from date, p_to date)
returns table (month date, income numeric, company numeric, expenses numeric, merchandise numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not (public._has_permission(auth.uid(), 'financial_management', 'view') or public._has_permission(auth.uid(), 'reports', 'view')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  return query
  with months as (select generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')::date as m)
  select mo.m,
    coalesce((select sum(t.amount) from public.income_transactions t join public.transaction_categories c on c.id = t.category_id
               where t.status = 'approved' and not c.is_company_funding and date_trunc('month', t.txn_date) = mo.m), 0),
    coalesce((select sum(t.amount) from public.income_transactions t join public.transaction_categories c on c.id = t.category_id
               where t.status = 'approved' and c.is_company_funding and date_trunc('month', t.txn_date) = mo.m), 0),
    coalesce((select sum(x.amount) from public.expense_transactions x where x.status = 'approved' and date_trunc('month', x.expense_date) = mo.m), 0),
    coalesce((select sum(p.amount) from public.payments p where p.status = 'verified' and date_trunc('month', p.verified_at) = mo.m), 0)
    - coalesce((select sum(rf.amount) from public.order_refunds rf where date_trunc('month', rf.refunded_at) = mo.m), 0)
  from months mo order by mo.m;
end $$;

-- ---------------------------------------------------------------------
drop function if exists public.event_financials(date, date);
create function public.event_financials(p_from date, p_to date)
returns table (event_id uuid, name text, kind text, status text, start_date date, budget numeric, expected_income numeric,
               income numeric, company numeric, expenses numeric, pending_expenses numeric, remaining_budget numeric,
               welfare_cost numeric, surplus numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  select e.id, e.name, e.kind, e.status, e.start_date, e.allocated_budget, e.expected_income,
         coalesce(i.own, 0), coalesce(i.co, 0), coalesce(x.amt, 0), coalesce(px.amt, 0),
         e.allocated_budget - coalesce(x.amt, 0),
         greatest(coalesce(x.amt, 0) - coalesce(i.co, 0), 0),
         coalesce(i.own, 0) + coalesce(i.co, 0) - coalesce(x.amt, 0)
    from public.events e
    left join lateral (select sum(it.amount) filter (where not c.is_company_funding) own,
                              sum(it.amount) filter (where c.is_company_funding) co
                         from public.income_transactions it join public.transaction_categories c on c.id = it.category_id
                        where it.event_id = e.id and it.status = 'approved'
                          and it.txn_date between p_from and p_to) i on true
    left join lateral (select sum(xt.amount) amt from public.expense_transactions xt
                        where xt.event_id = e.id and xt.status = 'approved'
                          and xt.expense_date between p_from and p_to) x on true
    left join lateral (select sum(pt.amount) amt from public.expense_transactions pt
                        where pt.event_id = e.id and pt.status in ('pending','reviewed')) px on true
   where public._has_event_permission(auth.uid(), e.id, 'view_finance')
     and (e.start_date <= p_to and e.end_date >= p_from)
   order by e.start_date desc;
end $$;

revoke execute on function public.monthly_trend(date, date), public.event_financials(date, date) from public, anon;
grant execute on function public.monthly_trend(date, date), public.event_financials(date, date), public.finance_summary(date, date, uuid) to authenticated;
