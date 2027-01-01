-- 0042 Payment email settings managed on the website
--
-- System settings > Payment emails: who is copied, whether the invoice is emailed automatically,
-- and the wording. Besides people with System Settings > Edit, the administrator role may change
-- these (and only these) settings, if it covers every property.
--
-- Safe to run more than once.
insert into public.system_settings (key, value, is_public) values ('receipt_email', '{}', false)
on conflict (key) do nothing;

create or replace function public.update_email_settings(p_cc text, p_auto boolean, p_intro text, p_closing text, p_sign_off text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_cc text[]; v_bad text;
begin
  if not (public._has_permission(v_uid, 'system_settings', 'edit')
          or exists (select 1 from public.users u join public.system_roles r on r.id = u.system_role_id
                      where u.id = v_uid and u.status = 'active' and r.key = 'admin')) then
    raise exception 'Permission denied: only administrators can change the email settings' using errcode = '42501';
  end if;
  perform public._require_all_scope();

  select array_agg(a order by n) into v_cc from (
    select lower(x) a, min(ord) n from regexp_split_to_table(coalesce(p_cc, ''), '[,;\s]+') with ordinality t(x, ord) where x <> '' group by lower(x)) s;
  select a into v_bad from unnest(v_cc) a where length(a) > 254 or a !~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$' limit 1;
  if v_bad is not null then raise exception 'Not a valid email address: %', v_bad; end if;
  if cardinality(v_cc) > 10 then raise exception 'At most 10 people can be copied'; end if;
  if length(p_intro) > 500 or length(p_closing) > 500 or length(p_sign_off) > 100 then raise exception 'The wording is too long'; end if;

  update public.system_settings set value = to_jsonb(coalesce(array_to_string(v_cc, ', '), '')), updated_by = v_uid, updated_at = now() where key = 'receipt_cc';
  update public.system_settings set updated_by = v_uid, updated_at = now(),
         value = jsonb_build_object('auto', coalesce(p_auto, true), 'intro', trim(coalesce(p_intro, '')), 'closing', trim(coalesce(p_closing, '')), 'sign_off', trim(coalesce(p_sign_off, '')))
   where key = 'receipt_email';
end $$;
revoke execute on function public.update_email_settings(text, boolean, text, text, text) from public, anon;
grant execute on function public.update_email_settings(text, boolean, text, text, text) to authenticated;
