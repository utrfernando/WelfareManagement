-- 0030 Stop staff emails being harvested through username sign-in
--
-- Staff may sign in with a username. The sign-in page asks email_for_login() for the email behind
-- a username, and anyone may call it (they are not signed in yet), so a script could guess common
-- usernames and collect staff email addresses. Username lookups are now limited to 10 per
-- internet address every 15 minutes. Signing in with an email address is never limited (nothing
-- is looked up). Normal staff never hit the limit.
--
-- Safe to run more than once.

create table if not exists public.login_lookups (
  id  bigserial primary key,
  ip  text not null,
  at  timestamptz not null default now()
);
create index if not exists login_lookups_ip_at on public.login_lookups (ip, at);
alter table public.login_lookups enable row level security;   -- no policies: only the function below uses it
revoke all on public.login_lookups from public, anon, authenticated;

create or replace function public.email_for_login(p_identifier text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare
  v_id text := lower(trim(coalesce(p_identifier, '')));
  v_headers json := nullif(current_setting('request.headers', true), '')::json;
  v_ip text := nullif(trim(split_part(coalesce(v_headers->>'cf-connecting-ip', v_headers->>'x-forwarded-for', v_headers->>'x-real-ip', ''), ',', 1)), '');
begin
  if position('@' in v_id) > 0 then return v_id; end if;   -- an email: nothing to look up
  if v_id = '' then return null; end if;
  if v_ip is not null then
    delete from public.login_lookups where at < now() - interval '1 day';
    if (select count(*) from public.login_lookups where ip = v_ip and at > now() - interval '15 minutes') >= 10 then
      raise exception 'Too many sign-in attempts. Wait 15 minutes, or sign in with your email address instead.' using errcode = 'P0001';
    end if;
    insert into public.login_lookups (ip) values (v_ip);
  end if;
  return (select email from public.users where lower(username) = v_id and status = 'active');
end $$;

grant execute on function public.email_for_login(text) to anon, authenticated;
