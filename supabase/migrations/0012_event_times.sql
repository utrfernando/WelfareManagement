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
