-- =====================================================================
-- UGA Arena 0020 : public website additions
--   * event sign-ups ("I'm coming") from the public event page
--   * photo galleries for events
--   * results and points tables on the public event page
--   * "Meet your committee" page
--   * notice board
-- Only safe columns are exposed to visitors, through views.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Sign-ups
-- ---------------------------------------------------------------------
alter table public.events add column if not exists rsvp_open boolean not null default false;

create table if not exists public.event_rsvps (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  full_name   text not null check (length(trim(full_name)) between 2 and 80),
  property_id uuid references public.properties(id),
  department  text check (department is null or length(department) <= 60),
  contact     text check (contact is null or length(contact) <= 80),
  guests      int not null default 0 check (guests between 0 and 5),
  note        text check (note is null or length(note) <= 300),
  created_at  timestamptz not null default now()
);
create unique index if not exists event_rsvps_once on public.event_rsvps (event_id, lower(trim(full_name)), coalesce(property_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists event_rsvps_event_idx on public.event_rsvps (event_id);
alter table public.event_rsvps enable row level security;
drop policy if exists rsvps_read on public.event_rsvps;
create policy rsvps_read on public.event_rsvps for select to authenticated using (public.has_event_permission(event_id, 'view'));
drop policy if exists rsvps_delete on public.event_rsvps;
create policy rsvps_delete on public.event_rsvps for delete to authenticated using (public.has_event_permission(event_id, 'manage'));
grant select, delete on public.event_rsvps to authenticated;

-- visitors sign up through this function only
create or replace function public.rsvp_event(p_event uuid, p_name text, p_property text, p_department text,
                                              p_contact text, p_guests int default 0, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ev public.events%rowtype; v_prop uuid; v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  select * into v_ev from public.events where id = p_event;
  if not found or not v_ev.is_public or v_ev.status = 'cancelled' then raise exception 'Event not found'; end if;
  if not v_ev.rsvp_open then raise exception 'Sign-ups are closed for this event'; end if;
  if v_ev.end_date < current_date then raise exception 'This event has already taken place'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Please enter your name'; end if;
  if coalesce(p_guests, 0) not between 0 and 5 then raise exception 'You can bring up to 5 guests'; end if;
  if nullif(trim(p_property), '') is not null then
    select id into v_prop from public.properties where code = upper(trim(p_property)) and is_active;
    if v_prop is null then raise exception 'Choose your property'; end if;
  end if;
  if (select count(*) from public.event_rsvps where event_id = p_event) >= 3000 then raise exception 'Sign-ups are full'; end if;
  insert into public.event_rsvps (event_id, full_name, property_id, department, contact, guests, note)
  values (p_event, v_name, v_prop, nullif(trim(p_department), ''), nullif(trim(p_contact), ''), coalesce(p_guests, 0), nullif(trim(p_note), ''))
  on conflict do nothing;
  if not found then raise exception 'You are already on the list for this event'; end if;
  return jsonb_build_object('going', (select count(*) + coalesce(sum(guests), 0) from public.event_rsvps where event_id = p_event));
end $$;

-- ---------------------------------------------------------------------
-- Photo galleries (files live in the event-banners bucket, folder gallery/)
-- ---------------------------------------------------------------------
create table if not exists public.event_photos (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events(id) on delete cascade,
  url        text not null,
  caption    text check (caption is null or length(caption) <= 200),
  sort_order int not null default 100,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists event_photos_event_idx on public.event_photos (event_id);
alter table public.event_photos enable row level security;
drop policy if exists event_photos_read on public.event_photos;
create policy event_photos_read on public.event_photos for select to authenticated using (public.has_event_permission(event_id, 'view'));
drop policy if exists event_photos_write on public.event_photos;
create policy event_photos_write on public.event_photos for all to authenticated
  using (public.has_event_permission(event_id, 'manage')) with check (public.has_event_permission(event_id, 'manage'));
grant select, insert, update, delete on public.event_photos to authenticated;

-- event managers (including coordinators) may upload gallery photos
drop policy if exists "gallery upload" on storage.objects;
create policy "gallery upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'event-banners' and (storage.foldername(name))[1] = 'gallery'
  and public.has_event_permission(((storage.foldername(name))[2])::uuid, 'manage'));

-- ---------------------------------------------------------------------
-- Notice board
-- ---------------------------------------------------------------------
create table if not exists public.notices (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (length(trim(title)) between 3 and 120),
  body         text check (body is null or length(body) <= 2000),
  link_url     text check (link_url is null or link_url ~ '^(https?://|/)'),
  link_label   text check (link_label is null or length(link_label) <= 40),
  property_id  uuid references public.properties(id), -- null = every property
  is_public    boolean not null default true,
  pinned       boolean not null default false,
  publish_from date not null default current_date,
  publish_until date,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  check (publish_until is null or publish_until >= publish_from)
);
alter table public.notices enable row level security;
-- committees post notices for their own property; only all-property users post company-wide ones
create or replace function public._may_post_notice(p_property uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_permission('committees', 'edit')
     and (case when p_property is null then public._all_scope(auth.uid()) else public.in_scope(p_property) end);
$$;
drop policy if exists notices_read on public.notices;
create policy notices_read on public.notices for select to authenticated
  using (public.is_active_user() and (property_id is null or public.in_scope(property_id)));
drop policy if exists notices_write on public.notices;
create policy notices_write on public.notices for all to authenticated
  using (public._may_post_notice(property_id)) with check (public._may_post_notice(property_id));
grant select, insert, update, delete on public.notices to authenticated;
drop trigger if exists notices_audit on public.notices;
create trigger notices_audit after insert or update or delete on public.notices for each row execute function public._audit_row();

-- ---------------------------------------------------------------------
-- What visitors can see
-- ---------------------------------------------------------------------
drop view if exists public.public_events;
create view public.public_events as
  select e.id, e.name, e.slug, e.kind, c.name as category, e.description, e.banner_url,
         e.start_date, e.end_date, e.venue, e.status, e.is_featured, e.start_time, e.end_time,
         pr.name as property, pr.code as property_code, pr.kind as property_kind,
         e.rsvp_open and e.end_date >= current_date as rsvp_open,
         (select count(*) + coalesce(sum(r.guests), 0) from public.event_rsvps r where r.event_id = e.id)::int as going,
         (select count(*) from public.event_photos ph where ph.event_id = e.id)::int as photo_count
    from public.events e join public.event_categories c on c.id = e.category_id
    join public.properties pr on pr.id = e.property_id
   where e.is_public and e.status <> 'cancelled';

create or replace view public.public_event_photos as
  select ph.id, ph.event_id, ph.url, ph.caption, ph.sort_order, ph.created_at
    from public.event_photos ph join public.events e on e.id = ph.event_id
   where e.is_public and e.status <> 'cancelled';

-- team / house standings and podium results of public events
create or replace view public.public_event_standings as
  select g.event_id, t.id as team_id, t.name as team_name, t.colour, sum(r.points) as points,
         count(*) filter (where r.place = 1)::int as golds,
         count(*) filter (where r.place = 2)::int as silvers,
         count(*) filter (where r.place = 3)::int as bronzes
    from public.competition_results r
    join public.event_games g on g.id = r.game_id
    join public.teams t on t.id = r.team_id
    join public.events e on e.id = g.event_id
   where e.is_public and e.status <> 'cancelled'
   group by g.event_id, t.id, t.name, t.colour;

create or replace view public.public_event_results as
  select g.event_id, g.id as game_id, g.name as game, g.sort_order, r.place,
         coalesce(t.name, p.full_name) as winner, t.colour, r.score
    from public.competition_results r
    join public.event_games g on g.id = r.game_id
    join public.events e on e.id = g.event_id
    left join public.teams t on t.id = r.team_id
    left join public.participants p on p.id = r.participant_id
   where e.is_public and e.status <> 'cancelled' and r.place <= 3;

-- the serving committee of each property: name, position and photo only
create or replace view public.public_committee as
  select pr.name as property, pr.code as property_code, pr.sort_order as property_order,
         t.name as term, wp.name as position, wp.sort_order as position_order,
         m.full_name, m.avatar_url
    from public.committee_terms t
    join public.properties pr on pr.id = t.property_id and pr.is_active
    join public.committee_assignments a on a.term_id = t.id and a.is_active
    join public.welfare_positions wp on wp.id = a.position_id
    join public.welfare_members m on m.id = a.member_id
   where t.status = 'active'
     and current_date between coalesce(a.start_date, t.start_date) and coalesce(a.end_date, t.end_date);

create or replace view public.public_notices as
  select n.id, n.title, n.body, n.link_url, n.link_label, n.pinned, n.publish_from,
         pr.name as property, pr.code as property_code
    from public.notices n left join public.properties pr on pr.id = n.property_id
   where n.is_public and n.publish_from <= current_date
     and (n.publish_until is null or n.publish_until >= current_date);

grant select on public.public_events, public.public_event_photos, public.public_event_standings,
  public.public_event_results, public.public_committee, public.public_notices to anon, authenticated;
revoke execute on function public.rsvp_event(uuid, text, text, text, text, int, text) from public;
grant execute on function public.rsvp_event(uuid, text, text, text, text, int, text) to anon, authenticated;
revoke execute on function public._may_post_notice(uuid) from public, anon;
grant execute on function public._may_post_notice(uuid) to authenticated;

-- the Christmas party takes sign-ups straight away
update public.events set rsvp_open = true
 where id = 'a1bb5c0b-e8bb-40ae-8809-b64f88053025' and end_date >= current_date;
