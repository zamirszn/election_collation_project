-- Development seed: the real party register plus a tiny fake geography.
--
-- This is NOT production data and must never be loaded on the server. Its
-- purpose is to give a fresh local database enough shape to open the public
-- pages and the console: one state, one LGA, one ward, two polling units, one
-- election and one verified result.
--
-- Apply after `manage.py migrate` and `manage.py apply_sql`:
--   psql "$DATABASE_URL" -f db/seed.sql
--
-- Safe to re-run.

-- ============ Parties (INEC's register, as in supabase/seed_parties.sql) ============
insert into parties (acronym, name, color) values
  ('A',    'Accord',                          '#E0CF33'),
  ('AA',   'Action Alliance',                 '#0692DA'),
  ('ADC',  'African Democratic Congress',     '#069808'),
  ('ADP',  'Action Democratic Party',         '#E22807'),
  ('APM',  'Allied Peoples Movement',         '#1676BF'),
  ('APGA', 'All Progressives Grand Alliance', '#FDF204'),
  ('APC',  'All Progressives Congress',       '#53A035'),
  ('NRM',  'National Rescue Movement',        '#EBB905'),
  ('PRP',  'Peoples Redemption Party',        '#F74903'),
  ('LP',   'Labour Party',                    '#D60804'),
  ('NNPP', 'New Nigeria Peoples Party',       '#029242'),
  ('PDP',  'Peoples Democratic Party',        '#039051'),
  ('SDP',  'Social Democratic Party',         '#F69005'),
  ('YPP',  'Young Progressives Party',        '#D52A29'),
  ('ZLP',  'Zenith Labour Party',             '#59A824'),
  ('AAC',  'African Action Congress',         '#7B3FA0'),
  ('APP',  'Action Peoples Party',            '#0E7C7B'),
  ('BP',   'Boot Party',                      '#6B4A2F'),
  ('DLA',  'Democratic Leadership Alliance',  '#C2185B'),
  ('NDC',  'Nigeria Democratic Congress',     '#1F3A93'),
  ('NDP',  'National Democratic Party',       '#808000'),
  ('YP',   'Youth Party',                     '#546E7A')
on conflict (acronym) do update
  set name = excluded.name,
      color = excluded.color;

-- ============ A deliberate toy geography ============
insert into states (name) values ('DEMO STATE')
on conflict (name) do nothing;

insert into lgas (state_id, name)
select id, 'DEMO LGA' from states where name = 'DEMO STATE'
on conflict (state_id, name) do nothing;

insert into wards (lga_id, name)
select l.id, 'DEMO WARD'
from lgas l
join states s on s.id = l.state_id
where s.name = 'DEMO STATE' and l.name = 'DEMO LGA'
on conflict (lga_id, name) do nothing;

insert into polling_units (ward_id, pu_code, name, registered_voters)
select w.id, '00-00-00-001', 'Demo Primary School', 120
from wards w
join lgas l on l.id = w.lga_id
join states s on s.id = l.state_id
where s.name = 'DEMO STATE' and l.name = 'DEMO LGA' and w.name = 'DEMO WARD'
on conflict (pu_code) do nothing;

insert into polling_units (ward_id, pu_code, name, registered_voters)
select w.id, '00-00-00-002', 'Demo Town Hall', 90
from wards w
join lgas l on l.id = w.lga_id
join states s on s.id = l.state_id
where s.name = 'DEMO STATE' and l.name = 'DEMO LGA' and w.name = 'DEMO WARD'
on conflict (pu_code) do nothing;

-- ============ The demo election ============
insert into elections (name, election_type, election_date)
select 'Demo Election', 'governorship', date '2027-02-06'
where not exists (select 1 from elections where name = 'Demo Election');

insert into election_areas (election_id, level, area_id)
select e.id, 'state', s.id
from elections e, states s
where e.name = 'Demo Election' and s.name = 'DEMO STATE'
on conflict (election_id, level, area_id) do nothing;

-- ============ One verified result, for the public pages ============
do $$
declare
  eid int;
  pu int;
  rid uuid;
begin
  select id into eid from elections where name = 'Demo Election' limit 1;
  select id into pu from polling_units where pu_code = '00-00-00-001';

  if eid is null or pu is null then
    return;
  end if;

  select id into rid from results where election_id = eid and polling_unit_id = pu;

  if rid is null then
    insert into results (
      election_id, polling_unit_id, accredited_voters, valid_votes,
      rejected_votes, total_votes_cast
    ) values (eid, pu, 100, 90, 5, 95)
    returning id into rid;

    -- The insert guard forces 'submitted'; a seed, running as the owner, can
    -- then mark it verified. Real verification always goes through
    -- review_result().
    update results set status = 'verified' where id = rid;

    insert into party_votes (result_id, party_id, votes)
    select rid, p.id,
           case p.acronym when 'A' then 40 when 'APC' then 30 when 'PDP' then 20 else 0 end
    from parties p
    where p.acronym in ('A', 'APC', 'PDP');
  end if;
end $$;
