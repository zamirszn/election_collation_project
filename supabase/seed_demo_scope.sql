-- M1 acceptance fixture for the LIVE demo project only.
--
-- The live project already holds the "Demo State" geography (3 LGAs × 3 wards × 4 polling
-- units = 36 PUs) imported through the admin console. That data is what this seeds against.
-- A fresh project gets its geography from supabase/seed.sql instead — do not mix the two.
--
-- Run after 06_election_scope.sql. Idempotent: safe to re-run.

-- A few parties, so the public screens have something to render.
insert into parties (acronym, name, color) values
  ('APC', 'All Progressives Congress', '#1d4ed8'),
  ('PDP', 'Peoples Democratic Party',  '#15803d'),
  ('LP',  'Labour Party',              '#dc2626')
on conflict (acronym) do nothing;

-- Three elections that exercise each granularity, including no scope at all (R6).
insert into elections (name, election_type, election_date)
select 'Demo General Election', 'governorship', current_date
where not exists (select 1 from elections where name = 'Demo General Election');

insert into elections (name, election_type, election_date)
select 'Alpha LGA By-Election', 'state assembly', current_date
where not exists (select 1 from elections where name = 'Alpha LGA By-Election');

insert into elections (name, election_type, election_date)
select 'Bravo Ward 2 Re-run', 'state assembly', current_date
where not exists (select 1 from elections where name = 'Bravo Ward 2 Re-run');

-- Scopes: 36 PUs (no rows) vs 12 PUs (one LGA) vs 4 PUs (one ward).
insert into election_areas (election_id, level, area_id)
select e.id, 'lga', l.id
from elections e
join lgas l on l.name = 'Alpha LGA'
where e.name = 'Alpha LGA By-Election'
on conflict do nothing;

insert into election_areas (election_id, level, area_id)
select e.id, 'ward', w.id
from elections e
join wards w on w.name = 'Bravo Ward 2'
where e.name = 'Bravo Ward 2 Re-run'
on conflict do nothing;

-- Expected after running (R1/R2/R6):
--   Demo General Election   total_pus = 36
--   Alpha LGA By-Election   total_pus = 12
--   Bravo Ward 2 Re-run     total_pus = 4
select e.name, p.total_pus, p.reported_pus, p.verified_pus
from elections e join reporting_progress p on p.election_id = e.id
where e.name in ('Demo General Election', 'Alpha LGA By-Election', 'Bravo Ward 2 Re-run')
order by p.total_pus desc;
