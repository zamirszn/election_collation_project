-- 20 — make the public LGA drill-down independent of the legacy totals views
--
-- The public LGA page needs the same safe submitted/verified party votes as the
-- public figure views. These dedicated views avoid depending on the older
-- lga_totals/ward_totals roll-ups and are safe for anonymous readers.

create or replace view public.public_lga_party_votes as
select
  r.election_id,
  l.id as lga_id,
  pv.party_id,
  sum(pv.votes)::bigint as votes
from public.results r
join public.polling_units p
  on p.id = r.polling_unit_id
 and pu_in_election_scope(p.id, r.election_id)
join public.wards w on w.id = p.ward_id
join public.lgas l on l.id = w.lga_id
join public.party_votes pv on pv.result_id = r.id
where r.status in ('submitted', 'verified')
group by r.election_id, l.id, pv.party_id;

create or replace view public.public_ward_party_votes as
select
  r.election_id,
  w.id as ward_id,
  pv.party_id,
  sum(pv.votes)::bigint as votes
from public.results r
join public.polling_units p
  on p.id = r.polling_unit_id
 and pu_in_election_scope(p.id, r.election_id)
join public.wards w on w.id = p.ward_id
join public.party_votes pv on pv.result_id = r.id
where r.status in ('submitted', 'verified')
group by r.election_id, w.id, pv.party_id;

revoke all on public.public_lga_party_votes, public.public_ward_party_votes
  from public, anon, authenticated;
grant select on public.public_lga_party_votes, public.public_ward_party_votes
  to anon, authenticated;
