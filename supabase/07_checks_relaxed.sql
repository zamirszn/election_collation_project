-- M8 / Part A: the two figure checks are recorded, not enforced.
--
-- `total_votes_cast <= accredited_voters` (over-voting) and `accredited_voters > registered_voters`
-- (over-accreditation) were hard blocks. But an agent reading a real sheet can observe either one,
-- and a figure that cannot be recorded is a figure that gets entered wrongly instead. Both are now
-- stored and flagged red: 08_situation_room_views.sql counts them at every level, and never nets an
-- over-vote against an under-vote somewhere else.
--
-- The arithmetic check `total_votes_cast = valid_votes + rejected_votes` is NOT relaxed. That is
-- arithmetic, not a judgement, and it stays.
--
-- Run once in the Supabase SQL editor after 06_election_scope.sql. Idempotent: safe to re-run.

-- ============ 1. Drop the over-voting CHECK, by discovered name ============
-- Both remaining `results` checks are table-level (they reference several columns), so Postgres
-- auto-named them `results_check` and `results_check1` — while the column-level `>= 0` checks are
-- named `results_total_votes_cast_check` and friends. A guessed `drop constraint results_check`
-- could therefore remove the ARITHMETIC guard and leave the over-voting one: the exact opposite of
-- the intent. So find it by what it says, not by what it happens to be called.
do $$
declare cname text;
begin
  select conname into cname
  from pg_constraint
  where conrelid = 'public.results'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ~ 'total_votes_cast\s*<=\s*accredited_voters';
  if cname is not null then
    execute format('alter table public.results drop constraint %I', cname);
    raise notice 'dropped results check constraint "%"', cname;
  end if;
end $$;

-- ============ 2. Over-voting as a stored value, not re-derived per query ============
-- One definition for the ward grid, the roll-ups and the export, matching the sheet's
-- CHECK FOR OVER VOTING column. Negative means under-voted; > 0 means over-voted.
--
-- A stored generated column is computed after before-triggers run, so guard_result_write() — which
-- normalises status/submitted_by on insert and pins the figures against officer edits — never sees
-- a stale or half-computed value.
--
-- Over-accreditation deliberately does NOT get a column: it compares against
-- polling_units.registered_voters, a different table, so it is derived in the views and the RPC
-- instead — and must stay null-safe, since Abia and Benue have no per-unit register at all.
alter table public.results
  add column if not exists over_voting int
  generated always as (total_votes_cast - accredited_voters) stored;

-- Only over-voted rows are ever searched for, and they should be rare.
create index if not exists results_over_voting_idx
  on public.results (election_id) where over_voting > 0;

-- ============ 3. submit_result without the over-accreditation raise ============
-- Body otherwise identical to 06_election_scope.sql's version, including the scope guard (R3/R4).
-- The `select registered_voters into reg` lookup goes with the raise: nothing else in the function
-- needed it, and leaving it behind would read as an enforcement that is no longer there.
create or replace function submit_result(
  p_election_id int, p_accredited int, p_valid int, p_rejected int, p_party_votes jsonb
) returns uuid language plpgsql security invoker set search_path = public as $$
declare pu int := my_pu(); rid uuid; psum bigint;
begin
  if my_role() <> 'agent' or pu is null then
    raise exception 'Only an assigned agent can submit results' using errcode = '42501';
  end if;
  if not election_open(p_election_id) then
    raise exception 'This election is locked' using errcode = 'P0001';
  end if;
  if not pu_in_election_scope(pu, p_election_id) then
    raise exception 'This election does not cover your polling unit' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_each_text(p_party_votes) e where not exists (select 1 from parties where id = e.key::int)) then
    raise exception 'Unknown party in submission' using errcode = 'P0001';
  end if;
  select coalesce(sum(value::bigint), 0) into psum from jsonb_each_text(p_party_votes);
  if psum <> p_valid then
    raise exception 'Party votes (%) must add up to valid votes (%)', psum, p_valid using errcode = 'P0001';
  end if;

  insert into results (election_id, polling_unit_id, accredited_voters, valid_votes, rejected_votes, total_votes_cast)
  values (p_election_id, pu, p_accredited, p_valid, p_rejected, p_valid + p_rejected)
  on conflict (election_id, polling_unit_id) do update set
    accredited_voters = excluded.accredited_voters, valid_votes = excluded.valid_votes,
    rejected_votes = excluded.rejected_votes, total_votes_cast = excluded.total_votes_cast
  returning id into rid;

  delete from party_votes where result_id = rid;
  insert into party_votes (result_id, party_id, votes)
  select rid, key::int, value::int from jsonb_each_text(p_party_votes);
  return rid;
end $$;

revoke execute on function submit_result(int, int, int, int, jsonb) from public, anon;
grant execute on function submit_result(int, int, int, int, jsonb) to authenticated;

-- Expected state after running (verification step 1 — assert both halves, in this order):
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.results'::regclass and contype = 'c' order by conname;
--     -> NO row matching `total_votes_cast <= accredited_voters`   (the over-voting check is gone)
--     -> exactly ONE row matching `total_votes_cast = (valid_votes + rejected_votes)`  (kept)
--   select column_name, is_generated, generation_expression from information_schema.columns
--   where table_name = 'results' and column_name = 'over_voting';
--     -> one row, is_generated = 'ALWAYS'
