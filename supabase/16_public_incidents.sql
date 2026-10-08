-- Public, read-only incident feed.
-- Only confirmed incidents are published. Reporter identity, review metadata and private photos are
-- deliberately absent from the view. The underlying incidents table remains private to staff.
create or replace view public.public_confirmed_incidents as
select
  i.id,
  i.election_id,
  i.polling_unit_id,
  i.title,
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
join public.elections e on e.id = i.election_id
where i.status = 'confirmed';

revoke all on public.public_confirmed_incidents from public, anon, authenticated;
grant select on public.public_confirmed_incidents to anon, authenticated;

-- This view is the only public path to incidents. Keep these fields free of reporter/reviewer data.
do $$
declare bad text;
begin
  select string_agg(column_name, ', ')
    into bad
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'public_confirmed_incidents'
    and column_name in ('reported_by','reviewed_by','review_note','reviewed_at');
  if bad is not null then
    raise exception 'Public incident view exposes private review data: %', bad using errcode = 'P0001';
  end if;
end $$;
