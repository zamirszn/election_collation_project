-- Public polling-unit figures for the live results tables.
-- Only results allowed by the election's public_pu_detail setting are exposed.
create or replace view public.public_pu_figures as
select
  r.id as result_id,
  r.election_id,
  r.polling_unit_id,
  p.ward_id,
  p.pu_code,
  p.name as pu_name,
  p.registered_voters,
  r.accredited_voters,
  r.valid_votes,
  r.rejected_votes,
  r.total_votes_cast,
  true as reported
from public.results r
join public.polling_units p on p.id = r.polling_unit_id
join public.elections e on e.id = r.election_id
where r.status in ('submitted','verified')
  and (
    e.public_pu_detail = 'all'
    or (e.public_pu_detail = 'verified' and r.status = 'verified')
  );

create or replace view public.public_pu_party_votes as
select
  r.election_id,
  r.polling_unit_id,
  pv.party_id,
  pv.votes
from public.results r
join public.elections e on e.id = r.election_id
join public.party_votes pv on pv.result_id = r.id
where r.status in ('submitted','verified')
  and (
    e.public_pu_detail = 'all'
    or (e.public_pu_detail = 'verified' and r.status = 'verified')
  );

revoke all on public.public_pu_figures, public.public_pu_party_votes from public, anon, authenticated;
grant select on public.public_pu_figures, public.public_pu_party_votes to anon, authenticated;
