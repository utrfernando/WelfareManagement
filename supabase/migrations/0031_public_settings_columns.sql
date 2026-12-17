-- 0031 Visitors see only the public settings' names and values
--
-- Anyone may read the public site settings (site name, contact details…), but until now that
-- also showed who last changed each one (an internal user id) and when. Visitors now get only
-- key, value and is_public. Signed-in staff are unchanged.
--
-- Safe to run more than once.

revoke select on public.system_settings from anon;
grant select (key, value, is_public) on public.system_settings to anon;
