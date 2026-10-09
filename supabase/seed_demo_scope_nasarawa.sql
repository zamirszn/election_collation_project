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
-- **This is test data.** The geography under it is real — Nasarawa's 3,256 polling units, their codes,
-- wards and names all come from INEC — but the votes are invented by seed_demo_results_nasarawa.sql, and
-- the election date is in the future so that nothing here can be mistaken for a real return.
--
-- **One thing is not known when this file is written, and it shapes everything after it.** INEC
-- publishes a per-polling-unit register for Bayelsa but not for Abia or Benue; whether it publishes one
-- for Nasarawa is a question only the loaded data answers. In fact it does not — all 3,256 units load
-- with `registered_voters` null — but this file reports the answer rather than assuming it, and the
-- results seed branches on it: it draws accreditation from the register where one exists and directly
-- where none does, and plants an over-accreditation case only in the first case, because
-- `accredited > registered` is undefined when the register is null and a null comparison must not flag.
--
-- Nothing here writes `registered_voters`. The column is empty for Nasarawa and stays empty.
--
-- ==== Idempotent, and idempotent *after a rename* ====
--
-- This is the one place this file deliberately departs from its Bayelsa and Abia/Benue siblings. They
-- guard on the election's own name, so re-running them after the election has been renamed in the
-- console — and all three of those *have* been renamed; they now read 'Bayelsa', 'Abia', 'Benue' —
-- creates a second election for the same state. This file instead asks whether anything is already
-- scoped to Nasarawa, which is true whatever the election is currently called, and does nothing if so.
-- That also means the results seed's "exactly one election scoped to Nasarawa" guard holds.

do $$
declare eid int; nm text;
begin
  select e.id into eid
  from elections e
  join election_areas a on a.election_id = e.id and a.level = 'state'
  join states s on s.id = a.area_id
  where s.name = 'NASARAWA'
  limit 1;

  if eid is not null then
    select e.name into nm from elections e where e.id = eid;
    raise notice 'An election is already scoped to Nasarawa (id %, name "%"). Left alone.', eid, nm;
    return;
  end if;

  insert into elections (name, election_type, election_date)
  values ('Demo Governorship — Nasarawa', 'governorship', date '2027-02-06')
  returning id into eid;

  -- Scoped to the whole state, explicitly, exactly as the Bayelsa and Abia/Benue demos are.
  insert into election_areas (election_id, level, area_id)
  select eid, 'state', s.id from states s where s.name = 'NASARAWA';
end $$;

-- What was built. `units_with_a_register` is reported rather than asserted: for Nasarawa it is the
-- answer to the open question in the header. Zero is not a failure — the results seed handles both
-- cases — but it decides whether turnout is computable, and the app reads exactly this number
-- (`pus_with_register`, via lib/resultLevels.js) to decide whether to show turnout at all.
-- Keyed on the state, so it reports correctly even if the election has since been renamed.
select e.name, e.election_type, e.election_date,
       count(*) filter (where pu_in_election_scope(p.id, e.id))              as polling_units_in_scope,
       count(*) filter (where pu_in_election_scope(p.id, e.id)
                          and p.registered_voters is not null)                as units_with_a_register,
       count(*) filter (where pu_in_election_scope(p.id, e.id)
                          and p.registered_voters is null)                    as units_without_a_register
from elections e
join election_areas a on a.election_id = e.id and a.level = 'state'
join states s on s.id = a.area_id and s.name = 'NASARAWA'
join lgas  l on l.state_id = s.id
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id
group by e.name, e.election_type, e.election_date;
