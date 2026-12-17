-- =====================================================================
-- 0022: fixes found by the property-by-property smoke test
--  1. Creating an event from the app failed for everyone except a Super Admin
--     (the app reads the new row back, and the read rule looked the event up
--     before it was visible). The read rule now also checks the row itself.
--  2. Committee appointments: a property could appoint people to another
--     property's committee. Appointments now stay within the term's property,
--     and only members of that property can be appointed.
--  3. Shared lists and settings (committee positions order/hierarchy, finance
--     categories, site settings) affect every property, so only staff with
--     access to all properties change them.
--  4. Linking a shop customer to a welfare member: the member must be one you
--     can see (your own property).
-- =====================================================================

-- 1. events: visible when the person may view events of this kind at this property,
--    without having to look the row up again (works for a row just inserted)
drop policy if exists events_read on public.events;
create policy events_read on public.events for select to authenticated using (
  public.has_event_permission(id, 'view')
  or (public.is_active_user() and (
        public.is_super_admin()
        or coordinator_id = auth.uid()
        or (public.in_scope(property_id) and public.can_event_module(kind, 'view')))));

-- 2. committee appointments stay inside the term's property
create or replace function public.assign_committee_member(p_term uuid, p_position uuid, p_member uuid,
                                                          p_start date default null, p_end date default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_term public.committee_terms%rowtype; v_max int; v_count int; v_id uuid; v_self uuid; v_mprop uuid;
begin
  perform public._require('committees', 'edit');
  select * into v_term from public.committee_terms where id = p_term for update;
  if not found then raise exception 'Term not found'; end if;
  if not public.in_scope(v_term.property_id) then
    raise exception 'This committee belongs to another property' using errcode = '42501';
  end if;
  if v_term.status = 'archived' then raise exception 'Archived committee terms are read-only'; end if;
  if not exists (select 1 from public.welfare_positions where id = p_position and is_active) then raise exception 'Position is inactive'; end if;
  select property_id into v_mprop from public.welfare_members where id = p_member and status = 'active';
  if not found then raise exception 'Only active members can be appointed'; end if;
  if v_mprop is distinct from v_term.property_id then
    raise exception 'Only members of this property can be appointed to its committee';
  end if;
  -- no self-appointment (prevents permission elevation)
  select welfare_member_id into v_self from public.users where id = auth.uid();
  if v_self = p_member and not public._is_super_admin(auth.uid()) then
    raise exception 'You cannot appoint yourself to a position' using errcode = '42501';
  end if;
  select max_holders into v_max from public.welfare_positions where id = p_position;
  select count(*) into v_count from public.committee_assignments where term_id = p_term and position_id = p_position and is_active and member_id <> p_member;
  if v_max is not null and v_count >= v_max then raise exception 'This position already has % holder(s)', v_max; end if;
  if p_start is not null and p_start < v_term.start_date or p_end is not null and p_end > v_term.end_date then
    raise exception 'Appointment dates must fall within the committee term';
  end if;
  insert into public.committee_assignments (term_id, position_id, member_id, start_date, end_date, notes, assigned_by)
  values (p_term, p_position, p_member, p_start, p_end, p_notes, auth.uid())
  on conflict (term_id, position_id, member_id) do update
     set is_active = true, start_date = excluded.start_date, end_date = excluded.end_date, notes = excluded.notes, assigned_by = excluded.assigned_by
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.remove_committee_member(p_assignment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_status text; v_self uuid; v_member uuid; v_prop uuid;
begin
  perform public._require('committees', 'edit');
  select t.status, a.member_id, t.property_id into v_status, v_member, v_prop
    from public.committee_assignments a join public.committee_terms t on t.id = a.term_id where a.id = p_assignment;
  if v_status is null then raise exception 'Assignment not found'; end if;
  if not public.in_scope(v_prop) then raise exception 'This committee belongs to another property' using errcode = '42501'; end if;
  if v_status = 'archived' then raise exception 'Archived committee terms are read-only'; end if;
  select welfare_member_id into v_self from public.users where id = auth.uid();
  if v_self = v_member and not public._is_super_admin(auth.uid()) then raise exception 'You cannot remove your own appointment'; end if;
  -- history is kept: deactivate instead of delete
  update public.committee_assignments set is_active = false where id = p_assignment;
end $$;

-- 3. shared lists and settings: all-property staff only
create or replace function public._require_all_scope() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._all_scope(auth.uid()) then
    raise exception 'This is shared by every property; ask someone with access to all properties' using errcode = '42501';
  end if;
end $$;

create or replace function public.upsert_position(p_id uuid, p_name text, p_description text, p_reports_to uuid,
                                                  p_sort_order int, p_max_holders int, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_row public.welfare_positions%rowtype; v_id uuid; v_cycle boolean;
begin
  if p_id is null then
    perform public._require_super_admin();
    insert into public.welfare_positions (name, description, reports_to, sort_order, max_holders, is_active)
    values (trim(p_name), p_description, p_reports_to, coalesce(p_sort_order, 100), p_max_holders, coalesce(p_active, true))
    returning id into v_id;
    return v_id;
  end if;
  select * into v_row from public.welfare_positions where id = p_id for update;
  if not found then raise exception 'Position not found'; end if;
  -- Name / limits / activation: Super Admin only. Hierarchy (reports_to, order): also committees.edit with all-property access
  if (trim(p_name), p_description, p_max_holders, coalesce(p_active, true)) is distinct from
     (v_row.name, v_row.description, v_row.max_holders, v_row.is_active) then
    perform public._require_super_admin();
  elsif not (public._is_super_admin(auth.uid()) or public._has_permission(auth.uid(), 'committees', 'edit')) then
    raise exception 'Permission denied: committees.edit' using errcode = '42501';
  end if;
  perform public._require_all_scope();
  if p_reports_to is not null then
    if p_reports_to = p_id then raise exception 'A position cannot report to itself'; end if;
    with recursive chain as (
      select id, reports_to from public.welfare_positions where id = p_reports_to
      union all
      select w.id, w.reports_to from public.welfare_positions w join chain c on w.id = c.reports_to
    ) select exists (select 1 from chain where id = p_id) into v_cycle;
    if v_cycle then raise exception 'That would create a reporting loop'; end if;
  end if;
  update public.welfare_positions set name = trim(p_name), description = p_description, reports_to = p_reports_to,
         sort_order = coalesce(p_sort_order, sort_order), max_holders = p_max_holders, is_active = coalesce(p_active, true)
   where id = p_id;
  return p_id;
end $$;

create or replace function public.reorder_positions(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public._is_super_admin(auth.uid()) or public._has_permission(auth.uid(), 'committees', 'edit')) then
    raise exception 'Permission denied: committees.edit' using errcode = '42501';
  end if;
  perform public._require_all_scope();
  update public.welfare_positions w set sort_order = x.ord * 10
    from unnest(p_ids) with ordinality as x(id, ord) where w.id = x.id;
end $$;

create or replace function public.update_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require('system_settings', 'edit');
  perform public._require_all_scope();
  update public.system_settings set value = p_value, updated_by = auth.uid(), updated_at = now() where key = p_key;
  if not found then raise exception 'Unknown setting %', p_key; end if;
end $$;

create or replace function public.upsert_transaction_category(p_id uuid, p_type text, p_name text, p_ledger text, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public._require('financial_management', 'edit');
  perform public._require_all_scope();
  if p_id is null then
    insert into public.transaction_categories (type, name, ledger, is_active)
    values (p_type, trim(p_name), p_ledger, coalesce(p_active, true)) returning id into v_id;
    return v_id;
  end if;
  -- type / ledger are fixed once used, so historical reports never change meaning
  if exists (select 1 from public.transaction_categories where id = p_id and (type <> p_type or ledger <> p_ledger))
     and (exists (select 1 from public.income_transactions where category_id = p_id)
          or exists (select 1 from public.expense_transactions where category_id = p_id)) then
    raise exception 'Type and ledger cannot change after a category has been used';
  end if;
  update public.transaction_categories set type = p_type, name = trim(p_name), ledger = p_ledger, is_active = coalesce(p_active, true)
   where id = p_id;
  return p_id;
end $$;

-- 4. customer ↔ member link: only members you can see
create or replace function public.verify_customer_member(p_customer uuid, p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('members', 'approve'); v_prop uuid;
begin
  if p_member is not null then
    select property_id into v_prop from public.welfare_members where id = p_member and status = 'active';
    if not found then raise exception 'Member is not active'; end if;
    if not public.in_scope(v_prop) then raise exception 'This member belongs to another property' using errcode = '42501'; end if;
  end if;
  update public.customers set welfare_member_id = p_member,
         member_verified_at = case when p_member is null then null else now() end,
         member_verified_by = case when p_member is null then null else v_uid end
   where id = p_customer;
  if not found then raise exception 'Customer not found'; end if;
  perform public._log('customer.member_verification', 'customers', p_customer::text,
    case when p_member is null then 'Member link removed' else 'Verified as welfare member' end);
end $$;

revoke all on function public._require_all_scope() from public, anon;
grant execute on function public.assign_committee_member(uuid, uuid, uuid, date, date, text), public.remove_committee_member(uuid),
  public.upsert_position(uuid, text, text, uuid, int, int, boolean), public.reorder_positions(uuid[]), public.update_setting(text, jsonb),
  public.upsert_transaction_category(uuid, text, text, text, boolean), public.verify_customer_member(uuid, uuid) to authenticated;
