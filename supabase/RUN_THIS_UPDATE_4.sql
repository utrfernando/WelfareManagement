-- UGA Arena update 4: run this whole file once in the Supabase SQL Editor.
-- Adds the UGA Carrom Tournament (25 Sep 2026) and the Travel Trade Sports Club Cricket Tournament (5 Sep 2026)
-- with their budgets and expenses from Expenses - Welfare.xlsx. Refuses to run twice.

-- =====================================================================
-- One-off import from "Expenses - Welfare.xlsx":
--   * UGA Carrom Tournament 2026 (25 Sep 2026)                  Rs 47,406
--   * Travel Trade Sports Club Cricket Tournament 2026           Rs 79,440
--       welfare fund Rs 26,840 + company-paid Rs 52,600 (recorded as
--       "Company Contribution" income to the event)
--   * General: Cricket Indoor Inspect - Monthly Event            Rs    600
-- Every row becomes an approved cash expense recorded by the Super Admin.
-- Refuses to run twice.
-- =====================================================================
do $import$
declare
  v_match  date := date '2026-09-05';   -- cricket match date (5 Sep 2026)
  v_sa     uuid;
  v_cat    uuid;
  v_carrom uuid;
  v_crick  uuid;
  r        record;
  v_exp    uuid;
  v_inc    uuid;
begin
  if exists (select 1 from public.events where name in ('UGA Carrom Tournament 2026', 'Travel Trade Sports Club Cricket Tournament 2026')) then
    raise exception 'The carrom and cricket events have already been imported';
  end if;
  select u.id into v_sa from public.users u join public.system_roles sr on sr.id = u.system_role_id
   where sr.key = 'super_admin' and u.status = 'active' limit 1;
  if v_sa is null then raise exception 'Create the Super Admin account first'; end if;
  select id into v_cat from public.event_categories where kind = 'general' and is_active order by created_at limit 1;

  -- categories this sheet needs that the defaults do not have
  insert into public.transaction_categories (type, name, ledger) values
    ('income', 'Company Contribution', 'event'), ('expense', 'Staff Activities', 'general')
  on conflict do nothing;

  -- events ---------------------------------------------------------------
  insert into public.events (name, category_id, kind, description, start_date, end_date, status, is_public, allocated_budget, created_by)
  values ('UGA Carrom Tournament 2026', v_cat, 'general', 'Staff carrom tournament.', date '2026-09-25', date '2026-09-25', 'completed', true, 47406, v_sa)
  returning id into v_carrom;
  insert into public.events (name, category_id, kind, description, start_date, end_date, status, is_public, allocated_budget, expected_income, created_by)
  values ('Travel Trade Sports Club Cricket Tournament 2026', v_cat, 'general',
          'Our team at the Travel Trade Sports Club cricket tournament. Jerseys and registration were paid by the company; food, water and balls by the welfare fund.',
          v_match, v_match, 'completed', true, 79440, 52600, v_sa)
  returning id into v_crick;

  insert into public.event_budget_lines (event_id, category, description, amount) values
    (v_carrom, 'Tournament', 'Carrom boards, trophies, powder, stickers, transport', 33001),
    (v_carrom, 'Food & Beverage', 'Snacks, cake, chocolate powder, manioc chips', 14405),
    (v_crick,  'Welfare budget', 'Breakfast, lunch, water, balls', 26840),
    (v_crick,  'Company budget', 'Cricket jerseys and registration fee', 52600);

  -- expenses (approved; the Super Admin is submitter, reviewer and approver) ---
  for r in
    select * from (values
      (v_carrom, 'Sports Equipment',    date '2026-09-25', 'Carrom boards',                       25000::numeric, null::text),
      (v_carrom, 'Prizes & Awards',     date '2026-09-18', 'Trophies',                             3851, null),
      (v_carrom, 'Game Materials',      date '2026-09-23', 'Carrom powder',                         700, null),
      (v_carrom, 'Prizes & Awards',     date '2026-09-25', 'Stickers for trophies',                 350, null),
      (v_carrom, 'Transport',           date '2026-09-25', 'Carrom board transport',               3100, null),
      (v_carrom, 'Food & Refreshments', date '2026-09-25', 'Snacks for 2 coordinators',            2000, null),
      (v_carrom, 'Food & Refreshments', date '2026-09-25', 'Cake',                                 8400, null),
      (v_carrom, 'Food & Refreshments', date '2026-09-25', '2 chocolate powders',                  2505, null),
      (v_carrom, 'Food & Refreshments', date '2026-09-25', 'Manioc chips',                         1500, null),
      (v_crick,  'Food & Refreshments', v_match,           'Breakfast (16)',                       6880, null),
      (v_crick,  'Food & Refreshments', v_match,           'Lunch (24)',                          12000, null),
      (v_crick,  'Food & Refreshments', v_match,           'Water (20)',                           1920, 'Food City'),
      (v_crick,  'Food & Refreshments', v_match,           'Water (7)',                            2140, 'Chathuni Bojun Hala'),
      (v_crick,  'Food & Refreshments', v_match,           'Water (19)',                           1900, null),
      (v_crick,  'Sports Equipment',    v_match,           'Cricket balls (3)',                    2000, null),
      (v_crick,  'Sports Equipment',    v_match,           'Cricket jerseys (14) - company paid', 25600, null),
      (v_crick,  'Other Event Expense', v_match,           'Registration fee (2) - company paid', 27000, null),
      (null,     'Staff Activities',    v_match,           'Cricket indoor inspect - monthly event', 600, null)
    ) t(event_id, cat, d, descr, amount, vendor)
  loop
    insert into public.expense_transactions (category_id, event_id, amount, expense_date, description, vendor, payment_method,
                                             submitted_by, status, reviewed_by, reviewed_at, approved_by, approved_at, remarks, idempotency_key)
    values ((select id from public.transaction_categories where type = 'expense' and name = r.cat), r.event_id, r.amount, r.d, r.descr, r.vendor, 'cash',
            v_sa, 'approved', v_sa, now(), v_sa, now(), 'Imported from Expenses - Welfare.xlsx', gen_random_uuid())
    returning id into v_exp;
    insert into public.expense_approvals (expense_id, action, user_id, remarks) values
      (v_exp, 'submitted', v_sa, 'Imported from Expenses - Welfare.xlsx'), (v_exp, 'approved', v_sa, 'Imported: already paid');
  end loop;

  -- the company's share of the cricket costs -------------------------------
  insert into public.income_transactions (category_id, event_id, amount, txn_date, description, payment_method, recorded_by, status,
                                          approved_by, approved_at, remarks, idempotency_key)
  values ((select id from public.transaction_categories where type = 'income' and name = 'Company Contribution'), v_crick, 52600, v_match,
          'Company paid the cricket jerseys (Rs 25,600) and registration fee (Rs 27,000)', 'other', v_sa, 'approved', v_sa, now(),
          'Imported from Expenses - Welfare.xlsx', gen_random_uuid())
  returning id into v_inc;
  insert into public.expense_approvals (income_id, action, user_id, remarks) values (v_inc, 'recorded', v_sa, 'Imported from Expenses - Welfare.xlsx');

  raise notice 'Imported: carrom Rs 47,406, cricket Rs 79,440 (company Rs 52,600), general Rs 600';
end
$import$;
