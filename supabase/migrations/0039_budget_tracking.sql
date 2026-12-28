-- =====================================================================
-- WelfareHub 0039 : planned against actual for each budget line
--
--   * An event expense can name the budget line it is for.
--   * event_budget_status() shows planned, spent and waiting for each line.
--   * expense_budget_check() tells a reviewer or approver whether an expense
--     takes its line, or the whole event, over budget. It warns; it never blocks.
--   * Approved expenses stay frozen: change their line with a correction.
-- =====================================================================

-- restrict: a line with expenses against it cannot be deleted
alter table public.expense_transactions
  add column budget_line_id uuid references public.event_budget_lines(id) on delete restrict;
create index expense_budget_line_idx on public.expense_transactions (budget_line_id) where budget_line_id is not null;

create or replace function public._expense_budget_line_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.budget_line_id is not null and not exists (
      select 1 from public.event_budget_lines where id = new.budget_line_id and event_id = new.event_id) then
    raise exception 'Choose a budget line from the same event';
  end if;
  return new;
end $$;
create trigger expense_budget_line before insert or update of budget_line_id, event_id on public.expense_transactions
  for each row execute function public._expense_budget_line_guard();

-- a line with expenses cannot move to another event
create or replace function public._budget_line_stays() returns trigger language plpgsql as $$
begin
  if new.event_id <> old.event_id then raise exception 'A budget line cannot move to another event'; end if;
  return new;
end $$;
create trigger budget_line_stays before update of event_id on public.event_budget_lines
  for each row execute function public._budget_line_stays();

create or replace function public.submit_expense(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_event  uuid := nullif(p->>'event_id', '')::uuid;
  v_cat    public.transaction_categories%rowtype;
  v_amount numeric := round((p->>'amount')::numeric, 2);
  v_id     uuid;
  v_no     text;
  v_prop   uuid := coalesce(nullif(p->>'property_id', '')::uuid, public._my_property());
begin
  if not public.is_active_user() then raise exception 'Account inactive' using errcode = '42501'; end if;
  select * into v_cat from public.transaction_categories where id = (p->>'category_id')::uuid and type = 'expense' and is_active;
  if not found then raise exception 'Choose an active expense category'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Amount must be greater than zero'; end if;
  if coalesce(trim(p->>'description'), '') = '' then raise exception 'Description is required'; end if;
  if v_event is not null then
    perform public._require_event(v_event, 'submit_expenses');
    select property_id into v_prop from public.events where id = v_event;
  else
    perform public._require('expense_transactions', 'create');
  end if;
  if v_cat.ledger = 'event' and v_event is null then raise exception 'Event expenses must be linked to an event'; end if;

  if not coalesce((p->>'confirm_duplicate')::boolean, false) and exists (
      select 1 from public.expense_transactions
       where category_id = v_cat.id and event_id is not distinct from v_event and amount = v_amount and property_id = v_prop
         and expense_date = (p->>'expense_date')::date and status in ('pending','reviewed','approved')
         and coalesce(lower(vendor), '') = coalesce(lower(nullif(trim(p->>'vendor'), '')), '')) then
    raise exception 'POSSIBLE_DUPLICATE: an identical expense already exists';
  end if;

  insert into public.expense_transactions (category_id, event_id, game_id, activity_id, amount, expense_date, description, vendor,
                                           payment_method, reference, receipt_url, submitted_by, idempotency_key, property_id, budget_line_id)
  values (v_cat.id, v_event, nullif(p->>'game_id', '')::uuid, nullif(p->>'activity_id', '')::uuid, v_amount,
          (p->>'expense_date')::date, trim(p->>'description'), nullif(trim(p->>'vendor'), ''), p->>'payment_method',
          nullif(trim(p->>'reference'), ''), nullif(p->>'receipt_url', ''), v_uid, (p->>'idempotency_key')::uuid, v_prop,
          nullif(p->>'budget_line_id', '')::uuid)
  on conflict (idempotency_key) do nothing
  returning id, txn_no into v_id, v_no;
  if v_id is null then
    select id into v_id from public.expense_transactions where idempotency_key = (p->>'idempotency_key')::uuid;
    return v_id;
  end if;
  insert into public.expense_approvals (expense_id, action, user_id) values (v_id, 'submitted', v_uid);
  perform public._notify_permission('financial_management', 'approve', 'expense', 'Expense submitted for review',
    format('%s · Rs. %s · %s', v_no, to_char(v_amount, 'FM999,999,999,990.00'), trim(p->>'description')),
    '/admin/approvals', null, v_uid);
  return v_id;
end $$;

create or replace function public.submit_correction(p_kind text, p_original uuid, p jsonb, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('financial_management', 'edit'); v_id uuid; v_status text; v_event uuid;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required for corrections'; end if;
  if p_kind = 'expense' then
    select status, event_id into v_status, v_event from public.expense_transactions where id = p_original;
    if v_status is distinct from 'approved' then raise exception 'Only approved expenses can be corrected'; end if;
    insert into public.expense_transactions (category_id, event_id, game_id, activity_id, amount, expense_date, description, vendor,
                                             payment_method, reference, receipt_url, submitted_by, correction_of, correction_reason, idempotency_key, budget_line_id)
    select coalesce(nullif(p->>'category_id', '')::uuid, o.category_id), o.event_id, o.game_id, o.activity_id,
           round(coalesce(nullif(p->>'amount', '')::numeric, o.amount), 2), coalesce(nullif(p->>'expense_date', '')::date, o.expense_date),
           coalesce(nullif(trim(p->>'description'), ''), o.description), coalesce(nullif(trim(p->>'vendor'), ''), o.vendor),
           coalesce(nullif(p->>'payment_method', ''), o.payment_method), o.reference, coalesce(nullif(p->>'receipt_url', ''), o.receipt_url),
           v_uid, o.id, trim(p_reason), gen_random_uuid(),
           case when p ? 'budget_line_id' then nullif(p->>'budget_line_id', '')::uuid else o.budget_line_id end
      from public.expense_transactions o where o.id = p_original
    returning id into v_id;
    insert into public.expense_approvals (expense_id, action, user_id, remarks) values (v_id, 'correction_submitted', v_uid, p_reason);
    perform public._notify_permission('financial_management', 'approve', 'expense', 'Correction submitted for review', p_reason, '/admin/approvals', null, v_uid);
  elsif p_kind = 'income' then
    select status into v_status from public.income_transactions where id = p_original;
    if v_status is distinct from 'approved' then raise exception 'Only approved income can be corrected'; end if;
    insert into public.income_transactions (category_id, event_id, sponsor_id, amount, txn_date, description, payment_method, reference,
                                            document_url, recorded_by, status, correction_of, correction_reason, idempotency_key)
    select coalesce(nullif(p->>'category_id', '')::uuid, o.category_id), o.event_id, o.sponsor_id,
           round(coalesce(nullif(p->>'amount', '')::numeric, o.amount), 2), coalesce(nullif(p->>'txn_date', '')::date, o.txn_date),
           coalesce(nullif(trim(p->>'description'), ''), o.description), coalesce(nullif(p->>'payment_method', ''), o.payment_method),
           o.reference, o.document_url, v_uid, 'pending', o.id, trim(p_reason), gen_random_uuid()
      from public.income_transactions o where o.id = p_original
    returning id into v_id;
    insert into public.expense_approvals (income_id, action, user_id, remarks) values (v_id, 'correction_submitted', v_uid, p_reason);
    perform public._notify_permission('income_transactions', 'approve', 'finance', 'Income correction awaiting approval', p_reason, '/admin/finance?tab=income', null, v_uid);
  else
    raise exception 'Kind must be income or expense';
  end if;
  return v_id;
end $$;

create or replace function public._may_see_event_spending(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_event_permission(p_event, 'view_finance') or public.has_event_permission(p_event, 'review_expenses')
      or public.has_event_permission(p_event, 'approve_expenses');
$$;

/* Spent = approved. Waiting = submitted or reviewed. A waiting correction counts only as the
   difference from the approved expense it replaces. The row without a line is spending not matched to any. */
create or replace function public.event_budget_status(p_event uuid)
returns table (line_id uuid, planned numeric, spent numeric, waiting numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._may_see_event_spending(p_event) then raise exception 'Permission denied' using errcode = '42501'; end if;
  return query
  with t as (
    select e.budget_line_id as line, case when e.status = 'approved' then e.amount else 0 end as spent,
           case when e.status in ('pending','reviewed') then e.amount else 0 end as waiting
      from public.expense_transactions e where e.event_id = p_event and e.status in ('pending','reviewed','approved')
    union all
    select o.budget_line_id, 0, -o.amount
      from public.expense_transactions e join public.expense_transactions o on o.id = e.correction_of
     where e.event_id = p_event and e.status in ('pending','reviewed') and o.status = 'approved'
  ), s as (select t.line, sum(t.spent) as spent, sum(t.waiting) as waiting from t group by t.line)
  select l.id, l.amount, coalesce(s.spent, 0), coalesce(s.waiting, 0)
    from public.event_budget_lines l left join s on s.line = l.id where l.event_id = p_event
  union all
  select null::uuid, 0::numeric, s.spent, s.waiting from s where s.line is null;
end $$;

-- What approving this expense would do to its budget line and to the event's budget
create or replace function public.expense_budget_check(p_expense uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t public.expense_transactions%rowtype; l public.event_budget_lines%rowtype; v_budget numeric; v_line numeric; v_event numeric;
begin
  select * into t from public.expense_transactions where id = p_expense;
  if not found or t.event_id is null then return null; end if;
  if not public._may_see_event_spending(t.event_id) then raise exception 'Permission denied' using errcode = '42501'; end if;
  select allocated_budget into v_budget from public.events where id = t.event_id;
  select * into l from public.event_budget_lines where id = t.budget_line_id;
  -- approved spending apart from this expense and the one it corrects
  select coalesce(sum(amount) filter (where budget_line_id = t.budget_line_id), 0), coalesce(sum(amount), 0) into v_line, v_event
    from public.expense_transactions
   where event_id = t.event_id and status = 'approved' and id <> t.id and id is distinct from t.correction_of;
  return jsonb_build_object(
    'has_lines', exists (select 1 from public.event_budget_lines where event_id = t.event_id),
    'line', l.category, 'line_planned', l.amount, 'line_spent', case when l.id is not null then v_line end,
    'line_over', case when l.id is not null then greatest(v_line + t.amount - l.amount, 0) end,
    'event_budget', v_budget, 'event_spent', v_event,
    'event_over', case when v_budget > 0 then greatest(v_event + t.amount - v_budget, 0) else 0 end);
end $$;

-- Choose or change the line while the expense is still waiting for a decision
create or replace function public.set_expense_budget_line(p_expense uuid, p_line uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t public.expense_transactions%rowtype;
begin
  select * into t from public.expense_transactions where id = p_expense for update;
  if not found or t.event_id is null then raise exception 'Expense not found'; end if;
  if not ((t.submitted_by = auth.uid() and t.status = 'pending' and public.is_active_user())
       or public.has_event_permission(t.event_id, 'review_expenses') or public.has_event_permission(t.event_id, 'approve_expenses')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  if t.status not in ('pending','reviewed') then raise exception 'This expense is already decided. Submit a correction to change its budget line'; end if;
  perform set_config('welfarehub.txn_rpc', 'on', true);
  update public.expense_transactions set budget_line_id = p_line where id = p_expense;
  perform set_config('welfarehub.txn_rpc', 'off', true);
end $$;

-- budget line changes are now in the audit log
create trigger budget_lines_audit after insert or update or delete on public.event_budget_lines
  for each row execute function public._audit_row();

revoke execute on function public._expense_budget_line_guard(), public._budget_line_stays(), public._may_see_event_spending(uuid) from public, anon, authenticated;
revoke execute on function public.event_budget_status(uuid), public.expense_budget_check(uuid), public.set_expense_budget_line(uuid, uuid) from public, anon;
grant execute on function public.event_budget_status(uuid), public.expense_budget_check(uuid), public.set_expense_budget_line(uuid, uuid) to authenticated;
