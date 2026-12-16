-- =====================================================================
-- UGA Arena 0015 : full user management from the admin portal
--   * admin_create_user : creates a ready-to-use login (email already confirmed,
--                         no confirmation email needed), role, member link
--   * admin_set_password: sets a new password for someone (and confirms the email)
--   * must_change_password: the person is asked for their own password at next sign-in
-- Passwords are hashed with bcrypt inside the database; they are never stored or logged in plain text.
-- =====================================================================

alter table public.users add column if not exists must_change_password boolean not null default false;

-- who may manage a given account (same rules as admin_update_user)
create or replace function public._guard_manage_user(p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := public._require('user_management', 'edit');
  v_lvl  int;
  v_key  text;
begin
  select r.level, r.key into v_lvl, v_key
    from public.users u join public.system_roles r on r.id = u.system_role_id where u.id = p_user;
  if not found then raise exception 'User not found'; end if;
  if p_user <> v_uid and not public._is_super_admin(v_uid) and (v_key = 'super_admin' or v_lvl <= 2) then
    raise exception 'Only the Super Admin can manage administrator accounts' using errcode = '42501';
  end if;
  return v_uid;
end $$;

create or replace function public._check_password(p_password text) returns void
language plpgsql immutable as $$
begin
  if length(coalesce(p_password, '')) < 10 then raise exception 'Password must be at least 10 characters'; end if;
  if p_password !~ '[A-Za-z]' or p_password !~ '[0-9]' then raise exception 'Password must contain letters and numbers'; end if;
end $$;

-- ---------------------------------------------------------------------
create or replace function public.admin_create_user(
  p_email text, p_password text, p_full_name text, p_username text, p_contact text,
  p_role_id uuid, p_member_id uuid, p_must_change boolean default true)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid   uuid := public._require('user_management', 'create');
  v_is_sa boolean := public._is_super_admin(v_uid);
  v_email text := lower(trim(p_email));
  v_user  text := lower(trim(p_username));
  v_role  public.system_roles%rowtype;
  v_id    uuid := gen_random_uuid();
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address'; end if;
  if length(trim(coalesce(p_full_name, ''))) < 2 then raise exception 'Full name is required'; end if;
  if v_user !~ '^[a-z0-9._-]{3,32}$' then raise exception 'Username must be 3-32 letters, numbers, dots, dashes or underscores'; end if;
  perform public._check_password(p_password);
  if exists (select 1 from auth.users au where lower(au.email) = v_email) then raise exception 'An account with this email already exists'; end if;
  if exists (select 1 from public.users u where lower(u.username) = v_user) then raise exception 'That username is taken'; end if;
  select * into v_role from public.system_roles where id = p_role_id;
  if not found or not v_role.is_active then raise exception 'Invalid or inactive role'; end if;
  if v_role.key = 'super_admin' then raise exception 'Super Admin can only be assigned through the transfer process' using errcode = '42501'; end if;
  if v_role.level <= 2 and not v_is_sa then raise exception 'Only the Super Admin can create administrators' using errcode = '42501'; end if;
  if p_member_id is not null and not exists (select 1 from public.welfare_members m where m.id = p_member_id) then raise exception 'Member not found'; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
          crypt(p_password, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('account_type', 'staff', 'full_name', trim(p_full_name), 'username', v_user, 'contact_number', nullif(trim(p_contact), '')),
          now(), now(), '', '', '', '');
  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id::text, v_id,
          jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
          'email', null, now(), now());

  -- the auth trigger created a pending Staff profile: apply what the admin chose
  update public.users set username = v_user, full_name = trim(p_full_name), contact_number = nullif(trim(p_contact), ''),
         system_role_id = p_role_id, welfare_member_id = p_member_id, status = 'active',
         must_change_password = coalesce(p_must_change, true), created_by = v_uid
   where id = v_id;
  perform public._log('user.created', 'users', v_id::text, format('Account created for %s (%s) as %s', trim(p_full_name), v_email, v_role.name));
  return v_id;
end $$;

-- ---------------------------------------------------------------------
create or replace function public.admin_set_password(p_user uuid, p_password text, p_must_change boolean default true)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_uid uuid := public._guard_manage_user(p_user);
begin
  perform public._check_password(p_password);
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')),
         email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now()
   where id = p_user;
  if not found then raise exception 'This person has no login account'; end if;
  update public.users set must_change_password = (p_user <> v_uid and coalesce(p_must_change, true)),
         status = case when status = 'pending' then 'active' else status end
   where id = p_user;
  perform public._log('user.password_set', 'users', p_user::text, 'Password set by an administrator');
end $$;

-- the signed-in person has chosen their own password
create or replace function public.password_changed() returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.users set must_change_password = false where id = auth.uid();
  perform public._log('user.password_changed', 'users', auth.uid()::text, 'Changed own password');
end $$;

revoke execute on function public._guard_manage_user(uuid) from public, anon, authenticated;
revoke execute on function public.admin_create_user(text, text, text, text, text, uuid, uuid, boolean),
                           public.admin_set_password(uuid, text, boolean), public.password_changed() from public, anon;
grant execute on function public.admin_create_user(text, text, text, text, text, uuid, uuid, boolean),
                          public.admin_set_password(uuid, text, boolean), public.password_changed() to authenticated;
