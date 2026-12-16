-- =====================================================================
-- WelfareHub 0003 : financial management, approvals, corrections
--
-- Accounting rules
--   * All amounts are LKR, numeric(14,2).
--   * Merchandise SALES never enter income_transactions; they come from
--     orders/payments (0004). This prevents double counting.
--   * Expense category ledgers separate event, general welfare,
--     merchandise operating and inventory (stock) purchases.
--   * Only APPROVED rows count towards official totals.
--   * Approved rows are never edited: a correction is a new row that,
--     once approved, supersedes the original.
-- =====================================================================

create table public.transaction_categories (
  id         uuid primary key default gen_random_uuid(),
  type       text not null check (type in ('income','expense')),
  name       text not null,
  ledger     text not null check (ledger in ('event','general','membership','merchandise_operating','inventory_purchase')),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  check (type = 'expense' or ledger in ('event','general','membership')),
  check (type = 'income' or ledger <> 'membership')
);
create unique index transaction_categories_uq on public.transaction_categories (type, lower(name));

create sequence public.income_no_seq start 1;
create sequence public.expense_no_seq start 1;

create table public.income_transactions (
  id                uuid primary key default gen_random_uuid(),
  txn_no            text not null unique default ('INC-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.income_no_seq')::text, 6, '0')),
  category_id       uuid not null references public.transaction_categories(id),
  event_id          uuid references public.events(id) on delete restrict,
  sponsor_id        uuid references public.sponsors(id) on delete set null,
  amount            numeric(14,2) not null check (amount > 0),
  txn_date          date not null,
  description       text not null,
  payment_method    text not null check (payment_method in ('cash','bank_transfer','cheque','card','other')),
  reference         text,
  document_url      text,
  recorded_by       uuid not null references public.users(id),
  status            text not null default 'pending' check (status in ('pending','approved','rejected','superseded')),
  approved_by       uuid references public.users(id),
  approved_at       timestamptz,
  remarks           text,
  correction_of     uuid references public.income_transactions(id),
  correction_reason text,
  idempotency_key   uuid not null unique,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index income_event_idx on public.income_transactions (event_id, status, txn_date);
create unique index income_one_open_correction on public.income_transactions (correction_of)
  where correction_of is not null and status = 'pending';

create table public.expense_transactions (
  id                uuid primary key default gen_random_uuid(),
  txn_no            text not null unique default ('EXP-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.expense_no_seq')::text, 6, '0')),
  category_id       uuid not null references public.transaction_categories(id),
  event_id          uuid references public.events(id) on delete restrict,
  game_id           uuid references public.event_games(id) on delete set null,
  activity_id       uuid references public.event_activities(id) on delete set null,
  amount            numeric(14,2) not null check (amount > 0),
  expense_date      date not null,
  description       text not null,
  vendor            text,
  payment_method    text not null check (payment_method in ('cash','bank_transfer','cheque','card','other')),
  reference         text,
  receipt_url       text,
  submitted_by      uuid not null references public.users(id),
  status            text not null default 'pending' check (status in ('pending','reviewed','approved','rejected','withdrawn','superseded')),
  reviewed_by       uuid references public.users(id),
  reviewed_at       timestamptz,
  approved_by       uuid references public.users(id),
  approved_at       timestamptz,
  remarks           text,
  correction_of     uuid references public.expense_transactions(id),
  correction_reason text,
  idempotency_key   uuid not null unique,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (approved_by is null or approved_by <> submitted_by),
  check (reviewed_by is null or reviewed_by <> submitted_by)
);
create index expense_event_idx on public.expense_transactions (event_id, status, expense_date);
create unique index expense_one_open_correction on public.expense_transactions (correction_of)
  where correction_of is not null and status in ('pending','reviewed');

-- Append-only approval history for expenses (and income decisions)
create table public.expense_approvals (
  id         bigserial primary key,
  expense_id uuid references public.expense_transactions(id) on delete restrict,
  income_id  uuid references public.income_transactions(id) on delete restrict,
  action     text not null check (action in ('submitted','reviewed','approved','rejected','withdrawn','correction_submitted','superseded','recorded')),
  user_id    uuid not null references public.users(id),
  remarks    text,
  created_at timestamptz not null default now(),
  check ((expense_id is null) <> (income_id is null))
);
create index expense_approvals_exp_idx on public.expense_approvals (expense_id);
create index expense_approvals_inc_idx on public.expense_approvals (income_id);
create trigger expense_approvals_immutable before update or delete on public.expense_approvals
  for each row execute function public._immutable_row();

-- ---------------------------------------------------------------------
-- Protection: no direct edits, no deletes, approved rows frozen
-- ---------------------------------------------------------------------
create or replace function public._protect_txn() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Financial transactions cannot be deleted'; end if;
  if coalesce(current_setting('welfarehub.txn_rpc', true), '') <> 'on' then
    raise exception 'Financial transactions can only change through the approval workflow';
  end if;
  if old.status in ('approved','rejected','withdrawn','superseded') and
     (to_jsonb(new) - 'status' - 'updated_at' - 'remarks') <> (to_jsonb(old) - 'status' - 'updated_at' - 'remarks') then
    raise exception 'Approved or closed transactions cannot be edited. Submit a correction instead.';
  end if;
  if old.status in ('rejected','withdrawn','superseded') and new.status <> old.status then
    raise exception 'This transaction is closed';
  end if;
  if old.status = 'approved' and new.status not in ('approved','superseded') then
    raise exception 'Approved transactions can only be superseded by an approved correction';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger income_protect before update or delete on public.income_transactions
  for each row execute function public._protect_txn();
create trigger expense_protect before update or delete on public.expense_transactions
  for each row execute function public._protect_txn();
create trigger income_audit after insert or update on public.income_transactions
  for each row execute function public._audit_row();
create trigger expense_audit after insert or update on public.expense_transactions
  for each row execute function public._audit_row();
create trigger categories_audit after insert or update or delete on public.transaction_categories
  for each row execute function public._audit_row();

-- ---------------------------------------------------------------------
-- RLS (read only; every write goes through the RPCs below)
-- ---------------------------------------------------------------------
alter table public.transaction_categories enable row level security;
alter table public.income_transactions    enable row level security;
alter table public.expense_transactions   enable row level security;
alter table public.expense_approvals      enable row level security;

create policy tc_read on public.transaction_categories for select to authenticated using (public.is_active_user());

create policy income_read on public.income_transactions for select to authenticated using (
  public.is_active_user() and (
       recorded_by = auth.uid()
    or public.has_permission('financial_management','view')
    or public.has_permission('income_transactions','view')
    or (status = 'approved' and public.has_permission('reports','view'))
    or (event_id is not null and public.has_event_permission(event_id, 'view_finance'))));

create policy expense_read on public.expense_transactions for select to authenticated using (
  public.is_active_user() and (
       submitted_by = auth.uid()
    or public.has_permission('financial_management','view')
    or public.has_permission('expense_transactions','view')
    or public.has_permission('expense_approvals','view')
    or (status = 'approved' and public.has_permission('reports','view'))
    or (event_id is not null and (public.has_event_permission(event_id, 'view_finance')
                                  or public.has_event_permission(event_id, 'review_expenses')
                                  or public.has_event_permission(event_id, 'approve_expenses')))));

create policy approvals_read on public.expense_approvals for select to authenticated using (
  (expense_id is not null and exists (select 1 from public.expense_transactions e where e.id = expense_id))
  or (income_id is not null and exists (select 1 from public.income_transactions i where i.id = income_id)));

-- ---------------------------------------------------------------------
-- Category management
-- ---------------------------------------------------------------------
create or replace function public.upsert_transaction_category(p_id uuid, p_type text, p_name text, p_ledger text, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public._require('financial_management', 'edit');
  if p_id is null then
    insert into public.transaction_categories (type, name, ledger, is_active)
    values (p_type, trim(p_name), p_ledger, coalesce(p_active, true)) returning id into v_id;
    return v_id;
  end if;
  -- type / ledger are fixed once used, so historical reports never change meaning
  if exists (select 1 from public.transaction_categories where id = p_id and (type <> p_type or ledger <> p_ledger))
     and (exists (select 1 from public.income_transactions where category_id = p_id)
          or exists (select 1 from public.expense_transactions where category_id = p_id)) then
    raise exception 'Type and ledger cannot change after a category has been used';
  end if;
  update public.transaction_categories set type = p_type, name = trim(p_name), ledger = p_ledger, is_active = coalesce(p_active, true)
   where id = p_id;
  return p_id;
end $$;

create or replace function public.set_event_budget(p_event uuid, p_budget numeric, p_expected_income numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public._has_permission(auth.uid(), 'financial_management', 'edit') or public._has_event_permission(auth.uid(), p_event, 'manage')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  if p_budget < 0 or p_expected_income < 0 then raise exception 'Amounts cannot be negative'; end if;
  update public.events set allocated_budget = round(p_budget, 2), expected_income = round(p_expected_income, 2) where id = p_event;
  perform public._log('event.budget_set', 'events', p_event::text, format('Budget Rs. %s, expected income Rs. %s', p_budget, p_expected_income));
end $$;

-- ---------------------------------------------------------------------
-- Income
-- ---------------------------------------------------------------------
create or replace function public.record_income(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_event  uuid := nullif(p->>'event_id', '')::uuid;
  v_cat    public.transaction_categories%rowtype;
  v_id     uuid;
  v_status text;
  v_amount numeric := round((p->>'amount')::numeric, 2);
  v_no     text;
begin
  if not public.is_active_user() then raise exception 'Account inactive' using errcode = '42501'; end if;
  select * into v_cat from public.transaction_categories where id = (p->>'category_id')::uuid and type = 'income' and is_active;
  if not found then raise exception 'Choose an active income category'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Amount must be greater than zero'; end if;
  if coalesce(trim(p->>'description'), '') = '' then raise exception 'Description is required'; end if;
  if v_event is not null then
    perform public._require_event(v_event, 'record_income');
  else
    perform public._require('income_transactions', 'create');
  end if;
  if v_cat.ledger = 'event' and v_event is null then raise exception 'Event income must be linked to an event'; end if;

  -- possible duplicate guard (same amount/date/category/event/reference)
  if not coalesce((p->>'confirm_duplicate')::boolean, false) and exists (
      select 1 from public.income_transactions
       where category_id = v_cat.id and event_id is not distinct from v_event and amount = v_amount
         and txn_date = (p->>'txn_date')::date and status in ('pending','approved')
         and coalesce(reference, '') = coalesce(nullif(trim(p->>'reference'), ''), '')) then
    raise exception 'POSSIBLE_DUPLICATE: an identical income entry already exists';
  end if;

  v_status := case when public._has_permission(v_uid, 'income_transactions', 'approve') then 'approved' else 'pending' end;
  insert into public.income_transactions (category_id, event_id, sponsor_id, amount, txn_date, description, payment_method,
                                          reference, document_url, recorded_by, status, approved_by, approved_at, idempotency_key)
  values (v_cat.id, v_event, nullif(p->>'sponsor_id', '')::uuid, v_amount, (p->>'txn_date')::date, trim(p->>'description'),
          p->>'payment_method', nullif(trim(p->>'reference'), ''), nullif(p->>'document_url', ''), v_uid, v_status,
          case when v_status = 'approved' then v_uid end, case when v_status = 'approved' then now() end,
          (p->>'idempotency_key')::uuid)
  on conflict (idempotency_key) do nothing
  returning id, txn_no into v_id, v_no;
  if v_id is null then  -- same request submitted twice
    select id into v_id from public.income_transactions where idempotency_key = (p->>'idempotency_key')::uuid;
    return v_id;
  end if;
  insert into public.expense_approvals (income_id, action, user_id, remarks)
  values (v_id, case when v_status = 'approved' then 'approved' else 'recorded' end, v_uid, null);
  if v_status = 'pending' then
    perform public._notify_permission('income_transactions', 'approve', 'finance', 'Income awaiting approval',
      format('%s · Rs. %s', v_no, to_char(v_amount, 'FM999,999,999,990.00')), '/admin/finance?tab=income', null, v_uid);
  else
    perform public._notify_permission('financial_management', 'view', 'finance', 'Income recorded',
      format('%s · Rs. %s', v_no, to_char(v_amount, 'FM999,999,999,990.00')), '/admin/finance?tab=income', null, v_uid);
  end if;
  return v_id;
end $$;

create or replace function public.decide_income(p_id uuid, p_decision text, p_remarks text) returns void
language plpgsql security definer set search_path = public as $$
declare v_t public.income_transactions%rowtype; v_uid uuid := public._require('income_transactions', 'approve');
begin
  if p_decision not in ('approved','rejected') then raise exception 'Invalid decision'; end if;
  if p_decision = 'rejected' and coalesce(trim(p_remarks), '') = '' then raise exception 'Remarks are required when rejecting'; end if;
  select * into v_t from public.income_transactions where id = p_id for update;
  if not found or v_t.status <> 'pending' then raise exception 'Only pending income can be decided'; end if;
  if v_t.recorded_by = v_uid then raise exception 'You cannot approve your own entry' using errcode = '42501'; end if;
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

-- ---------------------------------------------------------------------
-- Expenses: submit -> review -> approve / reject
-- ---------------------------------------------------------------------
create or replace function public.submit_expense(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_event  uuid := nullif(p->>'event_id', '')::uuid;
  v_cat    public.transaction_categories%rowtype;
  v_amount numeric := round((p->>'amount')::numeric, 2);
  v_id     uuid;
  v_no     text;
begin
  if not public.is_active_user() then raise exception 'Account inactive' using errcode = '42501'; end if;
  select * into v_cat from public.transaction_categories where id = (p->>'category_id')::uuid and type = 'expense' and is_active;
  if not found then raise exception 'Choose an active expense category'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Amount must be greater than zero'; end if;
  if coalesce(trim(p->>'description'), '') = '' then raise exception 'Description is required'; end if;
  if v_event is not null then
    perform public._require_event(v_event, 'submit_expenses');
  else
    perform public._require('expense_transactions', 'create');
  end if;
  if v_cat.ledger = 'event' and v_event is null then raise exception 'Event expenses must be linked to an event'; end if;

  if not coalesce((p->>'confirm_duplicate')::boolean, false) and exists (
      select 1 from public.expense_transactions
       where category_id = v_cat.id and event_id is not distinct from v_event and amount = v_amount
         and expense_date = (p->>'expense_date')::date and status in ('pending','reviewed','approved')
         and coalesce(lower(vendor), '') = coalesce(lower(nullif(trim(p->>'vendor'), '')), '')) then
    raise exception 'POSSIBLE_DUPLICATE: an identical expense already exists';
  end if;

  insert into public.expense_transactions (category_id, event_id, game_id, activity_id, amount, expense_date, description, vendor,
                                           payment_method, reference, receipt_url, submitted_by, idempotency_key)
  values (v_cat.id, v_event, nullif(p->>'game_id', '')::uuid, nullif(p->>'activity_id', '')::uuid, v_amount,
          (p->>'expense_date')::date, trim(p->>'description'), nullif(trim(p->>'vendor'), ''), p->>'payment_method',
          nullif(trim(p->>'reference'), ''), nullif(p->>'receipt_url', ''), v_uid, (p->>'idempotency_key')::uuid)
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

create or replace function public.review_expense(p_id uuid, p_decision text, p_remarks text) returns void
language plpgsql security definer set search_path = public as $$
declare v_t public.expense_transactions%rowtype; v_uid uuid := auth.uid();
begin
  if p_decision not in ('reviewed','rejected') then raise exception 'Invalid decision'; end if;
  if p_decision = 'rejected' and coalesce(trim(p_remarks), '') = '' then raise exception 'Remarks are required when rejecting'; end if;
  select * into v_t from public.expense_transactions where id = p_id for update;
  if not found or v_t.status <> 'pending' then raise exception 'Only pending expenses can be reviewed'; end if;
  if not (public._has_permission(v_uid, 'financial_management', 'approve')
          or (v_t.event_id is not null and public._has_event_permission(v_uid, v_t.event_id, 'review_expenses'))) then
    raise exception 'Permission denied: review expenses' using errcode = '42501';
  end if;
  if v_t.submitted_by = v_uid then raise exception 'You cannot review your own expense' using errcode = '42501'; end if;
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
  if v_t.submitted_by = v_uid then raise exception 'You cannot approve your own expense' using errcode = '42501'; end if;
  if v_t.reviewed_by = v_uid then raise exception 'The reviewer and the approver must be different people' using errcode = '42501'; end if;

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

create or replace function public.withdraw_expense(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_t public.expense_transactions%rowtype;
begin
  select * into v_t from public.expense_transactions where id = p_id for update;
  if not found or v_t.submitted_by <> auth.uid() then raise exception 'Only the submitter can withdraw' using errcode = '42501'; end if;
  if v_t.status <> 'pending' then raise exception 'Only pending expenses can be withdrawn'; end if;
  perform set_config('welfarehub.txn_rpc', 'on', true);
  update public.expense_transactions set status = 'withdrawn' where id = p_id;
  perform set_config('welfarehub.txn_rpc', 'off', true);
  insert into public.expense_approvals (expense_id, action, user_id) values (p_id, 'withdrawn', auth.uid());
end $$;

-- Controlled correction of an APPROVED transaction
create or replace function public.submit_correction(p_kind text, p_original uuid, p jsonb, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('financial_management', 'edit'); v_id uuid; v_status text; v_event uuid;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required for corrections'; end if;
  if p_kind = 'expense' then
    select status, event_id into v_status, v_event from public.expense_transactions where id = p_original;
    if v_status is distinct from 'approved' then raise exception 'Only approved expenses can be corrected'; end if;
    insert into public.expense_transactions (category_id, event_id, game_id, activity_id, amount, expense_date, description, vendor,
                                             payment_method, reference, receipt_url, submitted_by, correction_of, correction_reason, idempotency_key)
    select coalesce(nullif(p->>'category_id', '')::uuid, o.category_id), o.event_id, o.game_id, o.activity_id,
           round(coalesce(nullif(p->>'amount', '')::numeric, o.amount), 2), coalesce(nullif(p->>'expense_date', '')::date, o.expense_date),
           coalesce(nullif(trim(p->>'description'), ''), o.description), coalesce(nullif(trim(p->>'vendor'), ''), o.vendor),
           coalesce(nullif(p->>'payment_method', ''), o.payment_method), o.reference, coalesce(nullif(p->>'receipt_url', ''), o.receipt_url),
           v_uid, o.id, trim(p_reason), gen_random_uuid()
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
