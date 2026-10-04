-- Feature 4: public dashboard data. Run once after 03_officer_review.sql.

-- 1. Admin-controlled: do public polling-unit pages show only verified results, or all reported ones?
alter table elections add column if not exists public_pu_detail text not null default 'verified'
  check (public_pu_detail in ('verified','all'));

create policy "public results when election allows all" on results for select using (
  status in ('submitted','verified')
  and exists (select 1 from elections e where e.id = election_id and e.public_pu_detail = 'all'));

-- 2. Anyone may view photos that belong to a result they are allowed to see (signed URLs still required).
create policy "public read published sheets" on storage.objects for select to anon, authenticated
using (bucket_id = 'result-sheets' and exists (select 1 from result_images ri where ri.storage_path = name));

-- 3. Totals now carry both "all reported" (votes) and "verified only" (verified_votes).
create or replace view ward_totals as
select r.election_id, w.id as ward_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id
join wards w on w.id = p.ward_id
group by r.election_id, w.id, pv.party_id;

create or replace view lga_totals as
select r.election_id, l.id as lga_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
group by r.election_id, l.id, pv.party_id;

create or replace view state_totals as
select r.election_id, s.id as state_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
join states s on s.id = l.state_id
group by r.election_id, s.id, pv.party_id;

-- 4. Reporting progress at every level (reported = submitted or verified).
create or replace view reporting_progress as
select e.id as election_id,
       (select count(*) from polling_units)::int as total_pus,
       (select count(*) from results r where r.election_id = e.id and r.status in ('submitted','verified'))::int as reported_pus,
       (select count(*) from results r where r.election_id = e.id and r.status = 'verified')::int as verified_pus
from elections e;

create view ward_progress as
select e.id as election_id, w.id as ward_id, count(p.id)::int as total_pus,
       (count(r.id) filter (where r.status in ('submitted','verified')))::int as reported_pus,
       (count(r.id) filter (where r.status = 'verified'))::int as verified_pus
from elections e cross join wards w
join polling_units p on p.ward_id = w.id
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, w.id;

create view lga_progress as
select e.id as election_id, l.id as lga_id, count(p.id)::int as total_pus,
       (count(r.id) filter (where r.status in ('submitted','verified')))::int as reported_pus,
       (count(r.id) filter (where r.status = 'verified'))::int as verified_pus
from elections e cross join lgas l
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, l.id;

create view state_progress as
select e.id as election_id, s.id as state_id, count(p.id)::int as total_pus,
       (count(r.id) filter (where r.status in ('submitted','verified')))::int as reported_pus,
       (count(r.id) filter (where r.status = 'verified'))::int as verified_pus
from elections e cross join states s
join lgas l on l.state_id = s.id
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, s.id;

-- 5. Which polling units have reported (no figures exposed), for ward pages.
create view pu_status as
select r.election_id, r.polling_unit_id, p.ward_id, (r.status = 'verified') as verified
from results r join polling_units p on p.id = r.polling_unit_id
where r.status in ('submitted','verified');

grant select on ward_totals, lga_totals, state_totals, reporting_progress,
                ward_progress, lga_progress, state_progress, pu_status to anon, authenticated;
