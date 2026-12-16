-- =====================================================================
-- UGA Arena 0017 : delete a login account permanently
--   * needs User Management -> Delete; administrators can only be deleted by the Super Admin
--   * never yourself, never the Super Admin account
--   * the caller must type the person's username to confirm
--   * people who recorded, approved or collected money (or did other accounting work)
--     cannot be deleted: that history must keep its author. Deactivate them instead.
--   Their linked welfare member record and any shop customer record are kept.
-- =====================================================================

-- The activity log is append-only, so it must not be rewritten when someone is deleted.
-- Its user_id stays as it was (no foreign key); the deletion entry records who it was.
alter table public.audit_logs drop constraint if exists audit_logs_user_id_fkey;

create or replace function public.admin_delete_user(p_user uuid, p_confirm_username text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := public._guard_manage_user(p_user);
  v_u     public.users%rowtype;
  v_table text;
begin
  perform public._require('user_management', 'delete');
  select * into v_u from public.users where id = p_user;
  if p_user = v_uid then raise exception 'You cannot delete your own account' using errcode = '42501'; end if;
  if public._is_super_admin(p_user) then raise exception 'The Super Admin account cannot be deleted' using errcode = '42501'; end if;
  if lower(trim(coalesce(p_confirm_username, ''))) <> lower(v_u.username) then
    raise exception 'Type the username "%" to confirm', v_u.username;
  end if;

  -- record it first: the log keeps who it was after the account is gone
  perform public._log('user.deleted', 'users', p_user::text,
    format('Account permanently deleted: %s (@%s, %s)', v_u.full_name, v_u.username, v_u.email),
    jsonb_build_object('full_name', v_u.full_name, 'username', v_u.username, 'email', v_u.email, 'welfare_member_id', v_u.welfare_member_id));
  begin
    -- removing the login removes the staff profile, permissions, event access and notifications with it
    delete from auth.users where id = p_user;
    delete from public.users where id = p_user;   -- in case no login row existed
  exception when foreign_key_violation then
    get stacked diagnostics v_table = TABLE_NAME;
    raise exception '% has % records in UGA Arena, so the account cannot be deleted without breaking that history. Deactivate it instead.',
      v_u.full_name,
      case when v_table in ('income_transactions','expense_transactions','expense_approvals') then 'income, expense or approval'
           when v_table in ('payments','order_refunds') then 'payment or refund'
           when v_table = 'counter_stock_issues' then 'stock'
           when v_table = 'super_admin_transfers' then 'Super Admin transfer'
           else 'financial' end
      using errcode = '23503';
  end;
end $$;

revoke execute on function public.admin_delete_user(uuid, text) from public, anon;
grant execute on function public.admin_delete_user(uuid, text) to authenticated;
