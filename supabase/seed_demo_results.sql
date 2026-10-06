-- Demo results fixture for the LIVE demo project.
--
-- Gives the three demo elections from seed_demo_scope.sql real-looking figures, so the admin
-- situation room, the ward grid and the charts have something to render while they are built.
--
-- Run seed_demo_scope.sql first — that is what creates the three elections this fills in:
--   node /tmp/m1-apply/apply.mjs supabase/seed_demo_scope.sql supabase/seed_demo_results.sql
--
-- Requires 06_election_scope.sql, 07_checks_relaxed.sql and 08_situation_room_views.sql.
--
-- Idempotent: it deletes its own elections' results and regenerates them. Every figure is derived
-- from md5() of a fixed string, so re-running produces exactly the same numbers.
--
-- THIS IS TEST DATA, and the situations it plants are deliberate, so that each branch of the
-- situation room can be looked at rather than argued about:
--
--   * a unit that has not reported at all      -> "Awaiting result" with its register, never zeros
--   * a unit left merely `submitted`           -> reported and verified counts differ at every level
--   * an officer-flagged unit per LGA          -> excluded from the totals, and said so
--   * an over-voted unit                       -> recorded, kept IN the totals, flagged red
--   * an over-accredited unit                  -> recorded, kept IN the totals, flagged red
--   * three extra parties                      -> enough columns for the grid to need frozen columns
--
-- To remove all of it:
--   delete from results where election_id in
--     (select id from elections where name in
--        ('Demo General Election', 'Alpha LGA By-Election', 'Bravo Ward 2 Re-run'));
--   delete from parties where acronym in ('NNPP','ADC','SDP');

-- ============ 0. Guard: the elections must exist ============
do $$
begin
  if not exists (select 1 from elections where name = 'Demo General Election') then
    raise exception 'Run supabase/seed_demo_scope.sql first: it creates the three demo elections';
  end if;
  if (select count(*) from parties) = 0 then
    raise exception 'No parties exist — the parties section of seed_demo_scope.sql must run first';
  end if;
end $$;

-- ============ 1. Parties ============
-- The demo project shipped with three. A governorship ballot carries more, and the ward grid's
-- frozen first columns only earn their keep once there are enough party columns to scroll past.
insert into parties (acronym, name, color) values
  ('NNPP', 'New Nigeria Peoples Party',   '#7c3aed'),
  ('ADC',  'African Democratic Congress', '#ea580c'),
  ('SDP',  'Social Democratic Party',     '#0891b2')
on conflict (acronym) do nothing;

-- Dates and types, so the election list and the agent's home read like a real calendar.
update elections set election_type = 'governorship',   election_date = date '2027-02-06'
  where name = 'Demo General Election';
update elections set election_type = 'state assembly', election_date = date '2027-03-13'
  where name = 'Alpha LGA By-Election';
update elections set election_type = 'state assembly', election_date = date '2027-03-27'
  where name = 'Bravo Ward 2 Re-run';

-- ============ 2. Deterministic pseudo-randomness ============
-- Seeded by (election, polling unit, purpose), so the fixture is reproducible: two runs of this file
-- produce byte-identical figures, which is what makes a screenshot comparable to the next one.
-- md5 gives 7 hex digits = exactly 28 bits, which casts to a positive int without sign trouble.
create function pg_temp.demo_rnd(p_seed text) returns double precision
language sql immutable as $$
  select (('x' || substr(md5(p_seed), 1, 7))::bit(28)::int % 10000)::double precision / 10000.0
$$;

create temp table if not exists _demo_alloc (
  party_id int primary key,
  weight   double precision,
  votes    int,
  frac     double precision
) on commit drop;

-- ============ 3. The results ============
do $$
declare
  e         record;
  u         record;
  special   boolean;
  reg       int;
  acc       int;
  castv     int;
  rej       int;
  val       int;
  rid       uuid;
  tot_w     double precision;
  left_over int;
begin
  for e in
    select id from elections
    where name in ('Demo General Election', 'Alpha LGA By-Election', 'Bravo Ward 2 Re-run')
    order by id
  loop
    -- Regenerate from scratch, so re-running this file is a reset rather than a second layer.
    delete from results where election_id = e.id;

    for u in
      select p.id, p.pu_code, p.registered_voters, l.name as lga_name
      from polling_units p
      join wards w on w.id = p.ward_id
      join lgas  l on l.id = w.lga_id
      where pu_in_election_scope(p.id, e.id)
      order by p.pu_code
    loop
      -- The units carrying a planted situation. They always report, so the branch they exist for
      -- cannot be lost to the random gap below.
      special := u.pu_code in ('90-01-01-002', '90-02-02-002', '90-02-02-003',
                               '90-03-01-003', '90-03-02-002');

      -- A unit with no result must render as "Awaiting result" beside its register, so a deliberate
      -- minority are left out — three by name, plus a scattering.
      if not special and (
           u.pu_code in ('90-01-03-002', '90-02-01-001', '90-03-03-004')
           or pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':reported') < 0.08) then
        continue;
      end if;

      -- Accreditation first, then how many of the accredited actually voted, then the rejected
      -- share of those. Roughly 38-58% accredited, ~95% of them voting, 1.5-4.5% rejected — the
      -- shape a real sheet has. Coalescing the register keeps the arithmetic off null for the
      -- register-less units, which is not this fixture's case but is the live case for Abia.
      reg   := coalesce(u.registered_voters, 620);
      acc   := round(reg * (0.38 + 0.20 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':acc')));
      castv := round(acc * (0.93 + 0.06 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':cast')));
      rej   := round(castv * (0.015 + 0.030 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':rej')));

      if u.pu_code = '90-02-02-002' then
        -- Over-voted: more ballot papers in the box than people accredited. Real, recordable and
        -- flagged red — this is the case 07_checks_relaxed.sql exists for. It stays in the totals.
        acc := round(reg * 0.62);
        castv := round(reg * 0.74);
        rej := round(castv * 0.02);
      elsif u.pu_code = '90-03-01-003' then
        -- Over-accredited: more people accredited than the register holds. Also flagged, not blocked.
        acc := reg + 37;
        castv := round(reg * 0.55);
        rej := round(castv * 0.03);
      end if;

      val := castv - rej;

      -- ---- how the valid votes split between the parties ----
      -- National-ish baselines, pushed around by each LGA's own lean, then jittered per unit, so the
      -- map has regional character instead of the same ranking everywhere.
      delete from _demo_alloc;
      insert into _demo_alloc (party_id, weight)
      select pa.id,
             (case pa.acronym when 'APC'  then 0.30 when 'PDP' then 0.28 when 'LP' then 0.24
                              when 'NNPP' then 0.09 when 'ADC' then 0.06 else 0.03 end)
           * (case u.lga_name
                when 'Alpha LGA' then
                  case pa.acronym when 'APC' then 1.55 when 'PDP' then 0.85 when 'LP' then 0.75
                                  when 'NNPP' then 0.90 when 'ADC' then 0.90 else 0.90 end
                when 'Bravo LGA' then
                  case pa.acronym when 'APC' then 0.80 when 'PDP' then 1.60 when 'LP' then 0.80
                                  when 'NNPP' then 1.00 when 'ADC' then 0.90 else 1.00 end
                else
                  case pa.acronym when 'APC' then 0.70 when 'PDP' then 0.75 when 'LP' then 1.85
                                  when 'NNPP' then 1.20 when 'ADC' then 1.20 else 1.10 end
              end)
           * (0.72 + 0.56 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':' || pa.acronym))
      from parties pa;

      select sum(weight) into tot_w from _demo_alloc;

      -- Largest remainder, so the party votes add up to the valid votes exactly and the
      -- party-sum-equals-valid check never has to be the thing that catches the seed out.
      update _demo_alloc set votes = floor(val * weight / tot_w)::int, frac = 0;
      update _demo_alloc set frac = (val * weight / tot_w) - votes;

      select val - coalesce(sum(votes), 0) into left_over from _demo_alloc;
      if left_over > 0 then
        update _demo_alloc a set votes = a.votes + 1
        where a.party_id in (
          select b.party_id from _demo_alloc b order by b.frac desc, b.party_id limit left_over);
      end if;

      -- ---- the result itself ----
      -- total_votes_cast is recomputed as valid + rejected rather than carried separately, which is
      -- both the arithmetic check and how a real sheet defines it.
      insert into results (election_id, polling_unit_id, accredited_voters, valid_votes,
                           rejected_votes, total_votes_cast)
      values (e.id, u.id, acc, val, rej, val + rej)
      returning id into rid;

      -- Zero-vote parties are written too: a real sheet has a column for every party, and a blank
      -- cell in the grid would read as "not entered" rather than "nobody voted for them here".
      insert into party_votes (result_id, party_id, votes)
      select rid, party_id, votes from _demo_alloc;
    end loop;

    -- No agent accounts exist on this project, so attribute the seeded rows to the admin profile
    -- rather than leaving submitted_by null for every screen that joins it.
    update results set submitted_by = (select id from profiles where role = 'admin' limit 1)
    where election_id = e.id;

    -- Most results are verified, a deliberate minority stay merely submitted: the two counts have to
    -- differ at every level or the situation room's "reported / verified" split is untested.
    update results r set status = 'verified'
    from polling_units p
    where p.id = r.polling_unit_id and r.election_id = e.id
      and pg_temp.demo_rnd(e.id || ':' || p.pu_code || ':verified') < 0.60;

    -- Officer-flagged units, one per LGA. Excluded from every total until an officer clears them —
    -- which is the opposite of an over-vote, and the two must never look alike on screen.
    update results r set
      status = 'flagged',
      flag_type = 'issue',
      flag_reason = case p.pu_code
        when '90-01-01-002' then 'Accredited figure does not match the register sheet'
        when '90-02-02-003' then 'Result sheet photograph is illegible'
        else 'Figures do not reconcile with the ward summary' end
    from polling_units p
    where p.id = r.polling_unit_id and r.election_id = e.id
      and p.pu_code in ('90-01-01-002', '90-02-02-003', '90-03-02-002');
  end loop;
end $$;

-- ============ 4. What was built ============
-- Reading election_figures here also smoke-tests the whole Part A view stack on real rows.
select name, election_type, election_date,
       total_pus, reported_pus, verified_pus, flagged_pus, flagged_votes,
       registered_voters, accredited_voters, valid_votes, rejected_votes, total_votes_cast,
       over_voting_pus, over_voting_votes, over_accredited_pus
from election_figures
where election_id in (select id from elections
                      where name in ('Demo General Election', 'Alpha LGA By-Election',
                                     'Bravo Ward 2 Re-run'))
order by election_id;
