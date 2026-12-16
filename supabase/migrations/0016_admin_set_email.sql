-- =====================================================================
-- UGA Arena 0016 : administrators can change a user's login email
--   The new address works for sign-in straight away (no confirmation email).
--   public.users / customers follow automatically via the on_auth_user_email trigger.
-- =====================================================================

create or replace function public.admin_set_email(p_user uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := public._guard_manage_user(p_user);
  v_email text := lower(trim(p_email));
  v_old   text;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address'; end if;
  select au.email into v_old from auth.users au where au.id = p_user;
  if not found then raise exception 'This person has no login account'; end if;
  if lower(v_old) = v_email then return; end if;
  if exists (select 1 from auth.users au where lower(au.email) = v_email and au.id <> p_user)
     or exists (select 1 from public.users u where lower(u.email) = v_email and u.id <> p_user) then
    raise exception 'Another account already uses this email';
  end if;

  update auth.users set email = v_email, email_confirmed_at = now(), email_change = '', email_change_token_new = '', updated_at = now()
   where id = p_user;
  update auth.identities set identity_data = coalesce(identity_data, '{}'::jsonb) || jsonb_build_object('email', v_email, 'email_verified', true),
         updated_at = now()
   where user_id = p_user and provider = 'email';
  update public.users set email = v_email where id = p_user;  -- the trigger does this too; kept explicit
  perform public._log('user.email_changed', 'users', p_user::text, format('Login email changed from %s to %s', v_old, v_email));
end $$;

revoke execute on function public.admin_set_email(uuid, text) from public, anon;
grant execute on function public.admin_set_email(uuid, text) to authenticated;
