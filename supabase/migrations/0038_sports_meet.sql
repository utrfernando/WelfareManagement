-- =====================================================================
-- WelfareHub 0038 : inter-property sports meet
--
--   * A person's placing earns points for their house, as well as team placings.
--   * A house can earn a participation point for every event it enters.
--   * Houses are made by employee number (last two digits / number of houses)
--     or by property, and people are put in them by the same rule.
--   * Entry limits: per house, per person, and men's / women's events.
--   * Heats and finals with lanes and times (up to 20 per race).
--   * Each house has a captain, vice-captain, sports captain and communication director.
-- =====================================================================

alter table public.events
  add column house_rule             text check (house_rule in ('number','property')),
  add column max_individual_entries int  check (max_individual_entries > 0);

alter table public.teams
  add column house_no              int check (house_no > 0),
  add column property_ids          uuid[] not null default '{}',
  add column vice_captain_name     text,
  add column sports_captain_name   text,
  add column communication_name    text;
create unique index teams_house_no_uq on public.teams (event_id, house_no) where house_no is not null;

alter table public.participants
  add column employee_no text,
  add column gender      text check (gender in ('male','female')),
  add column property_id uuid references public.properties(id) on delete set null;
create unique index participants_employee_uq on public.participants (event_id, lower(employee_no)) where employee_no is not null;

alter table public.event_games
  add column gender               text check (gender in ('male','female')),
  add column entries_per_house    int check (entries_per_house > 0),
  add column counts_to_limit      boolean not null default false,
  add column points_participation numeric(6,2) not null default 0 check (points_participation >= 0);

alter table public.competition_entries add column squad text;

-- ---------------------------------------------------------------------
-- Points: team placings + placings of house members + participation.
-- Participation is one award per house per event, once that event has results
-- (or is marked completed), so the board starts at zero.
-- ---------------------------------------------------------------------
create or replace view public.event_points_table with (security_invoker = true) as
  with scores as (
    select g.event_id, coalesce(r.team_id, p.team_id) as team_id, r.points, r.place, 0::numeric as participation
      from public.competition_results r
      join public.event_games g on g.id = r.game_id
      left join public.participants p on p.id = r.participant_id
    union all
    select x.event_id, x.team_id, x.pts, null, x.pts from (
      select distinct g.event_id, g.id as game_id, coalesce(e.team_id, p.team_id) as team_id, g.points_participation as pts
        from public.event_games g
        join public.competition_entries e on e.game_id = g.id and e.status = 'registered'
        left join public.participants p on p.id = e.participant_id
       where g.points_participation > 0 and g.status <> 'cancelled'
         and (g.status = 'completed' or exists (select 1 from public.competition_results r where r.game_id = g.id))) x
  )
  select t.event_id, t.id as team_id, t.name as team_name, t.colour,
         coalesce(sum(s.points), 0) as points,
         count(*) filter (where s.place = 1) as golds,
         count(*) filter (where s.place = 2) as silvers,
         count(*) filter (where s.place = 3) as bronzes,
         coalesce(sum(s.participation), 0) as participation
    from public.teams t
    left join scores s on s.team_id = t.id and s.event_id = t.event_id
   group by t.event_id, t.id, t.name, t.colour;

create or replace view public.public_event_standings as
  with scores as (
    select g.event_id, coalesce(r.team_id, p.team_id) as team_id, r.points, r.place, 0::numeric as participation
      from public.competition_results r
      join public.event_games g on g.id = r.game_id
      left join public.participants p on p.id = r.participant_id
    union all
    select x.event_id, x.team_id, x.pts, null, x.pts from (
      select distinct g.event_id, g.id as game_id, coalesce(e.team_id, p.team_id) as team_id, g.points_participation as pts
        from public.event_games g
        join public.competition_entries e on e.game_id = g.id and e.status = 'registered'
        left join public.participants p on p.id = e.participant_id
       where g.points_participation > 0 and g.status <> 'cancelled'
         and (g.status = 'completed' or exists (select 1 from public.competition_results r where r.game_id = g.id))) x
  )
  select t.event_id, t.id as team_id, t.name as team_name, t.colour,
         coalesce(sum(s.points), 0) as points,
         (count(*) filter (where s.place = 1))::int as golds,
         (count(*) filter (where s.place = 2))::int as silvers,
         (count(*) filter (where s.place = 3))::int as bronzes,
         coalesce(sum(s.participation), 0) as participation
    from public.teams t
    join public.events e on e.id = t.event_id
    left join scores s on s.team_id = t.id and s.event_id = t.event_id
   where e.is_public and e.status <> 'cancelled'
   group by t.event_id, t.id, t.name, t.colour;

create or replace view public.public_event_results as
  select g.event_id, g.id as game_id, g.name as game, g.sort_order, r.place,
         coalesce(t.name, p.full_name) as winner, coalesce(t.colour, pt.colour) as colour, r.score,
         pt.name as house, r.created_at
    from public.competition_results r
    join public.event_games g on g.id = r.game_id
    join public.events e on e.id = g.event_id
    left join public.teams t on t.id = r.team_id
    left join public.participants p on p.id = r.participant_id
    left join public.teams pt on pt.id = p.team_id
   where e.is_public and e.status <> 'cancelled' and r.place <= 3;

-- Nobody can be placed twice in the same event (it would double their points)
create or replace function public.record_result(p_game uuid, p_place int, p_team uuid, p_participant uuid,
                                                p_score text, p_prize text, p_remarks text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_g public.event_games%rowtype; v_id uuid;
begin
  select * into v_g from public.event_games where id = p_game for update;
  if not found then raise exception 'Game not found'; end if;
  perform public._require_event(v_g.event_id, 'manage');
  if exists (select 1 from public.competition_results where game_id = p_game and (team_id = p_team or participant_id = p_participant)) then
    raise exception 'This winner already has a place in %', v_g.name;
  end if;
  insert into public.competition_results (game_id, place, team_id, participant_id, points, score, prize, remarks)
  values (p_game, p_place, p_team, p_participant,
          case p_place when 1 then v_g.points_first when 2 then v_g.points_second when 3 then v_g.points_third else 0 end,
          p_score, p_prize, p_remarks)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- Entry limits
-- ---------------------------------------------------------------------
create or replace function public._entry_limits() returns trigger
language plpgsql security definer set search_path = public as $$
declare g public.event_games%rowtype; p public.participants%rowtype; v_max int; n int;
begin
  -- lock the game so two people entering at once cannot both take the last place
  select * into g from public.event_games where id = new.game_id for update;
  if new.participant_id is not null then
    select * into p from public.participants where id = new.participant_id for update;
    if p.event_id <> g.event_id then raise exception 'This person is not registered for this event'; end if;
  elsif not exists (select 1 from public.teams where id = new.team_id and event_id = g.event_id) then
    raise exception 'This team is not part of this event';
  end if;
  if new.status <> 'registered' then return new; end if;

  if g.max_entries is not null then
    select count(*) into n from public.competition_entries where game_id = g.id and status = 'registered' and id <> new.id;
    if n >= g.max_entries then raise exception '% is full (% entries)', g.name, g.max_entries; end if;
  end if;
  if new.participant_id is null then return new; end if;

  if g.gender is not null and p.gender is not null and p.gender <> g.gender then
    raise exception '% is only for %', g.name, case g.gender when 'male' then 'men' else 'women' end;
  end if;
  if g.entries_per_house is not null then
    if p.team_id is null then raise exception '% has no house yet', p.full_name; end if;
    select count(*) into n from public.competition_entries e join public.participants x on x.id = e.participant_id
     where e.game_id = g.id and e.status = 'registered' and x.team_id = p.team_id and e.id <> new.id;
    if n >= g.entries_per_house then
      raise exception '% already has % in %', (select name from public.teams where id = p.team_id),
        case g.entries_per_house when 1 then '1 entry' else g.entries_per_house || ' entries' end, g.name;
    end if;
  end if;
  if g.counts_to_limit then
    select max_individual_entries into v_max from public.events where id = g.event_id;
    if v_max is not null then
      select count(*) into n from public.competition_entries e join public.event_games x on x.id = e.game_id
       where e.participant_id = p.id and e.status = 'registered' and x.counts_to_limit and x.status <> 'cancelled' and e.id <> new.id;
      if n >= v_max then raise exception '% is already in % individual events, the most allowed', p.full_name, v_max; end if;
    end if;
  end if;
  return new;
end $$;
create trigger entries_limits before insert or update of game_id, participant_id, team_id, status on public.competition_entries
  for each row execute function public._entry_limits();

-- ---------------------------------------------------------------------
-- Houses
-- ---------------------------------------------------------------------
create or replace function public._house_for(p_event uuid, p_employee_no text, p_property uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_rule text; v_n int; v_digits text;
begin
  select house_rule into v_rule from public.events where id = p_event;
  if v_rule = 'property' then
    return (select id from public.teams where event_id = p_event and p_property = any(property_ids) limit 1);
  elsif v_rule = 'number' then
    select count(*) into v_n from public.teams where event_id = p_event and house_no is not null;
    v_digits := right(regexp_replace(coalesce(p_employee_no, ''), '\D', '', 'g'), 2);
    if v_n = 0 or v_digits = '' then return null; end if;
    return (select id from public.teams where event_id = p_event and house_no = v_digits::int % v_n + 1);
  end if;
  return null;
end $$;

/* p_scheme: six | four | property | null (leave the houses as they are).
   p_programme adds the sports meet events that are not there yet. */
create or replace function public.setup_sports_meet(p_event uuid, p_scheme text, p_max_individual int, p_programme boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ev public.events%rowtype; v_added int := 0;
  v_colours text[] := array['#d62828','#1d4ed8','#15803d','#eab308','#7e22ce','#ea580c','#0891b2'];
begin
  perform public._require_event(p_event, 'manage');
  select * into v_ev from public.events where id = p_event for update;
  if v_ev.kind <> 'sports' then raise exception 'This is only for sports events'; end if;
  if p_scheme is not null then
    if p_scheme not in ('six','four','property') then raise exception 'Choose how to make the houses'; end if;
    if exists (select 1 from public.teams t where t.event_id = p_event and t.kind = 'house' and (
         exists (select 1 from public.participants p where p.team_id = t.id)
      or exists (select 1 from public.competition_entries e where e.team_id = t.id)
      or exists (select 1 from public.matches m where t.id in (m.team_a_id, m.team_b_id, m.winner_team_id))
      or exists (select 1 from public.competition_results r where r.team_id = t.id)
      or exists (select 1 from public.awards a where a.recipient_team_id = t.id))) then
      raise exception 'The houses already have people or entries in them, so they cannot be replaced';
    end if;
    delete from public.teams where event_id = p_event and kind = 'house';
    if p_scheme = 'property' then
      insert into public.teams (event_id, name, kind, colour, property_ids)
      select p_event, h.name, 'house', v_colours[h.n],
             coalesce((select array_agg(p.id) from public.properties p where p.code = any(h.codes)), '{}')
        from (values (1, 'Head Office', array['HO']), (2, 'Uga Ulagalla', array['ULA']), (3, 'Uga Jungle Beach', array['JB']),
                     (4, 'Uga Bay', array['BAY']), (5, 'Uga Chena Huts', array['CHENA']), (6, 'Uga Ghiri', array['GHIRI']),
                     (7, 'Uga Villas', array['PRAVA','HALL','RIVA'])) h(n, name, codes);
    else
      insert into public.teams (event_id, name, kind, colour, house_no)
      select p_event, 'House ' || n, 'house', v_colours[n], n from generate_series(1, case p_scheme when 'six' then 6 else 4 end) n;
    end if;
    update public.events set house_rule = case p_scheme when 'property' then 'property' else 'number' end where id = p_event;
  end if;
  update public.events set max_individual_entries = p_max_individual where id = p_event;

  if p_programme then
    insert into public.event_games (event_id, name, kind, category, format, gender, entries_per_house, counts_to_limit, rules,
                                    points_first, points_second, points_third, points_participation, scheduled_at, sort_order)
    select p_event, x.name, 'sport', x.category, x.format, x.gender, x.per_house, x.lim, x.rules,
           case x.big when true then 10 else 5 end, case x.big when true then 7 else 3 end, case x.big when true then 5 else 1 end, 1,
           (v_ev.start_date + x.at::time) at time zone 'Asia/Colombo', x.n
      from (values
        ( 10, 'March past and house cheer', 'House spirit', 'team',       null,     null, false, 'Judged. The whole house takes part.', true,  '07:45'),
        ( 20, '100 m (men)',                'Track',        'individual', 'male',   3,    true,  'Heats and final',                    false, '08:30'),
        ( 21, '100 m (women)',              'Track',        'individual', 'female', 3,    true,  'Heats and final',                    false, '08:30'),
        ( 30, '200 m (men)',                'Track',        'individual', 'male',   3,    true,  'Heats and final',                    false, '08:30'),
        ( 31, '200 m (women)',              'Track',        'individual', 'female', 3,    true,  'Heats and final',                    false, '08:30'),
        ( 40, '400 m (men)',                'Track',        'individual', 'male',   2,    true,  'Heats and final',                    false, '08:30'),
        ( 41, '400 m (women)',              'Track',        'individual', 'female', 2,    true,  'Heats and final',                    false, '08:30'),
        ( 50, 'Long jump (men)',            'Field',        'individual', 'male',   2,    true,  '3 attempts each',                    false, '08:30'),
        ( 51, 'Long jump (women)',          'Field',        'individual', 'female', 2,    true,  '3 attempts each',                    false, '08:30'),
        ( 60, '800 m (men)',                'Track',        'individual', 'male',   2,    true,  'Straight final',                     false, '10:15'),
        ( 61, '800 m (women)',              'Track',        'individual', 'female', 2,    true,  'Straight final',                     false, '10:15'),
        ( 70, '100 m over-40s (men)',       'Track',        'individual', 'male',   2,    true,  'Straight final. Aged 40 or over.',   false, '10:15'),
        ( 71, '100 m over-40s (women)',     'Track',        'individual', 'female', 2,    true,  'Straight final. Aged 40 or over.',   false, '10:15'),
        ( 80, 'Shot put (men)',             'Field',        'individual', 'male',   2,    true,  '3 attempts each',                    false, '10:15'),
        ( 81, 'Shot put (women)',           'Field',        'individual', 'female', 2,    true,  '3 attempts each',                    false, '10:15'),
        ( 90, 'Sack race',                  'Fun',          'individual', null,     2,    false, 'Straight final',                     false, '11:30'),
        ( 91, 'Lemon-and-spoon race',       'Fun',          'individual', null,     2,    false, 'Straight final',                     false, '11:30'),
        ( 92, 'Three-legged race',          'Fun',          'team',       null,     null, false, 'One pair per house. Straight final', false, '11:30'),
        (100, 'Tug of war (men)',           'Team',         'team',       'male',   null, false, 'Team of 8. Knockout',                true,  '11:30'),
        (101, 'Tug of war (women)',         'Team',         'team',       'female', null, false, 'Team of 8. Knockout',                true,  '11:30'),
        (110, '4 x 100 m relay (men)',      'Track relay',  'team',       'male',   null, false, 'One team per house. Straight final', true,  '14:45'),
        (111, '4 x 100 m relay (women)',    'Track relay',  'team',       'female', null, false, 'One team per house. Straight final', true,  '14:45'),
        (112, '4 x 100 m mixed relay',      'Track relay',  'team',       null,     null, false, '2 men and 2 women. Straight final',  true,  '14:45')
      ) x(n, name, category, format, gender, per_house, lim, rules, big, at)
    on conflict (event_id, name) do nothing;
    get diagnostics v_added = row_count;
  end if;
  perform public._log('event.sports_setup', 'events', p_event::text, format('Sports meet setup: houses %s, %s events added', coalesce(p_scheme, 'unchanged'), v_added));
  return jsonb_build_object('houses', (select count(*) from public.teams where event_id = p_event and kind = 'house'), 'games_added', v_added);
end $$;

-- Puts everyone who has no house into one, by the event's rule. Nobody is moved.
create or replace function public.assign_houses(p_event uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_done int; v_left int;
begin
  perform public._require_event(p_event, 'manage_participants');
  if (select house_rule from public.events where id = p_event) is null then raise exception 'Set up the houses first'; end if;
  update public.participants p set team_id = public._house_for(p_event, p.employee_no, p.property_id)
   where p.event_id = p_event and p.team_id is null and p.participation_status <> 'withdrawn'
     and public._house_for(p_event, p.employee_no, p.property_id) is not null;
  get diagnostics v_done = row_count;
  select count(*) into v_left from public.participants where event_id = p_event and team_id is null and participation_status <> 'withdrawn';
  return jsonb_build_object('assigned', v_done, 'without_house', v_left);
end $$;

create or replace function public._property_key(p text) returns text language sql immutable set search_path = public as $$
  select regexp_replace(regexp_replace(lower(coalesce(p, '')), '\m(uga|the)\M', '', 'g'), '[^a-z0-9]', '', 'g')
$$;

create or replace function public.import_participants(p_event uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; v_name text; v_emp text; v_prop uuid; v_team uuid; v_gender text; v_ok int := 0; v_none int := 0; v_err jsonb := '[]'::jsonb;
begin
  perform public._require_event(p_event, 'manage_participants');
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no rows'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Import at most 2000 people at a time'; end if;
  for r in select value as v, ordinality as n from jsonb_array_elements(p_rows) with ordinality loop
    begin
      v_name := trim(coalesce(r.v->>'full_name', ''));
      v_emp := nullif(trim(coalesce(r.v->>'employee_no', '')), '');
      if length(v_name) not between 2 and 120 then raise exception 'Name is missing'; end if;
      v_gender := case when lower(trim(r.v->>'gender')) in ('m','male','man','men') then 'male'
                       when lower(trim(r.v->>'gender')) in ('f','female','woman','women') then 'female' end;
      if v_gender is null and nullif(trim(r.v->>'gender'), '') is not null then raise exception 'Gender must be Male or Female'; end if;
      v_prop := null;
      if nullif(trim(r.v->>'property'), '') is not null then
        select id into v_prop from public.properties
         where lower(code) = lower(trim(r.v->>'property')) or public._property_key(name) = public._property_key(r.v->>'property') limit 1;
        if v_prop is null then raise exception 'Unknown property: %', r.v->>'property'; end if;
      end if;
      if v_emp is not null and exists (select 1 from public.participants where event_id = p_event and lower(employee_no) = lower(v_emp)) then
        raise exception 'Employee number % is already registered', v_emp;
      end if;
      if nullif(trim(r.v->>'house'), '') is not null then
        select id into v_team from public.teams where event_id = p_event and lower(name) = lower(trim(r.v->>'house'));
        if v_team is null then raise exception 'Unknown house: %', r.v->>'house'; end if;
      else
        v_team := public._house_for(p_event, v_emp, v_prop);
      end if;
      insert into public.participants (event_id, full_name, employee_no, gender, property_id, team_id, contact_number, email)
      values (p_event, v_name, v_emp, v_gender, v_prop, v_team, nullif(trim(r.v->>'contact_number'), ''), nullif(trim(r.v->>'email'), ''));
      v_ok := v_ok + 1;
      if v_team is null then v_none := v_none + 1; end if;
    exception when others then
      v_err := v_err || jsonb_build_object('row', r.n, 'name', v_name, 'error', sqlerrm);
    end;
  end loop;
  perform public._log('event.participants_imported', 'events', p_event::text, format('%s participants imported', v_ok));
  return jsonb_build_object('imported', v_ok, 'without_house', v_none, 'errors', v_err);
end $$;

-- ---------------------------------------------------------------------
-- Heats and finals. Lanes are written only by the functions below.
-- ---------------------------------------------------------------------
create table public.race_lanes (
  id         uuid primary key default gen_random_uuid(),
  game_id    uuid not null references public.event_games(id) on delete cascade,
  round      text not null check (round in ('heat','final')),
  heat_no    int  not null check (heat_no > 0),
  lane       int  not null check (lane between 1 and 20),
  entry_id   uuid not null references public.competition_entries(id) on delete cascade,
  seconds    numeric(8,2) check (seconds > 0),
  created_at timestamptz not null default now(),
  unique (game_id, round, heat_no, lane),
  unique (game_id, round, entry_id)
);
create index race_lanes_entry_idx on public.race_lanes (entry_id);
alter table public.race_lanes enable row level security;
create policy race_lanes_read on public.race_lanes for select to authenticated
  using (exists (select 1 from public.event_games g where g.id = game_id));
revoke all on public.race_lanes from anon, authenticated;
grant select on public.race_lanes to authenticated;

create or replace function public._race_game(p_game uuid) returns public.event_games
language plpgsql security definer set search_path = public as $$
declare g public.event_games%rowtype;
begin
  select * into g from public.event_games where id = p_game for update;
  if not found then raise exception 'Game not found'; end if;
  perform public._require_event(g.event_id, 'manage');
  if exists (select 1 from public.competition_results where game_id = p_game) then
    raise exception 'Results are already recorded for %. Delete them first to change the race', g.name;
  end if;
  return g;
end $$;

-- Draws heats at random, keeping members of one house apart. If everyone fits in one race, it is the final.
create or replace function public.draw_heats(p_game uuid, p_lanes int, p_redraw boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int; v_heats int;
begin
  perform public._race_game(p_game);
  if p_lanes is null or p_lanes not between 2 and 20 then raise exception 'Lanes must be between 2 and 20'; end if;
  if not coalesce(p_redraw, false) and exists (select 1 from public.race_lanes where game_id = p_game and seconds is not null) then
    raise exception 'Times are already recorded for this race';
  end if;
  select count(*) into v_n from public.competition_entries where game_id = p_game and status = 'registered';
  if v_n < 2 then raise exception 'Add at least two entries first'; end if;
  v_heats := ceil(v_n::numeric / p_lanes);
  delete from public.race_lanes where game_id = p_game;
  insert into public.race_lanes (game_id, round, heat_no, lane, entry_id)
  select p_game, case when v_heats = 1 then 'final' else 'heat' end, heat, row_number() over (partition by heat order by random()), id
    from (select id, ((row_number() over (order by house_order, house, random()) - 1) % v_heats)::int + 1 as heat
            from (select e.id, coalesce(e.team_id, p.team_id) as house, md5(p_game::text || coalesce(e.team_id, p.team_id)::text) as house_order
                    from public.competition_entries e left join public.participants p on p.id = e.participant_id
                   where e.game_id = p_game and e.status = 'registered') a) b;
  return jsonb_build_object('entries', v_n, 'heats', v_heats);
end $$;

-- p_times: [{"id": lane row, "seconds": 12.34 or null}]; null means did not start or finish
create or replace function public.record_times(p_game uuid, p_times jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._race_game(p_game);
  if exists (select 1 from public.race_lanes where game_id = p_game and round = 'final')
     and exists (select 1 from jsonb_array_elements(p_times) t join public.race_lanes l on l.id = (t->>'id')::uuid
                  where l.game_id = p_game and l.round = 'heat' and l.seconds is distinct from (t->>'seconds')::numeric(8,2)) then
    raise exception 'The final is already drawn, so heat times cannot change';
  end if;
  update public.race_lanes l set seconds = (t->>'seconds')::numeric
    from jsonb_array_elements(p_times) t
   where l.id = (t->>'id')::uuid and l.game_id = p_game;
end $$;

-- The fastest times across all heats go to the final, fastest in the middle lanes.
create or replace function public.draw_final(p_game uuid, p_lanes int) returns int
language plpgsql security definer set search_path = public as $$
declare v_missing int; v_n int; v_mid int := (p_lanes + 1) / 2;
begin
  perform public._race_game(p_game);
  if p_lanes is null or p_lanes not between 2 and 20 then raise exception 'Lanes must be between 2 and 20'; end if;
  if not exists (select 1 from public.race_lanes where game_id = p_game and round = 'heat') then raise exception 'Draw the heats first'; end if;
  if exists (select 1 from public.race_lanes where game_id = p_game and round = 'final' and seconds is not null) then raise exception 'The final already has times'; end if;
  select min(heat_no) into v_missing from (select heat_no from public.race_lanes where game_id = p_game and round = 'heat' group by heat_no having count(seconds) = 0) x;
  if v_missing is not null then raise exception 'Heat % has no times yet', v_missing; end if;
  delete from public.race_lanes where game_id = p_game and round = 'final';
  insert into public.race_lanes (game_id, round, heat_no, lane, entry_id)
  select p_game, 'final', 1, o.lane, f.entry_id
    from (select l.entry_id, row_number() over (order by l.seconds, l.id) as rk
            from public.race_lanes l join public.competition_entries e on e.id = l.entry_id
           where l.game_id = p_game and l.round = 'heat' and l.seconds is not null and e.status = 'registered') f
    join (select lane, row_number() over (order by abs(lane - v_mid), lane desc) as rk from generate_series(1, p_lanes) lane) o using (rk);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Turns the final's times into places and points. Equal times share a place.
create or replace function public.finish_race(p_game uuid) returns int
language plpgsql security definer set search_path = public as $$
declare g public.event_games%rowtype; v_n int;
begin
  g := public._race_game(p_game);
  insert into public.competition_results (game_id, place, team_id, participant_id, points, score, prize)
  select p_game, x.place, x.team_id, x.participant_id,
         case x.place when 1 then g.points_first when 2 then g.points_second when 3 then g.points_third else 0 end,
         case when x.seconds >= 60 then floor(x.seconds / 60)::int || ':' || to_char(x.seconds % 60, 'FM00.00') else to_char(x.seconds, 'FM990.00') || ' s' end,
         case when x.place <= 3 then g.prize_details end
    from (select e.team_id, e.participant_id, l.seconds, rank() over (order by l.seconds)::int as place
            from public.race_lanes l join public.competition_entries e on e.id = l.entry_id
           where l.game_id = p_game and l.round = 'final' and l.seconds is not null and e.status = 'registered') x;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'Enter the times of the final first'; end if;
  update public.event_games set status = 'completed' where id = p_game;
  return v_n;
end $$;

-- ---------------------------------------------------------------------
-- Duplicating an event also copies the new settings
-- ---------------------------------------------------------------------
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
                             allocated_budget, expected_income, status, is_public, is_featured, duplicated_from, house_rule, max_individual_entries)
  values (trim(p_name), v_src.category_id, v_src.description, v_src.banner_url, p_start, p_end, v_src.venue, v_src.coordinator_id,
          v_src.allocated_budget, v_src.expected_income, 'planning', false, false, p_event, v_src.house_rule, v_src.max_individual_entries)
  returning id into v_new;
  insert into public.event_budget_lines (event_id, category, description, amount)
    select v_new, category, description, amount from public.event_budget_lines where event_id = p_event;
  insert into public.event_activities (event_id, name, description, coordinator, starts_at, budget, status, sort_order)
    select v_new, name, description, coordinator, starts_at + make_interval(days => v_shift), budget, 'planned', sort_order
      from public.event_activities where event_id = p_event;
  insert into public.event_games (event_id, name, kind, category, format, description, rules, scheduled_at, venue, max_entries,
                                  prize_details, points_first, points_second, points_third, status, sort_order,
                                  gender, entries_per_house, counts_to_limit, points_participation)
    select v_new, name, kind, category, format, description, rules, scheduled_at + make_interval(days => v_shift), venue, max_entries,
           prize_details, points_first, points_second, points_third, 'planned', sort_order,
           gender, entries_per_house, counts_to_limit, points_participation
      from public.event_games where event_id = p_event;
  insert into public.teams (event_id, name, kind, colour, house_no, property_ids)
    select v_new, name, kind, colour, house_no, property_ids from public.teams where event_id = p_event;
  perform public._log('event.duplicated', 'events', v_new::text, format('Duplicated from %s', v_src.name));
  return v_new;
end $$;

grant select on public.public_event_standings, public.public_event_results to anon, authenticated;
revoke execute on function public._entry_limits(), public._house_for(uuid, text, uuid), public._property_key(text), public._race_game(uuid) from public, anon, authenticated;
revoke execute on function public.setup_sports_meet(uuid, text, int, boolean), public.assign_houses(uuid), public.import_participants(uuid, jsonb),
  public.draw_heats(uuid, int, boolean), public.record_times(uuid, jsonb), public.draw_final(uuid, int), public.finish_race(uuid) from public, anon;
grant execute on function public.setup_sports_meet(uuid, text, int, boolean), public.assign_houses(uuid), public.import_participants(uuid, jsonb),
  public.draw_heats(uuid, int, boolean), public.record_times(uuid, jsonb), public.draw_final(uuid, int), public.finish_race(uuid) to authenticated;
