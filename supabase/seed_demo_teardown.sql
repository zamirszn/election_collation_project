-- Remove the old synthetic demo fixture from the LIVE demo project.
--
-- What this deletes: the invented "Demo State" geography (Demo State → Alpha/Bravo/Charlie LGA →
-- 9 wards → 36 polling units, codes 90-xx-xx-xxx) and the three elections that were scoped to it
-- (Demo General Election, Alpha LGA By-Election, Bravo Ward 2 Re-run). Those were built to exercise
-- the situation room while it was being written; the demo now runs on the real Bayelsa register
-- instead, so leaving them would be two fixtures where the owner asked for one.
--
-- What this does NOT delete:
--   * parties — every party currently in the database is one of the twenty-two registered ones, and
--     supabase/seed_parties.sql refreshes their names and colours in place.
--   * any state other than "Demo State". Bayelsa is untouched, so this is safe to run before or
--     after the register is loaded.
--   * the admin profile.
--
-- Idempotent: re-running deletes nothing the second time. Reports what it removed either way.

do $$
declare
  n_results int; n_elections int; n_pus int; n_wards int; n_lgas int; n_states int; n_scopes int;
  demo_state_id int;
begin
  select id into demo_state_id from states where name = 'Demo State';

  if demo_state_id is null then
    raise notice 'No "Demo State" — nothing to remove. It has already been torn down.';
    return;
  end if;

  -- election_areas.area_id has no foreign key to states/lgas/wards, so a scope row pointing at an
  -- area that is about to be deleted would survive as a dangling reference rather than being caught
  -- by the FK. It has to be cleared explicitly, before the areas go.
  delete from election_areas
  where level in ('state', 'lga', 'ward')
    and area_id in (
      select id from wards where lga_id in (select id from lgas where state_id = demo_state_id)
      union select id from lgas   where state_id = demo_state_id
      union select demo_state_id
    );
  get diagnostics n_scopes = row_count;

  delete from results
  where polling_unit_id in (
    select p.id from polling_units p
    join wards w on w.id = p.ward_id
    join lgas  l on l.id = w.lga_id
    where l.state_id = demo_state_id);
  get diagnostics n_results = row_count;

  -- The three elections, whether or not they still have results. Anything else scoped to Demo State
  -- is left alone.
  delete from elections
  where name in ('Demo General Election', 'Alpha LGA By-Election', 'Bravo Ward 2 Re-run');
  get diagnostics n_elections = row_count;

  delete from polling_units
  where ward_id in (
    select w.id from wards w join lgas l on l.id = w.lga_id where l.state_id = demo_state_id);
  get diagnostics n_pus = row_count;

  delete from wards
  where lga_id in (select id from lgas where state_id = demo_state_id);
  get diagnostics n_wards = row_count;

  delete from lgas where state_id = demo_state_id;
  get diagnostics n_lgas = row_count;

  delete from states where id = demo_state_id;
  get diagnostics n_states = row_count;

  raise notice 'Removed % election(s), % result(s), % polling unit(s), % ward(s), % LGA(s), % state(s), % scope row(s)',
    n_elections, n_results, n_pus, n_wards, n_lgas, n_states, n_scopes;
end $$;

-- What is left: the real geography, the real parties, and whichever elections remain.
select (select count(*) from states)        as states,
       (select count(*) from lgas)          as lgas,
       (select count(*) from wards)         as wards,
       (select count(*) from polling_units) as polling_units,
       (select count(*) from parties)       as parties,
       (select count(*) from elections)     as elections,
       (select count(*) from results)       as results;
