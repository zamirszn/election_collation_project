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
