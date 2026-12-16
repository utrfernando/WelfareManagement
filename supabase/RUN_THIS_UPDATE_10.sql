-- =====================================================================
-- UGA Arena 0018 : several welfare associations in one system
--
--   All Properties  (group welfare covering Head Office + every property)
--   Head Office, Uga Ulagalla, Jungle Beach, The Bay, Chena Huts,
--   Uga Riva, Uga Halloowella, Uga Prava, Uga Ghiri
--
-- * Members, committee terms, events, income, expenses, staff-sale orders and
--   stock issues belong to one property. Everything that existed before is Head Office.
-- * People see and change only their own property's records. The Super Admin and
--   anyone given "all properties" see every property.
-- * All Properties events are visible to staff everywhere; their money is not.
-- * Roles, positions, categories, products and stock stay shared.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Properties
-- ---------------------------------------------------------------------
create table if not exists public.properties (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[A-Z0-9]{2,8}$'),
  name       text not null unique,
  kind       text not null default 'property' check (kind in ('group','head_office','property')),
  is_active  boolean not null default true,
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
create unique index if not exists properties_one_group on public.properties ((true)) where kind = 'group';
create unique index if not exists properties_one_ho on public.properties ((true)) where kind = 'head_office';
insert into public.properties (code, name, kind, sort_order) values
  ('GRP', 'All Properties', 'group', 0), ('HO', 'Head Office', 'head_office', 1),
  ('ULA', 'Uga Ulagalla', 'property', 2), ('JB', 'Jungle Beach', 'property', 3), ('BAY', 'The Bay', 'property', 4),
  ('CHENA', 'Chena Huts', 'property', 5), ('RIVA', 'Uga Riva', 'property', 6), ('HALL', 'Uga Halloowella', 'property', 7),
  ('PRAVA', 'Uga Prava', 'property', 8), ('GHIRI', 'Uga Ghiri', 'property', 9)
on conflict (code) do nothing;
alter table public.properties enable row level security;
grant select on public.properties to authenticated;
drop policy if exists properties_read on public.properties;
create policy properties_read on public.properties for select to authenticated using (true);
drop trigger if exists properties_audit on public.properties;
create trigger properties_audit after insert or update or delete on public.properties for each row execute function public._audit_row();

create or replace function public._head_office() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.properties where kind = 'head_office' limit 1;
$$;
create or replace function public._is_group(p_property uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.properties where id = p_property and kind = 'group');
$$;

-- ---------------------------------------------------------------------
-- Users belong to a property; "all_properties" widens what they see
-- ---------------------------------------------------------------------
alter table public.users add column if not exists property_id uuid not null default public._head_office() references public.properties(id);
alter table public.users add column if not exists all_properties boolean not null default false;

-- the signed-in person's property (Head Office for guests / SQL editor)
create or replace function public._my_property() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  select property_id into v from public.users where id = auth.uid();
  return coalesce(v, public._head_office());
end $$;
-- new accounts: the creating admin's property (Head Office for self-registration)
alter table public.users alter column property_id set default public._my_property();

create or replace function public._all_scope(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users u where u.id = p_user and u.status = 'active' and u.all_properties)
      or public._is_super_admin(p_user);
$$;
create or replace function public._in_scope(p_user uuid, p_property uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users u where u.id = p_user and u.status = 'active'
                   and (u.property_id = p_property or u.all_properties))
      or public._is_super_admin(p_user);
$$;
create or replace function public.in_scope(p_property uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public._in_scope(auth.uid(), p_property);
$$;

-- ---------------------------------------------------------------------
-- Property on every welfare record (existing rows become Head Office)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['welfare_members','committee_terms','events','income_transactions','expense_transactions','orders','counter_stock_issues'] loop
    -- the default fills existing rows without an UPDATE (finance records refuse updates by design)
    execute format('alter table public.%I add column if not exists property_id uuid not null default public._head_office() references public.properties(id)', t);
    execute format('alter table public.%I alter column property_id set default public._my_property()', t);
    execute format('create index if not exists %I on public.%I (property_id)', t || '_property_idx', t);
  end loop;
end $$;

-- each property has its own committee terms, with one active term per property
alter table public.committee_terms drop constraint if exists committee_terms_name_key;
create unique index if not exists committee_terms_property_name on public.committee_terms (property_id, lower(name));
drop index if exists public.committee_terms_one_active;
create unique index if not exists committee_terms_one_active_per_property on public.committee_terms (property_id) where status = 'active';

-- ---------------------------------------------------------------------
-- Writes are limited to your own property (checked in the database)
-- ---------------------------------------------------------------------
-- money linked to an event belongs to the event's property; corrections and copies keep the original's
create or replace function public._txn_property() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.event_id is not null then
    select property_id into new.property_id from public.events where id = new.event_id;
  elsif tg_op = 'INSERT' and new.correction_of is not null then
    execute format('select property_id from public.%I where id = $1', tg_table_name) into new.property_id using new.correction_of;
  end if;
  return new;
end $$;
drop trigger if exists a_income_property on public.income_transactions;
create trigger a_income_property before insert or update of event_id, property_id on public.income_transactions for each row execute function public._txn_property();
drop trigger if exists a_expense_property on public.expense_transactions;
create trigger a_expense_property before insert or update of event_id, property_id on public.expense_transactions for each row execute function public._txn_property();

create or replace function public._event_copy_property() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.duplicated_from is not null then
    select property_id into new.property_id from public.events where id = new.duplicated_from;
  end if;
  return new;
end $$;
drop trigger if exists a_event_copy_property on public.events;
-- a new event joins the active committee term of its own property
create or replace function public._events_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_kind text;
begin
  select kind into v_kind from public.event_categories where id = new.category_id;
  if v_kind is null then raise exception 'Unknown event category'; end if;
  if tg_op = 'UPDATE' and v_kind <> old.kind and not public._is_super_admin(auth.uid()) then
    raise exception 'Only the Super Admin can move an event to a different event type';
  end if;
  new.kind := v_kind;
  if tg_op = 'INSERT' then
    new.slug := coalesce(nullif(new.slug, ''),
      trim(both '-' from regexp_replace(lower(new.name), '[^a-z0-9]+', '-', 'g')) || '-' || substr(md5(random()::text), 1, 5));
    new.committee_term_id := coalesce(new.committee_term_id,
      (select id from public.committee_terms where status = 'active' and property_id = new.property_id));
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger a_event_copy_property before insert on public.events for each row execute function public._event_copy_property();

create or replace function public._may_write_property(p_user uuid, p_property uuid, p_row jsonb) returns boolean
language sql stable security definer set search_path = public as $$
  select public._in_scope(p_user, p_property)
      or (p_row ? 'event_id' and p_row->>'event_id' is not null
          and public._has_event_permission(p_user, (p_row->>'event_id')::uuid, 'view'));
$$;

create or replace function public._property_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if tg_op <> 'DELETE' then
    -- notifications sent later in this transaction go to people at this property
    perform set_config('arena.property', new.property_id::text, true);
  end if;
  -- SQL editor, guests and shop customers are checked by their own functions
  if v_uid is null or not exists (select 1 from public.users where id = v_uid) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op in ('UPDATE','DELETE') and not public._may_write_property(v_uid, old.property_id, to_jsonb(old)) then
    raise exception 'This record belongs to another property' using errcode = '42501';
  end if;
  if tg_op in ('INSERT','UPDATE') and not public._may_write_property(v_uid, new.property_id, to_jsonb(new)) then
    raise exception 'You can only add records for your own property' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['welfare_members','committee_terms','events','income_transactions','expense_transactions','orders','counter_stock_issues'] loop
    execute format('drop trigger if exists b_property_guard on public.%I', t);
    execute format('create trigger b_property_guard before insert or update or delete on public.%I for each row execute function public._property_guard()', t);
  end loop;
end $$;

-- accounts: only within your scope; only the Super Admin grants "all properties"
create or replace function public._users_property_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (select 1 from public.users where id = v_uid) or public._is_super_admin(v_uid) then return new; end if;
  if new.all_properties is distinct from old.all_properties then
    raise exception 'Only the Super Admin can give access to all properties' using errcode = '42501';
  end if;
  if new.id <> v_uid and not public._in_scope(v_uid, old.property_id) then
    raise exception 'This account belongs to another property' using errcode = '42501';
  end if;
  if new.property_id is distinct from old.property_id and not public._in_scope(v_uid, new.property_id) then
    raise exception 'You can only move accounts to your own property' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists b_users_property_guard on public.users;
create trigger b_users_property_guard before update on public.users for each row execute function public._users_property_guard();

-- ---------------------------------------------------------------------
-- Notifications go to people at the record's property
-- ---------------------------------------------------------------------
create or replace function public._notify_permission(p_module text, p_action text, p_type text, p_title text,
                                                      p_body text, p_link text, p_dedupe text default null, p_exclude uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_prop uuid := nullif(current_setting('arena.property', true), '')::uuid;
begin
  insert into public.notifications (user_id, type, title, body, link, dedupe_key)
  select u.id, p_type, p_title, p_body, p_link, p_dedupe
    from public.users u
   where u.status = 'active' and u.id is distinct from p_exclude
     and public._has_permission(u.id, p_module, p_action)
     and (v_prop is null or public._in_scope(u.id, v_prop) or (p_action = 'view' and public._is_group(v_prop)))
  on conflict do nothing;
end $$;

-- ---------------------------------------------------------------------
-- Event access: own property; All Properties events are visible to everyone
-- ---------------------------------------------------------------------
create or replace function public._has_event_permission(p_user uuid, p_event uuid, p_perm text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_kind text; v_coord uuid; v_prop uuid;
begin
  if p_user is null or not exists (select 1 from public.users where id = p_user and status = 'active') then return false; end if;
  if public._is_super_admin(p_user) then return true; end if;
  select kind, coordinator_id, property_id into v_kind, v_coord, v_prop from public.events where id = p_event;
  if not found then return false; end if;

  -- the event coordinator runs the event but never approves its money
  if v_coord = p_user and p_perm in ('view','manage','manage_participants','manage_sponsors','submit_expenses','record_income','view_finance') then
    return true;
  end if;

  -- module-wide permissions apply within the person's property (and to viewing group events)
  if public._in_scope(p_user, v_prop) or (p_perm = 'view' and public._is_group(v_prop)) then
    if p_perm = 'view' and public._event_module_perm(p_user, v_kind, 'view') then return true; end if;
    if p_perm in ('manage','manage_participants') and public._event_module_perm(p_user, v_kind, 'edit') then return true; end if;
    if p_perm = 'manage_sponsors' and (public._event_module_perm(p_user, v_kind, 'edit') or public._has_permission(p_user, 'sponsors', 'edit')) then return true; end if;
    if p_perm = 'submit_expenses' and public._has_permission(p_user, 'expense_transactions', 'create') and public._event_module_perm(p_user, v_kind, 'view') then return true; end if;
    if p_perm = 'record_income' and public._has_permission(p_user, 'income_transactions', 'create') and public._event_module_perm(p_user, v_kind, 'view') then return true; end if;
    if p_perm = 'review_expenses' and public._has_permission(p_user, 'financial_management', 'approve') then return true; end if;
    if p_perm = 'approve_expenses' and public._has_permission(p_user, 'expense_approvals', 'approve') then return true; end if;
    if p_perm = 'view_finance' and (public._has_permission(p_user, 'financial_management', 'view') or public._has_permission(p_user, 'reports', 'view')) then return true; end if;
  end if;

  -- event-specific assignment (works across properties)
  return exists (
    select 1 from public.user_event_assignments a
      left join public.event_permissions ep on ep.assignment_id = a.id
     where a.user_id = p_user and a.event_id = p_event
       and (p_perm = 'view'
            or ep.permission = p_perm
            or (ep.permission = 'manage' and p_perm in ('manage_participants','manage_sponsors'))));
end $$;

-- ---------------------------------------------------------------------
-- Read rules
-- ---------------------------------------------------------------------
drop policy if exists users_read on public.users;
create policy users_read on public.users for select to authenticated
  using (id = auth.uid() or (public.is_active_user() and public.in_scope(property_id)));

-- the All Properties committee works across the company, so its people see every member
create or replace function public._member_visible(p_property uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.in_scope(p_property) or public._is_group(public._my_property());
$$;
drop policy if exists members_read on public.welfare_members;
create policy members_read on public.welfare_members for select to authenticated
  using ((public.has_permission('members','view') and public._member_visible(property_id))
         or id = (select welfare_member_id from public.users where id = auth.uid())
         or exists (select 1 from public.committee_assignments a join public.committee_terms t on t.id = a.term_id
                     where a.member_id = welfare_members.id and public.is_active_user()
                       and (public.in_scope(t.property_id) or public._is_group(t.property_id))));

drop policy if exists terms_read on public.committee_terms;
create policy terms_read on public.committee_terms for select to authenticated
  using (public.is_active_user() and (public.in_scope(property_id) or public._is_group(property_id)));
drop policy if exists assign_read on public.committee_assignments;
create policy assign_read on public.committee_assignments for select to authenticated
  using (public.is_active_user() and exists (select 1 from public.committee_terms t where t.id = term_id
                                              and (public.in_scope(t.property_id) or public._is_group(t.property_id))));

drop policy if exists income_read on public.income_transactions;
create policy income_read on public.income_transactions for select to authenticated using (
  public.is_active_user() and (
       recorded_by = auth.uid()
    or (public.in_scope(property_id) and (
           public.has_permission('financial_management','view')
        or public.has_permission('income_transactions','view')
        or (status = 'approved' and public.has_permission('reports','view'))))
    or (event_id is not null and public.has_event_permission(event_id, 'view_finance'))));

drop policy if exists expense_read on public.expense_transactions;
create policy expense_read on public.expense_transactions for select to authenticated using (
  public.is_active_user() and (
       submitted_by = auth.uid()
    or (public.in_scope(property_id) and (
           public.has_permission('financial_management','view')
        or public.has_permission('expense_transactions','view')
        or public.has_permission('expense_approvals','view')
        or (status = 'approved' and public.has_permission('reports','view'))))
    or (event_id is not null and (public.has_event_permission(event_id, 'view_finance')
                                  or public.has_event_permission(event_id, 'review_expenses')
                                  or public.has_event_permission(event_id, 'approve_expenses')))));

drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select to authenticated
  using ((public.has_permission('orders','view') and public.in_scope(property_id))
         or customer_id in (select id from public.customers where auth_user_id = auth.uid()));
drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments for select to authenticated
  using ((public.has_permission('payments','view') and exists (select 1 from public.orders o where o.id = order_id and public.in_scope(o.property_id)))
         or exists (select 1 from public.orders o join public.customers c on c.id = o.customer_id
                     where o.id = order_id and c.auth_user_id = auth.uid()));
drop policy if exists refunds_read on public.order_refunds;
create policy refunds_read on public.order_refunds for select to authenticated
  using ((public.has_permission('payments','view') or public.has_permission('financial_management','view'))
         and exists (select 1 from public.orders o where o.id = order_id and public.in_scope(o.property_id)));
drop policy if exists csi_read on public.counter_stock_issues;
create policy csi_read on public.counter_stock_issues for select to authenticated
  using ((public.has_permission('orders','view') or public.has_permission('inventory','view')) and public.in_scope(property_id));

drop policy if exists audit_read on public.audit_logs;
create policy audit_read on public.audit_logs for select to authenticated
  using ((public.has_permission('audit_logs','view') or (public.has_permission('user_management','view') and entity_type is distinct from 'super_admin_transfers'))
         and (public._all_scope(auth.uid()) or user_id = auth.uid()
              or exists (select 1 from public.users u where u.id = audit_logs.user_id and public.in_scope(u.property_id))));

-- ---------------------------------------------------------------------
-- Session: which property I am in and which I can see
-- ---------------------------------------------------------------------
create or replace function public.my_access() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_perms jsonb; v_events jsonb; v_pos jsonb; v_props jsonb;
begin
  if v_uid is null then return null; end if;
  select coalesce(jsonb_agg(p.module || '.' || p.action), '[]'::jsonb) into v_perms
    from public.permissions p where public._has_permission(v_uid, p.module, p.action);
  select coalesce(jsonb_agg(jsonb_build_object('event_id', a.event_id, 'permission', ep.permission)), '[]'::jsonb) into v_events
    from public.user_event_assignments a join public.event_permissions ep on ep.assignment_id = a.id
   where a.user_id = v_uid;
  select coalesce(jsonb_agg(jsonb_build_object('position', wp.name, 'term', t.name, 'end_date', coalesce(a.end_date, t.end_date))), '[]'::jsonb)
    into v_pos
    from public.users u
    join public.committee_assignments a on a.member_id = u.welfare_member_id and a.is_active
    join public.committee_terms t on t.id = a.term_id and t.status = 'active'
    join public.welfare_positions wp on wp.id = a.position_id
   where u.id = v_uid and current_date between coalesce(a.start_date, t.start_date) and coalesce(a.end_date, t.end_date);
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'kind', p.kind) order by p.sort_order, p.name), '[]'::jsonb)
    into v_props from public.properties p where p.is_active and public._in_scope(v_uid, p.id);
  return jsonb_build_object(
    'user', (select to_jsonb(u) || jsonb_build_object('role_key', r.key, 'role_name', r.name, 'role_level', r.level)
               from public.users u join public.system_roles r on r.id = u.system_role_id where u.id = v_uid),
    'customer', (select to_jsonb(c) from public.customers c where c.auth_user_id = v_uid),
    'is_super_admin', public._is_super_admin(v_uid),
    'permissions', v_perms,
    'event_permissions', v_events,
    'positions', v_pos,
    'property', (select jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'kind', p.kind)
                   from public.properties p join public.users u on u.property_id = p.id where u.id = v_uid),
    'all_properties', public._all_scope(v_uid),
    'properties', v_props);
end $$;

-- ---------------------------------------------------------------------
-- Properties are managed by the Super Admin
-- ---------------------------------------------------------------------
create or replace function public.upsert_property(p_id uuid, p_code text, p_name text, p_active boolean, p_sort int default 100) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_kind text;
begin
  perform public._require_super_admin();
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Property name is required'; end if;
  if upper(trim(p_code)) !~ '^[A-Z0-9]{2,8}$' then raise exception 'Code must be 2-8 letters or numbers'; end if;
  if p_id is null then
    insert into public.properties (code, name, kind, is_active, sort_order) values (upper(trim(p_code)), trim(p_name), 'property', coalesce(p_active, true), coalesce(p_sort, 100))
    returning id into v_id;
    return v_id;
  end if;
  select kind into v_kind from public.properties where id = p_id;
  if v_kind is null then raise exception 'Property not found'; end if;
  if v_kind <> 'property' and not coalesce(p_active, true) then raise exception 'Head Office and All Properties cannot be deactivated'; end if;
  update public.properties set code = upper(trim(p_code)), name = trim(p_name), is_active = coalesce(p_active, true), sort_order = coalesce(p_sort, sort_order)
   where id = p_id;
  return p_id;
end $$;

-- ---------------------------------------------------------------------
-- Accounts: property and "all properties"
-- ---------------------------------------------------------------------
create or replace function public._guard_manage_user(p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := public._require('user_management', 'edit');
  v_lvl  int;
  v_key  text;
  v_prop uuid;
begin
  select r.level, r.key, u.property_id into v_lvl, v_key, v_prop
    from public.users u join public.system_roles r on r.id = u.system_role_id where u.id = p_user;
  if not found then raise exception 'User not found'; end if;
  if p_user <> v_uid and not public._is_super_admin(v_uid) and (v_key = 'super_admin' or v_lvl <= 2) then
    raise exception 'Only the Super Admin can manage administrator accounts' using errcode = '42501';
  end if;
  if p_user <> v_uid and not public._in_scope(v_uid, v_prop) then
    raise exception 'This account belongs to another property' using errcode = '42501';
  end if;
  return v_uid;
end $$;

drop function if exists public.admin_create_user(text, text, text, text, text, uuid, uuid, boolean);
create or replace function public.admin_create_user(
  p_email text, p_password text, p_full_name text, p_username text, p_contact text,
  p_role_id uuid, p_member_id uuid, p_must_change boolean default true, p_property uuid default null)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid   uuid := public._require('user_management', 'create');
  v_is_sa boolean := public._is_super_admin(v_uid);
  v_email text := lower(trim(p_email));
  v_user  text := lower(trim(p_username));
  v_prop  uuid := coalesce(p_property, public._my_property());
  v_role  public.system_roles%rowtype;
  v_id    uuid := gen_random_uuid();
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address'; end if;
  if length(trim(coalesce(p_full_name, ''))) < 2 then raise exception 'Full name is required'; end if;
  if v_user !~ '^[a-z0-9._-]{3,32}$' then raise exception 'Username must be 3-32 letters, numbers, dots, dashes or underscores'; end if;
  perform public._check_password(p_password);
  if not exists (select 1 from public.properties where id = v_prop and is_active) then raise exception 'Choose an active property'; end if;
  if not public._in_scope(v_uid, v_prop) then raise exception 'You can only create accounts for your own property' using errcode = '42501'; end if;
  if exists (select 1 from auth.users au where lower(au.email) = v_email) then raise exception 'An account with this email already exists'; end if;
  if exists (select 1 from public.users u where lower(u.username) = v_user) then raise exception 'That username is taken'; end if;
  select * into v_role from public.system_roles where id = p_role_id;
  if not found or not v_role.is_active then raise exception 'Invalid or inactive role'; end if;
  if v_role.key = 'super_admin' then raise exception 'Super Admin can only be assigned through the transfer process' using errcode = '42501'; end if;
  if v_role.level <= 2 and not v_is_sa then raise exception 'Only the Super Admin can create administrators' using errcode = '42501'; end if;
  if p_member_id is not null and not exists (select 1 from public.welfare_members m where m.id = p_member_id) then raise exception 'Member not found'; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
          crypt(p_password, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('account_type', 'staff', 'full_name', trim(p_full_name), 'username', v_user, 'contact_number', nullif(trim(p_contact), '')),
          now(), now(), '', '', '', '');
  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id::text, v_id,
          jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
          'email', null, now(), now());

  update public.users set username = v_user, full_name = trim(p_full_name), contact_number = nullif(trim(p_contact), ''),
         system_role_id = p_role_id, welfare_member_id = p_member_id, status = 'active', property_id = v_prop,
         must_change_password = coalesce(p_must_change, true), created_by = v_uid
   where id = v_id;
  perform public._log('user.created', 'users', v_id::text, format('Account created for %s (%s) as %s', trim(p_full_name), v_email, v_role.name));
  return v_id;
end $$;

create or replace function public.admin_set_user_property(p_user uuid, p_property uuid, p_all boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._guard_manage_user(p_user); v_old public.users%rowtype; v_name text;
begin
  select * into v_old from public.users where id = p_user;
  select name into v_name from public.properties where id = p_property and is_active;
  if v_name is null then raise exception 'Choose an active property'; end if;
  if coalesce(p_all, false) is distinct from v_old.all_properties and not public._is_super_admin(v_uid) then
    raise exception 'Only the Super Admin can give access to all properties' using errcode = '42501';
  end if;
  update public.users set property_id = p_property, all_properties = coalesce(p_all, false) where id = p_user;
  if p_property is distinct from v_old.property_id or coalesce(p_all, false) is distinct from v_old.all_properties then
    perform public._log('user.property_changed', 'users', p_user::text,
      format('Property set to %s%s', v_name, case when p_all then ' (can see all properties)' else '' end));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Members and committees per property
-- ---------------------------------------------------------------------
create or replace function public.upsert_member(p_id uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_old public.welfare_members%rowtype;
begin
  if p_id is null then
    perform public._require('members', 'create');
    insert into public.welfare_members (full_name, employee_id, department, email, contact_number, status,
                                        membership_start, membership_end, avatar_url, notes, created_by, property_id)
    values (trim(p_data->>'full_name'), nullif(trim(p_data->>'employee_id'), ''), nullif(trim(p_data->>'department'), ''),
            nullif(lower(trim(p_data->>'email')), ''), nullif(trim(p_data->>'contact_number'), ''),
            coalesce(nullif(p_data->>'status', ''), 'active'),
            coalesce(nullif(p_data->>'membership_start', '')::date, current_date),
            nullif(p_data->>'membership_end', '')::date, nullif(p_data->>'avatar_url', ''), p_data->>'notes', auth.uid(),
            coalesce(nullif(p_data->>'property_id', '')::uuid, public._my_property()))
    returning id into v_id;
    return v_id;
  end if;
  perform public._require('members', 'edit');
  select * into v_old from public.welfare_members where id = p_id for update;
  if not found then raise exception 'Member not found'; end if;
  if coalesce(p_data->>'status', v_old.status) <> v_old.status and p_data->>'status' <> 'active' then
    perform public._require('members', 'delete');
  end if;
  update public.welfare_members set
    full_name = trim(p_data->>'full_name'), employee_id = nullif(trim(p_data->>'employee_id'), ''),
    department = nullif(trim(p_data->>'department'), ''), email = nullif(lower(trim(p_data->>'email')), ''),
    contact_number = nullif(trim(p_data->>'contact_number'), ''), status = coalesce(nullif(p_data->>'status', ''), status),
    membership_start = coalesce(nullif(p_data->>'membership_start', '')::date, membership_start),
    membership_end = nullif(p_data->>'membership_end', '')::date,
    avatar_url = coalesce(nullif(p_data->>'avatar_url', ''), avatar_url), notes = p_data->>'notes',
    property_id = coalesce(nullif(p_data->>'property_id', '')::uuid, property_id)
  where id = p_id;
  return p_id;
end $$;

drop function if exists public.upsert_committee_term(uuid, text, date, date, text);
create or replace function public.upsert_committee_term(p_id uuid, p_name text, p_start date, p_end date, p_notes text, p_property uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_status text;
begin
  if p_id is null then
    perform public._require('committees', 'create');
    insert into public.committee_terms (name, start_date, end_date, notes, created_by, property_id)
    values (trim(p_name), p_start, p_end, p_notes, auth.uid(), coalesce(p_property, public._my_property())) returning id into v_id;
    return v_id;
  end if;
  perform public._require('committees', 'edit');
  select status into v_status from public.committee_terms where id = p_id for update;
  if v_status is null then raise exception 'Term not found'; end if;
  if v_status = 'archived' then raise exception 'Archived committee terms are read-only'; end if;
  update public.committee_terms set name = trim(p_name), start_date = p_start, end_date = p_end, notes = p_notes where id = p_id;
  return p_id;
end $$;

create or replace function public.activate_committee_term(p_term uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_name text; v_prop uuid;
begin
  perform public._require('committees', 'approve');
  select name, property_id into v_name, v_prop from public.committee_terms where id = p_term and status = 'draft' for update;
  if v_name is null then raise exception 'Only draft terms can be activated'; end if;
  -- only this property's current committee is archived
  update public.committee_terms set status = 'archived', archived_at = now() where status = 'active' and property_id = v_prop;
  update public.committee_terms set status = 'active', activated_at = now(), activated_by = auth.uid() where id = p_term;
  perform public._log('committee.activated', 'committee_terms', p_term::text, format('Committee "%s" activated', v_name));
  perform public._notify_permission('committees', 'view', 'committee', 'New committee activated', v_name, '/admin/committees');
end $$;

create or replace function public.run_daily_checks() returns void
language plpgsql security definer set search_path = public as $$
declare e record; t record;
begin
  if not public.is_active_user() then return; end if;
  for e in select id, name, kind, start_date, property_id from public.events
            where status in ('planning','upcoming') and start_date between current_date and current_date + 7 loop
    perform set_config('arena.property', e.property_id::text, true);
    perform public._notify_permission(public.event_module(e.kind), 'view', 'event', 'Upcoming: ' || e.name,
      'Starts ' || to_char(e.start_date, 'DD Mon YYYY'), '/admin/events/' || e.id, 'event_soon:' || e.id);
  end loop;
  for t in select id, name, end_date, property_id from public.committee_terms
            where status = 'active' and end_date between current_date and current_date + 30 loop
    perform set_config('arena.property', t.property_id::text, true);
    perform public._notify_permission('committees', 'view', 'committee', 'Committee term ending',
      t.name || ' ends on ' || to_char(t.end_date, 'DD Mon YYYY'), '/admin/committees', 'term_end:' || t.id);
  end loop;
  perform set_config('arena.property', '', true);
  perform public.expire_unpaid_orders();
end $$;

-- ---------------------------------------------------------------------
-- Income and expenses carry a property (event money takes the event's)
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
  v_prop   uuid := coalesce(nullif(p->>'property_id', '')::uuid, public._my_property());
begin
  if not public.is_active_user() then raise exception 'Account inactive' using errcode = '42501'; end if;
  select * into v_cat from public.transaction_categories where id = (p->>'category_id')::uuid and type = 'income' and is_active;
  if not found then raise exception 'Choose an active income category'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Amount must be greater than zero'; end if;
  if coalesce(trim(p->>'description'), '') = '' then raise exception 'Description is required'; end if;
  if v_event is not null then
    perform public._require_event(v_event, 'record_income');
    select property_id into v_prop from public.events where id = v_event;
  else
    perform public._require('income_transactions', 'create');
  end if;
  if v_cat.ledger = 'event' and v_event is null then raise exception 'Event income must be linked to an event'; end if;

  if not coalesce((p->>'confirm_duplicate')::boolean, false) and exists (
      select 1 from public.income_transactions
       where category_id = v_cat.id and event_id is not distinct from v_event and amount = v_amount and property_id = v_prop
         and txn_date = (p->>'txn_date')::date and status in ('pending','approved')
         and coalesce(reference, '') = coalesce(nullif(trim(p->>'reference'), ''), '')) then
    raise exception 'POSSIBLE_DUPLICATE: an identical income entry already exists';
  end if;

  v_status := case when public._has_permission(v_uid, 'income_transactions', 'approve') then 'approved' else 'pending' end;
  insert into public.income_transactions (category_id, event_id, sponsor_id, amount, txn_date, description, payment_method,
                                          reference, document_url, recorded_by, status, approved_by, approved_at, idempotency_key, property_id)
  values (v_cat.id, v_event, nullif(p->>'sponsor_id', '')::uuid, v_amount, (p->>'txn_date')::date, trim(p->>'description'),
          p->>'payment_method', nullif(trim(p->>'reference'), ''), nullif(p->>'document_url', ''), v_uid, v_status,
          case when v_status = 'approved' then v_uid end, case when v_status = 'approved' then now() end,
          (p->>'idempotency_key')::uuid, v_prop)
  on conflict (idempotency_key) do nothing
  returning id, txn_no into v_id, v_no;
  if v_id is null then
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
                                           payment_method, reference, receipt_url, submitted_by, idempotency_key, property_id)
  values (v_cat.id, v_event, nullif(p->>'game_id', '')::uuid, nullif(p->>'activity_id', '')::uuid, v_amount,
          (p->>'expense_date')::date, trim(p->>'description'), nullif(trim(p->>'vendor'), ''), p->>'payment_method',
          nullif(trim(p->>'reference'), ''), nullif(p->>'receipt_url', ''), v_uid, (p->>'idempotency_key')::uuid, v_prop)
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

-- ---------------------------------------------------------------------
-- Reports: one property, or every property you can see (p_property = null)
-- ---------------------------------------------------------------------
create or replace function public._check_property_filter(p_property uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_property is not null and not public.in_scope(p_property) then
    raise exception 'You cannot view another property''s figures' using errcode = '42501';
  end if;
end $$;
create or replace function public._in_report(p_record_property uuid, p_property uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_property is not null then p_record_property = p_property else public.in_scope(p_record_property) end;
$$;

drop function if exists public.finance_summary(date, date, uuid);
create or replace function public.finance_summary(p_from date, p_to date, p_event uuid default null, p_property uuid default null) returns jsonb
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
    perform public._check_property_filter(p_property);
  elsif not public._has_event_permission(v_uid, p_event, 'view_finance') then
    raise exception 'Permission denied' using errcode = '42501';
  end if;

  select jsonb_build_object(
           'event',      coalesce(sum(i.amount) filter (where c.ledger = 'event' and not c.is_company_funding), 0),
           'general',    coalesce(sum(i.amount) filter (where c.ledger = 'general' and not c.is_company_funding), 0),
           'membership', coalesce(sum(i.amount) filter (where c.ledger = 'membership' and not c.is_company_funding), 0),
           'company',    coalesce(sum(i.amount) filter (where c.is_company_funding), 0),
           'total',      coalesce(sum(i.amount) filter (where not c.is_company_funding), 0))
    into v_inc
    from public.income_transactions i join public.transaction_categories c on c.id = i.category_id
   where i.status = 'approved' and i.txn_date between p_from and p_to
     and (case when p_event is not null then i.event_id = p_event else public._in_report(i.property_id, p_property) end);
  v_company := (v_inc->>'company')::numeric;

  select jsonb_build_object(
           'event',                 coalesce(sum(e.amount) filter (where c.ledger = 'event'), 0),
           'general',               coalesce(sum(e.amount) filter (where c.ledger = 'general'), 0),
           'merchandise_operating', coalesce(sum(e.amount) filter (where c.ledger = 'merchandise_operating'), 0),
           'inventory_purchase',    coalesce(sum(e.amount) filter (where c.ledger = 'inventory_purchase'), 0),
           'total',                 coalesce(sum(e.amount), 0))
    into v_exp
    from public.expense_transactions e join public.transaction_categories c on c.id = e.category_id
   where e.status = 'approved' and e.expense_date between p_from and p_to
     and (case when p_event is not null then e.event_id = p_event else public._in_report(e.property_id, p_property) end);

  select jsonb_build_object(
           'count',  count(*) filter (where x.status = 'pending'),
           'amount', coalesce(sum(x.amount) filter (where x.status in ('pending','reviewed')), 0),
           'reviewed', count(*) filter (where x.status = 'reviewed'))
    into v_pending
    from public.expense_transactions x
   where (case when p_event is not null then x.event_id = p_event else public._in_report(x.property_id, p_property) end);

  with paid as (
    select o.id, p.verified_at::date as d from public.orders o
      join public.payments p on p.order_id = o.id and p.status = 'verified'
     where p.verified_at::date between p_from and p_to and (p_event is not null or public._in_report(o.property_id, p_property))),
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
                                       and (p_event is not null or public._in_report(o.property_id, p_property))
                                       and (p_event is null or exists (select 1 from public.order_items oi join public.products pr on pr.id = oi.product_id
                                                                        where oi.order_id = o.id and pr.event_id = p_event))), 0),
           'cogs',        coalesce((select sum(i.qty * i.unit_cost) from public.order_items i join public.orders o on o.id = i.order_id
                                      join public.products pr on pr.id = i.product_id
                                     where o.status = 'delivered' and o.delivered_at::date between p_from and p_to
                                       and (p_event is not null or public._in_report(o.property_id, p_property))
                                       and (p_event is null or pr.event_id = p_event)), 0),
           'orders',      (select count(distinct order_id) from lines))
    into v_merch;
  v_merch := v_merch || jsonb_build_object(
    'net_sales', (v_merch->>'gross_sales')::numeric - (v_merch->>'discounts')::numeric - (v_merch->>'refunds')::numeric);
  v_merch := v_merch || jsonb_build_object(
    'gross_profit', (v_merch->>'net_sales')::numeric - (v_merch->>'cogs')::numeric,
    'operating_profit', (v_merch->>'net_sales')::numeric - (v_merch->>'cogs')::numeric - (v_exp->>'merchandise_operating')::numeric);

  if p_event is null then
    select coalesce((select sum(t.amount) from public.income_transactions t where t.status = 'approved' and t.txn_date <= p_to and public._in_report(t.property_id, p_property)), 0)
         + coalesce((select sum(p.amount) from public.payments p join public.orders o on o.id = p.order_id
                      where p.status = 'verified' and p.verified_at::date <= p_to and public._in_report(o.property_id, p_property)), 0)
         - coalesce((select sum(rf.amount) from public.order_refunds rf join public.orders o on o.id = rf.order_id
                      where rf.refunded_at::date <= p_to and public._in_report(o.property_id, p_property)), 0)
         - coalesce((select sum(x.amount) from public.expense_transactions x where x.status = 'approved' and x.expense_date <= p_to and public._in_report(x.property_id, p_property)), 0)
      into v_cash;
  end if;

  r := jsonb_build_object('from', p_from, 'to', p_to, 'event_id', p_event, 'property_id', p_property,
         'income', v_inc, 'expenses', v_exp, 'merchandise', v_merch, 'pending_expenses', v_pending,
         'total_income', (v_inc->>'total')::numeric + (v_merch->>'net_sales')::numeric,
         'company_funding', v_company,
         'total_expenses', (v_exp->>'total')::numeric,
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

drop function if exists public.monthly_trend(date, date);
create or replace function public.monthly_trend(p_from date, p_to date, p_property uuid default null)
returns table (month date, income numeric, company numeric, expenses numeric, merchandise numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not (public._has_permission(auth.uid(), 'financial_management', 'view') or public._has_permission(auth.uid(), 'reports', 'view')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  perform public._check_property_filter(p_property);
  return query
  with months as (select generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')::date as m)
  select mo.m,
    coalesce((select sum(t.amount) from public.income_transactions t join public.transaction_categories c on c.id = t.category_id
               where t.status = 'approved' and not c.is_company_funding and date_trunc('month', t.txn_date) = mo.m and public._in_report(t.property_id, p_property)), 0),
    coalesce((select sum(t.amount) from public.income_transactions t join public.transaction_categories c on c.id = t.category_id
               where t.status = 'approved' and c.is_company_funding and date_trunc('month', t.txn_date) = mo.m and public._in_report(t.property_id, p_property)), 0),
    coalesce((select sum(x.amount) from public.expense_transactions x where x.status = 'approved' and date_trunc('month', x.expense_date) = mo.m and public._in_report(x.property_id, p_property)), 0),
    coalesce((select sum(p.amount) from public.payments p join public.orders o on o.id = p.order_id
               where p.status = 'verified' and date_trunc('month', p.verified_at) = mo.m and public._in_report(o.property_id, p_property)), 0)
    - coalesce((select sum(rf.amount) from public.order_refunds rf join public.orders o on o.id = rf.order_id
               where date_trunc('month', rf.refunded_at) = mo.m and public._in_report(o.property_id, p_property)), 0)
  from months mo order by mo.m;
end $$;

drop function if exists public.event_financials(date, date);
create or replace function public.event_financials(p_from date, p_to date, p_property uuid default null)
returns table (event_id uuid, name text, kind text, status text, start_date date, budget numeric, expected_income numeric,
               income numeric, company numeric, expenses numeric, pending_expenses numeric, remaining_budget numeric,
               welfare_cost numeric, surplus numeric, property text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public._check_property_filter(p_property);
  return query
  select e.id, e.name, e.kind, e.status, e.start_date, e.allocated_budget, e.expected_income,
         coalesce(i.own, 0), coalesce(i.co, 0), coalesce(x.amt, 0), coalesce(px.amt, 0),
         e.allocated_budget - coalesce(x.amt, 0),
         greatest(coalesce(x.amt, 0) - coalesce(i.co, 0), 0),
         coalesce(i.own, 0) + coalesce(i.co, 0) - coalesce(x.amt, 0),
         pr.name
    from public.events e
    join public.properties pr on pr.id = e.property_id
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
     and (p_property is null or e.property_id = p_property)
     and (e.start_date <= p_to and e.end_date >= p_from)
   order by e.start_date desc;
end $$;

drop function if exists public.merchandise_performance(date, date);
create or replace function public.merchandise_performance(p_from date, p_to date, p_property uuid default null)
returns table (product_id uuid, code text, name text, category text, qty_sold bigint, gross numeric, discounts numeric,
               net numeric, cogs numeric, stock_on_hand bigint, stock_value numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not (public._has_permission(auth.uid(), 'reports', 'view') or public._has_permission(auth.uid(), 'merchandise', 'view')) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  perform public._check_property_filter(p_property);
  return query
  select p.id, p.code, p.name, c.name,
         coalesce(sum(i.qty) filter (where pay.id is not null), 0)::bigint,
         coalesce(sum(i.line_gross) filter (where pay.id is not null), 0),
         coalesce(sum(i.line_discount) filter (where pay.id is not null), 0),
         coalesce(sum(i.line_total) filter (where pay.id is not null), 0),
         coalesce(sum(i.qty * i.unit_cost) filter (where o.status = 'delivered' and o.delivered_at::date between p_from and p_to), 0),
         (select coalesce(sum(v.stock_qty), 0) from public.product_variants v where v.product_id = p.id)::bigint,
         (select coalesce(sum(v.stock_qty * v.avg_cost), 0) from public.product_variants v where v.product_id = p.id)
    from public.products p
    join public.product_categories c on c.id = p.category_id
    left join public.order_items i on i.product_id = p.id
    left join public.orders o on o.id = i.order_id and public._in_report(o.property_id, p_property)
    left join public.payments pay on pay.order_id = o.id and pay.status = 'verified' and pay.verified_at::date between p_from and p_to
   group by p.id, p.code, p.name, c.name
   order by 7 desc nulls last;
end $$;

drop function if exists public.dashboard_stats();
create or replace function public.dashboard_stats(p_property uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); r jsonb := '{}'::jsonb;
begin
  if not public.is_active_user() then raise exception 'Account inactive' using errcode = '42501'; end if;
  perform public._check_property_filter(p_property);
  r := r || jsonb_build_object(
    'active_events',   (select count(*) from public.events e where e.status = 'ongoing' and public._has_event_permission(v_uid, e.id, 'view')
                          and (p_property is null or e.property_id = p_property)),
    'upcoming_events', (select count(*) from public.events e where e.status in ('planning','upcoming') and e.start_date >= current_date
                          and public._has_event_permission(v_uid, e.id, 'view') and (p_property is null or e.property_id = p_property)),
    'my_pending_expenses', (select count(*) from public.expense_transactions where submitted_by = v_uid and status in ('pending','reviewed')),
    'to_review',  case when public._has_permission(v_uid, 'financial_management', 'approve')
                       then (select count(*) from public.expense_transactions x where x.status = 'pending' and x.submitted_by <> v_uid
                               and public._in_report(x.property_id, p_property)) end,
    'to_approve', case when public._has_permission(v_uid, 'expense_approvals', 'approve')
                       then (select count(*) from public.expense_transactions x where x.status = 'reviewed' and x.submitted_by <> v_uid
                               and x.reviewed_by is distinct from v_uid and public._in_report(x.property_id, p_property)) end,
    'members',    case when public._has_permission(v_uid, 'members', 'view')
                       then (select count(*) from public.welfare_members m where m.status = 'active' and public._in_report(m.property_id, p_property)) end,
    'open_orders', case when public._has_permission(v_uid, 'orders', 'view')
                        then (select count(*) from public.orders o where o.status not in ('delivered','cancelled') and public._in_report(o.property_id, p_property)) end,
    'payments_to_verify', case when public._has_permission(v_uid, 'payments', 'approve')
                               then (select count(*) from public.payments p join public.orders o on o.id = p.order_id
                                      where p.status = 'pending' and public._in_report(o.property_id, p_property)) end,
    'low_stock', case when public._has_permission(v_uid, 'inventory', 'view')
                      then (select count(*) from public.product_variants v join public.products p on p.id = v.product_id
                             where v.is_active and p.status = 'active'
                               and v.stock_qty - v.reserved_qty <= coalesce(v.low_stock_threshold, p.low_stock_threshold)) end);
  return r;
end $$;

-- ---------------------------------------------------------------------
-- Public website: events show their property; property list for the filter
-- ---------------------------------------------------------------------
create or replace view public.public_events as
  select e.id, e.name, e.slug, e.kind, c.name as category, e.description, e.banner_url,
         e.start_date, e.end_date, e.venue, e.status, e.is_featured, e.start_time, e.end_time,
         pr.name as property, pr.code as property_code, pr.kind as property_kind
    from public.events e join public.event_categories c on c.id = e.category_id
    join public.properties pr on pr.id = e.property_id
   where e.is_public and e.status <> 'cancelled';
create or replace view public.public_properties as
  select code, name, kind, sort_order from public.properties where is_active;
grant select on public.public_events, public.public_properties to anon, authenticated;

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke execute on function public._head_office(), public._is_group(uuid), public._my_property(), public._all_scope(uuid),
  public._in_scope(uuid, uuid), public._txn_property(), public._event_copy_property(), public._may_write_property(uuid, uuid, jsonb),
  public._property_guard(), public._users_property_guard(), public._member_visible(uuid),
  public._check_property_filter(uuid), public._in_report(uuid, uuid) from public, anon;
grant execute on function public._head_office(), public._is_group(uuid), public._my_property(), public._all_scope(uuid),
  public._in_scope(uuid, uuid), public._member_visible(uuid), public._check_property_filter(uuid), public._in_report(uuid, uuid)
  to authenticated;
revoke execute on function public.in_scope(uuid), public.upsert_property(uuid, text, text, boolean, int),
  public.admin_create_user(text, text, text, text, text, uuid, uuid, boolean, uuid), public.admin_set_user_property(uuid, uuid, boolean),
  public.upsert_committee_term(uuid, text, date, date, text, uuid), public.finance_summary(date, date, uuid, uuid),
  public.monthly_trend(date, date, uuid), public.event_financials(date, date, uuid), public.merchandise_performance(date, date, uuid),
  public.dashboard_stats(uuid) from public, anon;
grant execute on function public.in_scope(uuid), public.upsert_property(uuid, text, text, boolean, int),
  public.admin_create_user(text, text, text, text, text, uuid, uuid, boolean, uuid), public.admin_set_user_property(uuid, uuid, boolean),
  public.upsert_committee_term(uuid, text, date, date, text, uuid), public.finance_summary(date, date, uuid, uuid),
  public.monthly_trend(date, date, uuid), public.event_financials(date, date, uuid), public.merchandise_performance(date, date, uuid),
  public.dashboard_stats(uuid) to authenticated;
