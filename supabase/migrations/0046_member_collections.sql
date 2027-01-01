-- 0046 Collections from welfare members
--
-- Money the members put together for something, for example Rs. 700 each for a donation.
-- The Members page shows who has paid and what each person still owes. Recording a payment
-- also makes the income entry in Finance ("General Donations"), following the usual approval.
--
-- Safe to run more than once.
insert into public.transaction_categories (type, name, ledger) values ('income', 'General Donations', 'general')
on conflict (type, lower(name)) do nothing;

create table if not exists public.member_collections (
  id          uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id),
  name        text not null check (length(name) between 3 and 80),
  amount      numeric(14,2) not null check (amount > 0),              -- each person
  cost        numeric(14,2) not null default 0 check (cost >= 0),     -- what it is for costs
  created_by  uuid references public.users(id),
  created_at  timestamptz not null default now()
);
create unique index if not exists member_collections_name_uq on public.member_collections (property_id, lower(name));
create table if not exists public.member_collection_people (
  collection_id uuid not null references public.member_collections(id) on delete restrict,
  member_id     uuid not null references public.welfare_members(id) on delete restrict,
  amount        numeric(14,2) not null check (amount > 0),
  primary key (collection_id, member_id)
);
create table if not exists public.member_collection_payments (
  id            uuid primary key default gen_random_uuid(),
  collection_id uuid not null,
  member_id     uuid not null,
  amount        numeric(14,2) not null check (amount > 0),
  income_id     uuid not null references public.income_transactions(id) on delete restrict,   -- one entry can cover several people
  created_by    uuid references public.users(id),
  created_at    timestamptz not null default now(),
  foreign key (collection_id, member_id) references public.member_collection_people (collection_id, member_id) on delete restrict
);
create index if not exists member_collection_payments_idx on public.member_collection_payments (collection_id, member_id);

-- read and changed only through the functions below
alter table public.member_collections enable row level security;
alter table public.member_collection_people enable row level security;
alter table public.member_collection_payments enable row level security;
revoke all on public.member_collections, public.member_collection_people, public.member_collection_payments from anon, authenticated;
drop trigger if exists member_collections_audit on public.member_collections;
create trigger member_collections_audit after insert or update or delete on public.member_collections for each row execute function public._audit_row();
drop trigger if exists member_collection_payments_audit on public.member_collection_payments;
create trigger member_collection_payments_audit after insert or update or delete on public.member_collection_payments for each row execute function public._audit_row();

-- what a person has paid so far; a payment whose income entry was rejected does not count
create or replace function public._collection_paid(p_collection uuid, p_member uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(x.amount), 0) from public.member_collection_payments x join public.income_transactions i on i.id = x.income_id
   where x.collection_id = p_collection and x.member_id = p_member and i.status <> 'rejected';
$$;
revoke execute on function public._collection_paid(uuid, uuid) from public, anon, authenticated;

create or replace function public.member_funds() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public._require('members', 'view');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'amount', c.amount, 'cost', c.cost, 'property_id', c.property_id, 'created_at', c.created_at,
      'people', (select coalesce(jsonb_agg(jsonb_build_object('member_id', p.member_id, 'name', m.full_name, 'department', m.department, 'avatar_url', m.avatar_url, 'due', p.amount,
                   'paid', public._collection_paid(c.id, p.member_id),
                   'payments', (select coalesce(jsonb_agg(jsonb_build_object('amount', x.amount, 'paid_on', i.txn_date, 'method', i.payment_method, 'txn_no', i.txn_no, 'status', i.status) order by i.txn_date, x.created_at), '[]')
                                  from public.member_collection_payments x join public.income_transactions i on i.id = x.income_id
                                 where x.collection_id = c.id and x.member_id = p.member_id and i.status <> 'rejected')) order by m.full_name), '[]')
                   from public.member_collection_people p join public.welfare_members m on m.id = p.member_id where p.collection_id = c.id)) order by c.created_at desc)
    from public.member_collections c where public._in_scope(v_uid, c.property_id)), '[]');
end $$;

-- start a collection, or change one: its name, amount, cost and who is paying.
-- A new amount applies to people who have not paid anything yet.
create or replace function public.save_member_collection(p_id uuid, p_name text, p_amount numeric, p_cost numeric, p_members uuid[], p_property uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('income_transactions', 'create'); c public.member_collections%rowtype; v_id uuid := p_id; v_prop uuid := p_property; v_name text := trim(p_name); v_who text;
begin
  if p_id is not null then
    select * into c from public.member_collections where id = p_id for update;
    if not found then raise exception 'Collection not found'; end if;
    v_prop := c.property_id;
  end if;
  if v_prop is null or not public._in_scope(v_uid, v_prop) then raise exception 'This collection belongs to another property' using errcode = '42501'; end if;
  if v_name is null or length(v_name) not between 3 and 80 then raise exception 'Enter a name (3 to 80 letters)'; end if;
  if p_amount is null or round(p_amount, 2) <= 0 then raise exception 'Enter the amount each person gives'; end if;
  if coalesce(p_cost, 0) < 0 then raise exception 'The cost cannot be less than zero'; end if;
  if coalesce(cardinality(p_members), 0) = 0 then raise exception 'Choose who is paying'; end if;
  if exists (select 1 from public.member_collections where property_id = v_prop and lower(name) = lower(v_name) and id is distinct from p_id) then raise exception 'There is already a collection with this name'; end if;
  if exists (select 1 from unnest(p_members) u(id) where not exists (select 1 from public.welfare_members m where m.id = u.id and m.property_id = v_prop
                and (m.status = 'active' or exists (select 1 from public.member_collection_people p where p.collection_id = p_id and p.member_id = m.id)))) then
    raise exception 'Only active members of this property can be added';
  end if;
  select string_agg(distinct m.full_name, ', ') into v_who from public.member_collection_payments x join public.welfare_members m on m.id = x.member_id
   where x.collection_id = p_id and not x.member_id = any(p_members);
  if v_who is not null then raise exception 'Already paid, so they cannot be taken off: %', v_who; end if;

  if p_id is null then
    insert into public.member_collections (property_id, name, amount, cost, created_by) values (v_prop, v_name, round(p_amount, 2), coalesce(p_cost, 0), v_uid) returning id into v_id;
  else
    update public.member_collections set name = v_name, amount = round(p_amount, 2), cost = coalesce(p_cost, 0) where id = p_id;
    delete from public.member_collection_people where collection_id = p_id and not member_id = any(p_members);
    update public.member_collection_people p set amount = round(p_amount, 2) where p.collection_id = p_id
       and not exists (select 1 from public.member_collection_payments x where x.collection_id = p_id and x.member_id = p.member_id);
  end if;
  insert into public.member_collection_people (collection_id, member_id, amount) select distinct v_id, u.id, round(p_amount, 2) from unnest(p_members) u(id)
  on conflict (collection_id, member_id) do nothing;
  return v_id;
end $$;

-- One or more people paid: one income entry for all of them together. Everyone pays what they still
-- owe; for one person a smaller amount can be given.
create or replace function public.record_member_payments(p_collection uuid, p_members uuid[], p_date date, p_method text, p_amount numeric default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._require('income_transactions', 'create'); c public.member_collections%rowtype; r record; v_total numeric := 0; v_names text; v_cat uuid; v_income uuid; v_n int := 0;
        v_ids uuid[] := array(select distinct u.id from unnest(p_members) u(id)); v_pay numeric;
begin
  select * into c from public.member_collections where id = p_collection for update;
  if not found or not public._in_scope(v_uid, c.property_id) then raise exception 'Collection not found'; end if;
  if cardinality(v_ids) = 0 then raise exception 'Choose who paid'; end if;
  if p_amount is not null and cardinality(v_ids) <> 1 then raise exception 'A different amount can only be recorded for one person at a time'; end if;
  if p_date is null or p_date > current_date + 1 then raise exception 'Enter the date it was paid'; end if;
  for r in select m.full_name, p.amount - public._collection_paid(c.id, p.member_id) as owes
             from public.member_collection_people p join public.welfare_members m on m.id = p.member_id where p.collection_id = c.id and p.member_id = any(v_ids) order by m.full_name loop
    v_n := v_n + 1;
    if r.owes <= 0 then raise exception '% has already paid', r.full_name; end if;
    v_pay := coalesce(round(p_amount, 2), r.owes);
    if v_pay <= 0 or v_pay > r.owes then raise exception '% owes Rs. %', r.full_name, to_char(r.owes, 'FM999,999,990.00'); end if;
    v_total := v_total + v_pay;
    v_names := concat_ws(', ', v_names, r.full_name);
  end loop;
  if v_n <> cardinality(v_ids) then raise exception 'Someone chosen is not in this collection'; end if;
  select id into v_cat from public.transaction_categories where type = 'income' and name = 'General Donations' and is_active;
  if v_cat is null then raise exception 'The income category "General Donations" is missing or switched off'; end if;
  v_income := public.record_income(jsonb_build_object('category_id', v_cat, 'amount', v_total, 'txn_date', p_date, 'payment_method', p_method, 'property_id', c.property_id,
    'description', format('%s: paid by %s', c.name, v_names), 'idempotency_key', gen_random_uuid(), 'confirm_duplicate', true));
  insert into public.member_collection_payments (collection_id, member_id, amount, income_id, created_by)
  select c.id, p.member_id, coalesce(round(p_amount, 2), p.amount - public._collection_paid(c.id, p.member_id)), v_income, v_uid
    from public.member_collection_people p where p.collection_id = c.id and p.member_id = any(v_ids);
  return (select txn_no from public.income_transactions where id = v_income);
end $$;

revoke execute on function public.member_funds(), public.save_member_collection(uuid, text, numeric, numeric, uuid[], uuid), public.record_member_payments(uuid, uuid[], date, text, numeric) from public, anon;
grant execute on function public.member_funds(), public.save_member_collection(uuid, text, numeric, numeric, uuid[], uuid), public.record_member_payments(uuid, uuid[], date, text, numeric) to authenticated;
