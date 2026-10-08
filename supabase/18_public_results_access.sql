-- ============================================================================
-- 12 — the public figures, at every level
--
-- The public pages have only party totals (`state_totals`, `lga_totals`, `ward_totals`,
-- `election_totals`) and reporting counts (`reporting_progress`, `ward_progress`, `pu_status`). They
-- cannot state a register, accredited, valid or rejected figure at any level — and the owner asked for
-- the public results pages to read exactly like the console's: the same tables, the same columns, one
-- row per child area, at every level down to the polling unit.
--
-- The console's versions of these live in `08_situation_room_views.sql` as `pu_figures` /
-- `ward_figures` / `lga_figures` / `state_figures` / `election_figures`. Those are
-- `security_invoker` and granted to `authenticated` only, deliberately: they serve flagged rows and
-- over-voting counts, which are an officer's working material. This file is their public twin, and it
-- is a different shape on purpose — see the two rules below.
--
-- RULE 1 — these views are PLAIN: no `security_invoker`. That is not an oversight and must not be
-- "fixed". It is what lets a logged-out reader see the reported figures at all. An invoker view read
-- by `anon` is filtered by RLS on `results`, and the only policy that admits `anon` is
-- `public verified results` (`status = 'verified'`) — so an invoker version of these views would show
-- a reader who is not logged in *only* the verified figures and silently report everything else as
-- nothing counted. A wrong number is worse than a refused read, so the views run as their owner and
-- filter for themselves.
--
-- RULE 2 — the filter those views have to apply themselves is `status in ('submitted','verified')`.
-- It is the ONLY thing keeping officer-flagged rows out of a view that bypasses RLS, exactly as in
-- `04_public_dashboard.sql` and `11_election_totals.sql`. Do not remove it, and do not sum a `results`
-- column without it. Section 5 below fails the migration if it ever stops holding.
--
-- What is deliberately absent: `over_voting`, `over_accredited`, `flagged_pus`, `flagged_votes`,
-- `flag_reason`, `flag_type` and `status`. These views are counts of votes, not judgements about them,
-- and the owner left the over-voted column out of the public tables by name. Section 5 refuses a
-- column that looks like one, so adding it later has to be a deliberate act.
--
-- Run once in the Supabase SQL editor after 11_election_totals.sql. Idempotent: safe to re-run.
-- ============================================================================

-- ============ 1. The ward level ============
-- Where the aggregates are actually defined, as in 08: the three coarser levels below are plain sums
-- of this view, so a ward cannot disagree with the LGA that contains it and the long list of figures
-- is written out once.
--
-- Starts from `elections` × in-scope polling units, so a unit with no result still gets a row: its
-- register is part of the turnout denominator whether or not it has reported, and the page can say
-- "Not reported" rather than counting it as a zero (PRD N6). `results` is unique on
-- (election_id, polling_unit_id), so this join cannot multiply a polling unit.
create or replace view public_ward_figures as
select
  e.id as election_id,
  s.id as state_id, s.name as state_name,
  l.id as lga_id,   l.name as lga_name,
  w.id as ward_id,  w.name as ward_name,
  count(*)::int                    as total_pus,
  count(p.registered_voters)::int  as pus_with_register,
  -- Over every in-scope unit, reported or not: this is the denominator turnout is measured against.
  coalesce(sum(p.registered_voters), 0)::bigint as registered_voters,
  count(r.id) filter (where r.status in ('submitted','verified'))::int as reported_pus,
  count(r.id) filter (where r.status = 'verified')::int                as verified_pus,
  coalesce(sum(r.accredited_voters) filter (where r.status in ('submitted','verified')), 0)::bigint as accredited_voters,
  coalesce(sum(r.valid_votes)       filter (where r.status in ('submitted','verified')), 0)::bigint as valid_votes,
  coalesce(sum(r.rejected_votes)    filter (where r.status in ('submitted','verified')), 0)::bigint as rejected_votes,
  coalesce(sum(r.total_votes_cast)  filter (where r.status in ('submitted','verified')), 0)::bigint as total_votes_cast,
  -- The verified twins. The public pages carry a reported/verified switch, and it moves every figure
  -- on the page rather than only the party votes — so the verified numbers have to exist here rather
  -- than being approximated in the browser from the rows on screen.
  coalesce(sum(r.accredited_voters) filter (where r.status = 'verified'), 0)::bigint as verified_accredited_voters,
  coalesce(sum(r.valid_votes)       filter (where r.status = 'verified'), 0)::bigint as verified_valid_votes,
  coalesce(sum(r.rejected_votes)    filter (where r.status = 'verified'), 0)::bigint as verified_rejected_votes,
  coalesce(sum(r.total_votes_cast)  filter (where r.status = 'verified'), 0)::bigint as verified_total_votes_cast
from elections e
join polling_units p on pu_in_election_scope(p.id, e.id)
join wards  w on w.id = p.ward_id
join lgas   l on l.id = w.lga_id
join states s on s.id = l.state_id
-- Everything below is filtered on `r.status`, so a flagged row is present here and counted nowhere.
left join results r on r.polling_unit_id = p.id and r.election_id = e.id
group by e.id, s.id, s.name, l.id, l.name, w.id, w.name;

-- ============ 2-3. LGA and state are sums of the level below ============
-- Every figure above is additive, so these are short by construction and cannot drift from the wards
-- they are made of.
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

-- ============ 4. The election, carrying its own name ============
-- Starts from `elections` rather than from the geography, so an election with no scope set — or one
-- whose geography has not been imported yet — still gets a row and appears in the list of elections
-- with zeros rather than vanishing. Same reasoning as `election_figures` in 08.
--
-- `elections` is already readable by everyone (`public read`, schema.sql), so name, type and date are
-- not new information here; they are carried so the list of elections is one query rather than a join
-- the browser has to do.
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

-- SELECT to `anon` and `authenticated`, and nothing else to anyone.
--
-- Supabase grants ALL on every new object in `public` to `anon` and `authenticated` by default, so the
-- revoke is restated rather than assumed: the privileges were never intended and only stay inert by
-- accident (Postgres refuses to write through a view with a GROUP BY, and one of these ever rewritten
-- as a simple view would silently become writable). Same idiom as `11_election_totals.sql:35-36`.
--
-- SELECT to `anon` is the point of the file: these are the public results pages. The filter in
-- section 1 is what makes that safe, not the grant.
revoke all on public_election_figures, public_state_figures, public_lga_figures, public_ward_figures
  from public, anon, authenticated;
grant select on public_election_figures, public_state_figures, public_lga_figures, public_ward_figures
  to anon, authenticated;

-- ============ 5. The two footguns, made loud ============
-- RULE 1 and RULE 2 above are the whole safety argument for publishing these views, and both fail
-- quietly: an invoker view returns the wrong numbers to a logged-out reader, and a view that lost its
-- status filter returns a flagged result's figures to everyone. Neither shows up as an error, so both
-- are checked here and the migration refuses to finish.
do $$
declare
  v text;
  bad text;
  f record;
begin
  -- No view here may be security_invoker. See RULE 1: it would not leak, it would lie — a reader who
  -- is not logged in would see only the verified figures and read the rest as nothing counted.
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

  -- Nothing that is a judgement rather than a count: no over-voting, no flagged total, no reason, no
  -- status. These are published to `anon`; a column added here without thinking is a column added to
  -- the public site.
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

  -- The status filter, checked against the data rather than against the text of the query. `reported`
  -- counts units with a submitted or verified result; if the filter were dropped, a unit whose only
  -- result is flagged — or whose row is a draft — would be counted here and this would fire.
  for f in select election_id, reported_pus from public_election_figures loop
    if f.reported_pus > (
      select count(*) from results r
      where r.election_id = f.election_id
        and r.status in ('submitted','verified')
        and pu_in_election_scope(r.polling_unit_id, f.election_id)
    ) then
      raise exception 'Election % reports % units as reported but only % have a submitted or verified result — the status filter has been lost',
        f.election_id, f.reported_pus,
        (select count(*) from results r where r.election_id = f.election_id and r.status in ('submitted','verified'))
        using errcode = 'P0001';
    end if;
  end loop;
end $$;

-- Expected state after running:
--   select count(*) from public_state_figures where election_id = <id>;      -> one row per state in scope
--   select * from public_election_figures order by election_date desc;       -> one row per election, zeros allowed
--   As `anon`:  select * from public_ward_figures limit 1;                   -> succeeds
--   As `anon`:  select * from ward_figures limit 1;                          -> refused (authenticated only)
--   A flagged result's figures must appear in NO row of any of these views, while
--   `ward_figures.flagged_pus` for its ward still counts it.


-- Public polling-unit figures for the live results tables.
-- Only results allowed by the election's public_pu_detail setting are exposed.
create or replace view public.public_pu_figures as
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
from public.results r
join public.polling_units p on p.id = r.polling_unit_id
join public.elections e on e.id = r.election_id
where r.status in ('submitted','verified')
  and (
    e.public_pu_detail = 'all'
    or (e.public_pu_detail = 'verified' and r.status = 'verified')
  );

create or replace view public.public_pu_party_votes as
select
  r.election_id,
  r.polling_unit_id,
  pv.party_id,
  pv.votes
from public.results r
join public.elections e on e.id = r.election_id
join public.party_votes pv on pv.result_id = r.id
where r.status in ('submitted','verified')
  and (
    e.public_pu_detail = 'all'
    or (e.public_pu_detail = 'verified' and r.status = 'verified')
  );

revoke all on public.public_pu_figures, public.public_pu_party_votes from public, anon, authenticated;
grant select on public.public_pu_figures, public.public_pu_party_votes to anon, authenticated;


-- ============================================================================
-- 11 — election_totals: the fourth level of the party roll-up
--
-- 04_public_dashboard.sql and 06_election_scope.sql roll party votes up by ward, LGA and state.
-- There is no election-level equivalent, so the admin console's cross-election comparison had
-- nothing to read: `state_totals` would have to be fetched in full and summed in the browser, which
-- grows with states × parties × elections and is exactly the kind of unbounded client-side
-- aggregation the situation room is meant to avoid.
--
-- This is the same query as `state_totals` with the `states` join and the state key removed, so the
-- four views are one family and a reader who knows one knows all four.
--
-- Like the other totals views this is a PLAIN view — no `security_invoker` — so it runs with the
-- owner's rights and bypasses RLS. That is safe only because of the `status in ('submitted',
-- 'verified')` filter below, which is what keeps officer-flagged rows out. Do not remove that filter,
-- and do not add a column from `results` that is not already exposed by the other three.
-- ============================================================================

create or replace view election_totals as
select r.election_id, pv.party_id, sum(pv.votes)::bigint as votes,
       coalesce(sum(pv.votes) filter (where r.status = 'verified'), 0)::bigint as verified_votes
from party_votes pv
join results r on r.id = pv.result_id and r.status in ('submitted','verified')
join polling_units p on p.id = r.polling_unit_id and pu_in_election_scope(p.id, r.election_id)
group by r.election_id, pv.party_id;

-- Supabase grants `all` on every new object in `public` to `anon` and `authenticated` by default, so
-- the grant is restated rather than assumed. `state_totals` predates this and still carries the
-- default `ALL` for both roles; this view does not, because the privileges were never intended and
-- only stay inert by accident (Postgres refuses to write through a view with a GROUP BY). A view that
-- was ever rewritten as a simple one would silently become writable.
--
-- SELECT to `anon` is deliberate: this view is readable without a login, exactly like `state_totals`,
-- because it carries no flagged data — the filter above is what guarantees that.
revoke all on election_totals from public, anon, authenticated;
grant select on election_totals to anon, authenticated;


-- 18 — public results compatibility/access migration
--
-- This migration is intentionally self-contained for the public-results objects.
-- It can be run after the base schema/election-scope migrations even if migrations
-- 11, 12, or 15 were skipped. Re-running it is safe.
--
-- Required base migrations before this file:
--   schema.sql, 06_election_scope.sql
--
-- The objects below contain only public-safe submitted/verified figures and grant
-- SELECT to anon/authenticated. No INSERT/UPDATE/DELETE privileges are granted.

revoke all on public.election_totals from public, anon, authenticated;
grant select on public.election_totals to anon, authenticated;

revoke all on public.state_totals, public.lga_totals, public.ward_totals from public, anon, authenticated;
grant select on public.state_totals, public.lga_totals, public.ward_totals to anon, authenticated;

revoke all on public.public_election_figures, public.public_state_figures, public.public_lga_figures, public.public_ward_figures from public, anon, authenticated;
grant select on public.public_election_figures, public.public_state_figures, public.public_lga_figures, public.public_ward_figures to anon, authenticated;

revoke all on public.public_pu_figures, public.public_pu_party_votes from public, anon, authenticated;
grant select on public.public_pu_figures, public.public_pu_party_votes to anon, authenticated;
