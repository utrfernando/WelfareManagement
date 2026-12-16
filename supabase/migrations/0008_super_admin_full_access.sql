-- =====================================================================
-- 0008: the Super Admin has full access, including the
-- separation-of-duties rules. The Super Admin may approve/review their
-- own income and expense entries, and may act as both reviewer and
-- approver of the same expense. Every decision is still recorded in
-- expense_approvals and the audit log. Everyone else is unchanged.
-- =====================================================================

-- The table-level "approver/reviewer <> submitter" checks become a trigger
-- that exempts the Super Admin (expenses can only change through the RPCs).
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.expense_transactions'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ~ 'submitted_by' loop
    execute format('alter table public.expense_transactions drop constraint %I', c.conname);
  end loop;
end $$;

create or replace function public._expense_duties_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.approved_by is not null and new.approved_by = new.submitted_by and not public._is_super_admin(new.approved_by))
     or (new.reviewed_by is not null and new.reviewed_by = new.submitted_by and not public._is_super_admin(new.reviewed_by)) then
    raise exception 'The submitter cannot review or approve their own expense' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists expense_duties_guard on public.expense_transactions;
create trigger expense_duties_guard before insert or update on public.expense_transactions
  for each row execute function public._expense_duties_guard();

create or replace function public.decide_income(p_id uuid, p_decision text, p_remarks text) returns void
language plpgsql security definer set search_path = public as $$
declare v_t public.income_transactions%rowtype; v_uid uuid := public._require('income_transactions', 'approve');
        v_sa boolean := public._is_super_admin(auth.uid());
begin
  if p_decision not in ('approved','rejected') then raise exception 'Invalid decision'; end if;
  if p_decision = 'rejected' and coalesce(trim(p_remarks), '') = '' then raise exception 'Remarks are required when rejecting'; end if;
  select * into v_t from public.income_transactions where id = p_id for update;
  if not found or v_t.status <> 'pending' then raise exception 'Only pending income can be decided'; end if;
  if v_t.recorded_by = v_uid and not v_sa then raise exception 'You cannot approve your own entry' using errcode = '42501'; end if;
  perform set_config('welfarehub.txn_rpc', 'on', true);
  update public.income_transactions set status = p_decision, approved_by = v_uid, approved_at = now(), remarks = p_remarks where id = p_id;
  if p_decision = 'approved' and v_t.correction_of is not null then
    update public.income_transactions set status = 'superseded' where id = v_t.correction_of;
    insert into public.expense_approvals (income_id, action, user_id, remarks) values (v_t.correction_of, 'superseded', v_uid, 'Replaced by ' || v_t.txn_no);
  end if;
  perform set_config('welfarehub.txn_rpc', 'off', true);
  insert into public.expense_approvals (income_id, action, user_id, remarks) values (p_id, p_decision, v_uid, p_remarks);
  perform public._notify_user(v_t.recorded_by, 'finance', 'Income ' || p_decision, v_t.txn_no || coalesce(' · ' || p_remarks, ''), '/admin/finance?tab=income');
end $$;

create or replace function public.review_expense(p_id uuid, p_decision text, p_remarks text) returns void
language plpgsql security definer set search_path = public as $$
declare v_t public.expense_transactions%rowtype; v_uid uuid := auth.uid();
        v_sa boolean := public._is_super_admin(auth.uid());
begin
  if p_decision not in ('reviewed','rejected') then raise exception 'Invalid decision'; end if;
  if p_decision = 'rejected' and coalesce(trim(p_remarks), '') = '' then raise exception 'Remarks are required when rejecting'; end if;
  select * into v_t from public.expense_transactions where id = p_id for update;
  if not found or v_t.status <> 'pending' then raise exception 'Only pending expenses can be reviewed'; end if;
  if not (public._has_permission(v_uid, 'financial_management', 'approve')
          or (v_t.event_id is not null and public._has_event_permission(v_uid, v_t.event_id, 'review_expenses'))) then
    raise exception 'Permission denied: review expenses' using errcode = '42501';
  end if;
  if v_t.submitted_by = v_uid and not v_sa then raise exception 'You cannot review your own expense' using errcode = '42501'; end if;
  perform set_config('welfarehub.txn_rpc', 'on', true);
  update public.expense_transactions set status = p_decision, reviewed_by = v_uid, reviewed_at = now(), remarks = p_remarks where id = p_id;
  perform set_config('welfarehub.txn_rpc', 'off', true);
  insert into public.expense_approvals (expense_id, action, user_id, remarks) values (p_id, p_decision, v_uid, p_remarks);
  if p_decision = 'reviewed' then
    perform public._notify_permission('expense_approvals', 'approve', 'expense', 'Expense awaiting approval',
      format('%s · Rs. %s', v_t.txn_no, to_char(v_t.amount, 'FM999,999,999,990.00')), '/admin/approvals', null, v_uid);
  else
    perform public._notify_user(v_t.submitted_by, 'expense', 'Expense rejected', v_t.txn_no || ' · ' || p_remarks, '/admin/finance?tab=expenses');
  end if;
end $$;

create or replace function public.approve_expense(p_id uuid, p_decision text, p_remarks text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_t   public.expense_transactions%rowtype;
  v_uid uuid := auth.uid();
  v_sa  boolean := public._is_super_admin(auth.uid());
  v_req boolean := coalesce((select (value)::boolean from public.system_settings where key = 'require_expense_review'), true);
begin
  if p_decision not in ('approved','rejected') then raise exception 'Invalid decision'; end if;
  if p_decision = 'rejected' and coalesce(trim(p_remarks), '') = '' then raise exception 'Remarks are required when rejecting'; end if;
  select * into v_t from public.expense_transactions where id = p_id for update;
  if not found then raise exception 'Expense not found'; end if;
  if v_t.status = 'pending' and v_req then raise exception 'This expense must be reviewed before approval'; end if;
  if v_t.status not in ('pending','reviewed') then raise exception 'This expense is not awaiting approval'; end if;
  if not (public._has_permission(v_uid, 'expense_approvals', 'approve')
          or (v_t.event_id is not null and public._has_event_permission(v_uid, v_t.event_id, 'approve_expenses'))) then
    raise exception 'Permission denied: approve expenses' using errcode = '42501';
  end if;
  if not v_sa then
    if v_t.submitted_by = v_uid then raise exception 'You cannot approve your own expense' using errcode = '42501'; end if;
    if v_t.reviewed_by = v_uid then raise exception 'The reviewer and the approver must be different people' using errcode = '42501'; end if;
  end if;

  perform set_config('welfarehub.txn_rpc', 'on', true);
  update public.expense_transactions set status = p_decision, approved_by = v_uid, approved_at = now(),
         remarks = coalesce(p_remarks, remarks) where id = p_id;
  if p_decision = 'approved' and v_t.correction_of is not null then
    update public.expense_transactions set status = 'superseded' where id = v_t.correction_of;
    insert into public.expense_approvals (expense_id, action, user_id, remarks) values (v_t.correction_of, 'superseded', v_uid, 'Replaced by ' || v_t.txn_no);
  end if;
  perform set_config('welfarehub.txn_rpc', 'off', true);
  insert into public.expense_approvals (expense_id, action, user_id, remarks) values (p_id, p_decision, v_uid, p_remarks);
  perform public._notify_user(v_t.submitted_by, 'expense', 'Expense ' || p_decision,
    v_t.txn_no || coalesce(' · ' || p_remarks, ''), '/admin/finance?tab=expenses');
end $$;
