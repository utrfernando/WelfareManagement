-- =====================================================================
-- 0023: choose which gallery photos are shown on the public website
--  * every photo has is_public; photos already uploaded stay public,
--    new uploads start hidden until a committee member shows them
--  * the public gallery and the photo count only include public photos
-- =====================================================================
alter table public.event_photos add column if not exists is_public boolean;
update public.event_photos set is_public = true where is_public is null;   -- keep what is already live
alter table public.event_photos alter column is_public set default false;
alter table public.event_photos alter column is_public set not null;

create or replace view public.public_events as
  select e.id, e.name, e.slug, e.kind, c.name as category, e.description, e.banner_url,
         e.start_date, e.end_date, e.venue, e.status, e.is_featured, e.start_time, e.end_time,
         pr.name as property, pr.code as property_code, pr.kind as property_kind,
         e.rsvp_open and e.end_date >= current_date as rsvp_open,
         (select count(*) + coalesce(sum(r.guests), 0) from public.event_rsvps r where r.event_id = e.id)::int as going,
         (select count(*) from public.event_photos ph where ph.event_id = e.id and ph.is_public)::int as photo_count
    from public.events e join public.event_categories c on c.id = e.category_id
    join public.properties pr on pr.id = e.property_id
   where e.is_public and e.status <> 'cancelled';

create or replace view public.public_event_photos as
  select ph.id, ph.event_id, ph.url, ph.caption, ph.sort_order, ph.created_at
    from public.event_photos ph join public.events e on e.id = ph.event_id
   where e.is_public and e.status <> 'cancelled' and ph.is_public;

grant select on public.public_events, public.public_event_photos to anon, authenticated;
