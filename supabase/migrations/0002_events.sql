-- =====================================================================
-- WelfareHub 0002 : events, event-level permissions, Awurudu & UGA Battle
-- =====================================================================

create table public.event_categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  kind        text not null default 'general' check (kind in ('general','awurudu','sports')),
  description text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index event_categories_name_uq on public.event_categories (lower(name));

create table public.events (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(trim(name)) >= 3),
  slug             text not null unique,
  category_id      uuid not null references public.event_categories(id),
  kind             text not null default 'general' check (kind in ('general','awurudu','sports')),
  description      text,
  banner_url       text,
  start_date       date not null,
  end_date         date not null,
  venue            text,
  coordinator_id   uuid references public.users(id) on delete set null,
  allocated_budget numeric(14,2) not null default 0 check (allocated_budget >= 0),
  expected_income  numeric(14,2) not null default 0 check (expected_income >= 0),
  status           text not null default 'planning' check (status in ('planning','upcoming','ongoing','completed','cancelled')),
  is_public        boolean not null default false,
  is_featured      boolean not null default false,
  committee_term_id uuid references public.committee_terms(id) on delete set null,
  duplicated_from  uuid references public.events(id) on delete set null,
  created_by       uuid references public.users(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (end_date >= start_date)
);
create index events_dates_idx on public.events (start_date, status);

-- Maps an event kind to its permission module
create or replace function public.event_module(p_kind text) returns text
language sql immutable as $$
  select case p_kind when 'awurudu' then 'awurudu' when 'sports' then 'uga_battle' else 'events' end;
$$;

-- ---------------------------------------------------------------------
-- Event-level access
-- ---------------------------------------------------------------------
create table public.user_event_assignments (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.users(id) on delete cascade,
  event_id    uuid not null references public.events(id) on delete cascade,
  role_label  text,
  assigned_by uuid references public.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (user_id, event_id)
);

create table public.event_permissions (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.user_event_assignments(id) on delete cascade,
  permission    text not null check (permission in ('view','manage','manage_participants','manage_sponsors',
                                     'submit_expenses','record_income','review_expenses','approve_expenses','view_finance')),
  unique (assignment_id, permission)
);

create or replace function public._event_module_perm(p_user uuid, p_kind text, p_action text) returns boolean
language sql stable security definer set search_path = public as $$
  select public._has_permission(p_user, public.event_module(p_kind), p_action)
      or public._has_permission(p_user, 'events', p_action);
$$;

create or replace function public.can_event_module(p_kind text, p_action text) returns boolean
language sql stable security definer set search_path = public as $$
  select public._event_module_perm(auth.uid(), p_kind, p_action);
$$;

create or replace function public._has_event_permission(p_user uuid, p_event uuid, p_perm text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_kind text; v_coord uuid;
begin
  if p_user is null or not exists (select 1 from public.users where id = p_user and status = 'active') then return false; end if;
  if public._is_super_admin(p_user) then return true; end if;
  select kind, coordinator_id into v_kind, v_coord from public.events where id = p_event;
  if not found then return false; end if;

  -- the event coordinator runs the event but never approves its money
  if v_coord = p_user and p_perm in ('view','manage','manage_participants','manage_sponsors','submit_expenses','record_income','view_finance') then
    return true;
  end if;

  -- module-wide permissions
  if p_perm = 'view' and public._event_module_perm(p_user, v_kind, 'view') then return true; end if;
  if p_perm in ('manage','manage_participants') and public._event_module_perm(p_user, v_kind, 'edit') then return true; end if;
  if p_perm = 'manage_sponsors' and (public._event_module_perm(p_user, v_kind, 'edit') or public._has_permission(p_user, 'sponsors', 'edit')) then return true; end if;
  if p_perm = 'submit_expenses' and public._has_permission(p_user, 'expense_transactions', 'create') and public._event_module_perm(p_user, v_kind, 'view') then return true; end if;
  if p_perm = 'record_income' and public._has_permission(p_user, 'income_transactions', 'create') and public._event_module_perm(p_user, v_kind, 'view') then return true; end if;
  if p_perm = 'review_expenses' and public._has_permission(p_user, 'financial_management', 'approve') then return true; end if;
  if p_perm = 'approve_expenses' and public._has_permission(p_user, 'expense_approvals', 'approve') then return true; end if;
  if p_perm = 'view_finance' and (public._has_permission(p_user, 'financial_management', 'view') or public._has_permission(p_user, 'reports', 'view')) then return true; end if;

  -- event-specific assignment
  return exists (
    select 1 from public.user_event_assignments a
      left join public.event_permissions ep on ep.assignment_id = a.id
     where a.user_id = p_user and a.event_id = p_event
       and (p_perm = 'view'
            or ep.permission = p_perm
            or (ep.permission = 'manage' and p_perm in ('manage_participants','manage_sponsors'))));
end $$;

create or replace function public.has_event_permission(p_event uuid, p_perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select public._has_event_permission(auth.uid(), p_event, p_perm);
$$;

create or replace function public._require_event(p_event uuid, p_perm text) returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._has_event_permission(auth.uid(), p_event, p_perm) then
    raise exception 'Permission denied for this event (%)', p_perm using errcode = '42501';
  end if;
  return auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- Event structure
-- ---------------------------------------------------------------------
create table public.event_budget_lines (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  category    text not null,
  description text,
  amount      numeric(14,2) not null check (amount >= 0),
  created_at  timestamptz not null default now()
);

create table public.event_activities (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references public.events(id) on delete cascade,
  name           text not null,
  description    text,
  coordinator    text,
  starts_at      timestamptz,
  budget         numeric(14,2) not null default 0 check (budget >= 0),
  status         text not null default 'planned' check (status in ('planned','in_progress','completed','cancelled')),
  sort_order     int not null default 100,
  created_at     timestamptz not null default now()
);

create table public.teams (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid not null references public.events(id) on delete cascade,
  name         text not null,
  kind         text not null default 'team' check (kind in ('team','house')),
  colour       text,
  captain_name text,
  notes        text,
  created_at   timestamptz not null default now(),
  unique (event_id, name)
);

create table public.participants (
  id                   uuid primary key default gen_random_uuid(),
  event_id             uuid not null references public.events(id) on delete cascade,
  full_name            text not null,
  contact_number       text,
  email                text,
  member_id            uuid references public.welfare_members(id) on delete set null,
  team_id              uuid references public.teams(id) on delete set null,
  registration_date    date not null default current_date,
  payment_status       text not null default 'not_required' check (payment_status in ('not_required','unpaid','paid','waived')),
  participation_status text not null default 'registered' check (participation_status in ('registered','confirmed','participated','withdrawn')),
  notes                text,
  created_at           timestamptz not null default now()
);
create index participants_event_idx on public.participants (event_id);

-- Awurudu traditional games and UGA Battle sports share one competition model
create table public.event_games (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events(id) on delete cascade,
  name          text not null,
  kind          text not null default 'game' check (kind in ('game','sport')),
  category      text,
  format        text not null default 'individual' check (format in ('individual','team')),
  description   text,
  rules         text,
  scheduled_at  timestamptz,
  venue         text,
  max_entries   int check (max_entries is null or max_entries > 0),
  prize_details text,
  points_first  numeric(6,2) not null default 5,
  points_second numeric(6,2) not null default 3,
  points_third  numeric(6,2) not null default 1,
  status        text not null default 'planned' check (status in ('planned','open','in_progress','completed','cancelled')),
  sort_order    int not null default 100,
  created_at    timestamptz not null default now(),
  unique (event_id, name)
);

create table public.competition_entries (
  id             uuid primary key default gen_random_uuid(),
  game_id        uuid not null references public.event_games(id) on delete cascade,
  participant_id uuid references public.participants(id) on delete cascade,
  team_id        uuid references public.teams(id) on delete cascade,
  status         text not null default 'registered' check (status in ('registered','withdrawn','disqualified')),
  created_at     timestamptz not null default now(),
  check ((participant_id is null) <> (team_id is null))
);
create unique index competition_entries_p_uq on public.competition_entries (game_id, participant_id) where participant_id is not null;
create unique index competition_entries_t_uq on public.competition_entries (game_id, team_id) where team_id is not null;

create table public.matches (
  id                    uuid primary key default gen_random_uuid(),
  game_id               uuid not null references public.event_games(id) on delete cascade,
  round                 text,
  team_a_id             uuid references public.teams(id) on delete set null,
  team_b_id             uuid references public.teams(id) on delete set null,
  participant_a_id      uuid references public.participants(id) on delete set null,
  participant_b_id      uuid references public.participants(id) on delete set null,
  scheduled_at          timestamptz,
  venue                 text,
  status                text not null default 'scheduled' check (status in ('scheduled','live','completed','postponed','cancelled')),
  score_a               text,
  score_b               text,
  winner_team_id        uuid references public.teams(id) on delete set null,
  winner_participant_id uuid references public.participants(id) on delete set null,
  notes                 text,
  created_at            timestamptz not null default now()
);

create table public.competition_results (
  id             uuid primary key default gen_random_uuid(),
  game_id        uuid not null references public.event_games(id) on delete cascade,
  place          int not null check (place between 1 and 50),
  team_id        uuid references public.teams(id) on delete cascade,
  participant_id uuid references public.participants(id) on delete cascade,
  points         numeric(6,2) not null default 0,
  score          text,
  prize          text,
  remarks        text,
  created_at     timestamptz not null default now(),
  check ((participant_id is null) <> (team_id is null))
);

create table public.event_officials (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  game_id     uuid references public.event_games(id) on delete cascade,
  name        text not null,
  member_id   uuid references public.welfare_members(id) on delete set null,
  role        text not null default 'coordinator' check (role in ('coordinator','judge','referee','volunteer')),
  contact     text,
  created_at  timestamptz not null default now()
);

create table public.awards (
  id                       uuid primary key default gen_random_uuid(),
  event_id                 uuid not null references public.events(id) on delete cascade,
  game_id                  uuid references public.event_games(id) on delete set null,
  title                    text not null,
  recipient_name           text not null,
  recipient_team_id        uuid references public.teams(id) on delete set null,
  recipient_participant_id uuid references public.participants(id) on delete set null,
  prize                    text,
  value                    numeric(14,2) not null default 0 check (value >= 0),
  certificate_no           text unique,
  awarded_on               date,
  created_at               timestamptz not null default now()
);

create table public.sponsors (
  id                uuid primary key default gen_random_uuid(),
  event_id          uuid not null references public.events(id) on delete cascade,
  name              text not null,
  contact_person    text,
  email             text,
  phone             text,
  package           text,
  pledged_amount    numeric(14,2) not null default 0 check (pledged_amount >= 0),
  contribution_date date,
  notes             text,
  created_at        timestamptz not null default now()
);

-- Points table (UGA Battle houses / Awurudu teams)
create view public.event_points_table with (security_invoker = true) as
  select g.event_id, r.team_id, t.name as team_name, t.colour,
         sum(r.points) as points,
         count(*) filter (where r.place = 1) as golds,
         count(*) filter (where r.place = 2) as silvers,
         count(*) filter (where r.place = 3) as bronzes
    from public.competition_results r
    join public.event_games g on g.id = r.game_id
    join public.teams t on t.id = r.team_id
   group by g.event_id, r.team_id, t.name, t.colour;

-- Public website: only safe columns of public events (no budgets)
create view public.public_events as
  select e.id, e.name, e.slug, e.kind, c.name as category, e.description, e.banner_url,
         e.start_date, e.end_date, e.venue, e.status, e.is_featured
    from public.events e join public.event_categories c on c.id = e.category_id
   where e.is_public and e.status <> 'cancelled';

-- ---------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------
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
    new.committee_term_id := coalesce(new.committee_term_id, (select id from public.committee_terms where status = 'active'));
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger events_before before insert or update on public.events
  for each row execute function public._events_before();
create trigger events_audit after insert or update or delete on public.events
  for each row execute function public._audit_row();

create or replace function public._events_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._notify_permission(public.event_module(new.kind), 'view', 'event', 'New event: ' || new.name,
    to_char(new.start_date, 'DD Mon YYYY') || coalesce(' · ' || new.venue, ''), '/admin/events/' || new.id, null, auth.uid());
  return new;
end $$;
create trigger events_notify after insert on public.events
  for each row execute function public._events_notify();

create trigger uea_audit after insert or update or delete on public.user_event_assignments
  for each row execute function public._audit_row();
create trigger sponsors_audit after insert or update or delete on public.sponsors
  for each row execute function public._audit_row();
create trigger awards_audit after insert or update or delete on public.awards
  for each row execute function public._audit_row();
create trigger results_audit after insert or update or delete on public.competition_results
  for each row execute function public._audit_row();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.event_categories       enable row level security;
alter table public.events                 enable row level security;
alter table public.user_event_assignments enable row level security;
alter table public.event_permissions      enable row level security;
alter table public.event_budget_lines     enable row level security;
alter table public.event_activities       enable row level security;
alter table public.teams                  enable row level security;
alter table public.participants           enable row level security;
alter table public.event_games            enable row level security;
alter table public.competition_entries    enable row level security;
alter table public.matches                enable row level security;
alter table public.competition_results    enable row level security;
alter table public.event_officials        enable row level security;
alter table public.awards                 enable row level security;
alter table public.sponsors               enable row level security;

create policy ec_read  on public.event_categories for select to authenticated using (public.is_active_user());
create policy ec_write on public.event_categories for all to authenticated
  using (public.has_permission('events','edit')) with check (public.has_permission('events','edit'));

create policy events_read   on public.events for select to authenticated using (public.has_event_permission(id, 'view'));
create policy events_insert on public.events for insert to authenticated
  with check (public.can_event_module((select kind from public.event_categories where id = category_id), 'create'));
create policy events_update on public.events for update to authenticated
  using (public.has_event_permission(id, 'manage')) with check (public.has_event_permission(id, 'manage'));
create policy events_delete on public.events for delete to authenticated
  using (public.can_event_module(kind, 'delete')
         and not exists (select 1 from public.participants p where p.event_id = events.id));

create policy uea_read on public.user_event_assignments for select to authenticated
  using (user_id = auth.uid() or public.is_super_admin() or public.has_permission('user_management','view'));
create policy ep_read on public.event_permissions for select to authenticated
  using (exists (select 1 from public.user_event_assignments a where a.id = assignment_id));

-- Child tables: view with the event, write with event management
do $$
declare t text;
begin
  foreach t in array array['event_budget_lines','event_activities','teams','event_officials','awards'] loop
    execute format('create policy %1$s_read on public.%1$s for select to authenticated using (public.has_event_permission(event_id, ''view''))', t);
    execute format('create policy %1$s_write on public.%1$s for all to authenticated using (public.has_event_permission(event_id, ''manage'')) with check (public.has_event_permission(event_id, ''manage''))', t);
  end loop;
end $$;

create policy event_games_read  on public.event_games for select to authenticated using (public.has_event_permission(event_id, 'view'));
create policy event_games_write on public.event_games for all to authenticated
  using (public.has_event_permission(event_id, 'manage')) with check (public.has_event_permission(event_id, 'manage'));

create policy participants_read  on public.participants for select to authenticated using (public.has_event_permission(event_id, 'view'));
create policy participants_write on public.participants for all to authenticated
  using (public.has_event_permission(event_id, 'manage_participants')) with check (public.has_event_permission(event_id, 'manage_participants'));

create policy sponsors_read  on public.sponsors for select to authenticated
  using (public.has_event_permission(event_id, 'view') and (public.has_permission('sponsors','view') or public.has_event_permission(event_id, 'manage_sponsors')));
create policy sponsors_write on public.sponsors for all to authenticated
  using (public.has_event_permission(event_id, 'manage_sponsors')) with check (public.has_event_permission(event_id, 'manage_sponsors'));

create policy entries_read  on public.competition_entries for select to authenticated
  using (exists (select 1 from public.event_games g where g.id = game_id));
create policy entries_write on public.competition_entries for all to authenticated
  using (public.has_event_permission((select event_id from public.event_games where id = game_id), 'manage_participants'))
  with check (public.has_event_permission((select event_id from public.event_games where id = game_id), 'manage_participants'));
create policy matches_read  on public.matches for select to authenticated
  using (exists (select 1 from public.event_games g where g.id = game_id));
create policy matches_write on public.matches for all to authenticated
  using (public.has_event_permission((select event_id from public.event_games where id = game_id), 'manage'))
  with check (public.has_event_permission((select event_id from public.event_games where id = game_id), 'manage'));
create policy results_read  on public.competition_results for select to authenticated
  using (exists (select 1 from public.event_games g where g.id = game_id));
create policy results_write on public.competition_results for all to authenticated
  using (public.has_event_permission((select event_id from public.event_games where id = game_id), 'manage'))
  with check (public.has_event_permission((select event_id from public.event_games where id = game_id), 'manage'));

-- ---------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------
-- Super Admin assigns a user to an event with specific permissions (empty array removes access)
create or replace function public.set_event_assignment(p_user uuid, p_event uuid, p_permissions text[], p_role_label text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text;
begin
  perform public._require_super_admin();
  select name into v_name from public.events where id = p_event;
  if v_name is null then raise exception 'Event not found'; end if;
  if not exists (select 1 from public.users where id = p_user) then raise exception 'User not found'; end if;
  if p_permissions is null or cardinality(p_permissions) = 0 then
    delete from public.user_event_assignments where user_id = p_user and event_id = p_event;
    perform public._log('event_access.removed', 'users', p_user::text, format('Removed access to %s', v_name));
    return;
  end if;
  insert into public.user_event_assignments (user_id, event_id, role_label, assigned_by)
  values (p_user, p_event, p_role_label, auth.uid())
  on conflict (user_id, event_id) do update set role_label = excluded.role_label, assigned_by = excluded.assigned_by
  returning id into v_id;
  delete from public.event_permissions where assignment_id = v_id;
  insert into public.event_permissions (assignment_id, permission)
  select v_id, x from unnest(p_permissions) x group by x;
  perform public._log('event_access.set', 'users', p_user::text, format('Access to %s: %s', v_name, array_to_string(p_permissions, ', ')));
  perform public._notify_user(p_user, 'event', 'Event access updated', 'You now have access to ' || v_name, '/admin/events/' || p_event);
end $$;

-- Copy structure (activities, games, teams, budget template) but NEVER money, payments, participants or results
create or replace function public.duplicate_event(p_event uuid, p_name text, p_start date, p_end date) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_src public.events%rowtype; v_new uuid; v_shift int;
begin
  select * into v_src from public.events where id = p_event;
  if not found then raise exception 'Event not found'; end if;
  if not public._has_event_permission(auth.uid(), p_event, 'view') or not public.can_event_module(v_src.kind, 'create') then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  v_shift := p_start - v_src.start_date;
  insert into public.events (name, category_id, description, banner_url, start_date, end_date, venue, coordinator_id,
                             allocated_budget, expected_income, status, is_public, is_featured, duplicated_from)
  values (trim(p_name), v_src.category_id, v_src.description, v_src.banner_url, p_start, p_end, v_src.venue, v_src.coordinator_id,
          v_src.allocated_budget, v_src.expected_income, 'planning', false, false, p_event)
  returning id into v_new;
  insert into public.event_budget_lines (event_id, category, description, amount)
    select v_new, category, description, amount from public.event_budget_lines where event_id = p_event;
  insert into public.event_activities (event_id, name, description, coordinator, starts_at, budget, status, sort_order)
    select v_new, name, description, coordinator, starts_at + make_interval(days => v_shift), budget, 'planned', sort_order
      from public.event_activities where event_id = p_event;
  insert into public.event_games (event_id, name, kind, category, format, description, rules, scheduled_at, venue, max_entries,
                                  prize_details, points_first, points_second, points_third, status, sort_order)
    select v_new, name, kind, category, format, description, rules, scheduled_at + make_interval(days => v_shift), venue, max_entries,
           prize_details, points_first, points_second, points_third, 'planned', sort_order
      from public.event_games where event_id = p_event;
  insert into public.teams (event_id, name, kind, colour)
    select v_new, name, kind, colour from public.teams where event_id = p_event;
  perform public._log('event.duplicated', 'events', v_new::text, format('Duplicated from %s', v_src.name));
  return v_new;
end $$;

-- Record a placing; points come from the game's points scheme
create or replace function public.record_result(p_game uuid, p_place int, p_team uuid, p_participant uuid,
                                                p_score text, p_prize text, p_remarks text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_g public.event_games%rowtype; v_id uuid;
begin
  select * into v_g from public.event_games where id = p_game;
  if not found then raise exception 'Game not found'; end if;
  perform public._require_event(v_g.event_id, 'manage');
  insert into public.competition_results (game_id, place, team_id, participant_id, points, score, prize, remarks)
  values (p_game, p_place, p_team, p_participant,
          case p_place when 1 then v_g.points_first when 2 then v_g.points_second when 3 then v_g.points_third else 0 end,
          p_score, p_prize, p_remarks)
  returning id into v_id;
  return v_id;
end $$;
