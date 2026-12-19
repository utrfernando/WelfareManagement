-- =====================================================================
-- 0033: each event's photo watermark design
--
-- * events.watermark holds the design (title, "Organized by" line, font,
--   colour, position, size, logo on/off). Null means the default design:
--   the event name and "Organized by Uga Resorts Information Technology
--   Department". The app burns it into every gallery photo and banner.
-- * event_photo_originals keeps the path of each photo's clean original,
--   so a new design can be re-applied to photos already uploaded. Only
--   people who manage the event can read it: the website never sees it.
-- =====================================================================

alter table public.events add column if not exists watermark jsonb;

create table if not exists public.event_photo_originals (
  photo_id   uuid primary key references public.event_photos(id) on delete cascade,
  event_id   uuid not null references public.events(id) on delete cascade,
  path       text not null,
  created_at timestamptz not null default now()
);
create index if not exists event_photo_originals_event_idx on public.event_photo_originals (event_id);
alter table public.event_photo_originals enable row level security;
drop policy if exists event_photo_originals_manage on public.event_photo_originals;
create policy event_photo_originals_manage on public.event_photo_originals for all to authenticated
  using (public.has_event_permission(event_id, 'manage')) with check (public.has_event_permission(event_id, 'manage'));
grant select, insert, update, delete on public.event_photo_originals to authenticated;

-- Clean originals straight from a phone are often over 5 MB; the watermarked copies stay small.
update storage.buckets set file_size_limit = 26214400 where id = 'event-banners';
