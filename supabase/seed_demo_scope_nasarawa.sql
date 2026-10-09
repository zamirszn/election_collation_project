-- The Nasarawa demo election, on the real Nasarawa register.
--
-- Companion to supabase/seed_demo_scope.sql (Bayelsa) and
-- supabase/seed_demo_scope_abia_benue.sql (Abia and Benue). Same shape, same naming convention, same
-- future date. Run:
--   1. supabase/seed_parties.sql                   -- the twenty-two registered parties
--   2. the Nasarawa register loaded through import_polling_units
--   3. this file
--   4. supabase/seed_demo_results_nasarawa.sql     -- gives the election its figures
--
-- **This is test data.** The geography under it is real — Nasarawa's polling units, their codes, wards
-- and names all come from INEC — but the votes are invented by seed_demo_results_nasarawa.sql, and the
-- election date is in the future so that nothing here can be mistaken for a real return.
--
-- **One thing is not known when this file is written, and it shapes everything after it.** INEC
-- publishes a per-polling-unit register for Bayelsa but not for Abia or Benue; whether it publishes one
-- for Nasarawa is a question only the loaded data answers. This file therefore *reports* which case
-- applies (the last query) rather than asserting either. The results seed branches on the answer: it
-- draws accreditation from the register where one exists and directly where none does, and it plants an
-- over-accreditation case only in the first case, because `accredited > registered` is undefined when
-- the register is null and the house rule is that a null comparison must not flag.
--
-- Nothing here writes `registered_voters`. If the column is empty for Nasarawa, it stays empty.
--
-- Idempotent: safe to re-run.

insert into elections (name, election_type, election_date)
select v.name, 'governorship', date '2027-02-06'
from (values ('Demo Governorship — Nasarawa')) as v(name)
where not exists (select 1 from elections e where e.name = v.name);

-- Scoped to the whole state, explicitly, exactly as the Bayelsa and Abia/Benue demos are. Every polling
-- unit in Nasarawa should come into scope; the query below reports how many did.
insert into election_areas (election_id, level, area_id)
select e.id, 'state', s.id
from elections e
join (values ('Demo Governorship — Nasarawa', 'NASARAWA')) as v(name, state) on v.name = e.name
join states s on s.name = v.state
on conflict do nothing;

-- What was built. `units_with_a_register` is reported rather than asserted, unlike the Abia/Benue file
-- where it is known to be zero: for Nasarawa this number is the answer to the open question in the
-- header. Zero is not a failure — the results seed handles both — but it is worth reading before
-- running it, because it decides whether turnout is computable and whether an over-accreditation case
-- can be planted at all.
select e.name, e.election_type, e.election_date,
       count(*) filter (where pu_in_election_scope(p.id, e.id))              as polling_units_in_scope,
       count(*) filter (where pu_in_election_scope(p.id, e.id)
                          and p.registered_voters is not null)                as units_with_a_register,
       count(*) filter (where pu_in_election_scope(p.id, e.id)
                          and p.registered_voters is null)                    as units_without_a_register
from elections e
join states s on s.name = 'NASARAWA'
join lgas  l on l.state_id = s.id
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id
where e.name = 'Demo Governorship — Nasarawa'
group by e.name, e.election_type, e.election_date;
