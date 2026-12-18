-- ============================================================================
-- Views, in dependency order.
--
-- There are two families, and the difference matters:
--
--   * Plain views run with their owner's rights and therefore bypass RLS. They
--     are safe only because each one filters `status in ('submitted','verified')`
--     itself, which is what keeps officer-flagged rows out. Do not remove those
--     filters and do not sum a `results` column without one.
--
--   * `security_invoker = true` views run as the caller and are filtered by RLS.
--     Every view that serves flagged rows or over-voting counts is one of these
--     (S10): a plain version would hand those rows to every role it was granted
--     to, silently. They are granted to `authenticated` only, never `anon`.
--
-- The public_* views are plain on purpose. An invoker view read by `anon` would
-- be filtered by the only policy that admits anon -- `public verified results`
-- -- and would show a logged-out reader only the verified figures while
-- silently reporting everything else as nothing counted. A wrong number is worse
-- than a refused read, so those views run as their owner and filter for
-- themselves.
-- ============================================================================

-- ============ Party vote totals ============
-- Flagged results are excluded from every total, at every level. `votes` is all
-- reported (submitted + verified); `verified_votes` is the verified subset.
create or replace view ward_totals as
select r.election_id, w.id as ward_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id and pu_in_election_scope(p.id, r.election_id)
join wards w on w.id = p.ward_id
group by r.election_id, w.id, pv.party_id;

create or replace view lga_totals as
select r.election_id, l.id as lga_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id and pu_in_election_scope(p.id, r.election_id)
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
group by r.election_id, l.id, pv.party_id;

create or replace view state_totals as
select r.election_id, s.id as state_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id and pu_in_election_scope(p.id, r.election_id)
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
join states s on s.id = l.state_id
group by r.election_id, s.id, pv.party_id;

-- The fourth level of the same family: the same query as state_totals with the
-- states join and the state key removed, so a reader who knows one knows all
-- four. It exists so the admin console's cross-election comparison does not
-- fetch state_totals in full and sum it in the browser, which grows with
-- states x parties x elections.
create or replace view election_totals as
select r.election_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id and pu_in_election_scope(p.id, r.election_id)
group by r.election_id, pv.party_id;

-- ============ Reporting progress ============
create or replace view reporting_progress as
select e.id as election_id,
       (select count(*) from polling_units p where pu_in_election_scope(p.id, e.id))::int as total_pus,
       (select count(*) from results r where r.election_id = e.id and r.status in ('submitted','verified')
          and pu_in_election_scope(r.polling_unit_id, e.id))::int as reported_pus,
       (select count(*) from results r where r.election_id = e.id and r.status = 'verified'
          and pu_in_election_scope(r.polling_unit_id, e.id))::int as verified_pus
from elections e;

create or replace view ward_progress as
select e.id as election_id, w.id as ward_id, count(p.id)::int as total_pus,
       (count(r.id) filter (where r.status in ('submitted','verified')))::int as reported_pus,
       (count(r.id) filter (where r.status = 'verified'))::int as verified_pus
from elections e cross join wards w
join polling_units p on p.ward_id = w.id and pu_in_election_scope(p.id, e.id)
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, w.id;

create or replace view lga_progress as
select e.id as election_id, l.id as lga_id, count(p.id)::int as total_pus,
       (count(r.id) filter (where r.status in ('submitted','verified')))::int as reported_pus,
       (count(r.id) filter (where r.status = 'verified'))::int as verified_pus
from elections e cross join lgas l
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id and pu_in_election_scope(p.id, e.id)
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, l.id;

create or replace view state_progress as
select e.id as election_id, s.id as state_id, count(p.id)::int as total_pus,
       (count(r.id) filter (where r.status in ('submitted','verified')))::int as reported_pus,
       (count(r.id) filter (where r.status = 'verified'))::int as verified_pus
from elections e cross join states s
join lgas l on l.state_id = s.id
join wards w on w.lga_id = l.id
join polling_units p on p.ward_id = w.id and pu_in_election_scope(p.id, e.id)
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, s.id;

-- Which polling units have reported (no figures exposed), for ward pages.
create or replace view pu_status as
select r.election_id, r.polling_unit_id, p.ward_id, (r.status = 'verified') as verified
from results r join polling_units p on p.id = r.polling_unit_id
where r.status in ('submitted','verified')
  and pu_in_election_scope(r.polling_unit_id, r.election_id);

-- ============ In-scope geography ============
-- In-scope polling units per election, for the app to filter lists.
create or replace view election_polling_units as
select e.id as election_id, p.id as polling_unit_id, p.ward_id, w.lga_id, l.state_id
from elections e
join polling_units p on pu_in_election_scope(p.id, e.id)
join wards w on w.id = p.ward_id
join lgas  l on l.id = w.lga_id;

-- Distinct in-scope areas per election, for filtering the drill-down's child
-- lists without pulling one row per polling unit.
create or replace view election_states as
select distinct election_id, state_id from election_polling_units;

create or replace view election_lgas as
select distinct election_id, lga_id, state_id from election_polling_units;

create or replace view election_wards as
select distinct election_id, ward_id, lga_id from election_polling_units;

-- ============================================================================
-- Console figure views (S10)
--
-- These answer what the ward grid and the per-level charts need: the register
-- total (the turnout denominator, counted over ALL in-scope units whether they
-- have reported or not), the accredited/valid/rejected/cast split, what was
-- excluded and why, and -- because a sheet's TOTAL row can net the over-voting
-- check and hide an over-vote -- how many units are over-voted and by how much
-- in total.
--
-- Every one is `security_invoker = true` because it serves flagged rows. They
-- are granted to authenticated only, never anon.
-- ============================================================================

-- One row per polling unit in the election, reported or not: a unit with no
-- result still appears, so the grid can show its register and "Awaiting result"
-- rather than a zero. A zero is a real result (PRD N6).
create or replace view pu_figures with (security_invoker = true) as
select
  e.id                                as election_id,
  p.id                                as polling_unit_id,
  p.pu_code,
  p.name                              as pu_name,
  p.registered_voters,
  w.id as ward_id,  w.name as ward_name,
  l.id as lga_id,   l.name as lga_name,
  s.id as state_id, s.name as state_name,
  r.id                                as result_id,
  coalesce(r.status, 'not_reported')  as status,
  r.flag_type,
  r.flag_reason,
  r.accredited_voters,
  r.valid_votes,
  r.rejected_votes,
  r.total_votes_cast,
  r.over_voting,
  r.updated_at,
  -- Over-accreditation compares against the register, so it stays null-safe:
  -- where no register is published (a state with no per-unit register) the
  -- answer is "unknown", not "yes". Written as a bare
  -- `accredited > registered` this would flag every one of those units red.
  (r.id is not null and p.registered_voters is not null
     and r.accredited_voters > p.registered_voters)  as over_accredited,
  -- An officer raising an issue is a different thing from an over-vote. An
  -- officer-flagged row is excluded from totals; an over-voted row is a real
  -- figure and stays in, marked red.
  (r.status = 'flagged')                as officer_flagged
from elections e
join polling_units p on pu_in_election_scope(p.id, e.id)
join wards w on w.id = p.ward_id
join lgas  l on l.id = w.lga_id
join states s on s.id = l.state_id
left join results r on r.polling_unit_id = p.id and r.election_id = e.id;

-- The ward level is where the aggregates are actually defined. The coarser
-- levels below are plain sums of this view, so a ward cannot disagree with the
-- LGA that contains it, and the long list of figures is written out once.
--
-- Totals cover submitted and verified only, so the admin screens reconcile with
-- the public dashboard. Officer-flagged rows are excluded from the totals and
-- reported separately, with the votes they hold, so a ward is never made to look
-- finished when it is not (S6).
create or replace view ward_figures with (security_invoker = true) as
select
  f.election_id,
  f.state_id, f.state_name,
  f.lga_id,   f.lga_name,
  f.ward_id,  f.ward_name,
  count(*)::int                                                                     as total_pus,
  count(*) filter (where f.status in ('submitted','verified'))::int                 as reported_pus,
  count(*) filter (where f.status = 'verified')::int                                as verified_pus,
  count(*) filter (where f.status = 'flagged')::int                                 as flagged_pus,
  coalesce(sum(f.total_votes_cast) filter (where f.status = 'flagged'), 0)::bigint  as flagged_votes,
  -- The turnout denominator, over every in-scope unit, reported or not.
  coalesce(sum(f.registered_voters), 0)::bigint                                     as registered_voters,
  count(f.registered_voters)::int                                                   as pus_with_register,
  coalesce(sum(f.accredited_voters) filter (where f.status in ('submitted','verified')), 0)::bigint as accredited_voters,
  coalesce(sum(f.valid_votes)       filter (where f.status in ('submitted','verified')), 0)::bigint as valid_votes,
  coalesce(sum(f.rejected_votes)    filter (where f.status in ('submitted','verified')), 0)::bigint as rejected_votes,
  coalesce(sum(f.total_votes_cast)  filter (where f.status in ('submitted','verified')), 0)::bigint as total_votes_cast,
  -- Counts, never a net. The sheet's TOTAL row sums the signed check, so one
  -- over-voted unit among under-voted ones cancels out and disappears. These
  -- cannot cancel.
  count(*) filter (where f.status in ('submitted','verified') and f.over_voting > 0)::int as over_voting_pus,
  coalesce(sum(f.over_voting) filter (where f.status in ('submitted','verified') and f.over_voting > 0), 0)::bigint as over_voting_votes,
  count(*) filter (where f.status in ('submitted','verified') and f.over_accredited)::int as over_accredited_pus
from pu_figures f
group by f.election_id, f.state_id, f.state_name, f.lga_id, f.lga_name, f.ward_id, f.ward_name;

-- LGA, state and election are sums of the level below. Every figure is
-- additive, so these are short by construction and cannot drift.
create or replace view lga_figures with (security_invoker = true) as
select
  election_id, state_id, state_name, lga_id, lga_name,
  sum(total_pus)::int            as total_pus,
  sum(reported_pus)::int         as reported_pus,
  sum(verified_pus)::int         as verified_pus,
  sum(flagged_pus)::int          as flagged_pus,
  sum(flagged_votes)::bigint     as flagged_votes,
  sum(registered_voters)::bigint as registered_voters,
  sum(pus_with_register)::int    as pus_with_register,
  sum(accredited_voters)::bigint as accredited_voters,
  sum(valid_votes)::bigint       as valid_votes,
  sum(rejected_votes)::bigint    as rejected_votes,
  sum(total_votes_cast)::bigint  as total_votes_cast,
  sum(over_voting_pus)::int      as over_voting_pus,
  sum(over_voting_votes)::bigint as over_voting_votes,
  sum(over_accredited_pus)::int  as over_accredited_pus
from ward_figures
group by election_id, state_id, state_name, lga_id, lga_name;

create or replace view state_figures with (security_invoker = true) as
select
  election_id, state_id, state_name,
  sum(total_pus)::int            as total_pus,
  sum(reported_pus)::int         as reported_pus,
  sum(verified_pus)::int         as verified_pus,
  sum(flagged_pus)::int          as flagged_pus,
  sum(flagged_votes)::bigint     as flagged_votes,
  sum(registered_voters)::bigint as registered_voters,
  sum(pus_with_register)::int    as pus_with_register,
  sum(accredited_voters)::bigint as accredited_voters,
  sum(valid_votes)::bigint       as valid_votes,
  sum(rejected_votes)::bigint    as rejected_votes,
  sum(total_votes_cast)::bigint  as total_votes_cast,
  sum(over_voting_pus)::int      as over_voting_pus,
  sum(over_voting_votes)::bigint as over_voting_votes,
  sum(over_accredited_pus)::int  as over_accredited_pus
from lga_figures
group by election_id, state_id, state_name;

-- Starts from `elections`, not from the geography, so an election with no scope
-- set -- or one whose geography has not been imported yet -- still gets a row
-- and shows up in the admin list with zeros rather than vanishing.
create or replace view election_figures with (security_invoker = true) as
select
  e.id as election_id, e.name, e.election_type, e.election_date, e.is_locked,
  coalesce(f.total_pus, 0)::int            as total_pus,
  coalesce(f.reported_pus, 0)::int         as reported_pus,
  coalesce(f.verified_pus, 0)::int         as verified_pus,
  coalesce(f.flagged_pus, 0)::int          as flagged_pus,
  coalesce(f.flagged_votes, 0)::bigint     as flagged_votes,
  coalesce(f.registered_voters, 0)::bigint as registered_voters,
  coalesce(f.pus_with_register, 0)::int    as pus_with_register,
  coalesce(f.accredited_voters, 0)::bigint as accredited_voters,
  coalesce(f.valid_votes, 0)::bigint       as valid_votes,
  coalesce(f.rejected_votes, 0)::bigint    as rejected_votes,
  coalesce(f.total_votes_cast, 0)::bigint  as total_votes_cast,
  coalesce(f.over_voting_pus, 0)::int      as over_voting_pus,
  coalesce(f.over_voting_votes, 0)::bigint as over_voting_votes,
  coalesce(f.over_accredited_pus, 0)::int  as over_accredited_pus
from elections e
left join (
  select election_id,
         sum(total_pus) as total_pus, sum(reported_pus) as reported_pus, sum(verified_pus) as verified_pus,
         sum(flagged_pus) as flagged_pus, sum(flagged_votes) as flagged_votes,
         sum(registered_voters) as registered_voters, sum(pus_with_register) as pus_with_register,
         sum(accredited_voters) as accredited_voters, sum(valid_votes) as valid_votes,
         sum(rejected_votes) as rejected_votes, sum(total_votes_cast) as total_votes_cast,
         sum(over_voting_pus) as over_voting_pus, sum(over_voting_votes) as over_voting_votes,
         sum(over_accredited_pus) as over_accredited_pus
  from state_figures group by election_id
) f on f.election_id = e.id;

-- The footgun, made loud: a plain view over `results` runs as its owner and
-- bypasses RLS. If any view above lost its security_invoker option it would
-- hand flagged results to every role it is granted to, silently. `create or
-- replace view ... with (...)` does set the option, so this should never fire --
-- which is the point: it fails the migration loudly rather than leaking quietly.
do $$
declare v text;
begin
  foreach v in array array['pu_figures','ward_figures','lga_figures','state_figures','election_figures'] loop
    if not exists (
      select 1 from pg_class c
      where c.oid = ('public.' || v)::regclass
        and c.reloptions @> array['security_invoker=true']
    ) then
      raise exception 'View public.% is missing security_invoker=true and would bypass RLS', v
        using errcode = 'P0001';
    end if;
  end loop;
end $$;

-- ============================================================================
-- Public figure views
--
-- The public pages read like the console's: the same columns, one row per child
-- area, at every level down to the polling unit. This is the public twin of the
-- console family above, and it is a different shape on purpose.
--
-- RULE 1 -- these views are PLAIN: no security_invoker. An invoker version read
-- by anon is filtered by RLS on `results`, whose only anon-admitting policy is
-- `public verified results`, so a logged-out reader would see only verified
-- figures and everything else would silently read as nothing counted.
--
-- RULE 2 -- the filter those views apply themselves is
-- `status in ('submitted','verified')`. It is the ONLY thing keeping
-- officer-flagged rows out of a view that bypasses RLS. Do not remove it, and do
-- not sum a results column without it. The guard below fails if it is lost.
--
-- Deliberately absent: over_voting, over_accredited, flagged_pus,
-- flagged_votes, flag_reason, flag_type and status. These views are counts of
-- votes, not judgements about them, and the guard refuses a column that looks
-- like one so adding it later has to be a deliberate act.
-- ============================================================================

-- Starts from `elections` x in-scope polling units, so a unit with no result
-- still gets a row: its register is part of the turnout denominator whether or
-- not it has reported, and the page can say "Not reported" rather than counting
-- it as a zero (PRD N6). `results` is unique on (election_id, polling_unit_id),
-- so this join cannot multiply a polling unit.
create or replace view public_ward_figures as
select
  e.id as election_id,
  s.id as state_id, s.name as state_name,
  l.id as lga_id,   l.name as lga_name,
  w.id as ward_id,  w.name as ward_name,
  count(*)::int                    as total_pus,
  count(p.registered_voters)::int  as pus_with_register,
  -- Over every in-scope unit, reported or not: this is the denominator turnout
  -- is measured against.
  coalesce(sum(p.registered_voters), 0)::bigint as registered_voters,
  count(r.id) filter (where r.status in ('submitted','verified'))::int as reported_pus,
  count(r.id) filter (where r.status = 'verified')::int                as verified_pus,
  coalesce(sum(r.accredited_voters) filter (where r.status in ('submitted','verified')), 0)::bigint as accredited_voters,
  coalesce(sum(r.valid_votes)       filter (where r.status in ('submitted','verified')), 0)::bigint as valid_votes,
  coalesce(sum(r.rejected_votes)    filter (where r.status in ('submitted','verified')), 0)::bigint as rejected_votes,
  coalesce(sum(r.total_votes_cast)  filter (where r.status in ('submitted','verified')), 0)::bigint as total_votes_cast,
  -- The verified twins. The public pages carry a reported/verified switch, and
  -- it moves every figure on the page rather than only the party votes -- so
  -- the verified numbers have to exist here rather than being approximated in
  -- the browser from the rows on screen.
  coalesce(sum(r.accredited_voters) filter (where r.status = 'verified'), 0)::bigint as verified_accredited_voters,
  coalesce(sum(r.valid_votes)       filter (where r.status = 'verified'), 0)::bigint as verified_valid_votes,
  coalesce(sum(r.rejected_votes)    filter (where r.status = 'verified'), 0)::bigint as verified_rejected_votes,
  coalesce(sum(r.total_votes_cast)  filter (where r.status = 'verified'), 0)::bigint as verified_total_votes_cast
from elections e
join polling_units p on pu_in_election_scope(p.id, e.id)
join wards  w on w.id = p.ward_id
join lgas   l on l.id = w.lga_id
join states s on s.id = l.state_id
-- Everything below is filtered on r.status, so a flagged row is present here
-- and counted nowhere.
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, s.id, s.name, l.id, l.name, w.id, w.name;

-- LGA and state are sums of the level below. Every figure is additive, so these
-- cannot drift from the wards they are made of.
create or replace view public_lga_figures as
select
  election_id, state_id, state_name, lga_id, lga_name,
  sum(total_pus)::int                     as total_pus,
  sum(pus_with_register)::int             as pus_with_register,
  sum(registered_voters)::bigint          as registered_voters,
  sum(reported_pus)::int                  as reported_pus,
  sum(verified_pus)::int                  as verified_pus,
  sum(accredited_voters)::bigint          as accredited_voters,
  sum(valid_votes)::bigint                as valid_votes,
  sum(rejected_votes)::bigint             as rejected_votes,
  sum(total_votes_cast)::bigint           as total_votes_cast,
  sum(verified_accredited_voters)::bigint as verified_accredited_voters,
  sum(verified_valid_votes)::bigint       as verified_valid_votes,
  sum(verified_rejected_votes)::bigint    as verified_rejected_votes,
  sum(verified_total_votes_cast)::bigint  as verified_total_votes_cast
from public_ward_figures
group by election_id, state_id, state_name, lga_id, lga_name;

create or replace view public_state_figures as
select
  election_id, state_id, state_name,
  sum(total_pus)::int                     as total_pus,
  sum(pus_with_register)::int             as pus_with_register,
  sum(registered_voters)::bigint          as registered_voters,
  sum(reported_pus)::int                  as reported_pus,
  sum(verified_pus)::int                  as verified_pus,
  sum(accredited_voters)::bigint          as accredited_voters,
  sum(valid_votes)::bigint                as valid_votes,
  sum(rejected_votes)::bigint             as rejected_votes,
  sum(total_votes_cast)::bigint           as total_votes_cast,
  sum(verified_accredited_voters)::bigint as verified_accredited_voters,
  sum(verified_valid_votes)::bigint       as verified_valid_votes,
  sum(verified_rejected_votes)::bigint    as verified_rejected_votes,
  sum(verified_total_votes_cast)::bigint  as verified_total_votes_cast
from public_lga_figures
group by election_id, state_id, state_name;

-- Starts from `elections` rather than from the geography, so an election with no
-- scope set -- or one whose geography has not been imported yet -- still gets a
-- row and appears in the list of elections with zeros rather than vanishing.
-- `elections` is already readable by everyone, so name, type and date are not new
-- information; they are carried so the list is one query rather than a join the
-- browser has to do.
create or replace view public_election_figures as
select
  e.id as election_id, e.name, e.election_type, e.election_date,
  coalesce(f.total_pus, 0)::int                     as total_pus,
  coalesce(f.pus_with_register, 0)::int             as pus_with_register,
  coalesce(f.registered_voters, 0)::bigint          as registered_voters,
  coalesce(f.reported_pus, 0)::int                  as reported_pus,
  coalesce(f.verified_pus, 0)::int                  as verified_pus,
  coalesce(f.accredited_voters, 0)::bigint          as accredited_voters,
  coalesce(f.valid_votes, 0)::bigint                as valid_votes,
  coalesce(f.rejected_votes, 0)::bigint             as rejected_votes,
  coalesce(f.total_votes_cast, 0)::bigint           as total_votes_cast,
  coalesce(f.verified_accredited_voters, 0)::bigint as verified_accredited_voters,
  coalesce(f.verified_valid_votes, 0)::bigint       as verified_valid_votes,
  coalesce(f.verified_rejected_votes, 0)::bigint    as verified_rejected_votes,
  coalesce(f.verified_total_votes_cast, 0)::bigint  as verified_total_votes_cast
from elections e
left join (
  select election_id,
         sum(total_pus) as total_pus, sum(pus_with_register) as pus_with_register,
         sum(registered_voters) as registered_voters,
         sum(reported_pus) as reported_pus, sum(verified_pus) as verified_pus,
         sum(accredited_voters) as accredited_voters, sum(valid_votes) as valid_votes,
         sum(rejected_votes) as rejected_votes, sum(total_votes_cast) as total_votes_cast,
         sum(verified_accredited_voters) as verified_accredited_voters,
         sum(verified_valid_votes) as verified_valid_votes,
         sum(verified_rejected_votes) as verified_rejected_votes,
         sum(verified_total_votes_cast) as verified_total_votes_cast
  from public_state_figures group by election_id
) f on f.election_id = e.id;

-- The two footguns, made loud. RULE 1 and RULE 2 above are the whole safety
-- argument for publishing these views, and both fail quietly: an invoker view
-- returns the wrong numbers to a logged-out reader, and a view that lost its
-- status filter returns a flagged result's figures to everyone. Neither shows
-- up as an error, so both are checked here.
do $$
declare
  v text;
  bad text;
  f record;
begin
  -- No view here may be security_invoker. It would not leak, it would lie: a
  -- reader who is not logged in would see only the verified figures and read the
  -- rest as nothing counted.
  foreach v in array array['public_election_figures','public_state_figures','public_lga_figures','public_ward_figures'] loop
    if exists (
      select 1 from pg_class c
      where c.oid = ('public.' || v)::regclass
        and c.reloptions @> array['security_invoker=true']
    ) then
      raise exception 'View public.% is security_invoker, so a logged-out reader would see only verified results', v
        using errcode = 'P0001';
    end if;
  end loop;

  -- Nothing that is a judgement rather than a count: no over-voting, no flagged
  -- total, no reason, no status. These are published to anon; a column added
  -- here without thinking is a column added to the public site.
  select string_agg(c.table_name || '.' || c.column_name, ', ')
    into bad
  from information_schema.columns c
  where c.table_schema = 'public'
    and c.table_name in ('public_election_figures','public_state_figures','public_lga_figures','public_ward_figures')
    and (c.column_name like '%over_voting%' or c.column_name like '%over_accredited%'
         or c.column_name like '%flag%' or c.column_name = 'status');
  if bad is not null then
    raise exception 'Public figure views carry a column the public site must not publish: %', bad
      using errcode = 'P0001';
  end if;

  -- The status filter, checked against the data rather than against the text of
  -- the query. `reported` counts units with a submitted or verified result; if
  -- the filter were dropped, a unit whose only result is flagged would be
  -- counted here and this would fire.
  for f in select election_id, reported_pus from public_election_figures loop
    if f.reported_pus > (
      select count(*) from results r
      where r.election_id = f.election_id
        and r.status in ('submitted','verified')
        and pu_in_election_scope(r.polling_unit_id, f.election_id)
    ) then
      raise exception 'Election % reports % units as reported but only % have a submitted or verified result -- the status filter has been lost',
        f.election_id, f.reported_pus,
        (select count(*) from results r where r.election_id = f.election_id and r.status in ('submitted','verified'))
        using errcode = 'P0001';
    end if;
  end loop;
end $$;

-- ============ Public polling-unit figures ============
-- Only results allowed by the election's public_pu_detail setting are exposed.
-- Plain views, so a logged-out reader sees reported figures; the status filter
-- is what keeps flagged rows out.
create or replace view public_pu_figures as
select
  r.id as result_id,
  r.election_id,
  r.polling_unit_id,
  p.ward_id,
  p.pu_code,
  p.name as pu_name,
  p.registered_voters,
  r.accredited_voters,
  r.valid_votes,
  r.rejected_votes,
  r.total_votes_cast,
  true as reported
from results r
join polling_units p on p.id = r.polling_unit_id
join elections e on e.id = r.election_id
where r.status in ('submitted','verified')
  and (
    e.public_pu_detail = 'all'
    or (e.public_pu_detail = 'verified' and r.status = 'verified')
  );

create or replace view public_pu_party_votes as
select
  r.election_id,
  r.polling_unit_id,
  pv.party_id,
  pv.votes
from results r
join elections e on e.id = r.election_id
join party_votes pv on pv.result_id = r.id
where r.status in ('submitted','verified')
  and (
    e.public_pu_detail = 'all'
    or (e.public_pu_detail = 'verified' and r.status = 'verified')
  );

-- ============ Public party votes for the drill-downs ============
-- The LGA and ward pages need the same safe submitted/verified party votes as
-- the public figure views, without depending on the legacy totals roll-ups.
create or replace view public_lga_party_votes as
select
  r.election_id,
  l.id as lga_id,
  pv.party_id,
  sum(pv.votes)::bigint as votes
from results r
join polling_units p
  on p.id = r.polling_unit_id
 and pu_in_election_scope(p.id, r.election_id)
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
join party_votes pv on pv.result_id = r.id
where r.status in ('submitted', 'verified')
group by r.election_id, l.id, pv.party_id;

create or replace view public_ward_party_votes as
select
  r.election_id,
  w.id as ward_id,
  pv.party_id,
  sum(pv.votes)::bigint as votes
from results r
join polling_units p
  on p.id = r.polling_unit_id
 and pu_in_election_scope(p.id, r.election_id)
join wards w on w.id = p.ward_id
join party_votes pv on pv.result_id = r.id
where r.status in ('submitted', 'verified')
group by r.election_id, w.id, pv.party_id;

-- ============ Public incident feed ============
-- Confirmed incidents only. Reporter identity, review metadata and private
-- photos are deliberately absent. `security_invoker = false` keeps the view
-- usable by anon while the underlying incidents table remains private to staff:
-- anon holds no privilege on `incidents` at all, so this view is the only public
-- path to it.
create or replace view public_confirmed_incidents
with (security_invoker = false) as
select
  i.id,
  i.election_id,
  i.polling_unit_id,
  i.category,
  i.severity,
  i.description,
  i.occurred_at,
  p.pu_code,
  p.name as pu_name,
  w.id as ward_id,
  w.name as ward_name,
  l.id as lga_id,
  l.name as lga_name,
  s.id as state_id,
  s.name as state_name
from incidents i
join polling_units p on p.id = i.polling_unit_id
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
join states s on s.id = l.state_id
where i.status = 'confirmed';

-- Keep this view free of reporter/reviewer data. It is the only public path to
-- incidents, and adding a private column here would publish it.
do $$
declare bad text;
begin
  select string_agg(column_name, ', ')
    into bad
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'public_confirmed_incidents'
    and column_name in ('reported_by','reviewed_by','review_note','reviewed_at');
  if bad is not null then
    raise exception 'Public incident view exposes private review data: %', bad using errcode = 'P0001';
  end if;
end $$;

-- ============================================================================
-- View privileges
--
-- Plain views need SELECT for the role that queries them. The invoker figure
-- views that serve flagged rows are authenticated-only: the revoke is
-- load-bearing, since a default privilege could otherwise leave anon holding a
-- grant it was never meant to have. The public views are readable by anon by
-- design; their own status filter, not the grant, is what makes that safe.
-- ============================================================================

-- Public aggregate and progress views.
revoke all on ward_totals, lga_totals, state_totals, election_totals,
              reporting_progress, ward_progress, lga_progress, state_progress, pu_status,
              election_polling_units, election_states, election_lgas, election_wards
  from public, anon, authenticated;
grant select on ward_totals, lga_totals, state_totals, election_totals,
                 reporting_progress, ward_progress, lga_progress, state_progress, pu_status,
                 election_polling_units, election_states, election_lgas, election_wards
  to anon, authenticated;

-- Public figure and drill-down views.
revoke all on public_election_figures, public_state_figures, public_lga_figures, public_ward_figures,
              public_pu_figures, public_pu_party_votes,
              public_lga_party_votes, public_ward_party_votes,
              public_confirmed_incidents
  from public, anon, authenticated;
grant select on public_election_figures, public_state_figures, public_lga_figures, public_ward_figures,
                 public_pu_figures, public_pu_party_votes,
                 public_lga_party_votes, public_ward_party_votes,
                 public_confirmed_incidents
  to anon, authenticated;

-- Console figure views: signed-in staff only, never anon.
revoke all on pu_figures, ward_figures, lga_figures, state_figures, election_figures
  from anon, public, authenticated;
grant select on pu_figures, ward_figures, lga_figures, state_figures, election_figures
  to authenticated;
