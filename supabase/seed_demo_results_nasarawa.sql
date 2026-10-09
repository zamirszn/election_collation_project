-- Demo results for the Nasarawa demo, mirroring the Bayelsa and Abia/Benue fixtures.
--
-- Companion to supabase/seed_demo_scope_nasarawa.sql. Bayelsa, Abia and Benue are deliberately NOT
-- touched here: each has its own results seed and this file reads and writes none of them.
--
-- Run it the way the other demo seeds are run — through the same single-transaction runner. It matters
-- here and in the siblings: the working tables are `on commit drop`, so a runner that autocommits each
-- statement would drop them before the next one used them.
--
-- Requires 06_election_scope.sql, 07_checks_relaxed.sql and 08_situation_room_views.sql.
--
-- Idempotent: it deletes this election's results and regenerates them. Every figure is derived from
-- md5() of a fixed string, so re-running produces exactly the same numbers.
--
-- **The geography is real; the votes are not.** Nasarawa's polling units, their codes, wards and names
-- all come from INEC. Nothing here is a real return, and the figures are generated from a hash of the
-- polling unit code, not collected from anywhere.
--
-- **ADC leads, at every level** — in the state total, in every LGA and in every polling unit. That is a
-- deliberate property of the fixture rather than a modelled prediction; the weights in section 6 are
-- chosen to guarantee it and the report at the end of the run checks it.
--
-- ============================================================================
-- Two deliberate departures from seed_demo_results_abia_benue.sql
-- ============================================================================
--
-- 1. **Nothing is keyed on the election's name.** The Abia/Benue file opens by counting
--    `elections where name in ('Abia', 'Benue')` and joins on that name in eight more places, while its
--    own scope file creates those elections as `'Demo Governorship — Abia'` and `'Demo Governorship —
--    Benue'`. The two only agree if somebody has since renamed the elections in the console — which the
--    file's own header acknowledges has happened once already. Everything here is keyed on the
--    *state-level scope row pointing at Nasarawa* instead, so it runs against whatever the election is
--    currently called and keeps working when it is renamed again.
--
-- 2. **The planted cases are derived, not named.** The Abia/Benue file lists eleven real polling unit
--    codes by hand. Nasarawa's register is not in this repository, so its codes are not knowable when
--    this file is written; a hand-written guess would either fail the existence guard or, worse, look
--    authoritative and be wrong. Section 3 instead picks one unit per LGA from whatever register is
--    loaded and rotates the cases between them. Same intent — each case reachable from a different part
--    of the state — without inventing codes.
--
-- ============================================================================
-- The register question, and what it changes
-- ============================================================================
--
-- Whether INEC publishes a per-polling-unit register for Nasarawa is not known when this is written,
-- and the Abia/Benue and Bayelsa seeds sit on either side of exactly this line. So both cases are
-- handled rather than one being assumed:
--
--   * **A register exists.** Accreditation is drawn as 38-58% of it, and an over-accreditation case is
--     planted (more people accredited than are on the register). Turnout is computable and the app
--     shows it.
--   * **No register.** Accreditation is drawn directly from a range a real polling unit plausibly falls
--     in — NOT from a made-up register, since nothing here writes `registered_voters`. No
--     over-accreditation case is planted, because `accredited > registered` is undefined when the
--     register is null and the house rule is that a null comparison must not flag. Turnout stays
--     uncomputable and the app hides it rather than showing 0%.
--
-- Over-*voting* is planted either way: `total_votes_cast - accredited_voters` needs no register.

-- ============ 0. Guards ============
-- Keyed on the scope row and the state, never on the election's name — see departure 1 in the header.
do $$
declare n int; bad text;
begin
  select count(*) into n
  from elections e
  join election_areas a on a.election_id = e.id and a.level = 'state'
  join states s on s.id = a.area_id
  where s.name = 'NASARAWA';

  if n = 0 then
    raise exception 'No election is scoped to the whole of Nasarawa. '
                    'Run supabase/seed_demo_scope_nasarawa.sql first.';
  end if;
  if n > 1 then
    raise exception '% elections are scoped to the whole of Nasarawa, and this file seeds one. '
                    'Narrow or remove the others.', n;
  end if;

  -- And it must carry exactly one scope row, or the joins below would multiply its polling units.
  select string_agg(x.name, ', ') into bad
  from (
    select e.name
    from elections e
    join election_areas a on a.election_id = e.id
    join states s on s.id = a.area_id and s.name = 'NASARAWA'
    group by e.id, e.name having count(*) <> 1
  ) x;
  if bad is not null then
    raise exception 'This election does not have exactly one scope row: %', bad;
  end if;

  if (select count(*) from parties) < 15 then
    raise exception 'Only % parties exist. Run supabase/seed_parties.sql first.',
      (select count(*) from parties);
  end if;

  -- Which register case this state is in decides how accreditation is drawn and whether an
  -- over-accreditation case can be planted at all, so the run says which one it found.
  if exists (
    select 1 from polling_units p
    join wards w on w.id = p.ward_id
    join lgas  l on l.id = w.lga_id
    join states s on s.id = l.state_id
    where s.name = 'NASARAWA' and p.registered_voters is not null
  ) then
    raise notice 'A per-unit register exists for Nasarawa: accreditation will be drawn as a share of '
                 'it, turnout will be computable, and an over-accreditation case will be planted.';
  else
    raise notice 'No per-unit register for Nasarawa: accreditation will be drawn directly, turnout '
                 'will stay uncomputable, and no over-accreditation case will be planted. This is the '
                 'same position as Abia and Benue.';
  end if;
end $$;

-- ============ 1. How this gets to finish ============
-- A maintenance script run deliberately, not application traffic; `set local` reverts either way.
set local statement_timeout = '30min';

-- The audit triggers fire once per row and this run writes tens of thousands of rows, which would put
-- tens of thousands of entries in audit_log for figures no person ever entered — burying the real
-- submissions an admin goes there to read. Seeding is not an action worth auditing. Re-enabled at the
-- end of this file; because ALTER TABLE is transactional, a failure anywhere leaves them enabled.
alter table results      disable trigger audit_results;
alter table party_votes  disable trigger audit_party_votes;

-- The one election this file works on, resolved once here so no query below has to ask again. `name` is
-- carried only so the reports at the end can label their rows; nothing is joined on it.
create temp table if not exists _demo_election (id int primary key, name text) on commit drop;

insert into _demo_election (id, name)
select e.id, e.name
from elections e
join election_areas a on a.election_id = e.id and a.level = 'state'
join states s on s.id = a.area_id
where s.name = 'NASARAWA';

-- ============ 2. Deterministic pseudo-randomness ============
-- Seeded by (election, polling unit, purpose) so the fixture is reproducible. md5 gives 7 hex digits =
-- exactly 28 bits, which casts to a positive int without sign trouble. Pure, so the order the calls
-- happen in cannot affect the result.
create function pg_temp.demo_rnd(p_seed text) returns double precision
language sql immutable as $$
  select (('x' || substr(md5(p_seed), 1, 7))::bit(28)::int % 10000)::double precision / 10000.0
$$;

-- ============ 3. Where the planted situations live ============
-- One polling unit per LGA, so each case is reachable from a different part of the state — the same
-- intent as the Abia/Benue fixture, which names its eleven by hand. See departure 2 in the header for
-- why these are derived instead.
--
-- The choice is the *first unit by code in each LGA*: deterministic, so re-running picks the same
-- units, and read straight off the register so it is correct for whatever codes Nasarawa actually has.
-- The kind rotates LGA by LGA through the four cases, which means every case appears as long as the
-- state has four LGAs with units loaded — asserted below rather than assumed.
create temp table if not exists _demo_case (
  pu_code text primary key,
  kind    text not null
) on commit drop;

insert into _demo_case (pu_code, kind)
with ranked as (
  select p.pu_code, l.id as lga_id, l.name as lga_name,
         row_number() over (partition by l.id order by p.pu_code) as rn
  from states s
  join lgas  l on l.state_id = s.id
  join wards w on w.lga_id = l.id
  join polling_units p on p.ward_id = w.id
  where s.name = 'NASARAWA'
),
firsts as (
  select pu_code, lga_name, row_number() over (order by lga_name) as lga_rn
  from ranked where rn = 1
)
select pu_code,
       -- ::int because row_number() is bigint and an array subscript is not.
       (array['silent', 'over_vote', 'flagged', 'submitted'])[1 + ((lga_rn - 1) % 4)::int] as kind
from firsts;

-- The fifth case, planted only where a register exists: `accredited > registered` is undefined with a
-- null register, and the house rule is that a null comparison must not flag. Selected away from the
-- units above so no unit carries two cases. Where there is no register the candidate set is empty and
-- this inserts nothing — which is the correct outcome, not a quiet failure, and the notice in section 0
-- has already said so.
insert into _demo_case (pu_code, kind)
select p.pu_code, 'over_acc'
from states s
join lgas  l on l.state_id = s.id
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id
where s.name = 'NASARAWA'
  and p.registered_voters is not null
  and not exists (select 1 from _demo_case c where c.pu_code = p.pu_code)
order by p.pu_code
limit 1;

-- Every planted code must exist, or the case is silently lost.
do $$
declare missing text; kinds int;
begin
  select string_agg(c.pu_code, ', ') into missing
  from _demo_case c
  where not exists (select 1 from polling_units p where p.pu_code = c.pu_code);
  if missing is not null then
    raise exception 'These planted polling unit codes are not in the register: %', missing;
  end if;

  -- Derived codes cannot be wrong, but a *partial* import can still starve them: with fewer than four
  -- LGAs loaded the rotation never reaches all four cases, and the election would then be seeded from
  -- part of a state while looking complete. Stop rather than produce that.
  select count(*) into kinds from _demo_case;
  if kinds < 4 then
    raise exception 'Only % planted cases could be chosen. Nasarawa needs at least four LGAs with '
                    'polling units loaded — check that the whole state was imported.', kinds;
  end if;
end $$;

-- ============ 4. The figures ============
-- Regenerate from scratch, so re-running this file is a reset rather than a second layer. Deleting also
-- cascades to party_votes, which is why there is no separate delete for it. No other election is in
-- this list and none is touched.
delete from results where election_id in (select id from _demo_election);

-- One row per polling unit that reports, with its accredited / valid / rejected / cast figures already
-- resolved. `kind` rides along so the later status updates can find the planted cases, and `result_id`
-- is filled in once the result row exists.
create temp table _demo_unit (
  election_id int, pu_id int, pu_code text, lga_name text, state_name text,
  kind text, acc int, castv int, rej int, val int, result_id uuid
) on commit drop;

insert into _demo_unit (election_id, pu_id, pu_code, lga_name, state_name, kind, acc, castv, rej, val)
with scope as (
  select e.id as election_id, p.id as pu_id, p.pu_code, p.registered_voters,
         l.name as lga_name, s.name as state_name,
         (select c.kind from _demo_case c where c.pu_code = p.pu_code) as kind,
         -- One seed string per unit, built once. Every draw below appends its own purpose to it, and
         -- the concatenation is the same string wherever it appears, so a draw can be moved between
         -- sections without changing the numbers it produces.
         e.id || ':' || p.pu_code as seed
  from _demo_election e
  join election_areas a on a.election_id = e.id and a.level = 'state'
  join states s on s.id = a.area_id
  join lgas  l on l.state_id = s.id
  join wards w on w.lga_id = l.id
  join polling_units p on p.ward_id = w.id
),
-- A unit with no result must render as "Awaiting result" beside its register, so a deliberate minority
-- are left out — the planted `silent` units by kind, plus a scattering. Everything else planted always
-- reports, so the branch it exists for cannot be lost to the random gap.
kept as (
  select * from scope
  where kind is distinct from 'silent'
    and (kind is not null
         or pg_temp.demo_rnd(seed || ':reported') >= 0.07)
),
-- Accreditation. Roughly 38-58% of the register where one exists — the shape a real sheet has — and a
-- direct draw where none does. This is the one place the register question in the header actually
-- changes a number.
drawn as (
  select k.*,
    case
      when k.registered_voters is not null
        then k.registered_voters * (0.38 + 0.20 * pg_temp.demo_rnd(k.seed || ':acc'))
      else 90 + 360 * pg_temp.demo_rnd(k.seed || ':acc')
    end::int as base_acc
  from kept k
),
-- The over-accreditation case overrides the draw. `registered_voters` is guaranteed non-null here by how
-- section 3 selected the unit; there is deliberately no coalesce, because falling back to a draw would
-- manufacture the very comparison the house rule forbids. A null would fail loudly on the not-null
-- column instead, which is the outcome worth having.
accd as (
  select d.*,
    case when d.kind = 'over_acc' then round(d.registered_voters * 1.12)::int
         else d.base_acc end as acc
  from drawn d
),
casted as (
  select a.*,
    -- An over-vote is more papers in the box than people accredited: real, recordable, red, and still
    -- counted.
    case when a.kind = 'over_vote' then round(a.acc * 1.18)
         else round(a.acc * (0.93 + 0.06 * pg_temp.demo_rnd(a.seed || ':cast')))
    end::int as castv
  from accd a
),
-- Rejections, computed once rather than repeated: valid votes are what is left of the cast papers, so
-- the party figures in section 6 always sum to a number this sheet already accounts for.
rejected as (
  select c.*,
    case when c.kind = 'over_vote' then round(c.castv * 0.02)
         else round(c.castv * (0.015 + 0.030 * pg_temp.demo_rnd(c.seed || ':rej')))
    end::int as rej
  from casted c
)
select election_id, pu_id, pu_code, lga_name, state_name, kind,
       acc, castv, rej, castv - rej as val
from rejected;

-- ============ 5. The results themselves ============
-- total_votes_cast is recomputed as valid + rejected rather than carried separately, which is both the
-- arithmetic check and how a real sheet defines it.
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
-- THIS IS SYNTHETIC DATA AND NOT A CLAIM ABOUT ANY REAL ELECTION. The figures below are generated from
-- a hash of the polling unit code, not collected from anywhere.
--
-- ADC leads, everywhere, on purpose — in the state, in every LGA and in every polling unit. The fixture
-- is meant to read at a glance as "one party is ahead", so the leader is not drawn per area. That is an
-- instruction about this demo data, not a claim about Nasarawa.
--
-- The race for second is where the variety lives: each LGA draws its own runner-up favourite from the
-- hash of its name, so the comparison charts still have something to compare and the LGAs do not all
-- rank their parties the same way. Like the drawn figures themselves, that ordering is arbitrary by
-- construction, and it says so rather than pretending otherwise.
--
-- The weights are the Abia/Benue fixture's, unchanged, so the guarantee carries over: ADC's *worst*
-- draw still beats the *best* draw available to its strongest rival — 0.40 × 2.3 × 0.85 = 0.782 against
-- 0.30 × 1.90 × 1.15 = 0.656 — so "ADC leads" holds at the polling-unit level and not merely in the
-- aggregate. Move those numbers and that guarantee goes with them.
create temp table _demo_votes (result_id uuid, party_id int, votes int) on commit drop;

with u as (
  select d.result_id, d.election_id, d.pu_code, d.lga_name, d.val from _demo_unit d
),
w as (
  select u.result_id, u.val, pa.id as party_id, pa.acronym,
         -- ADC's base is deliberately out of line with the rest of the field; see the header above.
         -- The `else` is the tail of the register — the parties that are on the ballot and win almost
         -- nowhere. It is a share of the field rather than a weight per party, so that widening the
         -- register from fifteen parties to twenty-two does not quietly hand a quarter of the vote to
         -- sixteen micro-parties.
         (case pa.acronym when 'PDP'  then 0.30 when 'APC'  then 0.26
                          when 'LP'   then 0.22 when 'NNPP' then 0.10
                          when 'APGA' then 0.08 when 'ADC'  then 0.40
                          else 0.36 / greatest((select count(*) from parties) - 6, 1) end)
         -- How far ADC is ahead varies by LGA, so the state is not uniformly lopsided — but it never
         -- varies far enough to lose the lead. Among everyone else, this LGA's drawn favourite is what
         -- decides who comes second.
       * (case when pa.acronym = 'ADC'
               then 2.3 + 1.4 * pg_temp.demo_rnd(u.election_id || ':' || u.lga_name || ':adc')
               when pa.acronym = (array['PDP','APC','LP','NNPP','APGA'])[
                    1 + floor(5 * pg_temp.demo_rnd(u.election_id || ':' || u.lga_name || ':fav'))::int]
               then 1.15 + 0.75 * pg_temp.demo_rnd(u.election_id || ':' || u.lga_name || ':lean')
               else 1.0 end)
         -- Narrower than the Bayelsa seed's swing, so one unit's draw cannot overturn the ordering the
         -- two factors above establish.
       * (0.85 + 0.30 * pg_temp.demo_rnd(u.election_id || ':' || u.pu_code || ':' || pa.acronym))
       as wt
  from u cross join parties pa
),
tot as (select result_id, sum(wt) as s from w group by result_id),
-- Largest remainder, so the party votes add up to the valid votes exactly and the
-- party-sum-equals-valid check never has to be the thing that catches the seed out. Ties go to ADC —
-- the same rule as the other seeds, and for the same reason: with twenty-two parties there are units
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
-- Zero-vote parties are written too: a real sheet has a column for every party, and a blank cell in the
-- grid would read as "not entered" rather than "nobody voted for them here".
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

-- Most results are verified, a deliberate minority stay merely submitted: the two counts have to differ
-- at every level or the situation room's "reported / verified" split is untested.
update results r set status = 'verified'
from _demo_unit d
where d.result_id = r.id
  and pg_temp.demo_rnd(d.election_id || ':' || d.pu_code || ':verified') < 0.62;

-- The named cases that must not be swallowed by the random draw above.
update results r set status = 'submitted'
from _demo_unit d
where d.result_id = r.id and d.kind = 'submitted';

-- Officer-flagged units are excluded from every total until an officer clears them. The reason is drawn
-- from the code rather than listed per unit, because the units are derived and a list of codes here
-- would be the invented-codes problem in a different hat.
update results r set
  status = 'flagged',
  flag_type = 'issue',
  flag_reason = (array[
    'Result sheet photograph is illegible',
    'Accredited figure does not match the register sheet',
    'Figures do not reconcile with the ward summary',
    'Votes cast exceed the number accredited'
  ])[1 + floor(4 * pg_temp.demo_rnd(d.pu_code || ':why'))::int]
from _demo_unit d
where d.result_id = r.id and d.kind = 'flagged';

-- ============ 8. Put the audit triggers back ============
-- Left until now so that a failure anywhere above rolls the whole run back rather than leaving the
-- database with auditing quietly switched off.
alter table results      enable trigger audit_results;
alter table party_votes  enable trigger audit_party_votes;

-- ============ 9. What was built ============
-- `registered_voters` NULL is the missing register being handled honestly rather than a seeding failure:
-- the register does not exist for this state in that case, and nothing here invents one.
select e.name, f.total_pus, f.reported_pus, f.verified_pus, f.flagged_pus, f.flagged_votes,
       f.registered_voters, f.accredited_voters, f.valid_votes, f.rejected_votes, f.total_votes_cast,
       f.over_voting_pus, f.over_voting_votes, f.over_accredited_pus
from election_figures f
join _demo_election e on e.id = f.election_id;

-- The leaderboard. ADC first is the property this fixture is built to have, so the run states it
-- outright instead of leaving it to the charts.
with counted as (
  select pa.acronym, sum(pv.votes) as votes
  from _demo_election e
  join results r on r.election_id = e.id and r.status in ('submitted','verified')
  join party_votes pv on pv.result_id = r.id
  join parties pa on pa.id = pv.party_id
  group by pa.acronym
)
select acronym, votes, row_number() over (order by votes desc, acronym) as rn
from counted order by rn limit 4;

-- The same claim one level down. A broken draw could still leave ADC on top of the state total above
-- while it lost LGAs, so the LGA-level leader is checked separately. Every LGA led by ADC is the
-- expected result and the two numbers are printed side by side to make a shortfall obvious.
with lga_counts as (
  select l.name as lga, pa.acronym, sum(pv.votes) as votes
  from _demo_election e
  join election_areas a on a.election_id = e.id and a.level = 'state'
  join states s on s.id = a.area_id
  join lgas   l on l.state_id = s.id
  join wards  w on w.lga_id = l.id
  join polling_units p on p.ward_id = w.id
  join results r on r.polling_unit_id = p.id and r.election_id = e.id
                and r.status in ('submitted','verified')
  join party_votes pv on pv.result_id = r.id
  join parties pa on pa.id = pv.party_id
  group by l.name, pa.acronym
),
leaders as (
  select lga, acronym, row_number() over (partition by lga order by votes desc, acronym) as rn
  from lga_counts
)
select count(*) as lgas, count(*) filter (where acronym = 'ADC') as led_by_adc
from leaders where rn = 1;

-- And at the finest grain: polling units where ADC is not ahead. Section 6's weights are chosen to make
-- `adc_behind` and `tied` zero. There is no zero-vote unit to make a lead undefined — every kept unit
-- draws an accreditation above zero whether or not a register exists.
with rv as (
  select r.id as result_id, r.valid_votes, pa.acronym, pv.votes
  from _demo_election e
  join results r on r.election_id = e.id and r.status in ('submitted','verified')
  join party_votes pv on pv.result_id = r.id
  join parties pa on pa.id = pv.party_id
),
per_unit as (
  select result_id, valid_votes,
         max(votes) filter (where acronym = 'ADC')  as adc,
         max(votes) filter (where acronym <> 'ADC') as best_rival
  from rv group by result_id, valid_votes
)
select count(*) as polling_units,
       count(*) filter (where adc >  best_rival) as adc_leading,
       count(*) filter (where adc =  best_rival) as tied,
       count(*) filter (where adc <  best_rival) as adc_behind,
       count(*) filter (where valid_votes = 0)   as no_votes_cast
from per_unit;

-- The planted cases, so the run says out loud where each one landed. `kind` says which case the unit
-- was chosen for and the columns beside it say whether the database now shows that condition —
-- `accredited_over_register` positive for over_acc, `over_voting` positive for over_vote, no row at all
-- for silent. A register that is absent shows as NULL in `registered_voters`, and
-- `accredited_over_register` is then NULL rather than a number, which is the honest answer.
select c.kind, p.pu_code, l.name as lga, r.status,
       r.accredited_voters, p.registered_voters, r.total_votes_cast,
       r.accredited_voters - p.registered_voters as accredited_over_register,
       r.total_votes_cast - r.accredited_voters as over_voting,
       r.flag_reason
from _demo_case c
join polling_units p on p.pu_code = c.pu_code
join wards w on w.id = p.ward_id
join lgas  l on l.id = w.lga_id
join states s on s.id = l.state_id and s.name = 'NASARAWA'
left join results r on r.polling_unit_id = p.id
                   and r.election_id in (select id from _demo_election)
order by c.kind, p.pu_code;
