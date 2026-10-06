-- Election Result Collation Platform: schema, RLS, audit, roll-up views.
-- Run in the Supabase SQL editor. Safe to run on a fresh project.

-- ============ Geography ============
create table states (id serial primary key, name text unique not null);
create table lgas (id serial primary key, state_id int not null references states, name text not null, unique (state_id, name));
create table wards (id serial primary key, lga_id int not null references lgas, name text not null, unique (lga_id, name));
create table polling_units (
  id serial primary key,
  ward_id int not null references wards,
  pu_code text unique not null,            -- SS-LL-WW-PPP e.g. 25-10-01-001
  name text not null,
  registered_voters int check (registered_voters >= 0)
);

-- ============ Elections, parties, people ============
create table elections (
  id serial primary key,
  name text not null,
  election_type text,
  election_date date,
  is_locked boolean not null default false
);

create table parties (
  id serial primary key,
  acronym text unique not null,
  name text not null,
  logo_url text,
  color text
);

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text,
  phone text,
  role text not null check (role in ('agent','ward_officer','lga_officer','admin')),
  polling_unit_id int references polling_units,
  ward_id int references wards,
  lga_id int references lgas
);

-- ============ Results ============
create table results (
  id uuid primary key default gen_random_uuid(),
  election_id int not null references elections,
  polling_unit_id int not null references polling_units,
  submitted_by uuid references profiles,
  accredited_voters int not null check (accredited_voters >= 0),
  valid_votes int not null check (valid_votes >= 0),
  rejected_votes int not null check (rejected_votes >= 0),
  total_votes_cast int not null check (total_votes_cast >= 0),
  status text not null default 'submitted' check (status in ('submitted','verified','flagged')),
  flag_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (election_id, polling_unit_id),
  -- Arithmetic only: cast is defined as valid plus rejected.
  check (total_votes_cast = valid_votes + rejected_votes)
);
-- Note: `check (total_votes_cast <= accredited_voters)` used to live in the table above. Over-voting
-- is now recorded and flagged red rather than blocked, so 07_checks_relaxed.sql drops it and adds
-- the generated `over_voting` column; a fresh database reaches the same state by running 07.

create table party_votes (
  result_id uuid not null references results on delete cascade,
  party_id int not null references parties,
  votes int not null check (votes >= 0),
  primary key (result_id, party_id)
);

create table result_images (
  id uuid primary key default gen_random_uuid(),
  result_id uuid not null references results on delete cascade,
  storage_path text not null,
  sha256 text,
  uploaded_at timestamptz not null default now()
);

create table audit_log (
  id bigserial primary key,
  actor uuid,
  action text,
  table_name text,
  record_id text,
  old_data jsonb,
  new_data jsonb,
  ip text,
  created_at timestamptz not null default now()
);

create index on results (polling_unit_id);
create index on results (election_id, status);
create index on polling_units (ward_id);
create index on wards (lga_id);
create index on lgas (state_id);

-- ============ Helper functions (security definer avoids RLS recursion) ============
create function my_role() returns text language sql stable security definer set search_path = public
  as $$ select role from profiles where id = auth.uid() $$;
create function my_pu() returns int language sql stable security definer set search_path = public
  as $$ select polling_unit_id from profiles where id = auth.uid() $$;
create function my_ward() returns int language sql stable security definer set search_path = public
  as $$ select ward_id from profiles where id = auth.uid() $$;
create function my_lga() returns int language sql stable security definer set search_path = public
  as $$ select lga_id from profiles where id = auth.uid() $$;
create function election_open(eid int) returns boolean language sql stable security definer set search_path = public
  as $$ select coalesce((select not is_locked from elections where id = eid), false) $$;

-- Is this polling unit inside the caller's officer scope?
create function pu_in_my_scope(pu int) returns boolean language sql stable security definer set search_path = public
as $$
  select case my_role()
    when 'admin' then true
    when 'ward_officer' then exists (select 1 from polling_units p where p.id = pu and p.ward_id = my_ward())
    when 'lga_officer' then exists (select 1 from polling_units p join wards w on w.id = p.ward_id where p.id = pu and w.lga_id = my_lga())
    else false end
$$;

-- ============ Audit trail ============
create function audit_trigger() returns trigger language plpgsql security definer set search_path = public as $$
declare
  rec jsonb := to_jsonb(coalesce(new, old));
  hdrs json := nullif(current_setting('request.headers', true), '')::json;
begin
  insert into audit_log (actor, action, table_name, record_id, old_data, new_data, ip)
  values (auth.uid(), tg_op, tg_table_name,
          coalesce(rec->>'id', rec->>'result_id'),
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end,
          split_part(coalesce(hdrs->>'x-forwarded-for', ''), ',', 1));
  return coalesce(new, old);
end $$;

create trigger audit_results after insert or update or delete on results for each row execute function audit_trigger();
create trigger audit_party_votes after insert or update or delete on party_votes for each row execute function audit_trigger();
create trigger audit_result_images after insert or update or delete on result_images for each row execute function audit_trigger();
create trigger audit_elections after insert or update or delete on elections for each row execute function audit_trigger();
create trigger audit_parties after insert or update or delete on parties for each row execute function audit_trigger();
create trigger audit_profiles after insert or update or delete on profiles for each row execute function audit_trigger();

-- ============ Guard what each role may change on a result ============
create function guard_result_write() returns trigger language plpgsql security definer set search_path = public as $$
declare r text := my_role();
begin
  if tg_op = 'INSERT' then
    new.submitted_by := auth.uid();
    new.status := 'submitted'; new.flag_reason := null;
  else
    new.updated_at := now();
    if r = 'agent' then
      -- An agent edit puts the result back to "submitted"; it can never self-verify.
      new.status := 'submitted'; new.flag_reason := null;
      new.polling_unit_id := old.polling_unit_id; new.election_id := old.election_id;
    elsif r in ('ward_officer','lga_officer') then
      -- Officers may only change status and flag_reason, never the figures.
      new.accredited_voters := old.accredited_voters; new.valid_votes := old.valid_votes;
      new.rejected_votes := old.rejected_votes; new.total_votes_cast := old.total_votes_cast;
      new.polling_unit_id := old.polling_unit_id; new.election_id := old.election_id;
      new.submitted_by := old.submitted_by;
    end if;
  end if;
  return new;
end $$;
create trigger results_guard before insert or update on results for each row execute function guard_result_write();

-- ============ Row Level Security ============
alter table states enable row level security;
alter table lgas enable row level security;
alter table wards enable row level security;
alter table polling_units enable row level security;
alter table elections enable row level security;
alter table parties enable row level security;
alter table profiles enable row level security;
alter table results enable row level security;
alter table party_votes enable row level security;
alter table result_images enable row level security;
alter table audit_log enable row level security;

-- Reference data: readable by everyone, writable by admins.
do $$ declare t text; begin
  foreach t in array array['states','lgas','wards','polling_units','elections','parties'] loop
    execute format('create policy "%1$s public read" on %1$s for select using (true)', t);
    execute format('create policy "%1$s admin write" on %1$s for all using (my_role() = ''admin'') with check (my_role() = ''admin'')', t);
  end loop;
end $$;

-- Profiles
create policy "own profile" on profiles for select using (id = auth.uid());
create policy "admin profiles" on profiles for all using (my_role() = 'admin') with check (my_role() = 'admin');

-- Results
create policy "agent read own pu" on results for select using (my_role() = 'agent' and polling_unit_id = my_pu());
create policy "agent insert own pu" on results for insert with check (
  my_role() = 'agent' and polling_unit_id = my_pu() and election_open(election_id));
create policy "agent update own pu" on results for update
  using (my_role() = 'agent' and polling_unit_id = my_pu() and status in ('submitted','flagged') and election_open(election_id))
  with check (polling_unit_id = my_pu() and election_open(election_id));
create policy "officer read scope" on results for select using (pu_in_my_scope(polling_unit_id));
create policy "officer update scope" on results for update
  using (my_role() in ('ward_officer','lga_officer') and pu_in_my_scope(polling_unit_id) and election_open(election_id))
  with check (pu_in_my_scope(polling_unit_id));
create policy "admin all results" on results for all using (my_role() = 'admin') with check (my_role() = 'admin');
create policy "public verified results" on results for select using (status = 'verified');

-- Children (party_votes, result_images) follow the parent result's visibility.
-- The subquery runs under the caller's RLS, so it only sees results they may see.
do $$ declare t text; begin
  foreach t in array array['party_votes','result_images'] loop
    execute format('create policy "%1$s read" on %1$s for select using (exists (select 1 from results r where r.id = result_id))', t);
    execute format($p$create policy "%1$s agent write" on %1$s for all
      using (my_role() = 'agent' and exists (select 1 from results r where r.id = result_id and r.polling_unit_id = my_pu() and election_open(r.election_id)))
      with check (my_role() = 'agent' and exists (select 1 from results r where r.id = result_id and r.polling_unit_id = my_pu() and election_open(r.election_id)))$p$, t);
    execute format('create policy "%1$s admin write" on %1$s for all using (my_role() = ''admin'') with check (my_role() = ''admin'')', t);
  end loop;
end $$;

-- Audit log: admins read only. Rows are written by the security-definer trigger.
create policy "admin read audit" on audit_log for select using (my_role() = 'admin');

-- ============ Roll-up views (public aggregates; flagged results excluded) ============
create view ward_totals as
select r.election_id, w.id as ward_id, pv.party_id, sum(pv.votes)::bigint as votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id
join wards w on w.id = p.ward_id
group by r.election_id, w.id, pv.party_id;

create view lga_totals as
select r.election_id, l.id as lga_id, pv.party_id, sum(pv.votes)::bigint as votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
group by r.election_id, l.id, pv.party_id;

create view state_totals as
select r.election_id, s.id as state_id, pv.party_id, sum(pv.votes)::bigint as votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
join states s on s.id = l.state_id
group by r.election_id, s.id, pv.party_id;

create view reporting_progress as
select e.id as election_id,
       (select count(*) from polling_units)::int as total_pus,
       (select count(*) from results r where r.election_id = e.id and r.status in ('submitted','verified'))::int as reported_pus
from elections e;

grant select on ward_totals, lga_totals, state_totals, reporting_progress to anon, authenticated;

-- ============ Storage: private bucket "result-sheets" (create it in the dashboard) ============
-- Agents upload only into a folder named after their PU code: <pu_code>/<file>
create policy "agent upload own pu folder" on storage.objects for insert to authenticated
with check (
  bucket_id = 'result-sheets' and my_role() = 'agent'
  and (storage.foldername(name))[1] = (select pu_code from polling_units where id = my_pu())
);
create policy "agent read own pu folder" on storage.objects for select to authenticated
using (
  bucket_id = 'result-sheets' and my_role() = 'agent'
  and (storage.foldername(name))[1] = (select pu_code from polling_units where id = my_pu())
);
create policy "officer read scope sheets" on storage.objects for select to authenticated
using (
  bucket_id = 'result-sheets' and my_role() in ('ward_officer','lga_officer','admin')
  and pu_in_my_scope((select id from polling_units where pu_code = (storage.foldername(name))[1]))
);

-- ============ Realtime ============
alter publication supabase_realtime add table results, party_votes;
