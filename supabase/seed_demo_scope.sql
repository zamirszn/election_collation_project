-- The one demo election, on the real Bayelsa register.
--
-- Replaces the old three-election fixture (Demo General Election, Alpha LGA By-Election, Bravo Ward
-- 2 Re-run), which sat on an invented "Demo State". supabase/seed_demo_teardown.sql removes that
-- fixture; this creates its single replacement.
--
-- Run after, in this order:
--   1. supabase/seed_parties.sql              -- the twenty-two registered parties
--   2. data/fetch-register.mjs BAYELSA        -- writes the CSV (outside the repo)
--      ...loaded through import_polling_units, which creates the 8 LGAs / 105 wards / 2,244 units
--   3. this file
--   4. supabase/seed_demo_results.sql         -- gives it figures
--
-- **This is test data.** The election is named "Demo ..." on purpose, and its date is in the future
-- rather than 2023-11-11, so that nothing here can be mistaken for the actual Bayelsa governorship
-- return. The geography under it is real — the codes, wards and polling unit names all come from
-- INEC — but the votes are invented by supabase/seed_demo_results.sql.
--
-- Idempotent: safe to re-run.

-- The election. `election_date` is deliberately not the real 2023 date; see the note above.
insert into elections (name, election_type, election_date)
select 'Demo Governorship — Bayelsa', 'governorship', date '2027-02-06'
where not exists (select 1 from elections where name = 'Demo Governorship — Bayelsa');

-- Scoped to the whole state, explicitly, rather than relying on "no scope rows means everything".
-- Both give the same polling units here, but an explicit scope is what the situation room has to
-- read correctly, and it is the case the app's own scope picker produces when an admin picks a state.
insert into election_areas (election_id, level, area_id)
select e.id, 'state', s.id
from elections e
join states s on s.name = 'BAYELSA'
where e.name = 'Demo Governorship — Bayelsa'
on conflict do nothing;

-- What the election covers. All 2,244 polling units across the 8 LGAs should be in scope.
select e.name, e.election_type, e.election_date,
       (select count(*) from polling_units p where pu_in_election_scope(p.id, e.id)) as polling_units_in_scope,
       (select count(*) from lgas where state_id = (select id from states where name = 'BAYELSA')) as lgas,
       (select count(*) from wards w join lgas l on l.id = w.lga_id
         where l.state_id = (select id from states where name = 'BAYELSA')) as wards
from elections e
where e.name = 'Demo Governorship — Bayelsa';
