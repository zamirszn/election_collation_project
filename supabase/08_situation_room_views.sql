-- M8 / Part A: the figures the situation room needs, at every level.
--
-- The existing roll-up views answer "how many votes did each party get, and how far along is the
-- count". They do not answer what the ward grid and the per-level charts need: the register total
-- (the turnout denominator, counted over ALL in-scope units whether they have reported or not), the
-- accredited/valid/rejected/cast split, what was excluded and why, and — because the sheet's TOTAL
-- row nets the over-voting check and can hide an over-vote — how many units are over-voted and by
-- how much in total.
--
-- SECURITY, non-negotiable. The existing aggregate views (04_public_dashboard.sql,
-- 06_election_scope.sql) are PLAIN views: no `security_invoker`, so they run with the owner's rights
-- and bypass RLS entirely. That is exactly why they hard-filter `status in ('submitted','verified')`
-- themselves. These views serve flagged rows, so every one of them is created
-- `with (security_invoker = true)`, and the guard at the bottom of this file refuses to let the
-- migration finish if any of them is missing it. They are granted to `authenticated` only, never to
-- `anon`.
--
-- Run once in the Supabase SQL editor after 07_checks_relaxed.sql. Idempotent: safe to re-run.

-- ============ 1. One row per polling unit in the election ============
-- Reported or not: a unit with no result still appears, so the grid can show its register and
-- "Awaiting result" rather than a zero. A zero is a real result (PRD N6).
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
  -- Over-accreditation compares against the register, so it stays null-safe: where no register is
  -- published (Abia and Benue carry a null) the answer is "unknown", not "yes". Written as a bare
  -- `accredited > registered` this would flag all 9,164 of those units red.
  (r.id is not null and p.registered_voters is not null
     and r.accredited_voters > p.registered_voters)  as over_accredited,
  -- An officer raising an issue is a different thing from an over-vote. An officer-flagged row is
  -- excluded from totals; an over-voted row is a real figure and stays in, marked red.
  (r.status = 'flagged')                as officer_flagged
from elections e
join polling_units p on pu_in_election_scope(p.id, e.id)
join wards w on w.id = p.ward_id
join lgas  l on l.id = w.lga_id
join states s on s.id = l.state_id
left join results r on r.polling_unit_id = p.id and r.election_id = e.id;

-- ============ 2. The ward level ============
-- This is where the aggregates are actually defined. The three coarser levels below are plain sums
-- of this view, so a ward cannot disagree with the LGA that contains it, and the long list of
-- figures is written out exactly once.
--
-- Totals cover `submitted` and `verified` only, so the admin screens reconcile with the public
-- dashboard. Officer-flagged rows are excluded from the totals and reported separately, with the
-- votes they hold, so a ward is never made to look finished when it is not (S6).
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
  -- Counts, never a net. The sheet's TOTAL row sums the signed check, so one over-voted unit among
  -- under-voted ones cancels out and disappears. These cannot cancel.
  count(*) filter (where f.status in ('submitted','verified') and f.over_voting > 0)::int as over_voting_pus,
  coalesce(sum(f.over_voting) filter (where f.status in ('submitted','verified') and f.over_voting > 0), 0)::bigint as over_voting_votes,
  count(*) filter (where f.status in ('submitted','verified') and f.over_accredited)::int as over_accredited_pus
from pu_figures f
group by f.election_id, f.state_id, f.state_name, f.lga_id, f.lga_name, f.ward_id, f.ward_name;

-- ============ 3-5. LGA, state and election are sums of the level below ============
-- Every figure above is additive, so these are short by construction and cannot drift.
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

-- Starts from `elections`, not from the geography, so an election with no scope set — or one whose
-- geography has not been imported yet — still gets a row and shows up in the admin list with zeros
-- rather than vanishing.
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

-- `authenticated` only, and SELECT only. Never `anon` — these views carry flagged rows.
--
-- The revoke is load-bearing, not belt-and-braces: Supabase's default privileges in schema `public`
-- grant ALL on every newly created table to `anon` as well as `authenticated`, so simply granting
-- to `authenticated` leaves anon holding a grant it was never meant to have. (Verified: before this
-- revoke, `anon` appeared in role_table_grants for all five views.) `security_invoker` means anon's
-- reads still come back with the result columns blanked by RLS, so this was not a live leak — but
-- the grant should never have existed, and it would become one the moment a view here was simple
-- enough for Postgres to make auto-updatable.
revoke all on pu_figures, ward_figures, lga_figures, state_figures, election_figures
  from anon, public, authenticated;
grant select on pu_figures, ward_figures, lga_figures, state_figures, election_figures to authenticated;

-- ============ 6. The footgun, made loud ============
-- A plain view over `results` runs as its owner and bypasses RLS. If any view above lost its
-- `security_invoker` option it would hand flagged results to every role it is granted to, silently.
-- `create or replace view ... with (...)` does set the option, so this should never fire — which is
-- the point: it fails the migration loudly rather than leaking quietly.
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

-- Expected state after running (verification step 5):
--   select relname, reloptions from pg_class
--   where relname in ('pu_figures','ward_figures','lga_figures','state_figures','election_figures');
--     -> all five carry {security_invoker=true}
--   As an admin:  select count(*) from election_figures;   -> one row per election
--   As an agent:  select count(*) from pu_figures where status = 'flagged';
--     -> only rows for their OWN polling unit. Another unit's flagged row must be invisible, and
--        the figures for units they may not read come back null rather than leaking.
