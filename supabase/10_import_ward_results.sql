-- M2 / Part E: import a ward's results from a workbook converted to CSV.
-- Run once after 09_ward_grid.sql. Idempotent: safe to re-run.

-- The other half of this feature is the conversion: no spreadsheet library exists in this project
-- and none is being added (see the plan), so a sheet is turned into CSV by
-- `data/workbook-to-csv.mjs` and the CSV is loaded here. Keeping xlsx parsing out of the browser
-- is not only a bundle-size question — the admin console runs inside the agents' WebView, and a
-- spreadsheet parser there would be the largest thing in the app.
--
-- p_rows: [{
--   "pu_code": "90-01-01-001",
--   "accredited_voters": 459,
--   "rejected_votes": 10,
--   "valid_votes": 435,          -- optional; checked against the party sum when present
--   "party_votes": {"APC": 213, "PDP": 155, "LP": 67}
-- }, ...]

-- Two things this function deliberately does NOT do:
--
--   * It does not trust the sheet's own "total votes cast" column. That is derived arithmetic
--     (valid + rejected) and the results table constrains it, so it is recomputed here. A sheet
--     whose total disagrees is a data-entry bug, and silently storing the disagreement is how a
--     total stops reconciling with its own parts.
--
--   * It does not create parties it has never seen. A typo'd acronym would otherwise become a
--     real party with a handful of votes and no name, and it would be on every ballot form from
--     then on. Unknown acronyms are refused by name instead.
create or replace function import_ward_results(p_election int, p_rows jsonb, p_force boolean default false)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  r record; pvr record;
  rid uuid; pid int; pu int;
  psum bigint; vvalid int; vknown int;
  n_added int := 0; n_updated int := 0; n_requeued int := 0;
  errs text[] := '{}';
  v_locked boolean;
  v_status text;
  v_changed boolean;
begin
  if my_role() <> 'admin' then
    raise exception 'Only admins can import results' using errcode = '42501';
  end if;

  select is_locked into v_locked from elections where id = p_election;
  if not found then
    raise exception 'Unknown election' using errcode = 'P0001';
  end if;
  if v_locked and not coalesce(p_force, false) then
    raise exception 'This election is locked, so its results cannot be imported. Unlock it first, or import with force.'
      using errcode = 'P0001';
  end if;

  -- ============ Pass 1: check everything, write nothing ============
  --
  -- import_polling_units reports the first bad row and stops, which is fine when the client has
  -- already validated the file and the RPC is only a backstop. A workbook is not a file this
  -- console produced, so the failure mode is different: the admin needs to know *which* rows are
  -- wrong before any of them land, or the fix is guesswork against a half-imported ward. So the
  -- whole payload is validated first and the first several problems are reported together.
  for r in
    select * from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
      as x(pu_code text, accredited_voters int, rejected_votes int, valid_votes int, party_votes jsonb)
  loop
    if coalesce(trim(r.pu_code), '') = '' then
      errs := errs || 'A row has no polling unit code';
      continue;
    end if;

    select p.id into pu from polling_units p where p.pu_code = trim(r.pu_code);
    if pu is null then
      errs := errs || format('%s: no polling unit with that code', trim(r.pu_code));
      continue;
    end if;

    -- Catching this here rather than letting the row land is the difference between a result the
    -- situation room shows and one that exists but is invisible to every screen, because the
    -- scope views filter it out.
    if not pu_in_election_scope(pu, p_election) then
      errs := errs || format('%s: this election does not cover that polling unit', trim(r.pu_code));
      continue;
    end if;

    if r.accredited_voters is null or r.accredited_voters < 0 then
      errs := errs || format('%s: accredited voters must be a whole number of 0 or more', trim(r.pu_code));
      continue;
    end if;
    if r.rejected_votes is null or r.rejected_votes < 0 then
      errs := errs || format('%s: rejected votes must be a whole number of 0 or more', trim(r.pu_code));
      continue;
    end if;

    psum := 0;
    for pvr in select key, value from jsonb_each_text(coalesce(r.party_votes, '{}'::jsonb)) loop
      select p.id into pid from parties p where upper(p.acronym) = upper(trim(pvr.key));
      if pid is null then
        errs := errs || format('%s: "%s" is not a party set up in this app', trim(r.pu_code), pvr.key);
        continue;
      end if;
      if pvr.value !~ '^\d+$' then
        errs := errs || format('%s: %s has a vote count that is not a whole number ("%s")', trim(r.pu_code), pvr.key, pvr.value);
        continue;
      end if;
      psum := psum + pvr.value::bigint;
    end loop;

    if r.valid_votes is not null and r.valid_votes <> psum then
      errs := errs || format('%s: the party votes add up to %s but valid votes says %s',
        trim(r.pu_code), psum, r.valid_votes);
    end if;
  end loop;

  if array_length(errs, 1) > 0 then
    raise exception E'Nothing was imported. Fix these rows and try again:\n%',
      (select string_agg('  • ' || t, E'\n') from unnest(errs[1:10]) t)
      || case when array_length(errs, 1) > 10
              then E'\n  …and ' || (array_length(errs, 1) - 10) || ' more.' else '' end
      using errcode = 'P0001';
  end if;

  -- ============ Pass 2: write ============
  for r in
    select * from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
      as x(pu_code text, accredited_voters int, rejected_votes int, valid_votes int, party_votes jsonb)
  loop
    select p.id into pu from polling_units p where p.pu_code = trim(r.pu_code);

    psum := 0;
    for pvr in select key, value from jsonb_each_text(coalesce(r.party_votes, '{}'::jsonb)) loop
      psum := psum + pvr.value::bigint;
    end loop;
    vvalid := psum::int;

    select r2.status,
           (r2.accredited_voters is distinct from r.accredited_voters
            or r2.valid_votes is distinct from vvalid
            or r2.rejected_votes is distinct from r.rejected_votes)
      into v_status, v_changed
      from results r2 where r2.election_id = p_election and r2.polling_unit_id = pu;

    insert into results (election_id, polling_unit_id, accredited_voters, valid_votes, rejected_votes, total_votes_cast)
    values (p_election, pu, r.accredited_voters, vvalid, r.rejected_votes, vvalid + r.rejected_votes)
    on conflict (election_id, polling_unit_id) do update set
      accredited_voters = excluded.accredited_voters,
      valid_votes       = excluded.valid_votes,
      rejected_votes    = excluded.rejected_votes,
      total_votes_cast  = excluded.total_votes_cast
    returning id into rid;

    -- A result that arrives as 'submitted' is what guard_result_write forces on insert, and it is
    -- the right default: an imported figure has not been checked by an officer. But an *existing*
    -- verified or flagged row keeps its status through an update, because the trigger only pins
    -- fields for agents and officers — which means re-importing corrected figures would change
    -- numbers that an officer is on record as having verified. That signature would be a lie, so
    -- a row whose figures moved goes back for review and is counted in `requeued`.
    if v_changed and v_status in ('verified', 'flagged') then
      update results set status = 'submitted', flag_reason = null, flag_type = null where id = rid;
      n_requeued := n_requeued + 1;
    end if;

    delete from party_votes where result_id = rid;
    -- The alias here must not be `pvr`: inside a PL/pgSQL loop whose record is named pvr, a query
    -- alias of the same name makes every `pvr.key` ambiguous (42702).
    insert into party_votes (result_id, party_id, votes)
    select rid, p.id, jv.value::int
    from jsonb_each_text(coalesce(r.party_votes, '{}'::jsonb)) jv
    join parties p on upper(p.acronym) = upper(trim(jv.key));

    if v_status is null then n_added := n_added + 1; else n_updated := n_updated + 1; end if;
  end loop;

  return jsonb_build_object('added', n_added, 'updated', n_updated, 'requeued', n_requeued);
end $$;

revoke execute on function import_ward_results(int, jsonb, boolean) from public, anon;
grant execute on function import_ward_results(int, jsonb, boolean) to authenticated;
