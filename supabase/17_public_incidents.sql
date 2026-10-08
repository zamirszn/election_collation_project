-- Public incident feed: confirmed incidents only.
-- SECURITY DEFINER keeps the view usable by anon while the underlying incidents table remains private.
create or replace view public.public_confirmed_incidents
with (security_invoker = false) as
select
  i.id,
  i.election_id,
  i.polling_unit_id,
  i.category,
  i.severity,
  i.description,
  i.occurred_at,
  p.pu_code,
  p.name as pu_name,
  w.id as ward_id,
  w.name as ward_name,
  l.id as lga_id,
  l.name as lga_name,
  s.id as state_id,
  s.name as state_name
from public.incidents i
join public.polling_units p on p.id = i.polling_unit_id
join public.wards w on w.id = p.ward_id
join public.lgas l on l.id = w.lga_id
join public.states s on s.id = l.state_id
where i.status = 'confirmed';

revoke all on public.public_confirmed_incidents from public, anon, authenticated;
grant select on public.public_confirmed_incidents to anon, authenticated;
