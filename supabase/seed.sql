-- Parties (logos are added later via the admin console or /public/assets)
insert into parties (acronym, name, color) values
  ('APC','All Progressives Congress','#1d4ed8'),
  ('PDP','Peoples Democratic Party','#15803d'),
  ('LP','Labour Party','#dc2626'),
  ('NNPP','New Nigeria Peoples Party','#ea580c'),
  ('ADC','African Democratic Congress','#7c3aed');

-- Test geography: 1 state, 2 LGAs (each with its own ward), 6 polling units.
insert into states (name) values ('Test State');
insert into lgas (state_id, name) values
  ((select id from states where name = 'Test State'), 'Test LGA'),
  ((select id from states where name = 'Test State'), 'Test LGA 2');
insert into wards (lga_id, name) values
  ((select id from lgas where name = 'Test LGA'),   'Ward 01'),
  ((select id from lgas where name = 'Test LGA'),   'Ward 02'),
  ((select id from lgas where name = 'Test LGA 2'), 'Ward 01');
insert into polling_units (ward_id, pu_code, name, registered_voters) values
  ((select id from wards where name = 'Ward 01' and lga_id = (select id from lgas where name = 'Test LGA')),   '01-01-01-001', 'Primary School I',  900),
  ((select id from wards where name = 'Ward 01' and lga_id = (select id from lgas where name = 'Test LGA')),   '01-01-01-002', 'Market Square',     750),
  ((select id from wards where name = 'Ward 02' and lga_id = (select id from lgas where name = 'Test LGA')),   '01-01-02-001', 'Town Hall',        1100),
  ((select id from wards where name = 'Ward 02' and lga_id = (select id from lgas where name = 'Test LGA')),   '01-01-02-002', 'Health Centre',     640),
  ((select id from wards where name = 'Ward 01' and lga_id = (select id from lgas where name = 'Test LGA 2')), '01-02-01-001', 'Civic Centre',      820),
  ((select id from wards where name = 'Ward 01' and lga_id = (select id from lgas where name = 'Test LGA 2')), '01-02-01-002', 'Grammar School',    560);

-- Two elections: one with no scope (covers every polling unit — the old behaviour) and a
-- by-election scoped to Test LGA 2 only, so scope filtering can be compared side by side.
insert into elections (name, election_type, election_date) values
  ('Test Election',    'governorship',    current_date),
  ('Test By-Election', 'state assembly',  current_date);

insert into election_areas (election_id, level, area_id)
values ((select id from elections where name = 'Test By-Election'), 'lga',
        (select id from lgas where name = 'Test LGA 2'));
