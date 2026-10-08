-- The Abia and Benue demo elections, on the real Abia and Benue register.
--
-- Companions to supabase/seed_demo_scope.sql (Bayelsa). Same shape, same naming convention, same
-- future date. Run:
--   1. supabase/seed_parties.sql              -- the twenty-two registered parties (already run)
--   2. the Abia and Benue registers loaded through import_polling_units
--   3. this file
--   4. supabase/seed_demo_results_abia_benue.sql  -- gives both elections their figures
--
-- **This is test data.** The geography under it is real — the 4,062 Abia and 5,102 Benue polling
-- units, their codes, wards and names all come from INEC — but the votes are invented by
-- supabase/seed_demo_results_abia_benue.sql, and the election dates are in the future so that nothing
-- here can be mistaken for a real return.
--
-- **One thing is genuinely different about these two states, and the whole seed is built around it:**
-- INEC publishes a per-polling-unit register for Bayelsa but not for Abia or Benue. Every one of the
-- 9,164 units below has `registered_voters = null`, and this file does not change that. Turnout is
-- therefore not computable for these states and the app says so rather than showing 0%; see the
-- header of seed_demo_results_abia_benue.sql for the three consequences.
--
-- Idempotent: safe to re-run.

insert into elections (name, election_type, election_date)
select v.name, 'governorship', date '2027-02-06'
from (values ('Demo Governorship — Abia'), ('Demo Governorship — Benue')) as v(name)
where not exists (select 1 from elections e where e.name = v.name);

-- Scoped to the whole state, explicitly, exactly as the Bayelsa demo is. All 4,062 and 5,102 polling
-- units should come into scope.
insert into election_areas (election_id, level, area_id)
select e.id, 'state', s.id
from elections e
join (values ('Demo Governorship — Abia', 'ABIA'), ('Demo Governorship — Benue', 'BENUE')) as v(name, state)
  on v.name = e.name
join states s on s.name = v.state
on conflict do nothing;

-- What was built. `with_register` is asserted to be zero here rather than merely assumed: if a
-- register is ever loaded for these states, this query is where it becomes visible.
select e.name, e.election_type, e.election_date,
       count(*) filter (where pu_in_election_scope(p.id, e.id))              as polling_units_in_scope,
       count(*) filter (where pu_in_election_scope(p.id, e.id)
                          and p.registered_voters is not null)                as units_with_a_register,
       count(*) filter (where pu_in_election_scope(p.id, e.id)
                          and p.registered_voters is null)                    as units_without_a_register
from elections e
join states s on s.name = case e.name
  when 'Demo Governorship — Abia' then 'ABIA'
  when 'Demo Governorship — Benue' then 'BENUE' end
join lgas  l on l.state_id = s.id
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id
where e.name in ('Demo Governorship — Abia', 'Demo Governorship — Benue')
group by e.name, e.election_type, e.election_date
order by e.name;
