-- =====================================================================
-- WelfareHub 0001 : accounts, hierarchy, permissions, committees, audit
-- Run in the Supabase SQL editor (or `supabase db push`) in file order.
-- =====================================================================
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Reference tables
-- ---------------------------------------------------------------------
create table public.system_roles (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name        text not null,
  description text,
  level       int  not null default 3 check (level between 1 and 3),
  is_system   boolean not null default false,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  check (level <> 1 or key = 'super_admin')
);
comment on column public.system_roles.level is '1 = Super Admin, 2 = Admin (manages users), 3 = staff / other';

create table public.welfare_positions (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text,
  sort_order  int  not null default 100,
  reports_to  uuid references public.welfare_positions(id) on delete set null,
  max_holders int  check (max_holders is null or max_holders > 0),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index welfare_positions_name_uq on public.welfare_positions (lower(name));

create table public.permissions (
  id          uuid primary key default gen_random_uuid(),
  module      text not null,
  action      text not null check (action in ('view','create','edit','delete','approve','export')),
  description text,
  unique (module, action)
);

-- ---------------------------------------------------------------------
-- Welfare member directory (separate from login accounts)
-- ---------------------------------------------------------------------
create sequence public.member_no_seq start 1;
create table public.welfare_members (
  id               uuid primary key default gen_random_uuid(),
  member_no        text not null unique default ('WM-' || lpad(nextval('public.member_no_seq')::text, 5, '0')),
  full_name        text not null check (length(trim(full_name)) between 2 and 120),
  employee_id      text,
  department       text,
  email            text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  contact_number   text,
  status           text not null default 'active' check (status in ('active','inactive','suspended')),
  membership_start date not null default current_date,
  membership_end   date,
  avatar_url       text,
  notes            text,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (membership_end is null or membership_end >= membership_start)
);
create unique index welfare_members_employee_uq on public.welfare_members (lower(employee_id)) where employee_id is not null;
create unique index welfare_members_email_uq on public.welfare_members (lower(email)) where email is not null;

-- ---------------------------------------------------------------------
-- System login accounts (staff / committee / administrators)
-- ---------------------------------------------------------------------
create table public.users (
  id                uuid primary key references auth.users(id) on delete cascade,
  username          text not null check (username ~ '^[a-zA-Z0-9._-]{3,32}$'),
  full_name         text not null,
  email             text not null,
  contact_number    text,
  avatar_url        text,
  system_role_id    uuid not null references public.system_roles(id),
  welfare_member_id uuid unique references public.welfare_members(id) on delete set null,
  status            text not null default 'pending' check (status in ('pending','active','inactive')),
  last_login_at     timestamptz,
  created_by        uuid references public.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index users_username_uq on public.users (lower(username));
create unique index users_email_uq on public.users (lower(email));
alter table public.welfare_members add constraint welfare_members_created_by_fk
  foreign key (created_by) references public.users(id) on delete set null;

-- Storefront customer accounts (public + verified welfare members)
create sequence public.customer_no_seq start 1;
create table public.customers (
  id                 uuid primary key default gen_random_uuid(),
  customer_no        text not null unique default ('C-' || lpad(nextval('public.customer_no_seq')::text, 6, '0')),
  auth_user_id       uuid unique references auth.users(id) on delete set null,
  full_name          text not null,
  email              text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone              text,
  address            text,
  member_claim       text,              -- what the customer typed (employee / member id). Never trusted.
  welfare_member_id  uuid references public.welfare_members(id) on delete set null,
  member_verified_at timestamptz,
  member_verified_by uuid references public.users(id) on delete set null,
  is_guest           boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index customers_email_registered_uq on public.customers (lower(email)) where auth_user_id is not null;

-- ---------------------------------------------------------------------
-- Permission assignments
-- ---------------------------------------------------------------------
create table public.role_permissions (
  id            uuid primary key default gen_random_uuid(),
  role_id       uuid references public.system_roles(id) on delete cascade,
  position_id   uuid references public.welfare_positions(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  granted_by    uuid references public.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  check ((role_id is null) <> (position_id is null))
);
create unique index role_permissions_role_uq on public.role_permissions (role_id, permission_id) where role_id is not null;
create unique index role_permissions_pos_uq  on public.role_permissions (position_id, permission_id) where position_id is not null;

create table public.user_permissions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.users(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  effect        text not null check (effect in ('allow','deny')),
  expires_at    timestamptz,
  reason        text,
  granted_by    uuid references public.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (user_id, permission_id)
);

-- ---------------------------------------------------------------------
-- Annual welfare committees
-- ---------------------------------------------------------------------
create table public.committee_terms (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,
  start_date   date not null,
  end_date     date not null,
  status       text not null default 'draft' check (status in ('draft','active','archived')),
  notes        text,
  activated_at timestamptz,
  activated_by uuid references public.users(id) on delete set null,
  archived_at  timestamptz,
  created_by   uuid references public.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (end_date > start_date)
);
create unique index committee_terms_one_active on public.committee_terms ((true)) where status = 'active';

create table public.committee_assignments (
  id          uuid primary key default gen_random_uuid(),
  term_id     uuid not null references public.committee_terms(id) on delete restrict,
  position_id uuid not null references public.welfare_positions(id) on delete restrict,
  member_id   uuid not null references public.welfare_members(id) on delete restrict,
  start_date  date,
  end_date    date,
  is_active   boolean not null default true,
  notes       text,
  assigned_by uuid references public.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (term_id, position_id, member_id)
);
create index committee_assignments_member_idx on public.committee_assignments (member_id);

-- ---------------------------------------------------------------------
-- Settings, notifications, audit
-- ---------------------------------------------------------------------
create table public.system_settings (
  key        text primary key,
  value      jsonb not null,
  is_public  boolean not null default false,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.users(id) on delete cascade,
  type       text not null,
  title      text not null,
  body       text,
  link       text,
  dedupe_key text,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, read_at, created_at desc);
create unique index notifications_dedupe_uq on public.notifications (user_id, dedupe_key) where dedupe_key is not null;

create table public.audit_logs (
  id          bigserial primary key,
  user_id     uuid references public.users(id) on delete set null,
  action      text not null,
  entity_type text,
  entity_id   text,
  summary     text,
  details     jsonb,
  created_at  timestamptz not null default now()
);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id);
create index audit_logs_user_idx on public.audit_logs (user_id, created_at desc);
create view public.user_activity_logs with (security_invoker = true) as
  select id, user_id, action, entity_type, entity_id, summary, created_at from public.audit_logs;

create table public.super_admin_transfers (
  id          uuid primary key default gen_random_uuid(),
  from_user   uuid not null references public.users(id),
  to_user     uuid not null references public.users(id),
  status      text not null default 'pending' check (status in ('pending','accepted','cancelled','expired')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '48 hours',
  resolved_at timestamptz
);

-- =====================================================================
-- Core helper functions (SECURITY DEFINER: run as owner, bypass RLS)
-- =====================================================================
create or replace function public._uid() returns uuid
language sql stable as $$ select auth.uid() $$;

create or replace function public._is_super_admin(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users u join public.system_roles r on r.id = u.system_role_id
                 where u.id = p_user and u.status = 'active' and r.key = 'super_admin');
$$;

create or replace function public.is_super_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public._is_super_admin(auth.uid());
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users where id = auth.uid() and status = 'active');
$$;

create or replace function public._has_permission(p_user uuid, p_module text, p_action text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_user   public.users%rowtype;
  v_perm   uuid;
  v_effect text;
begin
  if p_user is null then return false; end if;
  select * into v_user from public.users where id = p_user;
  if not found or v_user.status <> 'active' then return false; end if;
  if public._is_super_admin(p_user) then return true; end if;

  select id into v_perm from public.permissions where module = p_module and action = p_action;
  if v_perm is null then return false; end if;

  -- 1. explicit per-user override (deny wins)
  select effect into v_effect from public.user_permissions
   where user_id = p_user and permission_id = v_perm and (expires_at is null or expires_at > now());
  if v_effect = 'deny' then return false; end if;
  if v_effect = 'allow' then return true; end if;

  -- 2. system role
  if exists (select 1 from public.role_permissions rp join public.system_roles r on r.id = rp.role_id
              where rp.permission_id = v_perm and rp.role_id = v_user.system_role_id and r.is_active) then
    return true;
  end if;

  -- 3. welfare position, only while the member holds it in the ACTIVE committee term
  if v_user.welfare_member_id is null then return false; end if;
  return exists (
    select 1
      from public.role_permissions rp
      join public.committee_assignments a on a.position_id = rp.position_id
      join public.committee_terms t       on t.id = a.term_id
      join public.welfare_positions wp    on wp.id = a.position_id
      join public.welfare_members m       on m.id = a.member_id
     where rp.permission_id = v_perm
       and a.member_id = v_user.welfare_member_id
       and a.is_active and wp.is_active and m.status = 'active'
       and t.status = 'active'
       and current_date between coalesce(a.start_date, t.start_date) and coalesce(a.end_date, t.end_date));
end $$;

create or replace function public.has_permission(p_module text, p_action text) returns boolean
language sql stable security definer set search_path = public as $$
  select public._has_permission(auth.uid(), p_module, p_action);
$$;

create or replace function public._require(p_module text, p_action text) returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._has_permission(auth.uid(), p_module, p_action) then
    raise exception 'Permission denied: %.%', p_module, p_action using errcode = '42501';
  end if;
  return auth.uid();
end $$;

create or replace function public._require_super_admin() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._is_super_admin(auth.uid()) then
    raise exception 'Only the Super Admin can do this' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

-- Recent password re-authentication (used for Super Admin operations)
create or replace function public._require_recent_password(p_seconds int default 600) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_ts bigint;
begin
  select max((a->>'timestamp')::bigint) into v_ts
    from jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) a
   where a->>'method' = 'password';
  if v_ts is null or v_ts < extract(epoch from now())::bigint - p_seconds then
    raise exception 'Please re-enter your password to confirm this action' using errcode = '42501';
  end if;
end $$;

create or replace function public._log(p_action text, p_entity text, p_entity_id text, p_summary text, p_details jsonb default null)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_logs (user_id, action, entity_type, entity_id, summary, details)
  values ((select id from public.users where id = auth.uid()), p_action, p_entity, p_entity_id, p_summary, p_details);
$$;

-- Notify every active user holding module.action
create or replace function public._notify_permission(p_module text, p_action text, p_type text, p_title text,
                                                      p_body text, p_link text, p_dedupe text default null, p_exclude uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, type, title, body, link, dedupe_key)
  select u.id, p_type, p_title, p_body, p_link, p_dedupe
    from public.users u
   where u.status = 'active' and u.id is distinct from p_exclude
     and public._has_permission(u.id, p_module, p_action)
  on conflict do nothing;
end $$;

create or replace function public._notify_user(p_user uuid, p_type text, p_title text, p_body text, p_link text, p_dedupe text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, type, title, body, link, dedupe_key)
  select p_user, p_type, p_title, p_body, p_link, p_dedupe where p_user is not null
  on conflict do nothing;
$$;

-- =====================================================================
-- Triggers: timestamps, audit, Super Admin protection, auth sync
-- =====================================================================
create or replace function public._touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create or replace function public._audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_new jsonb; v_id text;
begin
  if tg_op in ('UPDATE','DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_new := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and (v_new - 'updated_at' - 'last_login_at') = (v_old - 'updated_at' - 'last_login_at') then
    return new;
  end if;
  v_id := coalesce(v_new->>'id', v_old->>'id');
  insert into public.audit_logs (user_id, action, entity_type, entity_id, summary, details)
  values ((select id from public.users where id = auth.uid()), lower(tg_op), tg_table_name, v_id, null,
          jsonb_strip_nulls(jsonb_build_object('old', v_old, 'new', v_new)));
  return coalesce(new, old);
end $$;

create or replace function public._immutable_row() returns trigger language plpgsql as $$
begin raise exception '% records cannot be changed or deleted', tg_table_name; end $$;

create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function public._immutable_row();

create or replace function public._protect_users() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_sa     uuid;
  v_bypass boolean := coalesce(current_setting('welfarehub.sa_transfer', true), '') = 'on';
begin
  select id into v_sa from public.system_roles where key = 'super_admin';
  if tg_op = 'DELETE' then
    if old.system_role_id = v_sa and not v_bypass then
      raise exception 'The Super Admin account cannot be deleted';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.system_role_id = v_sa and not v_bypass then
    if new.system_role_id <> v_sa then raise exception 'Super Admin can only change through the transfer process'; end if;
    if new.status <> 'active' then raise exception 'The Super Admin account cannot be deactivated'; end if;
  end if;
  if new.system_role_id = v_sa and (tg_op = 'INSERT' or old.system_role_id <> v_sa) and not v_bypass then
    raise exception 'Super Admin can only be assigned through the transfer process';
  end if;
  if new.system_role_id = v_sa and exists (select 1 from public.users where system_role_id = v_sa and id <> new.id) then
    raise exception 'There can only be one Super Admin';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger users_protect before insert or update or delete on public.users
  for each row execute function public._protect_users();
create trigger users_audit after insert or update or delete on public.users
  for each row execute function public._audit_row();
create trigger welfare_members_touch before update on public.welfare_members
  for each row execute function public._touch_updated_at();
create trigger welfare_members_audit after insert or update or delete on public.welfare_members
  for each row execute function public._audit_row();
create trigger welfare_positions_touch before update on public.welfare_positions
  for each row execute function public._touch_updated_at();
create trigger welfare_positions_audit after insert or update or delete on public.welfare_positions
  for each row execute function public._audit_row();
create trigger system_roles_audit after insert or update or delete on public.system_roles
  for each row execute function public._audit_row();
create trigger committee_terms_touch before update on public.committee_terms
  for each row execute function public._touch_updated_at();
create trigger committee_terms_audit after insert or update or delete on public.committee_terms
  for each row execute function public._audit_row();
create trigger committee_assignments_audit after insert or update or delete on public.committee_assignments
  for each row execute function public._audit_row();
create trigger customers_touch before update on public.customers
  for each row execute function public._touch_updated_at();
create trigger system_settings_audit after insert or update or delete on public.system_settings
  for each row execute function public._audit_row();
create trigger sa_transfers_audit after insert or update on public.super_admin_transfers
  for each row execute function public._audit_row();

-- New auth user -> staff profile (pending) or storefront customer
create or replace function public.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_meta     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_username text;
  v_role     uuid;
begin
  if coalesce(v_meta->>'account_type', 'customer') = 'staff' then
    select id into v_role from public.system_roles where key = 'staff';
    v_username := lower(regexp_replace(coalesce(nullif(v_meta->>'username', ''), split_part(new.email, '@', 1)), '[^a-zA-Z0-9._-]', '', 'g'));
    if length(v_username) < 3 then v_username := v_username || substr(md5(random()::text), 1, 4); end if;
    v_username := left(v_username, 32);
    if exists (select 1 from public.users where lower(username) = v_username) then
      v_username := left(v_username, 27) || '_' || substr(md5(random()::text), 1, 4);
    end if;
    -- role / status are NEVER taken from metadata: always Staff + Pending until an admin activates
    insert into public.users (id, username, full_name, email, contact_number, system_role_id, status)
    values (new.id, v_username,
            coalesce(nullif(trim(v_meta->>'full_name'), ''), split_part(new.email, '@', 1)),
            new.email, nullif(trim(v_meta->>'contact_number'), ''), v_role, 'pending');
  else
    insert into public.customers (auth_user_id, full_name, email, phone, member_claim)
    values (new.id,
            coalesce(nullif(trim(v_meta->>'full_name'), ''), split_part(new.email, '@', 1)),
            new.email, nullif(trim(v_meta->>'phone'), ''), nullif(trim(v_meta->>'member_claim'), ''));
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.handle_auth_email_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    update public.users set email = new.email where id = new.id;
    update public.customers set email = new.email where auth_user_id = new.id;
  end if;
  return new;
end $$;
create trigger on_auth_user_email after update of email on auth.users
  for each row execute function public.handle_auth_email_change();

-- =====================================================================
-- Row level security
-- =====================================================================
alter table public.system_roles          enable row level security;
alter table public.welfare_positions     enable row level security;
alter table public.permissions           enable row level security;
alter table public.welfare_members       enable row level security;
alter table public.users                 enable row level security;
alter table public.customers             enable row level security;
alter table public.role_permissions      enable row level security;
alter table public.user_permissions      enable row level security;
alter table public.committee_terms       enable row level security;
alter table public.committee_assignments enable row level security;
alter table public.system_settings       enable row level security;
alter table public.notifications         enable row level security;
alter table public.audit_logs            enable row level security;
alter table public.super_admin_transfers enable row level security;

-- Reference data readable by active staff. All writes go through checked RPCs.
create policy roles_read      on public.system_roles      for select to authenticated using (public.is_active_user());
create policy positions_read  on public.welfare_positions for select to authenticated using (public.is_active_user());
create policy perms_read      on public.permissions       for select to authenticated using (public.is_active_user());
create policy users_read      on public.users             for select to authenticated using (id = auth.uid() or public.is_active_user());
create policy members_read    on public.welfare_members   for select to authenticated
  using (public.has_permission('members','view') or id = (select welfare_member_id from public.users where id = auth.uid()));
create policy role_perms_read on public.role_permissions  for select to authenticated
  using (public.is_super_admin() or public.has_permission('user_management','view'));
create policy user_perms_read on public.user_permissions  for select to authenticated
  using (user_id = auth.uid() or public.is_super_admin() or public.has_permission('user_management','view'));
create policy terms_read      on public.committee_terms   for select to authenticated using (public.is_active_user());
create policy assign_read     on public.committee_assignments for select to authenticated using (public.is_active_user());
create policy settings_read   on public.system_settings   for select to anon, authenticated using (is_public or public.is_active_user());
create policy notif_read      on public.notifications     for select to authenticated using (user_id = auth.uid());
create policy audit_read      on public.audit_logs        for select to authenticated
  using (public.has_permission('audit_logs','view') or (public.has_permission('user_management','view') and entity_type is distinct from 'super_admin_transfers'));
create policy sat_read        on public.super_admin_transfers for select to authenticated
  using (from_user = auth.uid() or to_user = auth.uid() or public.is_super_admin());
create policy customers_read  on public.customers for select to authenticated
  using (auth_user_id = auth.uid() or public.has_permission('orders','view'));

-- =====================================================================
-- RPCs: session / profile
-- =====================================================================
create or replace function public.email_for_login(p_identifier text) returns text
language sql stable security definer set search_path = public as $$
  select case when position('@' in p_identifier) > 0 then lower(trim(p_identifier))
              else (select email from public.users where lower(username) = lower(trim(p_identifier)) and status = 'active') end;
$$;

create or replace function public.my_access() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_perms jsonb; v_events jsonb; v_pos jsonb;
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
  return jsonb_build_object(
    'user', (select to_jsonb(u) || jsonb_build_object('role_key', r.key, 'role_name', r.name, 'role_level', r.level)
               from public.users u join public.system_roles r on r.id = u.system_role_id where u.id = v_uid),
    'customer', (select to_jsonb(c) from public.customers c where c.auth_user_id = v_uid),
    'is_super_admin', public._is_super_admin(v_uid),
    'permissions', v_perms,
    'event_permissions', v_events,
    'positions', v_pos);
end $$;

create or replace function public.touch_last_login() returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.users set last_login_at = now() where id = auth.uid();
  if found then perform public._log('auth.login', 'users', auth.uid()::text, 'Signed in'); end if;
end $$;

create or replace function public.update_my_profile(p_full_name text, p_contact text, p_avatar_url text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(p_full_name, ''))) < 2 then raise exception 'Full name is required'; end if;
  update public.users set full_name = trim(p_full_name), contact_number = nullif(trim(p_contact), ''),
         avatar_url = nullif(p_avatar_url, '')
   where id = auth.uid();
end $$;

create or replace function public.username_available(p_username text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.users where lower(username) = lower(trim(p_username)));
$$;

-- =====================================================================
-- RPCs: user management
-- =====================================================================
create or replace function public.admin_update_user(
  p_user uuid, p_full_name text, p_username text, p_contact text, p_role_id uuid,
  p_member_id uuid, p_status text, p_avatar_url text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid      uuid := public._require('user_management', 'edit');
  v_is_sa    boolean := public._is_super_admin(auth.uid());
  v_target   public.users%rowtype;
  v_old_role public.system_roles%rowtype;
  v_new_role public.system_roles%rowtype;
begin
  select * into v_target from public.users where id = p_user for update;
  if not found then raise exception 'User not found'; end if;
  select * into v_old_role from public.system_roles where id = v_target.system_role_id;
  select * into v_new_role from public.system_roles where id = p_role_id;
  if not found or not v_new_role.is_active then raise exception 'Invalid or inactive role'; end if;
  if p_status not in ('pending','active','inactive') then raise exception 'Invalid status'; end if;

  if v_old_role.key = 'super_admin' and not v_is_sa then
    raise exception 'Only the Super Admin can change the Super Admin account' using errcode = '42501';
  end if;
  if v_new_role.key = 'super_admin' and v_old_role.key <> 'super_admin' then
    raise exception 'Super Admin can only be assigned through the transfer process' using errcode = '42501';
  end if;
  if p_user = v_uid and (p_role_id is distinct from v_target.system_role_id
                         or p_status is distinct from v_target.status
                         or p_member_id is distinct from v_target.welfare_member_id) then
    raise exception 'You cannot change your own role, member link or account status' using errcode = '42501';
  end if;
  if not v_is_sa and (v_old_role.level <= 2 or v_new_role.level <= 2) then
    raise exception 'Only the Super Admin can create or modify administrators' using errcode = '42501';
  end if;
  if p_status = 'inactive' and v_target.status <> 'inactive' then
    perform public._require('user_management', 'delete');
  end if;
  if p_member_id is distinct from v_target.welfare_member_id and p_member_id is not null then
    if not exists (select 1 from public.welfare_members where id = p_member_id) then raise exception 'Member not found'; end if;
  end if;

  update public.users set
    full_name = trim(p_full_name), username = lower(trim(p_username)), contact_number = nullif(trim(p_contact), ''),
    system_role_id = p_role_id, welfare_member_id = p_member_id, status = p_status,
    avatar_url = coalesce(p_avatar_url, avatar_url), created_by = coalesce(created_by, v_uid)
  where id = p_user;

  if p_role_id is distinct from v_target.system_role_id then
    perform public._log('user.role_changed', 'users', p_user::text,
      format('Role changed from %s to %s', v_old_role.name, v_new_role.name));
  end if;
  if p_status is distinct from v_target.status then
    perform public._log('user.status_changed', 'users', p_user::text, format('Status %s → %s', v_target.status, p_status));
  end if;
end $$;

create or replace function public.log_password_reset(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require('user_management', 'edit');
  if public._is_super_admin(p_user) and not public._is_super_admin(auth.uid()) then
    raise exception 'Only the Super Admin can reset the Super Admin password' using errcode = '42501';
  end if;
  perform public._log('user.password_reset_sent', 'users', p_user::text, 'Password reset email sent');
end $$;

-- =====================================================================
-- RPCs: roles, positions, permission matrix (Super Admin)
-- =====================================================================
create or replace function public.upsert_role(p_id uuid, p_key text, p_name text, p_description text, p_level int, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_row public.system_roles%rowtype; v_id uuid;
begin
  perform public._require_super_admin();
  if p_level not in (2, 3) then raise exception 'Custom roles must be level 2 (admin) or 3 (staff)'; end if;
  if p_id is null then
    insert into public.system_roles (key, name, description, level, is_active)
    values (lower(trim(p_key)), trim(p_name), p_description, p_level, coalesce(p_active, true)) returning id into v_id;
    return v_id;
  end if;
  select * into v_row from public.system_roles where id = p_id for update;
  if not found then raise exception 'Role not found'; end if;
  if v_row.key = 'super_admin' then raise exception 'The Super Admin role cannot be edited'; end if;
  if v_row.is_system and (p_level <> v_row.level or not coalesce(p_active, true)) then
    raise exception 'Built-in roles keep their level and cannot be deactivated';
  end if;
  update public.system_roles set name = trim(p_name), description = p_description, level = p_level, is_active = coalesce(p_active, true)
   where id = p_id;
  return p_id;
end $$;

create or replace function public.upsert_position(p_id uuid, p_name text, p_description text, p_reports_to uuid,
                                                  p_sort_order int, p_max_holders int, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_row public.welfare_positions%rowtype; v_id uuid; v_cycle boolean;
begin
  if p_id is null then
    perform public._require_super_admin();
    insert into public.welfare_positions (name, description, reports_to, sort_order, max_holders, is_active)
    values (trim(p_name), p_description, p_reports_to, coalesce(p_sort_order, 100), p_max_holders, coalesce(p_active, true))
    returning id into v_id;
    return v_id;
  end if;
  select * into v_row from public.welfare_positions where id = p_id for update;
  if not found then raise exception 'Position not found'; end if;
  -- Name / limits / activation: Super Admin only. Hierarchy (reports_to, order): also committees.edit
  if (trim(p_name), p_description, p_max_holders, coalesce(p_active, true)) is distinct from
     (v_row.name, v_row.description, v_row.max_holders, v_row.is_active) then
    perform public._require_super_admin();
  elsif not (public._is_super_admin(auth.uid()) or public._has_permission(auth.uid(), 'committees', 'edit')) then
    raise exception 'Permission denied: committees.edit' using errcode = '42501';
  end if;
  if p_reports_to is not null then
    if p_reports_to = p_id then raise exception 'A position cannot report to itself'; end if;
    with recursive chain as (
      select id, reports_to from public.welfare_positions where id = p_reports_to
      union all
      select w.id, w.reports_to from public.welfare_positions w join chain c on w.id = c.reports_to
    ) select exists (select 1 from chain where id = p_id) into v_cycle;
    if v_cycle then raise exception 'That would create a reporting loop'; end if;
  end if;
  update public.welfare_positions set name = trim(p_name), description = p_description, reports_to = p_reports_to,
         sort_order = coalesce(p_sort_order, sort_order), max_holders = p_max_holders, is_active = coalesce(p_active, true)
   where id = p_id;
  return p_id;
end $$;

create or replace function public.reorder_positions(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public._is_super_admin(auth.uid()) or public._has_permission(auth.uid(), 'committees', 'edit')) then
    raise exception 'Permission denied: committees.edit' using errcode = '42501';
  end if;
  update public.welfare_positions w set sort_order = x.ord * 10
    from unnest(p_ids) with ordinality as x(id, ord) where w.id = x.id;
end $$;

create or replace function public.set_role_permissions(p_role_id uuid, p_position_id uuid, p_permission_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare v_added text[]; v_removed text[]; v_subject text;
begin
  perform public._require_super_admin();
  if (p_role_id is null) = (p_position_id is null) then raise exception 'Choose a role or a position'; end if;
  if p_role_id is not null then
    select name into v_subject from public.system_roles where id = p_role_id;
    if (select key from public.system_roles where id = p_role_id) = 'super_admin' then
      raise exception 'The Super Admin always has full access';
    end if;
  else
    select name into v_subject from public.welfare_positions where id = p_position_id;
  end if;
  if v_subject is null then raise exception 'Role or position not found'; end if;
  p_permission_ids := coalesce(p_permission_ids, '{}');

  select array_agg(p.module || '.' || p.action) into v_removed
    from public.role_permissions rp join public.permissions p on p.id = rp.permission_id
   where ((p_role_id is not null and rp.role_id = p_role_id) or (p_position_id is not null and rp.position_id = p_position_id))
     and rp.permission_id <> all (p_permission_ids);
  delete from public.role_permissions rp
   where ((p_role_id is not null and rp.role_id = p_role_id) or (p_position_id is not null and rp.position_id = p_position_id))
     and rp.permission_id <> all (p_permission_ids);

  select array_agg(p.module || '.' || p.action) into v_added
    from public.permissions p
   where p.id = any (p_permission_ids)
     and not exists (select 1 from public.role_permissions rp where rp.permission_id = p.id
                       and ((p_role_id is not null and rp.role_id = p_role_id) or (p_position_id is not null and rp.position_id = p_position_id)));
  insert into public.role_permissions (role_id, position_id, permission_id, granted_by)
  select p_role_id, p_position_id, p.id, auth.uid() from public.permissions p
   where p.id = any (p_permission_ids)
     and not exists (select 1 from public.role_permissions rp where rp.permission_id = p.id
                       and ((p_role_id is not null and rp.role_id = p_role_id) or (p_position_id is not null and rp.position_id = p_position_id)));

  if v_added is not null or v_removed is not null then
    perform public._log('permissions.changed', case when p_role_id is not null then 'system_roles' else 'welfare_positions' end,
      coalesce(p_role_id, p_position_id)::text, format('Permissions updated for %s', v_subject),
      jsonb_build_object('added', coalesce(v_added, '{}'), 'removed', coalesce(v_removed, '{}')));
  end if;
end $$;

create or replace function public.set_user_permission(p_user uuid, p_permission_id uuid, p_effect text, p_expires_at timestamptz default null, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  perform public._require_super_admin();
  if public._is_super_admin(p_user) then raise exception 'The Super Admin always has full access'; end if;
  select module || '.' || action into v_name from public.permissions where id = p_permission_id;
  if v_name is null then raise exception 'Permission not found'; end if;
  if p_effect is null then
    delete from public.user_permissions where user_id = p_user and permission_id = p_permission_id;
  elsif p_effect in ('allow','deny') then
    insert into public.user_permissions (user_id, permission_id, effect, expires_at, reason, granted_by)
    values (p_user, p_permission_id, p_effect, p_expires_at, p_reason, auth.uid())
    on conflict (user_id, permission_id) do update set effect = excluded.effect, expires_at = excluded.expires_at,
       reason = excluded.reason, granted_by = excluded.granted_by, created_at = now();
  else
    raise exception 'Effect must be allow, deny or null';
  end if;
  perform public._log('permissions.user_override', 'users', p_user::text,
    format('%s set to %s', v_name, coalesce(p_effect, 'inherit')), jsonb_build_object('expires_at', p_expires_at, 'reason', p_reason));
end $$;

create or replace function public.user_effective_permissions(p_user uuid) returns setof text
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public._is_super_admin(auth.uid()) or public._has_permission(auth.uid(), 'user_management', 'view') or p_user = auth.uid()) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  return query select p.module || '.' || p.action from public.permissions p
                where public._has_permission(p_user, p.module, p.action) order by 1;
end $$;

-- =====================================================================
-- RPCs: welfare members
-- =====================================================================
create or replace function public.upsert_member(p_id uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_old public.welfare_members%rowtype;
begin
  if p_id is null then
    perform public._require('members', 'create');
    insert into public.welfare_members (full_name, employee_id, department, email, contact_number, status,
                                        membership_start, membership_end, avatar_url, notes, created_by)
    values (trim(p_data->>'full_name'), nullif(trim(p_data->>'employee_id'), ''), nullif(trim(p_data->>'department'), ''),
            nullif(lower(trim(p_data->>'email')), ''), nullif(trim(p_data->>'contact_number'), ''),
            coalesce(nullif(p_data->>'status', ''), 'active'),
            coalesce(nullif(p_data->>'membership_start', '')::date, current_date),
            nullif(p_data->>'membership_end', '')::date, nullif(p_data->>'avatar_url', ''), p_data->>'notes', auth.uid())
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
    avatar_url = coalesce(nullif(p_data->>'avatar_url', ''), avatar_url), notes = p_data->>'notes'
  where id = p_id;
  return p_id;
end $$;

create or replace function public.import_members(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; v_ok int := 0; v_errors jsonb := '[]'::jsonb; v_i int := 0;
begin
  perform public._require('members', 'create');
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
    raise exception 'Provide up to 2000 rows';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    begin
      perform public.upsert_member(null, r);
      v_ok := v_ok + 1;
    exception when others then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'name', r->>'full_name', 'error', sqlerrm);
    end;
  end loop;
  perform public._log('members.imported', 'welfare_members', null, format('Imported %s members (%s errors)', v_ok, jsonb_array_length(v_errors)));
  return jsonb_build_object('imported', v_ok, 'errors', v_errors);
end $$;

-- =====================================================================
-- RPCs: annual committee management
-- =====================================================================
create or replace function public.upsert_committee_term(p_id uuid, p_name text, p_start date, p_end date, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_status text;
begin
  if p_id is null then
    perform public._require('committees', 'create');
    insert into public.committee_terms (name, start_date, end_date, notes, created_by)
    values (trim(p_name), p_start, p_end, p_notes, auth.uid()) returning id into v_id;
    return v_id;
  end if;
  perform public._require('committees', 'edit');
  select status into v_status from public.committee_terms where id = p_id for update;
  if v_status is null then raise exception 'Term not found'; end if;
  if v_status = 'archived' then raise exception 'Archived committee terms are read-only'; end if;
  update public.committee_terms set name = trim(p_name), start_date = p_start, end_date = p_end, notes = p_notes where id = p_id;
  return p_id;
end $$;

create or replace function public.assign_committee_member(p_term uuid, p_position uuid, p_member uuid,
                                                          p_start date default null, p_end date default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_term public.committee_terms%rowtype; v_max int; v_count int; v_id uuid; v_self uuid;
begin
  perform public._require('committees', 'edit');
  select * into v_term from public.committee_terms where id = p_term for update;
  if not found then raise exception 'Term not found'; end if;
  if v_term.status = 'archived' then raise exception 'Archived committee terms are read-only'; end if;
  if not exists (select 1 from public.welfare_positions where id = p_position and is_active) then raise exception 'Position is inactive'; end if;
  if not exists (select 1 from public.welfare_members where id = p_member and status = 'active') then raise exception 'Only active members can be appointed'; end if;
  -- no self-appointment (prevents permission elevation)
  select welfare_member_id into v_self from public.users where id = auth.uid();
  if v_self = p_member and not public._is_super_admin(auth.uid()) then
    raise exception 'You cannot appoint yourself to a position' using errcode = '42501';
  end if;
  select max_holders into v_max from public.welfare_positions where id = p_position;
  select count(*) into v_count from public.committee_assignments where term_id = p_term and position_id = p_position and is_active and member_id <> p_member;
  if v_max is not null and v_count >= v_max then raise exception 'This position already has % holder(s)', v_max; end if;
  if p_start is not null and p_start < v_term.start_date or p_end is not null and p_end > v_term.end_date then
    raise exception 'Appointment dates must fall within the committee term';
  end if;
  insert into public.committee_assignments (term_id, position_id, member_id, start_date, end_date, notes, assigned_by)
  values (p_term, p_position, p_member, p_start, p_end, p_notes, auth.uid())
  on conflict (term_id, position_id, member_id) do update
     set is_active = true, start_date = excluded.start_date, end_date = excluded.end_date, notes = excluded.notes, assigned_by = excluded.assigned_by
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.remove_committee_member(p_assignment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_status text; v_self uuid; v_member uuid;
begin
  perform public._require('committees', 'edit');
  select t.status, a.member_id into v_status, v_member from public.committee_assignments a join public.committee_terms t on t.id = a.term_id where a.id = p_assignment;
  if v_status is null then raise exception 'Assignment not found'; end if;
  if v_status = 'archived' then raise exception 'Archived committee terms are read-only'; end if;
  select welfare_member_id into v_self from public.users where id = auth.uid();
  if v_self = v_member and not public._is_super_admin(auth.uid()) then raise exception 'You cannot remove your own appointment'; end if;
  -- history is kept: deactivate instead of delete
  update public.committee_assignments set is_active = false where id = p_assignment;
end $$;

create or replace function public.activate_committee_term(p_term uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  perform public._require('committees', 'approve');
  select name into v_name from public.committee_terms where id = p_term and status = 'draft' for update;
  if v_name is null then raise exception 'Only draft terms can be activated'; end if;
  update public.committee_terms set status = 'archived', archived_at = now() where status = 'active';
  update public.committee_terms set status = 'active', activated_at = now(), activated_by = auth.uid() where id = p_term;
  perform public._log('committee.activated', 'committee_terms', p_term::text, format('Committee "%s" activated', v_name));
  perform public._notify_permission('committees', 'view', 'committee', 'New committee activated', v_name, '/admin/committees');
end $$;

create or replace function public.archive_committee_term(p_term uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require('committees', 'approve');
  update public.committee_terms set status = 'archived', archived_at = now() where id = p_term and status <> 'archived';
  if not found then raise exception 'Term not found or already archived'; end if;
  perform public._log('committee.archived', 'committee_terms', p_term::text, 'Committee term archived');
end $$;

-- =====================================================================
-- RPCs: settings, notifications, exports, Super Admin transfer
-- =====================================================================
create or replace function public.update_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require('system_settings', 'edit');
  update public.system_settings set value = p_value, updated_by = auth.uid(), updated_at = now() where key = p_key;
  if not found then raise exception 'Unknown setting %', p_key; end if;
end $$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null) returns void
language sql security definer set search_path = public as $$
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
$$;

create or replace function public.record_export(p_module text, p_description text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require(p_module, 'export');
  perform public._log('export', p_module, null, p_description);
end $$;

create or replace function public.initiate_sa_transfer(p_to uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public._require_super_admin();
  perform public._require_recent_password();
  if p_to = auth.uid() then raise exception 'Choose another administrator'; end if;
  if not exists (select 1 from public.users u join public.system_roles r on r.id = u.system_role_id
                  where u.id = p_to and u.status = 'active' and r.level = 2) then
    raise exception 'Super Admin can only be transferred to an active administrator';
  end if;
  update public.super_admin_transfers set status = 'cancelled', resolved_at = now() where status = 'pending';
  insert into public.super_admin_transfers (from_user, to_user) values (auth.uid(), p_to) returning id into v_id;
  perform public._notify_user(p_to, 'security', 'Super Admin transfer requested',
    'You have been nominated as the new Super Admin. Review it in Settings within 48 hours.', '/admin/settings');
  return v_id;
end $$;

create or replace function public.accept_sa_transfer(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_t public.super_admin_transfers%rowtype; v_sa uuid; v_admin uuid;
begin
  perform public._require_recent_password();
  select * into v_t from public.super_admin_transfers where id = p_id for update;
  if not found or v_t.status <> 'pending' then raise exception 'Transfer is not pending'; end if;
  if v_t.to_user <> auth.uid() then raise exception 'This transfer is not addressed to you' using errcode = '42501'; end if;
  if v_t.expires_at < now() then
    update public.super_admin_transfers set status = 'expired', resolved_at = now() where id = p_id;
    raise exception 'Transfer has expired';
  end if;
  if not public._is_super_admin(v_t.from_user) then raise exception 'The nominating user is no longer Super Admin'; end if;
  select id into v_sa from public.system_roles where key = 'super_admin';
  select id into v_admin from public.system_roles where key = 'admin';
  perform set_config('welfarehub.sa_transfer', 'on', true);
  update public.users set system_role_id = v_admin where id = v_t.from_user;
  update public.users set system_role_id = v_sa where id = v_t.to_user;
  perform set_config('welfarehub.sa_transfer', 'off', true);
  update public.super_admin_transfers set status = 'accepted', resolved_at = now() where id = p_id;
  perform public._log('super_admin.transferred', 'users', v_t.to_user::text, 'Super Admin privileges transferred');
end $$;

create or replace function public.cancel_sa_transfer(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.super_admin_transfers set status = 'cancelled', resolved_at = now()
   where id = p_id and status = 'pending' and (from_user = auth.uid() or to_user = auth.uid());
  if not found then raise exception 'Transfer not found'; end if;
end $$;

-- Bootstrap: run ONCE in the SQL editor after the first staff account signs up.
-- Not callable from the app (execute revoked below).
create or replace function public.make_super_admin(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare v_sa uuid;
begin
  select id into v_sa from public.system_roles where key = 'super_admin';
  if exists (select 1 from public.users where system_role_id = v_sa) then
    raise exception 'A Super Admin already exists. Use the transfer process.';
  end if;
  perform set_config('welfarehub.sa_transfer', 'on', true);
  update public.users set system_role_id = v_sa, status = 'active' where lower(email) = lower(p_email);
  if not found then raise exception 'No staff account with email %. Sign up via /admin/login first.', p_email; end if;
  perform set_config('welfarehub.sa_transfer', 'off', true);
end $$;
