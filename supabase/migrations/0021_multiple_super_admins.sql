-- =====================================================================
-- UGA Arena 0021 : more than one Super Admin
--   * a Super Admin can make an active administrator a Super Admin too,
--     and remove another Super Admin (back to Welfare Admin)
--   * both need the Super Admin's password again (within 10 minutes)
--   * there is always at least one active Super Admin
--   * the role still cannot be given or taken any other way
-- =====================================================================

create or replace function public._protect_users() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_sa     uuid;
  v_bypass boolean := coalesce(current_setting('welfarehub.sa_transfer', true), '') = 'on';
begin
  select id into v_sa from public.system_roles where key = 'super_admin';
  if tg_op = 'DELETE' then
    if old.system_role_id = v_sa and not v_bypass then
      raise exception 'A Super Admin account cannot be deleted';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.system_role_id = v_sa and not v_bypass then
    if new.system_role_id <> v_sa then raise exception 'Super Admin can only be removed by another Super Admin from Settings'; end if;
    if new.status <> 'active' then raise exception 'A Super Admin account cannot be deactivated'; end if;
  end if;
  if new.system_role_id = v_sa and (tg_op = 'INSERT' or old.system_role_id <> v_sa) and not v_bypass then
    raise exception 'Super Admin can only be given by a Super Admin from Settings';
  end if;
  new.updated_at := now();
  return new;
end $$;

create or replace function public.grant_super_admin(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_sa uuid; v_name text;
begin
  perform public._require_super_admin();
  perform public._require_recent_password();
  select u.full_name into v_name from public.users u join public.system_roles r on r.id = u.system_role_id
   where u.id = p_user and u.status = 'active' and r.level = 2;
  if v_name is null then raise exception 'Only an active administrator can be made Super Admin'; end if;
  select id into v_sa from public.system_roles where key = 'super_admin';
  perform set_config('welfarehub.sa_transfer', 'on', true);
  update public.users set system_role_id = v_sa, all_properties = true where id = p_user;
  perform set_config('welfarehub.sa_transfer', 'off', true);
  perform public._log('super_admin.granted', 'users', p_user::text, format('%s made Super Admin', v_name));
  perform public._notify_user(p_user, 'security', 'You are now a Super Admin',
    'You have full control of UGA Arena. Every action is recorded in the audit log.', '/admin');
end $$;

create or replace function public.revoke_super_admin(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_sa uuid; v_admin uuid; v_name text;
begin
  perform public._require_super_admin();
  perform public._require_recent_password();
  if not public._is_super_admin(p_user) then raise exception 'That person is not a Super Admin'; end if;
  select id into v_sa from public.system_roles where key = 'super_admin';
  select id into v_admin from public.system_roles where key = 'admin';
  if not exists (select 1 from public.users where system_role_id = v_sa and status = 'active' and id <> p_user) then
    raise exception 'There must always be at least one Super Admin';
  end if;
  select full_name into v_name from public.users where id = p_user;
  perform set_config('welfarehub.sa_transfer', 'on', true);
  update public.users set system_role_id = v_admin where id = p_user;
  perform set_config('welfarehub.sa_transfer', 'off', true);
  perform public._log('super_admin.revoked', 'users', p_user::text, format('%s is no longer Super Admin (now Welfare Admin)', v_name));
end $$;

update public.system_roles set description = 'Full control of the platform. Given and removed only by another Super Admin.'
 where key = 'super_admin';

revoke execute on function public.grant_super_admin(uuid), public.revoke_super_admin(uuid) from public, anon;
grant execute on function public.grant_super_admin(uuid), public.revoke_super_admin(uuid) to authenticated;
