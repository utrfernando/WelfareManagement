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
