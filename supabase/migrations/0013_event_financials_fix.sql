-- Dashboard "Event-wise income and expenses" failed with
-- "column reference event_id is ambiguous": the function's output column
-- event_id clashed with the event_id columns of the transaction tables.
-- Every column is now qualified with its table alias, so there is nothing to confuse.

create or replace function public.event_financials(p_from date, p_to date)
returns table (event_id uuid, name text, kind text, status text, start_date date, budget numeric, expected_income numeric,
               income numeric, expenses numeric, pending_expenses numeric, remaining_budget numeric, surplus numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  select e.id, e.name, e.kind, e.status, e.start_date, e.allocated_budget, e.expected_income,
         coalesce(i.amt, 0), coalesce(x.amt, 0), coalesce(px.amt, 0),
         e.allocated_budget - coalesce(x.amt, 0), coalesce(i.amt, 0) - coalesce(x.amt, 0)
    from public.events e
    left join lateral (select sum(it.amount) amt from public.income_transactions it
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

grant execute on function public.event_financials(date, date) to authenticated;
