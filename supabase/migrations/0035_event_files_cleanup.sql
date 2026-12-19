-- =====================================================================
-- 0035: event photo files can be cleaned up
--
-- The event-banners bucket only allowed uploads, so deleting a gallery
-- photo left its file in storage, and every re-applied watermark left the
-- previous copies behind. People who manage an event may now list and
-- delete the files in that event's gallery folder; people who edit events
-- may do the same in the shared banners folder. Reading stays public.
-- =====================================================================

drop policy if exists "gallery files manage" on storage.objects;
create policy "gallery files manage" on storage.objects for select to authenticated using (
  bucket_id = 'event-banners' and (storage.foldername(name))[1] = 'gallery'
  and public.has_event_permission(((storage.foldername(name))[2])::uuid, 'manage'));

drop policy if exists "gallery files delete" on storage.objects;
create policy "gallery files delete" on storage.objects for delete to authenticated using (
  bucket_id = 'event-banners' and (storage.foldername(name))[1] = 'gallery'
  and public.has_event_permission(((storage.foldername(name))[2])::uuid, 'manage'));

drop policy if exists "banner files manage" on storage.objects;
create policy "banner files manage" on storage.objects for select to authenticated using (
  bucket_id = 'event-banners' and (storage.foldername(name))[1] = 'banners'
  and (public.has_permission('events','create') or public.has_permission('events','edit')
    or public.has_permission('awurudu','edit') or public.has_permission('uga_battle','edit')));

drop policy if exists "banner files delete" on storage.objects;
create policy "banner files delete" on storage.objects for delete to authenticated using (
  bucket_id = 'event-banners' and (storage.foldername(name))[1] = 'banners'
  and (public.has_permission('events','create') or public.has_permission('events','edit')
    or public.has_permission('awurudu','edit') or public.has_permission('uga_battle','edit')));
