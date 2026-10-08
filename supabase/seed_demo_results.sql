-- Demo results for the single Bayelsa demo election.
--
-- Run supabase/seed_demo_scope.sql first — that creates the election this fills in:
--   node /tmp/m1-apply/apply.mjs supabase/seed_demo_scope.sql supabase/seed_demo_results.sql
--
-- Requires 06_election_scope.sql, 07_checks_relaxed.sql and 08_situation_room_views.sql.
--
-- Idempotent: it deletes this election's results and regenerates them. Every figure is derived from
-- md5() of a fixed string, so re-running produces exactly the same numbers and a screenshot stays
-- comparable to the next one.
--
-- **The geography is real; the votes are not.** The polling units, their codes and their wards all
-- come from INEC via data/fetch-register.mjs. Nothing in this file is a real return, the election is
-- named "Demo ...", and its date is in the future so it cannot be read as the 2023 governorship.
--
-- **ADC leads at every level** — the state total, all eight LGAs, all 105 wards, and every polling
-- unit that cast a vote. That is a deliberate property of the fixture rather than a modelled
-- prediction; the weights and the tie-break in section 3 are chosen to produce it, and section 4
-- reports whether they did.
--
-- The situations it plants are deliberate, so that each branch of the situation room can be looked
-- at rather than argued about:
--
--   * units that did not report at all      -> "Awaiting result" with their register, never zeros
--   * units left merely `submitted`         -> reported and verified counts differ at every level
--   * officer-flagged units, one per LGA    -> excluded from the totals, and said so
--   * over-voted units                      -> recorded, kept IN the totals, flagged red
--   * an over-accredited unit               -> recorded, kept IN the totals, flagged red
--   * twenty-two parties                    -> enough columns for the grid to need frozen columns
--
-- To remove it without removing the geography: supabase/seed_demo_teardown.sql, or delete the
-- election this fixture is scoped to (the whole of Bayelsa) — note that the election's *name* is
-- editable in the console and no longer says "Demo", so the scope row is the reliable handle.

-- ============ 0. Guards ============
-- The election this file fills in, resolved from its state-level scope row rather than from its name.
-- The name is editable in the console and has already been changed once, which quietly turned the
-- name-based lookups this file used to do into no-ops.
create temp table _demo_election (id int) on commit drop;
insert into _demo_election (id)
select e.id
from elections e
join election_areas a on a.election_id = e.id and a.level = 'state'
join states s on s.id = a.area_id and s.name = 'BAYELSA';

do $$
declare n int; n_pus int;
begin
  select count(*) into n from _demo_election;
  if n = 0 then
    raise exception 'No election is scoped to the whole of Bayelsa. '
                    'Run supabase/seed_demo_scope.sql first: it creates the demo election.';
  end if;
  if n > 1 then
    raise exception '% elections are scoped to Bayelsa; this fixture fills in exactly one.', n;
  end if;
  select count(*) into n_pus from polling_units;
  if n_pus < 2000 then
    raise exception 'Only % polling units exist. Load the Bayelsa register first: '
                    'node data/fetch-register.mjs BAYELSA, then import_polling_units.', n_pus;
  end if;
  if (select count(*) from parties) < 15 then
    raise exception 'Only % parties exist. Run supabase/seed_parties.sql first.', (select count(*) from parties);
  end if;
end $$;

-- ============ 1. Deterministic pseudo-randomness ============
-- Seeded by (election, polling unit, purpose) so the fixture is reproducible. md5 gives 7 hex digits
-- = exactly 28 bits, which casts to a positive int without sign trouble.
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

-- ============ 2. Where the planted situations live ============
-- Real Bayelsa codes, chosen so that each of the eight LGAs can be reached and the case found
-- without hunting. Kept in one place so they are easy to change.
create temp table if not exists _demo_case (
  pu_code text primary key,
  kind    text not null
) on commit drop;

insert into _demo_case (pu_code, kind) values
  -- never report: the "Awaiting result" branch, one per corner of the state
  ('06-01-01-001', 'silent'),   -- BRASS      TOWN COMMUNITY SCHOOL BUILDING
  ('06-05-01-001', 'silent'),   -- OGBIA      G.S.S. OGBIA TOWN
  ('06-08-10-010', 'silent'),   -- YENAGOA    EKWERE OPEN SPACE
  -- over-voted: more papers in the box than people accredited. Real, recordable, red, still counted.
  ('06-02-01-010', 'over_vote'),-- EKEREMOR   LARAMA ZION TOWN SQUARE
  ('06-07-05-003', 'over_vote'),-- S. IJAW    OROUSUODEI POLO OPEN SPACE
  -- over-accredited: more people accredited than the register holds. Flagged, not blocked.
  ('06-08-01-005', 'over_acc'), -- YENAGOA    GOVERNMENT HOUSE AGRIC
  -- officer-flagged: excluded from every total until an officer clears them. The opposite of an
  -- over-vote, and the two must never look alike on screen.
  ('06-03-01-002', 'flagged'),  -- KOLOKUMA   YAINMOAMA MARKET SQUARE I
  ('06-05-13-041', 'flagged'),  -- OGBIA      STATE SCHOOL, OTUOKE
  ('06-04-02-004', 'flagged'),  -- NEMBE      OBIENE COMPOUND/HEALTH CENTRE
  -- left merely submitted, so the reported/verified split is never uniform
  ('06-02-11-007', 'submitted'),-- EKEREMOR   OSUMAIBIC/WAREBAKEFE
  ('06-06-03-002', 'submitted'),-- SAGBAMA    OGBEREDAFE - TOWN HALL
  ('06-07-01-001', 'submitted');-- S. IJAW    WENIKE COMMUNITY HALL

-- ============ 3. The results ============
do $$
declare
  e         record;
  u         record;
  kind      text;
  reg       int;
  acc       int;
  castv     int;
  rej       int;
  val       int;
  rid       uuid;
  tot_w     double precision;
  left_over int;
  adc_id    int;
  adc_votes int;
  best_rival int;
  n_reported int := 0;
begin
  for e in select id from _demo_election loop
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
      select c.kind into kind from _demo_case c where c.pu_code = u.pu_code;

      -- A unit with no result must render as "Awaiting result" beside its register, so a deliberate
      -- minority are left out — three by name, plus a scattering. Everything planted always reports,
      -- so the branch it exists for cannot be lost to the random gap.
      if kind = 'silent' then continue; end if;
      if kind is null and pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':reported') < 0.07 then
        continue;
      end if;

      -- Accreditation first, then how many of the accredited actually voted, then the rejected share
      -- of those. Roughly 38-58% accredited, ~95% of them voting, 1.5-4.5% rejected — the shape a
      -- real sheet has.
      --
      -- The register is coalesced only because it may not have been loaded yet (the Bayelsa
      -- registered-voter figures come from a separate INEC source). It is NOT a stand-in for real
      -- data: when the register is absent, turnout is not computable and the app hides it rather
      -- than showing the 0% this would otherwise imply. The fallback exists so the demo still
      -- renders its charts before that load, and is deliberately obvious.
      reg   := coalesce(u.registered_voters, 500);
      acc   := round(reg * (0.38 + 0.20 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':acc')));
      castv := round(acc * (0.93 + 0.06 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':cast')));
      rej   := round(castv * (0.015 + 0.030 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':rej')));

      if kind = 'over_vote' then
        -- ~74% turnout against ~62% accredited: the gap between the two bars is the over-vote.
        acc := round(reg * 0.62);
        castv := round(reg * 0.74);
        rej := round(castv * 0.02);
      elsif kind = 'over_acc' then
        acc := reg + 37;
        castv := round(reg * 0.55);
        rej := round(castv * 0.03);
      end if;

      val := castv - rej;

      -- ---- how the valid votes split between the parties ----
      --
      -- THIS IS SYNTHETIC DATA AND NOT A CLAIM ABOUT ANY REAL ELECTION. The election is named
      -- "Demo Governorship — Bayelsa" and dated 2027-02-06 precisely so it cannot be read as a real
      -- return: Bayelsa's last governorship was 2023 and the next is 2027, and the figures below are
      -- generated from a hash of the polling unit code, not collected from anywhere.
      --
      -- ADC is put first on purpose, so the situation room can be exercised with a leading party
      -- other than the one the earlier fixture had. The order beneath it still carries regional
      -- character — APC strong in NEMBE, LP in YENAGOA, PDP in KOLOKUMA/OPOKUMA — because a
      -- comparison chart where every area has the same ranking has nothing to compare.
      delete from _demo_alloc;
      insert into _demo_alloc (party_id, weight)
      select pa.id,
             (case pa.acronym when 'ADC'  then 0.45 when 'PDP'  then 0.22 when 'APC'  then 0.13
                              when 'LP'   then 0.07 when 'NNPP' then 0.04 when 'APGA' then 0.03
                              when 'SDP'  then 0.02 when 'ADP'  then 0.02 when 'YPP'  then 0.02
                              -- The tail of the register: on the ballot, winning almost nowhere. A
                              -- share of the field rather than a weight per party, so that widening
                              -- the register from fifteen parties to twenty-two does not hand the
                              -- micro-parties a tenth of the vote between them.
                              else 0.08 / greatest((select count(*) from parties) - 9, 1) end)
           * (case u.lga_name
                -- Each LGA pulls the ranking its own way, so no two areas share an ordering. The
                -- multiplier is small enough that it moves the places beneath ADC, not ADC itself.
                when 'KOLOKUMA/OPOKUMA' then case pa.acronym when 'ADC' then 1.5 when 'PDP' then 1.6
                                             when 'APC' then 0.6 when 'LP' then 0.7 else 0.8 end
                when 'EKEREMOR'         then case pa.acronym when 'ADC' then 1.4 when 'PDP' then 1.5
                                             when 'APC' then 0.7 when 'LP' then 0.8 else 0.8 end
                when 'SAGBAMA'          then case pa.acronym when 'ADC' then 1.4 when 'PDP' then 1.5
                                             when 'APC' then 0.6 when 'LP' then 0.8 else 0.8 end
                when 'SOUTHERN IJAW'    then case pa.acronym when 'ADC' then 1.3 when 'PDP' then 1.4
                                             when 'APC' then 0.8 when 'LP' then 0.9 else 0.9 end
                when 'BRASS'            then case pa.acronym when 'ADC' then 1.2 when 'PDP' then 1.2
                                             when 'APC' then 0.9 when 'LP' then 1.0 else 1.0 end
                when 'OGBIA'            then case pa.acronym when 'ADC' then 1.1 when 'PDP' then 1.1
                                             when 'APC' then 1.0 when 'LP' then 1.1 else 1.0 end
                -- the two the APC and LP actually contest
                when 'NEMBE'            then case pa.acronym when 'ADC' then 1.1 when 'APC' then 1.7
                                             when 'PDP' then 0.9 when 'LP' then 1.0 else 1.0 end
                when 'YENAGOA'          then case pa.acronym when 'ADC' then 1.0 when 'APC' then 1.4
                                             when 'LP' then 1.6 when 'PDP' then 0.9 else 1.1 end
                else 1.0
              end)
           * (0.72 + 0.56 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':' || pa.acronym))
      from parties pa;

      select sum(weight) into tot_w from _demo_alloc;
      select id into adc_id from parties where acronym = 'ADC';

      -- Largest remainder, so the party votes add up to the valid votes exactly and the
      -- party-sum-equals-valid check never has to be the thing that catches the seed out.
      --
      -- Ties go to ADC. A handful of Bayelsa's polling units have a register of nil or one, which
      -- leaves them two votes or none at all to split between twenty-two parties — fewer votes than
      -- parties, so the arithmetic can genuinely tie. Resolving those in ADC's favour is what keeps
      -- the fixture's stated property ("ADC leads") true down to the polling unit instead of only in
      -- the aggregate. It cannot manufacture a lead where no votes were cast at all, and the report
      -- at the end of this file names those units rather than hiding them.
      update _demo_alloc set votes = floor(val * weight / tot_w)::int, frac = 0;
      update _demo_alloc set frac = (val * weight / tot_w) - votes;

      select val - coalesce(sum(votes), 0) into left_over from _demo_alloc;
      if left_over > 0 then
        update _demo_alloc a set votes = a.votes + 1
        where a.party_id in (
          select b.party_id
          from _demo_alloc b
          join parties pa on pa.id = b.party_id
          order by b.frac desc, (pa.acronym = 'ADC') desc, b.party_id
          limit left_over);
      end if;

      -- A unit can hold fewer valid votes than there are parties on the ballot, and then proportion
      -- alone cannot produce a leader at all: two votes shared between twenty-two parties is 1-1, not
      -- 2-0. The fixture exists to show a leading party, so in whichever units the split above failed
      -- to give ADC one, ADC takes a bare majority and the remaining votes are shared out among the
      -- others by the same remainders. Nothing is invented — the unit's valid votes are unchanged,
      -- only the split within it, so the party-sum-equals-valid check still holds. A unit with no
      -- valid votes at all is left alone: there is nothing there to lead, and section 4 names it.
      select votes into adc_votes from _demo_alloc where party_id = adc_id;
      select coalesce(max(votes), 0) into best_rival from _demo_alloc where party_id <> adc_id;
      if val > 0 and adc_votes <= best_rival then
        update _demo_alloc set votes = 0 where party_id <> adc_id;
        update _demo_alloc set votes = (val / 2) + 1 where party_id = adc_id;
        left_over := val - ((val / 2) + 1);
        if left_over > 0 then
          update _demo_alloc a set votes = a.votes + 1
          where a.party_id in (
            select b.party_id from _demo_alloc b
            where b.party_id <> adc_id
            order by b.frac desc, b.party_id limit left_over);
        end if;
      end if;

      -- ---- the result itself ----
      -- total_votes_cast is recomputed as valid + rejected rather than carried separately, which is
      -- both the arithmetic check and how a real sheet defines it.
      insert into results (election_id, polling_unit_id, accredited_voters, valid_votes,
                           rejected_votes, total_votes_cast)
      values (e.id, u.id, acc, val, rej, val + rej)
      returning id into rid;
      n_reported := n_reported + 1;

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
      and pg_temp.demo_rnd(e.id || ':' || p.pu_code || ':verified') < 0.62;

    -- The named cases that must not be swallowed by the random draw above.
    update results r set status = 'submitted'
    from polling_units p, _demo_case c
    where p.id = r.polling_unit_id and r.election_id = e.id
      and c.pu_code = p.pu_code and c.kind = 'submitted';

    -- Officer-flagged units are excluded from every total until an officer clears them.
    update results r set
      status = 'flagged',
      flag_type = 'issue',
      flag_reason = case p.pu_code
        when '06-03-01-002' then 'Accredited figure does not match the register sheet'
        when '06-05-13-041' then 'Result sheet photograph is illegible'
        else 'Figures do not reconcile with the ward summary' end
    from polling_units p, _demo_case c
    where p.id = r.polling_unit_id and r.election_id = e.id
      and c.pu_code = p.pu_code and c.kind = 'flagged';

    raise notice 'Seeded % results for election %', n_reported, e.id;
  end loop;
end $$;

-- ============ 4. What was built ============
-- Reading election_figures here also smoke-tests the whole Part A view stack on real rows.
select name, election_type, election_date,
       total_pus, reported_pus, verified_pus, flagged_pus, flagged_votes,
       registered_voters, accredited_voters, valid_votes, rejected_votes, total_votes_cast,
       over_voting_pus, over_voting_votes, over_accredited_pus
from election_figures
where election_id = (select id from _demo_election);

-- ADC leads, and this is where a run that broke that says so. The per-unit numbers are the ones that
-- matter: a state total can still put ADC on top while individual units went the other way. Ties are
-- resolved to ADC in section 3, so what remains here is the units with no votes to lead — named
-- rather than counted, because "ADC did not lead" and "nobody voted" are different facts.
with rv as (
  select r.id as result_id, r.polling_unit_id, r.valid_votes, pa.acronym, pv.votes
  from results r
  join party_votes pv on pv.result_id = r.id
  join parties pa on pa.id = pv.party_id
  where r.election_id = (select id from _demo_election)
    and r.status in ('submitted', 'verified')
),
per_unit as (
  select result_id, polling_unit_id, valid_votes,
         max(votes) filter (where acronym =  'ADC') as adc,
         max(votes) filter (where acronym <> 'ADC') as best_rival
  from rv group by result_id, polling_unit_id, valid_votes
)
select count(*)                                        as polling_units,
       count(*) filter (where adc >  best_rival)       as adc_leading,
       count(*) filter (where adc =  best_rival)       as tied,
       count(*) filter (where adc <  best_rival)       as adc_behind,
       count(*) filter (where valid_votes = 0)         as no_votes_cast
from per_unit;

-- The units behind the "no votes cast" figure above, so they can be checked against the register
-- rather than taken on trust.
with rv as (
  select r.id as result_id, r.polling_unit_id, r.valid_votes, pa.acronym, pv.votes
  from results r
  join party_votes pv on pv.result_id = r.id
  join parties pa on pa.id = pv.party_id
  where r.election_id = (select id from _demo_election)
    and r.status in ('submitted', 'verified')
),
per_unit as (
  select result_id, polling_unit_id, valid_votes,
         max(votes) filter (where acronym =  'ADC') as adc,
         max(votes) filter (where acronym <> 'ADC') as best_rival
  from rv group by result_id, polling_unit_id, valid_votes
)
select p.pu_code, p.registered_voters, u.valid_votes, u.adc, u.best_rival
from per_unit u join polling_units p on p.id = u.polling_unit_id
where u.adc <= u.best_rival
order by u.valid_votes, p.pu_code;

-- The planted cases, so the run says out loud where each one landed.
select c.kind, p.pu_code, p.name, w.name as ward, l.name as lga, r.status,
       r.accredited_voters, p.registered_voters, r.total_votes_cast,
       r.accredited_voters - p.registered_voters as accredited_over_register,
       r.total_votes_cast - r.accredited_voters as over_voting,
       r.flag_reason
from _demo_case c
join polling_units p on p.pu_code = c.pu_code
join wards w on w.id = p.ward_id
join lgas  l on l.id = w.lga_id
left join results r on r.polling_unit_id = p.id
  and r.election_id = (select id from _demo_election)
order by c.kind, p.pu_code;
