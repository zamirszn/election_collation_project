-- 21 — administrators entering a result for a polling unit
--
-- The console could review a result, verify it, flag it, export it and correct a polling unit, but it
-- could not produce one. `submit_result` (07_checks_relaxed.sql) resolves the polling unit from
-- `my_pu()` and refuses outright unless the caller is an agent, so a console user has no way into it.
-- The gap that leaves: the agent's phone died, or the sheet was handed in on paper, or the unit has
-- no agent assigned at all — and the figures exist only on a desk in front of an administrator.
--
-- Nothing here relaxes `submit_result`. An agent still writes only their own unit and still only
-- through that function; this is a second door, opened by a different key.
--
-- Run once in the Supabase SQL editor after 20_public_lga_results_fix.sql. Idempotent.

-- ============ 1. The RPC ============
-- Same body as the live `submit_result` with three deliberate differences, each noted below.
create or replace function admin_submit_result(
  p_election_id int,
  p_polling_unit_id int,
  p_accredited int,
  p_valid int,
  p_rejected int,
  p_party_votes jsonb
) returns uuid language plpgsql security invoker set search_path = public as $$
declare rid uuid; psum bigint;
begin
  if my_role() <> 'admin' then
    raise exception 'Only an administrator can enter results for a polling unit' using errcode = '42501';
  end if;

  -- Difference 1: the unit is an argument, so it has to be checked as one. `my_pu()` could not be
  -- null for an agent who got this far; an id typed into a form very much can be, and it can name a
  -- unit that has since been deleted.
  if not exists (select 1 from polling_units where id = p_polling_unit_id) then
    raise exception 'That polling unit does not exist' using errcode = 'P0001';
  end if;

  -- A locked election is frozen for everyone, the administrator included. They are the one who locked
  -- it, and the Elections page is where they unlock it — which is a decision made on purpose, with the
  -- lock's own warning in front of them, rather than a side effect of saving a form.
  if not election_open(p_election_id) then
    raise exception 'This election is locked' using errcode = 'P0001';
  end if;
  if not pu_in_election_scope(p_polling_unit_id, p_election_id) then
    raise exception 'This election does not cover that polling unit' using errcode = 'P0001';
  end if;

  -- The column checks would catch these too, but as a 23514 the console would have to translate. The
  -- RPC already speaks in sentences for the other refusals.
  if p_accredited < 0 or p_valid < 0 or p_rejected < 0 then
    raise exception 'Vote figures cannot be negative' using errcode = 'P0001';
  end if;

  if exists (select 1 from jsonb_each_text(p_party_votes) e where not exists (select 1 from parties where id = e.key::int)) then
    raise exception 'Unknown party in submission' using errcode = 'P0001';
  end if;
  select coalesce(sum(value::bigint), 0) into psum from jsonb_each_text(p_party_votes);
  if psum <> p_valid then
    raise exception 'Party votes (%) must add up to valid votes (%)', psum, p_valid using errcode = 'P0001';
  end if;

  insert into results (election_id, polling_unit_id, accredited_voters, valid_votes, rejected_votes, total_votes_cast)
  values (p_election_id, p_polling_unit_id, p_accredited, p_valid, p_rejected, p_valid + p_rejected)
  on conflict (election_id, polling_unit_id) do update set
    accredited_voters = excluded.accredited_voters, valid_votes = excluded.valid_votes,
    rejected_votes = excluded.rejected_votes, total_votes_cast = excluded.total_votes_cast,
    -- Difference 2: changed figures go back to 'submitted'.
    --
    -- `verified` is a statement about the numbers that were on the screen when an officer read them,
    -- and it is what the public pages show the world. Replacing those numbers underneath it would
    -- change what the public sees with no review step and no trace on the row — the same reason an
    -- agent's edit resets to 'submitted' (schema.sql:151-154). A `flagged` result is an officer asking
    -- for a correction, so the flag has done its job once the figures change and comes off with it.
    --
    -- `guard_result_write()` is BEFORE UPDATE and pins nothing for an admin, so these values stand.
    status = 'submitted', flag_reason = null, flag_type = null
  returning id into rid;

  delete from party_votes where result_id = rid;
  insert into party_votes (result_id, party_id, votes)
  select rid, key::int, value::int from jsonb_each_text(p_party_votes);
  return rid;
end $$;

revoke execute on function admin_submit_result(int, int, int, int, int, jsonb) from public, anon;
grant execute on function admin_submit_result(int, int, int, int, int, jsonb) to authenticated;

-- Difference 3 is not in the body: `submitted_by` is left alone on a correction. On an insert
-- `guard_result_write()` stamps it with the administrator's id, which is honest — nobody else
-- submitted those figures. On an update it keeps the original agent, because that is whose field
-- report this is; who changed it afterwards is what audit_log is for, and every call here writes
-- there like any other `results` write.

-- ============ 2. The photo ============
-- The agent path uploads the sheet to `result-sheets` as `<pu_code>/<result_id>/<sha256>.jpg`
-- (lib/submit.js), and the only INSERT policy on that bucket requires `my_role() = 'agent'` and the
-- first folder segment to be the agent's own unit (schema.sql:259-263). So without this, an
-- administrator could enter every figure and no photograph — the one thing the verification screen
-- exists to look at.
--
-- The folder convention is kept exactly, so the sheet an administrator uploads is readable by the
-- same policies as the agent's, and `sendAdminResult` reuses `sendSubmission`'s paths.
drop policy if exists "admin upload any pu folder" on storage.objects;
create policy "admin upload any pu folder" on storage.objects for insert to authenticated
with check (bucket_id = 'result-sheets' and my_role() = 'admin');

-- ============ 3. No table policy is needed, and that is worth recording ============
-- `results` already carries `admin all results` (for all using + with check `my_role() = 'admin'`),
-- and the loop at schema.sql:208-216 writes the same for `party_votes` and `result_images`. Admins
-- could always write these tables directly; what did not exist was a function that did it in one
-- transaction with the checks applied. Verified on the live database before writing this file:
--   select policyname, cmd from pg_policies where tablename = 'results' and policyname like '%admin%';
--     -> admin all results | ALL

-- Expected state after running:
--   select proname, pg_get_function_identity_arguments(oid) from pg_proc
--   where proname = 'admin_submit_result';
--     -> admin_submit_result | p_election_id integer, p_polling_unit_id integer, p_accredited integer,
--        p_valid integer, p_rejected integer, p_party_votes jsonb
--   select policyname, cmd from pg_policies
--   where tablename = 'objects' and policyname = 'admin upload any pu folder';
--     -> admin upload any pu folder | INSERT
