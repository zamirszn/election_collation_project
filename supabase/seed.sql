-- Parties (logos are added later via the admin console or /public/assets)
insert into parties (acronym, name, color) values
  ('APC','All Progressives Congress','#1d4ed8'),
  ('PDP','Peoples Democratic Party','#15803d'),
  ('LP','Labour Party','#dc2626'),
  ('NNPP','New Nigeria Peoples Party','#ea580c'),
  ('ADC','African Democratic Congress','#7c3aed');

insert into elections (name, election_type, election_date) values ('Test Election', 'governorship', current_date);

-- Test geography: 1 state, 1 LGA, 2 wards, 4 polling units
insert into states (name) values ('Test State');
insert into lgas (state_id, name) values (1, 'Test LGA');
insert into wards (lga_id, name) values (1, 'Ward 01'), (1, 'Ward 02');
insert into polling_units (ward_id, pu_code, name, registered_voters) values
  (1, '01-01-01-001', 'Primary School I', 900),
  (1, '01-01-01-002', 'Market Square', 750),
  (2, '01-01-02-001', 'Town Hall', 1100),
  (2, '01-01-02-002', 'Health Centre', 640);
