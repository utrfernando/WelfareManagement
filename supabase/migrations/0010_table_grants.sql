-- =====================================================================
-- 0010: explicit table privileges for signed-in users.
-- Newer Supabase projects no longer grant table access to the API roles
-- automatically, so every read failed with "permission denied for table".
-- Privileges only let the request reach Row Level Security: the RLS
-- policies (and the RPC/trigger guards) still decide what each user can
-- see or change. Visitors (anon) keep only the store views granted in 0005.
-- =====================================================================
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- tables and sequences added by later migrations get the same
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;
