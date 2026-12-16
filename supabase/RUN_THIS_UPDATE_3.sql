-- UGA Arena update 3: run this whole file once in the Supabase SQL Editor.
-- Migration 0012 (event start/end times) + adds the UGA Carols event (4 Dec 2026, 3:00-5:00 PM, Uga Head Office).

-- ===== 0012_event_times.sql =====
-- =====================================================================
-- 0012: optional start and end times for events (e.g. 3:00 PM - 5:00 PM)
-- =====================================================================
alter table public.events add column if not exists start_time time;
alter table public.events add column if not exists end_time time;
alter table public.events drop constraint if exists events_times_check;
alter table public.events add constraint events_times_check
  check (start_time is null or end_time is null or end_date > start_date or end_time > start_time);

-- the public events list also shows the times (new columns go at the end)
create or replace view public.public_events as
  select e.id, e.name, e.slug, e.kind, c.name as category, e.description, e.banner_url,
         e.start_date, e.end_date, e.venue, e.status, e.is_featured, e.start_time, e.end_time
    from public.events e join public.event_categories c on c.id = e.category_id
   where e.is_public and e.status <> 'cancelled';
grant select on public.public_events to anon, authenticated;


-- ===== event_uga_carols_2026.sql =====
-- =====================================================================
-- One-off: the UGA Carols event held on 4 December 2026,
-- 3:00 PM - 5:00 PM at Uga Head Office. Adds it once; re-running does nothing.
-- =====================================================================
insert into public.events (name, category_id, kind, description, start_date, end_date, start_time, end_time, venue, status, is_public)
select 'UGA Carols', c.id, 'general',
       'Christmas carol evening for all staff at Uga Head Office.',
       date '2026-12-04', date '2026-12-04', time '15:00', time '17:00', 'Uga Head Office', 'completed', true
  from public.event_categories c
 where c.kind = 'general' and c.is_active
   and not exists (select 1 from public.events where name = 'UGA Carols' and start_date = date '2026-12-04')
 order by c.created_at
 limit 1;
