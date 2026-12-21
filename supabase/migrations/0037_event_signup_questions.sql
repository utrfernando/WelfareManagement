-- =====================================================================
-- 0037: each event can ask its own sign-up questions
--
-- events.rsvp_form (all optional):
--   { "title": "Apply to shoot for Uga", "intro": "...",
--     "guests": false,                         -- hide the Guests box
--     "closes_at": "2027-01-03T17:00:00+05:30", -- sign-ups stop by themselves
--     "questions": [ { "key": "gender", "label": "Gender", "type": "choice",
--                      "options": ["Female","Male"], "required": true, "hint": "..." }, ... ] }
--   type is text, date or choice.
-- event_rsvps.answers keeps each person's answers ({ key: value }).
-- Visitors still sign up only through rsvp_event(), which now checks the
-- answers. The website sees the form but never anyone's answers.
-- =====================================================================

alter table public.events add column if not exists rsvp_form jsonb;
alter table public.event_rsvps add column if not exists answers jsonb not null default '{}'::jsonb;

-- Sign-ups are open only while rsvp_open is ticked, the event is ahead, and the closing time (if any) has not passed.
create or replace function public._rsvp_is_open(p_open boolean, p_end date, p_form jsonb) returns boolean
language sql stable as $$
  select coalesce(p_open, false) and p_end >= (now() at time zone 'Asia/Colombo')::date
     and (p_form->>'closes_at' is null or now() < (p_form->>'closes_at')::timestamptz)
$$;

create or replace view public.public_events as
  select e.id, e.name, e.slug, e.kind, c.name as category, e.description, e.banner_url,
         e.start_date, e.end_date, e.venue, e.status, e.is_featured, e.start_time, e.end_time,
         pr.name as property, pr.code as property_code, pr.kind as property_kind,
         public._rsvp_is_open(e.rsvp_open, e.end_date, e.rsvp_form) as rsvp_open,
         (select count(*) + coalesce(sum(r.guests), 0) from public.event_rsvps r where r.event_id = e.id)::int as going,
         (select count(*) from public.event_photos ph where ph.event_id = e.id and ph.is_public)::int as photo_count,
         e.rsvp_form
    from public.events e join public.event_categories c on c.id = e.category_id
    join public.properties pr on pr.id = e.property_id
   where e.is_public and e.status <> 'cancelled';
grant select on public.public_events to anon, authenticated;

drop function if exists public.rsvp_event(uuid, text, text, text, text, int, text);
create or replace function public.rsvp_event(p_event uuid, p_name text, p_property text, p_department text,
                                              p_contact text, p_guests int default 0, p_note text default null,
                                              p_answers jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ev public.events%rowtype; v_prop uuid; v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_form jsonb; q jsonb; v_key text; v_val text; v_clean jsonb := '{}'::jsonb;
begin
  select * into v_ev from public.events where id = p_event;
  if not found or not v_ev.is_public or v_ev.status = 'cancelled' then raise exception 'Event not found'; end if;
  v_form := coalesce(v_ev.rsvp_form, '{}'::jsonb);
  if not public._rsvp_is_open(v_ev.rsvp_open, v_ev.end_date, v_form) then
    if v_ev.end_date < (now() at time zone 'Asia/Colombo')::date then raise exception 'This event has already taken place'; end if;
    raise exception 'Sign-ups are closed for this event';
  end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Please enter your name'; end if;
  if coalesce(p_guests, 0) not between 0 and 5 then raise exception 'You can bring up to 5 guests'; end if;
  if coalesce((v_form->>'guests')::boolean, true) = false and coalesce(p_guests, 0) <> 0 then raise exception 'This event does not take guests'; end if;
  if nullif(trim(p_property), '') is not null then
    select id into v_prop from public.properties where code = upper(trim(p_property)) and is_active;
    if v_prop is null then raise exception 'Choose your property'; end if;
  end if;
  -- Keep only the event's own questions, checked against their type and choices.
  for q in select * from jsonb_array_elements(coalesce(v_form->'questions', '[]'::jsonb)) loop
    v_key := q->>'key';
    v_val := nullif(trim(coalesce(p_answers->>v_key, '')), '');
    if v_val is null then
      if coalesce((q->>'required')::boolean, false) then raise exception 'Please answer: %', q->>'label'; end if;
      continue;
    end if;
    if length(v_val) > 120 then raise exception '% is too long', q->>'label'; end if;
    if q->>'type' = 'choice' and not (q->'options' ? v_val) then raise exception 'Choose an option for: %', q->>'label'; end if;
    if q->>'type' = 'date' and v_val !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Enter a date for: %', q->>'label'; end if;
    v_clean := v_clean || jsonb_build_object(v_key, v_val);
  end loop;
  if (select count(*) from public.event_rsvps where event_id = p_event) >= 3000 then raise exception 'Sign-ups are full'; end if;
  insert into public.event_rsvps (event_id, full_name, property_id, department, contact, guests, note, answers)
  values (p_event, v_name, v_prop, nullif(trim(p_department), ''), nullif(trim(p_contact), ''), coalesce(p_guests, 0), nullif(trim(p_note), ''), v_clean)
  on conflict do nothing;
  if not found then raise exception 'You are already on the list for this event'; end if;
  return jsonb_build_object('going', (select count(*) + coalesce(sum(guests), 0) from public.event_rsvps where event_id = p_event));
end $$;
revoke execute on function public.rsvp_event(uuid, text, text, text, text, int, text, jsonb) from public;
grant execute on function public.rsvp_event(uuid, text, text, text, text, int, text, jsonb) to anon, authenticated;
