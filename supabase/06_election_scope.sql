-- Feature 6 / M1: by-election scope.
-- An election may be limited to whole states, specific LGAs, or specific wards.
-- An election with NO rows in election_areas covers every polling unit (today's behaviour),
-- so nothing changes for elections that have no scope set.
-- Run once in the Supabase SQL editor after 05_admin_console.sql (or via the Supabase CLI).
-- Idempotent: safe to re-run.

-- ============ 1. The scope table ============
create table if not exists election_areas (
  election_id int  not null references elections on delete cascade,
  level       text not null check (level in ('state','lga','ward')),
  area_id     int  not null,
  primary key (election_id, level, area_id)
);

create index if not exists election_areas_election_idx on election_areas (election_id);

alter table election_areas enable row level security;

drop policy if exists "election_areas public read" on election_areas;
create policy "election_areas public read" on election_areas for select using (true);

drop policy if exists "election_areas admin write" on election_areas;
create policy "election_areas admin write" on election_areas for all
  using (my_role() = 'admin') with check (my_role() = 'admin');

-- ============ 2. Scope helpers ============
-- Does this election have any scope rows at all?
create or replace function election_has_scope(eid int) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from election_areas where election_id = eid)
$$;

-- Is this polling unit inside the election's scope? No scope rows => every PU is in scope.
create or replace function pu_in_election_scope(pu int, eid int) returns boolean
  language sql stable security definer set search_path = public as $$
  select not election_has_scope(eid)
      or exists (
           select 1
           from polling_units p
           join wards w on w.id = p.ward_id
           join lgas  l on l.id = w.lga_id
           where p.id = pu
             and exists (
               select 1 from election_areas ea
               where ea.election_id = eid
                 and ( (ea.level = 'ward'  and ea.area_id = w.id)
                    or (ea.level = 'lga'   and ea.area_id = l.id)
                    or (ea.level = 'state' and ea.area_id = l.state_id) )
             )
         )
$$;

-- ============ 3. Scope-aware totals (same columns as 04, only the joins change) ============
create or replace view ward_totals as
select r.election_id, w.id as ward_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id and pu_in_election_scope(p.id, r.election_id)
join wards w on w.id = p.ward_id
group by r.election_id, w.id, pv.party_id;

create or replace view lga_totals as
select r.election_id, l.id as lga_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id and pu_in_election_scope(p.id, r.election_id)
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
group by r.election_id, l.id, pv.party_id;

create or replace view state_totals as
select r.election_id, s.id as state_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id and pu_in_election_scope(p.id, r.election_id)
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
join states s on s.id = l.state_id
group by r.election_id, s.id, pv.party_id;

-- ============ 4. Scope-aware progress at every level ============
create or replace view reporting_progress as
select e.id as election_id,
       (select count(*) from polling_units p where pu_in_election_scope(p.id, e.id))::int as total_pus,
       (select count(*) from results r where r.election_id = e.id and r.status in ('submitted','verified')
          and pu_in_election_scope(r.polling_unit_id, e.id))::int as reported_pus,
       (select count(*) from results r where r.election_id = e.id and r.status = 'verified'
          and pu_in_election_scope(r.polling_unit_id, e.id))::int as verified_pus
from elections e;

create or replace view ward_progress as
select e.id as election_id, w.id as ward_id, count(p.id)::int as total_pus,
       (count(r.id) filter (where r.status in ('submitted','verified')))::int as reported_pus,
       (count(r.id) filter (where r.status = 'verified'))::int as verified_pus
from elections e cross join wards w
join polling_units p on p.ward_id = w.id and pu_in_election_scope(p.id, e.id)
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, w.id;

create or replace view lga_progress as
select e.id as election_id, l.id as lga_id, count(p.id)::int as total_pus,
       (count(r.id) filter (where r.status in ('submitted','verified')))::int as reported_pus,
       (count(r.id) filter (where r.status = 'verified'))::int as verified_pus
from elections e cross join lgas l
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id and pu_in_election_scope(p.id, e.id)
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, l.id;

create or replace view state_progress as
select e.id as election_id, s.id as state_id, count(p.id)::int as total_pus,
       (count(r.id) filter (where r.status in ('submitted','verified')))::int as reported_pus,
       (count(r.id) filter (where r.status = 'verified'))::int as verified_pus
from elections e cross join states s
join lgas l on l.state_id = s.id
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id and pu_in_election_scope(p.id, e.id)
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, s.id;

-- ============ 5. Which polling units have reported (scope-filtered) ============
create or replace view pu_status as
select r.election_id, r.polling_unit_id, p.ward_id, (r.status = 'verified') as verified
from results r join polling_units p on p.id = r.polling_unit_id
where r.status in ('submitted','verified')
  and pu_in_election_scope(r.polling_unit_id, r.election_id);

-- ============ 6. In-scope polling units per election (for the app to filter lists) ============
create or replace view election_polling_units as
select e.id as election_id, p.id as polling_unit_id, p.ward_id, w.lga_id, l.state_id
from elections e
join polling_units p on pu_in_election_scope(p.id, e.id)
join wards w on w.id = p.ward_id
join lgas  l on l.id = w.lga_id;

-- Distinct in-scope areas per election, for filtering the drill-down's child lists
-- without pulling one row per polling unit.
create or replace view election_states as
select distinct election_id, state_id from election_polling_units;

create or replace view election_lgas as
select distinct election_id, lga_id, state_id from election_polling_units;

create or replace view election_wards as
select distinct election_id, ward_id, lga_id from election_polling_units;

grant select on election_polling_units, election_states, election_lgas, election_wards to anon, authenticated;

-- ============ 7. R3: an agent only sees elections that cover their polling unit ============
drop policy if exists "elections public read" on elections;
drop policy if exists "elections read" on elections;
create policy "elections read" on elections for select using (
  my_role() is distinct from 'agent' or pu_in_election_scope(my_pu(), id));

-- ============ 8. R3 (defence in depth): reject a submission outside the election's scope ============
create or replace function submit_result(
  p_election_id int, p_accredited int, p_valid int, p_rejected int, p_party_votes jsonb
) returns uuid language plpgsql security invoker set search_path = public as $$
declare pu int := my_pu(); reg int; rid uuid; psum bigint;
begin
  if my_role() <> 'agent' or pu is null then
    raise exception 'Only an assigned agent can submit results' using errcode = '42501';
  end if;
  if not election_open(p_election_id) then
    raise exception 'This election is locked' using errcode = 'P0001';
  end if;
  if not pu_in_election_scope(pu, p_election_id) then
    raise exception 'This election does not cover your polling unit' using errcode = 'P0001';
  end if;
  -- Superseded by 07_checks_relaxed.sql: over-accreditation is now recorded and flagged rather than
  -- blocked, and that file replaces this whole function. Kept as applied history.
  select registered_voters into reg from polling_units where id = pu;
  if reg is not null and p_accredited > reg then
    raise exception 'Accredited voters cannot exceed registered voters' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_each_text(p_party_votes) e where not exists (select 1 from parties where id = e.key::int)) then
    raise exception 'Unknown party in submission' using errcode = 'P0001';
  end if;
  select coalesce(sum(value::bigint), 0) into psum from jsonb_each_text(p_party_votes);
  if psum <> p_valid then
    raise exception 'Party votes (%) must add up to valid votes (%)', psum, p_valid using errcode = 'P0001';
  end if;

  insert into results (election_id, polling_unit_id, accredited_voters, valid_votes, rejected_votes, total_votes_cast)
  values (p_election_id, pu, p_accredited, p_valid, p_rejected, p_valid + p_rejected)
  on conflict (election_id, polling_unit_id) do update set
    accredited_voters = excluded.accredited_voters, valid_votes = excluded.valid_votes,
    rejected_votes = excluded.rejected_votes, total_votes_cast = excluded.total_votes_cast
  returning id into rid;

  delete from party_votes where result_id = rid;
  insert into party_votes (result_id, party_id, votes)
  select rid, key::int, value::int from jsonb_each_text(p_party_votes);
  return rid;
end $$;

revoke execute on function submit_result(int, int, int, int, jsonb) from public, anon;
grant execute on function submit_result(int, int, int, int, jsonb) to authenticated;

-- ============ 9. R5: replace an election's scope atomically (admin only) ============
-- p_areas is a JSON array: [{"level":"lga","area_id":3}, ...]. Empty array clears the scope.
create or replace function set_election_scope(p_election int, p_areas jsonb)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if my_role() <> 'admin' then
    raise exception 'Only admins can set election scope' using errcode = '42501';
  end if;
  if not exists (select 1 from elections where id = p_election) then
    raise exception 'Unknown election' using errcode = 'P0001';
  end if;

  -- Validate every area before writing anything.
  if exists (
    select 1
    from jsonb_to_recordset(coalesce(p_areas, '[]'::jsonb)) as x(lvl text, area_id int)
    where x.lvl not in ('state','lga','ward')
       or x.area_id is null
       or (x.lvl = 'state' and not exists (select 1 from states where id = x.area_id))
       or (x.lvl = 'lga'   and not exists (select 1 from lgas   where id = x.area_id))
       or (x.lvl = 'ward'  and not exists (select 1 from wards  where id = x.area_id))
  ) then
    raise exception 'Unknown level or area in election scope' using errcode = 'P0001';
  end if;

  delete from election_areas where election_id = p_election;
  insert into election_areas (election_id, level, area_id)
  select p_election, x.lvl, x.area_id
  from jsonb_to_recordset(coalesce(p_areas, '[]'::jsonb)) as x(lvl text, area_id int)
  on conflict do nothing;
end $$;

revoke execute on function set_election_scope(int, jsonb) from public, anon;
grant execute on function set_election_scope(int, jsonb) to authenticated;
