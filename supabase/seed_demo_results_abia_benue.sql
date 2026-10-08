-- Demo results for the Abia and Benue demos, mirroring the Bayelsa fixture.
--
-- Companion to supabase/seed_demo_scope_abia_benue.sql. Bayelsa is deliberately NOT touched here: it
-- has its own supabase/seed_demo_results.sql, and it is locked, so nothing in this file reads or
-- writes it. Run:
--   node /tmp/m1-apply/apply.mjs supabase/seed_demo_results_abia_benue.sql
--
-- Requires 06_election_scope.sql, 07_checks_relaxed.sql and 08_situation_room_views.sql.
--
-- Idempotent: it deletes the two elections' results and regenerates them. Every figure is derived
-- from md5() of a fixed string, so re-running produces exactly the same numbers.
--
-- **The geography is real; the votes are not.** The 9,164 polling units, their codes, wards and
-- names all come from INEC. Nothing here is a real return, and the figures are generated from a hash
-- of the polling unit code, not collected from anywhere.
--
-- **ADC leads in both states, at every level** — in the state totals, in all forty LGAs and in every
-- polling unit. That is a deliberate property of the fixture rather than a modelled prediction; the
-- weights in section 6 are chosen to guarantee it and the report at the end of the run checks it.
--
-- ============================================================================
-- Why this is set-based rather than a per-unit loop
-- ============================================================================
--
-- The Bayelsa seed walks its polling units one at a time in PL/pgSQL, which is fine for 2,244 units
-- and not fine for 9,164: it runs past the pooler's two-minute statement timeout, and it has to
-- disable the audit triggers to avoid writing ~170,000 junk entries into the log an admin browses.
-- Disabling a trigger takes an ACCESS EXCLUSIVE lock on `results`, so while a loop that long runs,
-- every public read of the results pages blocks behind it.
--
-- Everything below is therefore a handful of set operations. Same shape of output, seconds instead
-- of minutes, and the exclusive lock is held just long enough to lift.
--
-- ============================================================================
-- The missing register, and the two things it changes
-- ============================================================================
--
-- INEC publishes a per-polling-unit register for Bayelsa but not for Abia or Benue: all 9,164 units
-- in these two states have `registered_voters = null`, and this file never invents one.
--
--   1. Accreditation is drawn directly rather than as a share of the register. The Bayelsa seed's
--      `coalesce(u.registered_voters, 500)` is not used here: it would give all 9,164 units a register
--      of exactly 500 and an accredited figure between 190 and 290 — a visibly uniform field that also
--      *implied a register these states do not have*.
--   2. No over-accreditation case is planted. That condition is `accredited_voters > registered_voters`;
--      with a null register it is undefined, and the house rule is that a null comparison must not
--      flag. `over_accredited_pus` therefore reads 0 for both states — correct, not a gap.
--      Over-*voting* is still planted, because `total_votes_cast - accredited_voters` needs no register.
--
-- Turnout stays uncomputable for both, so the app hides it rather than showing 0%.

-- ============ 0. Guards ============
-- Everything below is keyed on the election's state-level scope row rather than on its name, because
-- the names are editable in the console and have already been changed once.
do $$
declare n int; bad text;
begin
  select count(*) into n from elections where name in ('Abia', 'Benue');
  if n <> 2 then
    raise exception 'Found % elections named Abia/Benue, expected 2. '
                    'Run supabase/seed_demo_scope_abia_benue.sql first.', n;
  end if;

  -- Each must have exactly one scope row, or this file would seed some units twice.
  select string_agg(d.name, ', ') into bad
  from (
    select e.name
    from elections e join election_areas a on a.election_id = e.id
    where e.name in ('Abia', 'Benue')
    group by e.id, e.name having count(*) <> 1
  ) d;
  if bad is not null then
    raise exception 'These elections do not have exactly one scope row: %', bad;
  end if;

  -- And that row must be state-level, pointing at the state the election is named after.
  select string_agg(e.name, ', ') into bad
  from elections e
  where e.name in ('Abia', 'Benue')
    and not exists (
      select 1 from election_areas a join states s on s.id = a.area_id
      where a.election_id = e.id and a.level = 'state' and s.name = upper(e.name)
    );
  if bad is not null then
    raise exception 'These elections are not scoped to their whole state: %', bad;
  end if;

  if (select count(*) from parties) < 15 then
    raise exception 'Only % parties exist. Run supabase/seed_parties.sql first.', (select count(*) from parties);
  end if;

  if exists (
    select 1 from polling_units p
    join wards w on w.id = p.ward_id
    join lgas  l on l.id = w.lga_id
    join states s on s.id = l.state_id
    where s.name in ('ABIA', 'BENUE') and p.registered_voters is not null
  ) then
    raise notice 'A per-unit register now exists for Abia and/or Benue. Those units will be seeded '
                 'from it rather than from the direct draw. Check whether that is intended.';
  end if;
end $$;

-- ============ 1. How this gets to finish ============
-- A maintenance script run deliberately, not application traffic; `set local` reverts either way.
set local statement_timeout = '30min';

-- The audit triggers fire once per row and this run writes ~170,000 rows, which would put ~170,000
-- entries in audit_log for figures no person ever entered — burying the real submissions an admin
-- goes there to read. Seeding is not an action worth auditing. Re-enabled at the end of this file;
-- because ALTER TABLE is transactional, a failure anywhere leaves them enabled.
alter table results      disable trigger audit_results;
alter table party_votes  disable trigger audit_party_votes;

-- ============ 2. Deterministic pseudo-randomness ============
-- Seeded by (election, polling unit, purpose) so the fixture is reproducible. md5 gives 7 hex digits
-- = exactly 28 bits, which casts to a positive int without sign trouble. Pure, so the order the
-- calls happen in cannot affect the result.
create function pg_temp.demo_rnd(p_seed text) returns double precision
language sql immutable as $$
  select (('x' || substr(md5(p_seed), 1, 7))::bit(28)::int % 10000)::double precision / 10000.0
$$;

-- ============ 3. Where the planted situations live ============
-- Real codes from the loaded register, one per LGA, so each case is reachable from a different part
-- of the state. Kept in one place so they are easy to change.
create temp table if not exists _demo_case (
  pu_code text primary key,
  kind    text not null
) on commit drop;

insert into _demo_case (pu_code, kind) values
  -- ---- ABIA (prefix 01): no register, so no over_acc case — see the header ----
  ('01-01-01-001', 'silent'),   -- ABA NORTH        RAILWAY QUARTERS I
  ('01-10-01-001', 'silent'),   -- OHAFIA           OHAFIA CENT. SCHOOL
  ('01-17-01-001', 'silent'),   -- UMU - NNEOCHI    UMUCHA VILLAGE SQUARE
  ('01-02-01-001', 'over_vote'),-- ABA SOUTH        EZIUKWU OKIGWE ROAD PRIMARY SCHOOL I
  ('01-15-01-001', 'over_vote'),-- UMUAHIA NORTH    NKATA I - NKATA PRIMARY SCHOOL
  ('01-03-01-001', 'flagged'),  -- AROCHUKWU        ATAN ABAM I / ATAN PRIMARY SCHOOL
  ('01-09-01-001', 'flagged'),  -- OBINGWA          OSUSU AMAIKWU VILLAGE SQUARE
  ('01-14-01-001', 'flagged'),  -- UKWA WEST        UMUIKU - UKOR VILLAGE HALL
  ('01-04-01-001', 'submitted'),-- BENDE            AMANKALU ALAYI PRIM. SCH I
  ('01-07-01-001', 'submitted'),-- ISIALA NGWA S.   Umuacharata village hall
  ('01-12-01-001', 'submitted'),-- UGWUNAGBO        OBEGU I - OBEGU VILLAGE HALL

  -- ---- BENUE (prefix 07): no register, so no over_acc case either ----
  ('07-01-01-001', 'silent'),   -- ADO              OSUDU PLAY GROUND
  ('07-13-01-001', 'silent'),   -- MAKURDI          TSE IKULA VILLAGE SQUARE
  ('07-23-01-001', 'silent'),   -- VANDEIKYA        NEAR TYAGHER ADIGO COMPOUND OPEN SPACE
  ('07-05-01-001', 'over_vote'),-- GBOKO            GBOKO MARKET, NR AGBA AGBO COMP.
  ('07-19-01-001', 'over_vote'),-- OTUKPO           OJINEBE PRIMARY SCHOOL COMPOUND
  ('07-02-01-001', 'flagged'),  -- AGATU            AILA PRI. SCH. AILA
  ('07-07-01-001', 'flagged'),  -- GWER EAST        AINU, LGED SCHOOL
  ('07-22-01-001', 'flagged'),  -- USHONGO          LGEA SCHOOL GE-MBAYEM
  ('07-04-01-001', 'submitted'),-- BURUKU           LGEA SCHOOL, AGUDU
  ('07-09-01-001', 'submitted'),-- KATSINA-ALA      IKOWE I - IKOWE MARKET SQUARE
  ('07-16-01-001', 'submitted');-- OJU              OGORI ITAFOR - OPEN SPACE

-- Every planted code must exist, or the case is silently lost.
do $$
declare missing text;
begin
  select string_agg(c.pu_code, ', ') into missing
  from _demo_case c
  where not exists (select 1 from polling_units p where p.pu_code = c.pu_code);
  if missing is not null then
    raise exception 'These planted polling unit codes are not in the register: %', missing;
  end if;
end $$;

-- ============ 4. The figures, for both elections at once ============
-- Regenerate from scratch, so re-running this file is a reset rather than a second layer. Deleting
-- also cascades to party_votes, which is why there is no separate delete for it. Bayelsa is not in
-- this list and is never touched.
delete from results
where election_id in (
  select e.id from elections e
  join election_areas a on a.election_id = e.id and a.level = 'state'
  join states s on s.id = a.area_id
  where e.name in ('Abia', 'Benue') and s.name in ('ABIA', 'BENUE')
);

-- One row per polling unit that reports, with its accredited / valid / rejected / cast figures
-- already resolved. `kind` rides along so the later status updates can find the planted cases, and
-- `result_id` is filled in once the result row exists.
create temp table _demo_unit (
  election_id int, pu_id int, pu_code text, lga_name text, state_name text,
  kind text, acc int, castv int, rej int, val int, result_id uuid
) on commit drop;

insert into _demo_unit (election_id, pu_id, pu_code, lga_name, state_name, kind, acc, castv, rej, val)
with scope as (
  select e.id as election_id, p.id as pu_id, p.pu_code, p.registered_voters,
         l.name as lga_name, s.name as state_name,
         (select c.kind from _demo_case c where c.pu_code = p.pu_code) as kind
  from elections e
  join election_areas a on a.election_id = e.id and a.level = 'state'
  join states s on s.id = a.area_id
  join lgas  l on l.state_id = s.id
  join wards w on w.lga_id = l.id
  join polling_units p on p.ward_id = w.id
  where e.name in ('Abia', 'Benue')
),
-- A unit with no result must render as "Awaiting result" beside its register, so a deliberate
-- minority are left out — three by name, plus a scattering. Everything planted always reports, so
-- the branch it exists for cannot be lost to the random gap.
kept as (
  select * from scope
  where kind is distinct from 'silent'
    and (kind is not null
         or pg_temp.demo_rnd(election_id || ':' || pu_code || ':reported') >= 0.07)
),
-- Accreditation first, then how many of the accredited actually voted, then the rejected share of
-- those. Roughly 38-58% of the register accredited where a register exists, ~95% of those voting,
-- 1.5-4.5% rejected — the shape a real sheet has.
--
-- There is NO register here, so accreditation is drawn on its own from a range a real polling unit
-- plausibly falls in. It is NOT derived from a made-up register: nothing here writes
-- `registered_voters`, so turnout stays uncomputable and the app says so.
drawn as (
  select k.*,
    case
      when k.kind = 'over_vote' then round((90 + 360 * pg_temp.demo_rnd(k.election_id || ':' || k.pu_code || ':acc')) * 0.62)
      else 90 + round(360 * pg_temp.demo_rnd(k.election_id || ':' || k.pu_code || ':acc'))
    end::int as acc
  from kept k
),
casted as (
  select d.*,
    -- An over-vote is more papers in the box than people accredited: real, recordable, red, and still
    -- counted. With no register to be a share of, the gap is stated directly instead.
    case
      when d.kind = 'over_vote' then round(d.acc * 1.18)
      else round(d.acc * (0.93 + 0.06 * pg_temp.demo_rnd(d.election_id || ':' || d.pu_code || ':cast')))
    end::int as castv
  from drawn d
)
select c.election_id, c.pu_id, c.pu_code, c.lga_name, c.state_name, c.kind,
       c.acc, c.castv,
       case when c.kind = 'over_vote' then round(c.castv * 0.02)
            else round(c.castv * (0.015 + 0.030 * pg_temp.demo_rnd(c.election_id || ':' || c.pu_code || ':rej')))
       end::int as rej,
       c.castv - case when c.kind = 'over_vote' then round(c.castv * 0.02)
                      else round(c.castv * (0.015 + 0.030 * pg_temp.demo_rnd(c.election_id || ':' || c.pu_code || ':rej')))
                 end::int as val
from casted c;

-- ============ 5. The results themselves ============
-- total_votes_cast is recomputed as valid + rejected rather than carried separately, which is both
-- the arithmetic check and how a real sheet defines it.
with ins as (
  insert into results (election_id, polling_unit_id, accredited_voters, valid_votes,
                       rejected_votes, total_votes_cast)
  select election_id, pu_id, acc, val, rej, castv from _demo_unit
  returning id, polling_unit_id
)
update _demo_unit d set result_id = ins.id
from ins where ins.polling_unit_id = d.pu_id;

-- ============ 6. How the valid votes split between the parties ============
--
-- THIS IS SYNTHETIC DATA AND NOT A CLAIM ABOUT ANY REAL ELECTION. The figures below are generated
-- from a hash of the polling unit code, not collected from anywhere.
--
-- ADC leads, everywhere, on purpose — in both states, in every LGA and in every polling unit. The
-- fixture is meant to read at a glance as "one party is ahead", so the leader is not drawn per area.
-- That is an instruction about this demo data, not a claim about Abia or Benue.
--
-- The race for second is where the variety lives: each LGA draws its own runner-up favourite from the
-- hash of its name, so the comparison charts still have something to compare and the LGAs do not all
-- rank their parties the same way. Like the drawn figures themselves, that ordering is arbitrary by
-- construction, and it says so rather than pretending otherwise.
--
-- The ADC weight is arranged so that its *worst* draw still beats the *best* draw available to its
-- strongest rival — 0.40 × 2.3 × 0.85 = 0.782 against 0.30 × 1.90 × 1.15 = 0.656 — so "ADC leads"
-- holds at the polling-unit level and not merely in the aggregate. Move those numbers and that
-- guarantee goes with them.
create temp table _demo_votes (result_id uuid, party_id int, votes int) on commit drop;

with u as (
  select d.result_id, d.election_id, d.pu_code, d.lga_name, d.val
  from _demo_unit d
),
w as (
  select u.result_id, u.val, pa.id as party_id, pa.acronym,
         -- ADC's base is deliberately out of line with the rest of the field; see the header above.
         -- The `else` is the tail of the register — the parties that are on the ballot and win
         -- almost nowhere. It is a share of the field rather than a weight per party, so that
         -- widening the register from fifteen parties to twenty-two does not quietly hand a quarter
         -- of the vote to sixteen micro-parties.
         (case pa.acronym when 'PDP'  then 0.30 when 'APC'  then 0.26
                          when 'LP'   then 0.22 when 'NNPP' then 0.10
                          when 'APGA' then 0.08 when 'ADC'  then 0.40
                          else 0.36 / greatest((select count(*) from parties) - 6, 1) end)
         -- How far ADC is ahead varies by LGA, so the two states are not uniformly lopsided — but it
         -- never varies far enough to lose the lead. Among everyone else, this LGA's drawn favourite
         -- is what decides who comes second.
       * (case when pa.acronym = 'ADC'
               then 2.3 + 1.4 * pg_temp.demo_rnd(u.election_id || ':' || u.lga_name || ':adc')
               when pa.acronym = (array['PDP','APC','LP','NNPP','APGA'])[
                    1 + floor(5 * pg_temp.demo_rnd(u.election_id || ':' || u.lga_name || ':fav'))::int]
               then 1.15 + 0.75 * pg_temp.demo_rnd(u.election_id || ':' || u.lga_name || ':lean')
               else 1.0 end)
         -- Narrower than the Bayelsa seed's swing, so one unit's draw cannot overturn the ordering
         -- the two factors above establish.
       * (0.85 + 0.30 * pg_temp.demo_rnd(u.election_id || ':' || u.pu_code || ':' || pa.acronym))
       as wt
  from u cross join parties pa
),
tot as (select result_id, sum(wt) as s from w group by result_id),
-- Largest remainder, so the party votes add up to the valid votes exactly and the
-- party-sum-equals-valid check never has to be the thing that catches the seed out. Ties go to ADC —
-- the same rule as the Bayelsa seed, and for the same reason: with twenty-two parties there are units
-- with too few votes for a strict ordering, and the fixture's stated leader should take those rather
-- than lose them to an arbitrary party_id.
ranked as (
  select w.result_id, w.party_id,
         floor(w.val * w.wt / t.s)::int as votes,
         w.val - sum(floor(w.val * w.wt / t.s)) over (partition by w.result_id) as left_over,
         row_number() over (partition by w.result_id
                            order by (w.val * w.wt / t.s) - floor(w.val * w.wt / t.s) desc,
                                     (w.acronym = 'ADC') desc,
                                     w.party_id) as rn
  from w join tot t using (result_id)
)
-- Zero-vote parties are written too: a real sheet has a column for every party, and a blank cell in
-- the grid would read as "not entered" rather than "nobody voted for them here".
insert into _demo_votes (result_id, party_id, votes)
select result_id, party_id, votes + case when rn <= left_over then 1 else 0 end
from ranked;

insert into party_votes (result_id, party_id, votes)
select result_id, party_id, votes from _demo_votes;

-- ============ 7. Status, and who it is attributed to ============
-- No agent accounts exist on this project, so attribute the seeded rows to the admin profile rather
-- than leaving submitted_by null for every screen that joins it.
update results r set submitted_by = (select id from profiles where role = 'admin' limit 1)
from _demo_unit d where d.result_id = r.id;

-- Most results are verified, a deliberate minority stay merely submitted: the two counts have to
-- differ at every level or the situation room's "reported / verified" split is untested.
update results r set status = 'verified'
from _demo_unit d
where d.result_id = r.id
  and pg_temp.demo_rnd(d.election_id || ':' || d.pu_code || ':verified') < 0.62;

-- The named cases that must not be swallowed by the random draw above.
update results r set status = 'submitted'
from _demo_unit d
where d.result_id = r.id and d.kind = 'submitted';

-- Officer-flagged units are excluded from every total until an officer clears them.
update results r set
  status = 'flagged',
  flag_type = 'issue',
  flag_reason = case d.pu_code
    when '01-03-01-001' then 'Result sheet photograph is illegible'
    when '07-02-01-001' then 'Accredited figure does not match the register sheet'
    else 'Figures do not reconcile with the ward summary' end
from _demo_unit d
where d.result_id = r.id and d.kind = 'flagged';

-- ============ 8. Put the audit triggers back ============
-- Left until now so that a failure anywhere above rolls the whole run back rather than leaving the
-- database with auditing quietly switched off.
alter table results      enable trigger audit_results;
alter table party_votes  enable trigger audit_party_votes;

-- ============ 9. What was built ============
-- `registered_voters` NULL and `over_accredited_pus` 0 are the missing register being handled
-- honestly, not a seeding failure — the register does not exist for these two states.
select name, total_pus, reported_pus, verified_pus, flagged_pus, flagged_votes,
       registered_voters, accredited_voters, valid_votes, rejected_votes, total_votes_cast,
       over_voting_pus, over_voting_votes, over_accredited_pus
from election_figures
where election_id in (select id from elections where name in ('Abia', 'Benue'))
order by election_id;

-- The leaderboard for each state. ADC first is the property this fixture is built to have, so the
-- run states it outright instead of leaving it to the charts.
with counted as (
  select e.name as election, pa.acronym, sum(pv.votes) as votes
  from elections e
  join results r on r.election_id = e.id and r.status in ('submitted','verified')
  join party_votes pv on pv.result_id = r.id
  join parties pa on pa.id = pv.party_id
  where e.name in ('Abia', 'Benue')
  group by e.name, pa.acronym
),
ranked as (
  select election, acronym, votes,
         row_number() over (partition by election order by votes desc, acronym) as rn
  from counted
)
select election, rn, acronym, votes from ranked where rn <= 4 order by election, rn;

-- The same claim one level down. A broken draw could still leave ADC on top of both state totals
-- above while it lost LGAs, so the LGA-level leader is checked separately.
with lga_counts as (
  select e.name as election, l.name as lga, pa.acronym, sum(pv.votes) as votes
  from elections e
  join election_areas a on a.election_id = e.id and a.level = 'state'
  join states s on s.id = a.area_id
  join lgas   l on l.state_id = s.id
  join wards  w on w.lga_id = l.id
  join polling_units p on p.ward_id = w.id
  join results r on r.polling_unit_id = p.id and r.election_id = e.id
                and r.status in ('submitted','verified')
  join party_votes pv on pv.result_id = r.id
  join parties pa on pa.id = pv.party_id
  where e.name in ('Abia', 'Benue')
  group by e.name, l.name, pa.acronym
),
leaders as (
  select election, lga, acronym,
         row_number() over (partition by election, lga order by votes desc, acronym) as rn
  from lga_counts
)
select election, count(*) as lgas, count(*) filter (where acronym = 'ADC') as led_by_adc
from leaders where rn = 1 group by election order by election;

-- And at the finest grain, as one number per state — polling units where ADC is not ahead. Section
-- 6's weights are chosen to make `adc_behind` and `tied` zero; the Bayelsa fixture has units with a
-- register of nil where no votes were cast at all and a lead is undefined, but these two states have
-- no register to draw such a unit from.
with rv as (
  select e.name as election, r.id as result_id, r.valid_votes, pa.acronym, pv.votes
  from elections e
  join results r on r.election_id = e.id and r.status in ('submitted','verified')
  join party_votes pv on pv.result_id = r.id
  join parties pa on pa.id = pv.party_id
  where e.name in ('Abia', 'Benue')
),
per_unit as (
  select election, result_id, valid_votes,
         max(votes) filter (where acronym = 'ADC')      as adc,
         max(votes) filter (where acronym <> 'ADC')     as best_rival
  from rv group by election, result_id, valid_votes
)
select election, count(*) as polling_units,
       count(*) filter (where adc >  best_rival) as adc_leading,
       count(*) filter (where adc =  best_rival) as tied,
       count(*) filter (where adc <  best_rival) as adc_behind,
       count(*) filter (where valid_votes = 0)   as no_votes_cast
from per_unit group by election order by election;

-- The planted cases, so the run says out loud where each one landed and that there is no register for
-- the over-accredited check to compare against.
select e.name as election, c.kind, p.pu_code, l.name as lga, r.status,
       r.accredited_voters, p.registered_voters, r.total_votes_cast,
       r.accredited_voters - p.registered_voters as accredited_over_register,
       r.total_votes_cast - r.accredited_voters as over_voting,
       r.flag_reason
from _demo_case c
join polling_units p on p.pu_code = c.pu_code
join wards w on w.id = p.ward_id
join lgas  l on l.id = w.lga_id
join states s on s.id = l.state_id
join election_areas a on a.level = 'state' and a.area_id = s.id
join elections e on e.id = a.election_id and e.name in ('Abia', 'Benue')
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
order by e.name, c.kind, p.pu_code;
