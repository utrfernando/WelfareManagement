-- =====================================================================
-- 0034: event statuses follow the calendar
--
-- An event's status used to change only when someone edited it, so a party
-- held yesterday could still show as "upcoming". Now, by Sri Lanka date:
--   * on its days (start_date .. end_date)  -> ongoing
--   * after its last day                    -> completed
-- Planning and upcoming before the event are left as people set them, and
-- cancelled is never touched. Statuses only move forward, except that moving
-- an event's dates into the future takes an ongoing/completed event back to
-- upcoming.
--
-- The same rule runs in three places:
--   1. a trigger, whenever an event is created or its dates/status change;
--   2. refresh_event_statuses(), which the app calls when a page opens;
--   3. a daily pg_cron job at 00:05 Sri Lanka time, where pg_cron is enabled.
-- =====================================================================

create or replace function public._event_status_for(p_status text, p_start date, p_end date, p_dates_changed boolean)
returns text language sql stable as $$
  select case
    when p_status = 'cancelled' then p_status
    when p_end < (now() at time zone 'Asia/Colombo')::date then 'completed'
    when p_start <= (now() at time zone 'Asia/Colombo')::date then
      case when p_status = 'completed' and not p_dates_changed then p_status else 'ongoing' end
    when p_dates_changed and p_status in ('ongoing', 'completed') then 'upcoming'
    else p_status
  end
$$;

-- 1. Keep the status right whenever an event is saved.
create or replace function public._events_status_by_date() returns trigger
language plpgsql as $$
begin
  new.status := public._event_status_for(new.status, new.start_date, new.end_date,
    tg_op = 'INSERT' or new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date);
  return new;
end $$;
drop trigger if exists events_status_by_date on public.events;
create trigger events_status_by_date before insert or update of start_date, end_date, status on public.events
  for each row execute function public._events_status_by_date();

-- 2. Bring every event up to date. Cheap when nothing is due: it only touches rows whose status should change.
create or replace function public.refresh_event_statuses() returns integer
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Colombo')::date; n integer;
begin
  update public.events e
     set status = public._event_status_for(e.status, e.start_date, e.end_date, false)
   where e.status in ('planning', 'upcoming', 'ongoing')
     and (e.end_date < v_today or e.start_date <= v_today)
     and public._event_status_for(e.status, e.start_date, e.end_date, false) <> e.status;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.refresh_event_statuses() from public;
grant execute on function public.refresh_event_statuses() to anon, authenticated;

-- 3. A daily run, if pg_cron is available on this project (Database > Extensions > pg_cron).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'refresh-event-statuses';
    perform cron.schedule('refresh-event-statuses', '35 18 * * *', 'select public.refresh_event_statuses()'); -- 00:05 Sri Lanka time
  end if;
exception when others then
  raise notice 'pg_cron not set up (%). Statuses still update when the app opens.', sqlerrm;
end $$;

-- Bring today's statuses up to date now.
select public.refresh_event_statuses();
