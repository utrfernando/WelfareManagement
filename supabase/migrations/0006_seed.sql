-- =====================================================================
-- WelfareHub 0006 : seed data (roles, positions, permissions, categories)
-- Safe to edit afterwards from the app (Access Control / Settings).
-- =====================================================================

insert into public.system_roles (key, name, description, level, is_system) values
  ('super_admin',     'Super Admin',     'Full control of the platform. Exactly one account.', 1, true),
  ('admin',           'Welfare Admin',   'Runs day-to-day operations; manages non-admin users.', 2, true),
  ('finance_manager', 'Finance Manager', 'Records income, reviews and approves expenses, reports.', 3, true),
  ('event_manager',   'Event Manager',   'Runs the events they are assigned to.', 3, true),
  ('sales_staff',     'Sales Staff',     'Handles merchandise orders and cash payments.', 3, true),
  ('staff',           'Staff',           'Default for new accounts. Access comes from position or assignments.', 3, true);

-- Welfare hierarchy
with p as (
  insert into public.welfare_positions (name, sort_order, max_holders, description) values
    ('President', 10, 1, 'Head of the welfare committee'),
    ('Vice President', 20, 1, null),
    ('Secretary', 30, 1, 'Members, meetings and committee records'),
    ('Assistant Secretary', 40, 1, null),
    ('Treasurer', 50, 1, 'Custodian of welfare finances'),
    ('Assistant Treasurer', 60, 1, null),
    ('Committee Member', 70, null, null)
  returning id, name)
select 1;
update public.welfare_positions c set reports_to = p.id from public.welfare_positions p
 where p.name = 'President' and c.name in ('Vice President','Secretary','Treasurer','Committee Member');
update public.welfare_positions c set reports_to = p.id from public.welfare_positions p
 where p.name = 'Secretary' and c.name = 'Assistant Secretary';
update public.welfare_positions c set reports_to = p.id from public.welfare_positions p
 where p.name = 'Treasurer' and c.name = 'Assistant Treasurer';

-- Permission catalogue: every module × every action
insert into public.permissions (module, action)
select m, a from unnest(array[
  'dashboard','members','committees','events','awurudu','uga_battle','financial_management','income_transactions',
  'expense_transactions','expense_approvals','sponsors','merchandise','orders','payments','inventory','reports',
  'user_management','system_settings','audit_logs']) m
cross join unnest(array['view','create','edit','delete','approve','export']) a;

-- helper used only while seeding: grants 'module.action' or 'module.*'
create function public._seed_grant(p_kind text, p_name text, p_perms text[]) returns void language plpgsql as $$
declare v_role uuid; v_pos uuid;
begin
  if p_kind = 'role' then select id into v_role from public.system_roles where key = p_name;
  else select id into v_pos from public.welfare_positions where name = p_name; end if;
  insert into public.role_permissions (role_id, position_id, permission_id)
  select v_role, v_pos, p.id from public.permissions p
   where exists (select 1 from unnest(p_perms) g
                  where g = p.module || '.' || p.action or g = p.module || '.*')
  on conflict do nothing;
end $$;

select public._seed_grant('role', 'admin', array[
  'dashboard.view','members.*','committees.view','committees.create','committees.edit',
  'events.*','awurudu.*','uga_battle.*','sponsors.*','merchandise.*','orders.*','payments.view','payments.create',
  'inventory.*','financial_management.view','income_transactions.view','expense_transactions.view','expense_transactions.create',
  'reports.view','reports.export','user_management.view','user_management.create','user_management.edit','user_management.delete',
  'system_settings.view']);
select public._seed_grant('role', 'finance_manager', array[
  'dashboard.view','financial_management.*','income_transactions.*','expense_transactions.*',
  'expense_approvals.view','expense_approvals.approve','expense_approvals.export','reports.*',
  'payments.view','payments.approve','payments.export','orders.view','inventory.view',
  'events.view','awurudu.view','uga_battle.view','sponsors.view']);
select public._seed_grant('role', 'event_manager', array['dashboard.view','sponsors.view']);
select public._seed_grant('role', 'sales_staff', array[
  'dashboard.view','merchandise.view','orders.view','orders.create','orders.edit','payments.view','payments.create','inventory.view']);
select public._seed_grant('role', 'staff', array['dashboard.view']);

select public._seed_grant('position', 'President', array[
  'dashboard.view','members.view','committees.view','committees.approve','events.view','awurudu.view','uga_battle.view',
  'financial_management.view','expense_approvals.view','expense_approvals.approve','income_transactions.view',
  'income_transactions.approve','reports.view','reports.export','sponsors.view']);
select public._seed_grant('position', 'Vice President', array[
  'dashboard.view','members.view','committees.view','events.view','events.create','events.edit',
  'awurudu.view','awurudu.edit','uga_battle.view','uga_battle.edit','financial_management.view','reports.view','sponsors.view']);
select public._seed_grant('position', 'Secretary', array[
  'dashboard.view','members.view','members.create','members.edit','members.export','members.approve',
  'committees.view','committees.create','committees.edit','events.view','events.create','events.edit',
  'awurudu.view','awurudu.create','awurudu.edit','uga_battle.view','uga_battle.create','uga_battle.edit',
  'sponsors.view','sponsors.create','sponsors.edit','reports.view']);
select public._seed_grant('position', 'Assistant Secretary', array[
  'dashboard.view','members.view','members.create','members.edit','committees.view','events.view','events.create',
  'awurudu.view','uga_battle.view','sponsors.view']);
select public._seed_grant('position', 'Treasurer', array[
  'dashboard.view','financial_management.view','financial_management.create','financial_management.edit',
  'financial_management.approve','financial_management.export','income_transactions.view','income_transactions.create',
  'income_transactions.edit','income_transactions.approve','income_transactions.export','expense_transactions.view',
  'expense_transactions.create','expense_transactions.edit','expense_transactions.export','expense_approvals.view',
  'payments.view','payments.create','payments.approve','payments.export','reports.view','reports.create','reports.export',
  'orders.view','inventory.view','events.view','awurudu.view','uga_battle.view','sponsors.view']);
select public._seed_grant('position', 'Assistant Treasurer', array[
  'dashboard.view','financial_management.view','income_transactions.view','income_transactions.create',
  'expense_transactions.view','expense_transactions.create','payments.view','payments.create','reports.view','events.view']);
select public._seed_grant('position', 'Committee Member', array[
  'dashboard.view','members.view','committees.view','events.view','awurudu.view','uga_battle.view']);

drop function public._seed_grant(text, text, text[]);

-- Event categories and the two flagship events
insert into public.event_categories (name, kind, description) values
  ('Awurudu Uthsawaya', 'awurudu', 'Sinhala & Tamil New Year festival with traditional games'),
  ('UGA Battle (Sports Meet)', 'sports', 'Inter-house sports meet'),
  ('Welfare Activity', 'general', 'Outings, donations, celebrations and other activities');

insert into public.events (name, category_id, description, start_date, end_date, status, is_public, is_featured)
select 'Awurudu Uthsawaya 2027', id, 'Our annual Sinhala & Tamil New Year celebration.', date '2027-04-17', date '2027-04-17', 'planning', true, true
  from public.event_categories where kind = 'awurudu';
insert into public.events (name, category_id, description, start_date, end_date, status, is_public, is_featured)
select 'UGA Battle 2027', id, 'The inter-house sports meet.', date '2027-08-14', date '2027-08-15', 'planning', true, true
  from public.event_categories where kind = 'sports';

insert into public.event_games (event_id, name, kind, category, format)
select e.id, g.name, 'game', g.cat, g.fmt from public.events e,
  (values ('Kana Mutti','Traditional','individual'), ('Kotta Pora','Traditional','individual'), ('Tug of War','Team games','team'),
          ('Pillow Fighting','Traditional','individual'), ('Bun Eating','Fun','individual'), ('Sack Race','Races','individual')) g(name, cat, fmt)
 where e.kind = 'awurudu';
insert into public.event_games (event_id, name, kind, category, format)
select e.id, g.name, 'sport', g.cat, g.fmt from public.events e,
  (values ('Cricket','Team sports','team'), ('Volleyball','Team sports','team'), ('Football','Team sports','team'),
          ('100m Sprint','Athletics','individual'), ('4x100m Relay','Athletics','team'), ('Carrom','Indoor','individual')) g(name, cat, fmt)
 where e.kind = 'sports';

-- Finance categories (merchandise sales are NOT an income category: they come from orders)
insert into public.transaction_categories (type, name, ledger) values
  ('income', 'Sponsorship', 'event'), ('income', 'Ticket Sales', 'event'), ('income', 'Registration Fees', 'event'),
  ('income', 'Event Donations', 'event'), ('income', 'Other Event Income', 'event'),
  ('income', 'Company Grant', 'general'), ('income', 'General Donations', 'general'), ('income', 'Other Income', 'general'),
  ('income', 'Membership Fees', 'membership'),
  ('expense', 'Venue & Decorations', 'event'), ('expense', 'Food & Refreshments', 'event'), ('expense', 'Prizes & Awards', 'event'),
  ('expense', 'Sports Equipment', 'event'), ('expense', 'Game Materials', 'event'), ('expense', 'Transport', 'event'),
  ('expense', 'Printing & Promotion', 'event'), ('expense', 'Other Event Expense', 'event'),
  ('expense', 'Welfare Assistance', 'general'), ('expense', 'Administration', 'general'), ('expense', 'Bank Charges', 'general'),
  ('expense', 'Merchandise Packaging & Delivery', 'merchandise_operating'), ('expense', 'Merchandise Marketing', 'merchandise_operating'),
  ('expense', 'Merchandise Stock Purchase', 'inventory_purchase');

insert into public.product_categories (name, slug, sort_order) values
  ('T-shirts','t-shirts',10), ('Jerseys','jerseys',20), ('Caps','caps',30), ('Mugs','mugs',40),
  ('Water Bottles','water-bottles',50), ('Hoodies','hoodies',60), ('Accessories','accessories',70), ('Other Merchandise','other',80);

insert into public.system_settings (key, value, is_public) values
  ('org_name', '"Company Welfare Association"', true),
  ('org_tagline', '"Looking after each other, together."', true),
  ('org_about', '"We are the welfare association of our company: we organise celebrations, sports, support for colleagues in need and official merchandise."', true),
  ('contact', '{"email":"","phone":"","address":""}', true),
  ('bank_details', '{"bank":"","branch":"","account_name":"","account_no":"","instructions":"Use your order number as the payment reference."}', true),
  ('currency', '"LKR"', true),
  ('financial_year_start_month', '4', true),
  ('require_expense_review', 'true', false),
  ('order_reservation_hours', '72', false),
  ('customer_cancel_statuses', '["pending"]', true),
  ('card_payments_enabled', 'false', true);
