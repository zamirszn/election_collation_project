-- ============================================================================
-- Application functions.
--
-- There is no auth schema in this deployment. The signed-in user's id is placed
-- in the transaction-local setting `app.uid` by the Django middleware, and
-- app_uid() reads it. An anonymous request leaves it empty, so app_uid() is null.
--
-- The single user table is `app_users` (created by the Django migrations), not a
-- separate profile table. Helpers that read it are SECURITY DEFINER: app_users
-- has RLS, and a policy must be able to decide what a caller may see without
-- first requiring the caller to see their own row. Every definer helper pins
-- search_path so a caller cannot shadow the tables it reads.
--
-- Functions declared `security invoker` deliberately run as the caller, so RLS
-- still applies to every row they read or write.
-- ============================================================================

-- The id of the signed-in user, or null for an anonymous request.
create or replace function app_uid() returns uuid
language sql stable
as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;

-- ============ Caller identity ============
-- A disabled account keeps its login but resolves to a null role, so every
-- role-based policy, function and view stops matching it at once.
create or replace function my_role() returns text language sql stable security definer set search_path = public
  as $$ select role from app_users where id = app_uid() and not disabled $$;

create or replace function my_pu() returns int language sql stable security definer set search_path = public
  as $$ select polling_unit_id from app_users where id = app_uid() $$;

create or replace function my_ward() returns int language sql stable security definer set search_path = public
  as $$ select ward_id from app_users where id = app_uid() $$;

create or replace function my_lga() returns int language sql stable security definer set search_path = public
  as $$ select lga_id from app_users where id = app_uid() $$;

-- ============ Election scope ============
create or replace function election_open(eid int) returns boolean language sql stable security definer set search_path = public
  as $$ select coalesce((select not is_locked from elections where id = eid), false) $$;

-- Does this election have any scope rows at all?
create or replace function election_has_scope(eid int) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from election_areas where election_id = eid)
$$;

-- Is this polling unit inside the election's scope? No scope rows => every PU is in scope.
create or replace function pu_in_election_scope(pu int, eid int) returns boolean
  language sql stable security definer set search_path = public as $$
  select not election_has_scope(eid)
      or exists (
           select 1
           from polling_units p
           join wards w on w.id = p.ward_id
           join lgas  l on l.id = w.lga_id
           where p.id = pu
             and exists (
               select 1 from election_areas ea
               where ea.election_id = eid
                 and ( (ea.level = 'ward'  and ea.area_id = w.id)
                    or (ea.level = 'lga'   and ea.area_id = l.id)
                    or (ea.level = 'state' and ea.area_id = l.state_id) )
             )
         )
$$;

-- Is this polling unit inside the caller's officer scope?
create or replace function pu_in_my_scope(pu int) returns boolean language sql stable security definer set search_path = public
as $$
  select case my_role()
    when 'admin' then true
    when 'ward_officer' then exists (select 1 from polling_units p where p.id = pu and p.ward_id = my_ward())
    when 'lga_officer' then exists (select 1 from polling_units p join wards w on w.id = p.ward_id where p.id = pu and w.lga_id = my_lga())
    else false end
$$;

-- ============ Audit trail ============
-- The actor is the caller recorded in app.uid, not whatever the client claimed.
-- The forwarding address, when the application records one, is put in the
-- `app.ip` setting; the first address of a comma-separated list is kept.
--
-- The password hash on app_users is never copied into the audit row: admins
-- can read audit_log, and a hash in old_data/new_data would be readable by
-- every admin forever (django-admin included). The column is removed from the
-- JSON before it is stored.
create or replace function audit_trigger() returns trigger language plpgsql security definer set search_path = public as $$
declare
  rec jsonb := to_jsonb(coalesce(new, old));
  old_rec jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  new_rec jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  client_ip text := nullif(split_part(coalesce(current_setting('app.ip', true), ''), ',', 1), '');
begin
  if tg_table_name = 'app_users' then
    old_rec := old_rec - 'password';
    new_rec := new_rec - 'password';
  end if;
  insert into audit_log (actor, action, table_name, record_id, old_data, new_data, ip)
  values (app_uid(), tg_op, tg_table_name,
          coalesce(rec->>'id', rec->>'result_id'),
          old_rec,
          new_rec,
          client_ip);
  return coalesce(new, old);
end $$;

-- ============ Guard what each role may change on a result ============
create or replace function guard_result_write() returns trigger language plpgsql security definer set search_path = public as $$
declare r text := my_role();
begin
  if tg_op = 'INSERT' then
    new.submitted_by := app_uid();
    new.status := 'submitted'; new.flag_reason := null; new.flag_type := null;
  else
    new.updated_at := now();
    if r = 'agent' then
      -- An agent edit puts the result back to "submitted"; it can never self-verify.
      new.status := 'submitted'; new.flag_reason := null; new.flag_type := null;
      new.polling_unit_id := old.polling_unit_id; new.election_id := old.election_id;
    elsif r in ('ward_officer','lga_officer') then
      -- Officers may only change status and flag_reason, never the figures.
      new.accredited_voters := old.accredited_voters; new.valid_votes := old.valid_votes;
      new.rejected_votes := old.rejected_votes; new.total_votes_cast := old.total_votes_cast;
      new.polling_unit_id := old.polling_unit_id; new.election_id := old.election_id;
      new.submitted_by := old.submitted_by;
    end if;
  end if;
  return new;
end $$;

-- ============ Guard what may change on an incident ============
-- On insert the author is the caller, not whatever the client claimed, and a
-- report cannot be filed as already confirmed or dismissed. On update nobody
-- moves a report to another unit or election, and nobody changes who filed it.
-- An agent may correct their own wording while it is still unreviewed, but
-- cannot confirm their own report. An officer or admin judges the report, not
-- rewrite it: changing the state puts the actor on the record. An admin may
-- correct the factual fields and location through the console's edit workflow;
-- the review decision is not changed by that edit.
create or replace function guard_incident_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r text := my_role();
begin
  if tg_op = 'INSERT' then
    new.reported_by := app_uid();
    new.status := 'reported';
    new.review_note := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.created_at := now();
    new.updated_at := now();
    if new.occurred_at is null then new.occurred_at := now(); end if;
  else
    new.updated_at := now();
    new.created_at := old.created_at;
    new.reported_by := old.reported_by;
    new.client_ref := old.client_ref;

    if r = 'admin' then
      -- Admins can correct the factual fields and location, and may review any
      -- incident. A review is a status change (review_incident, or a direct
      -- update): it stamps the reviewer. A plain edit leaves the status and the
      -- review decision exactly as they were.
      if new.status is distinct from old.status then
        new.reviewed_by := app_uid();
        new.reviewed_at := now();
      else
        new.status := old.status;
        new.review_note := old.review_note;
        new.reviewed_by := old.reviewed_by;
        new.reviewed_at := old.reviewed_at;
      end if;
    else
      -- Existing reporter/officer behaviour remains unchanged.
      new.election_id := old.election_id;
      new.polling_unit_id := old.polling_unit_id;
      if r = 'agent' then
        new.status := 'reported';
        new.review_note := null;
        new.reviewed_by := null;
        new.reviewed_at := null;
      else
        new.category := old.category;
        new.severity := old.severity;
        new.description := old.description;
        new.occurred_at := old.occurred_at;
        if new.status is distinct from old.status then
          new.reviewed_by := app_uid();
          new.reviewed_at := now();
        end if;
      end if;
    end if;
  end if;
  return new;
end $$;

-- ============ Agent submission ============
-- Atomic submit. Runs as the caller, so RLS still applies: an agent can only
-- reach their own polling unit, and only while the election is open.
-- p_party_votes is a JSON object: {"<party_id>": votes, ...}
--
-- Over-voting and over-accreditation are deliberately NOT rejected here. Both
-- are observable on a real sheet, and a figure that cannot be recorded is a
-- figure that gets entered wrongly instead. They are stored and flagged (see
-- the generated over_voting column and the figure views) rather than blocked.
-- The arithmetic rule total = valid + rejected is NOT relaxed: that is
-- arithmetic, not a judgement.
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

-- ============ Officer review ============
-- p_action: 'verify' | 'correction' (ask the agent to fix) | 'flag' (raise an issue)
-- p_seen_at is the updated_at the officer reviewed. If the agent changed the
-- result since then, nothing is written, so an officer can never verify figures
-- they did not see.
create or replace function review_result(p_result_id uuid, p_action text, p_reason text, p_seen_at timestamptz)
returns void language plpgsql security invoker set search_path = public as $$
declare rid uuid;
begin
  if my_role() not in ('ward_officer','lga_officer','admin') then
    raise exception 'Only officers can review results' using errcode = '42501';
  end if;
  if p_action not in ('verify','correction','flag') then
    raise exception 'Unknown action' using errcode = 'P0001';
  end if;
  if p_action <> 'verify' and length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Give a reason' using errcode = 'P0001';
  end if;

  update results set
    status = case p_action when 'verify' then 'verified' else 'flagged' end,
    flag_type = case p_action when 'verify' then null when 'correction' then 'correction' else 'issue' end,
    flag_reason = case p_action when 'verify' then null else trim(p_reason) end
  where id = p_result_id and updated_at = p_seen_at
  returning id into rid;

  if rid is null then
    raise exception 'This result changed after you opened it, or its election is locked. Reload to review the latest figures.' using errcode = 'P0001';
  end if;
end $$;

-- ============ Administrator result entry ============
-- A second door into the same calculation, opened by a different key. The agent
-- path resolves the unit from my_pu() and refuses unless the caller is an agent;
-- this one takes the unit as an argument, for the case where the agent's phone
-- died, the sheet was handed in on paper, or the unit has no agent at all.
--
-- Nothing here relaxes submit_result: an agent still writes only their own unit,
-- and only through that function.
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

  -- The unit is an argument, so it has to be checked as one. `my_pu()` could not
  -- be null for an agent who got this far; an id typed into a form very much can
  -- be, and it can name a unit that has since been deleted.
  if not exists (select 1 from polling_units where id = p_polling_unit_id) then
    raise exception 'That polling unit does not exist' using errcode = 'P0001';
  end if;

  -- A locked election is frozen for everyone, the administrator included. They
  -- are the one who locked it, and the Elections page is where they unlock it.
  if not election_open(p_election_id) then
    raise exception 'This election is locked' using errcode = 'P0001';
  end if;
  if not pu_in_election_scope(p_polling_unit_id, p_election_id) then
    raise exception 'This election does not cover that polling unit' using errcode = 'P0001';
  end if;

  -- The column checks would catch these too, but as a 23514 the console would
  -- have to translate. The RPC already speaks in sentences for other refusals.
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
    -- Changed figures go back to 'submitted'.
    --
    -- `verified` is a statement about the numbers that were on the screen when an
    -- officer read them, and it is what the public pages show the world.
    -- Replacing those numbers underneath it would change what the public sees
    -- with no review step and no trace on the row -- the same reason an agent's
    -- edit resets to 'submitted'. A `flagged` result is an officer asking for a
    -- correction, so the flag has done its job once the figures change.
    status = 'submitted', flag_reason = null, flag_type = null
  returning id into rid;

  delete from party_votes where result_id = rid;
  insert into party_votes (result_id, party_id, votes)
  select rid, key::int, value::int from jsonb_each_text(p_party_votes);
  return rid;
end $$;

-- On an update `submitted_by` is left alone on purpose: it keeps the original
-- agent, because that is whose field report this is. On an insert the guard
-- stamps it with the administrator's id, which is honest -- nobody else
-- submitted those figures. Who changed it afterwards is what audit_log records.

-- ============ Geography import ============
-- Bulk import of polling units. Creates missing states / LGAs / wards by name
-- and upserts polling units by pu_code, so re-running the same file is safe.
-- p_rows: [{"state":"Lagos","lga":"Ikeja","ward":"Ward 01","pu_code":"25-10-01-001","pu_name":"Primary School I","registered_voters":1250}, ...]
create or replace function import_polling_units(p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  r record; sid int; lid int; wid int; existed boolean; added int := 0; updated int := 0;
begin
  if my_role() <> 'admin' then
    raise exception 'Only admins can import polling units' using errcode = '42501';
  end if;

  for r in
    select * from jsonb_to_recordset(p_rows)
      as x(state text, lga text, ward text, pu_code text, pu_name text, registered_voters int)
  loop
    begin
      if coalesce(trim(r.state), '') = '' or coalesce(trim(r.lga), '') = ''
         or coalesce(trim(r.ward), '') = '' or coalesce(trim(r.pu_code), '') = ''
         or coalesce(trim(r.pu_name), '') = '' then
        raise exception 'state, lga, ward, pu_code and pu_name are all required';
      end if;

      insert into states (name) values (trim(r.state))
        on conflict (name) do update set name = excluded.name returning id into sid;
      insert into lgas (state_id, name) values (sid, trim(r.lga))
        on conflict (state_id, name) do update set name = excluded.name returning id into lid;
      insert into wards (lga_id, name) values (lid, trim(r.ward))
        on conflict (lga_id, name) do update set name = excluded.name returning id into wid;

      select exists (select 1 from polling_units where pu_code = trim(r.pu_code)) into existed;
      insert into polling_units (ward_id, pu_code, name, registered_voters)
        values (wid, trim(r.pu_code), trim(r.pu_name), r.registered_voters)
        on conflict (pu_code) do update
          set ward_id = excluded.ward_id, name = excluded.name, registered_voters = excluded.registered_voters;

      if existed then updated := updated + 1; else added := added + 1; end if;
    exception when others then
      raise exception 'Row with pu_code "%": %', r.pu_code, sqlerrm using errcode = 'P0001';
    end;
  end loop;

  return jsonb_build_object('added', added, 'updated', updated);
end $$;

-- ============ Ward result import ============
-- Import a ward's results from a workbook/CSV converted to rows.
--
-- p_rows: [{
--   "pu_code": "90-01-01-001",
--   "accredited_voters": 459,
--   "rejected_votes": 10,
--   "valid_votes": 435,          -- optional; checked against the party sum when present
--   "party_votes": {"APC": 213, "PDP": 155, "LP": 67}
-- }, ...]
--
-- Two things this function deliberately does NOT do:
--
--   * It does not trust the sheet's own "total votes cast" column. That is
--     derived arithmetic (valid + rejected) and the results table constrains it,
--     so it is recomputed here. A sheet whose total disagrees is a data-entry
--     bug, and silently storing the disagreement is how a total stops
--     reconciling with its own parts.
--
--   * It does not create parties it has never seen. A typo'd acronym would
--     otherwise become a real party with a handful of votes and no name, and it
--     would be on every ballot form from then on. Unknown acronyms are refused
--     by name instead.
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
  -- import_polling_units reports the first bad row and stops, which is fine when
  -- the client has already validated the file and the RPC is only a backstop. A
  -- workbook is not a file this console produced, so the failure mode is
  -- different: the admin needs to know *which* rows are wrong before any of them
  -- land, or the fix is guesswork against a half-imported ward. So the whole
  -- payload is validated first and the first several problems are reported
  -- together.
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

    -- Catching this here rather than letting the row land is the difference
    -- between a result the situation room shows and one that exists but is
    -- invisible to every screen, because the scope views filter it out.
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

    -- A result that arrives as 'submitted' is what guard_result_write forces on
    -- insert, and it is the right default: an imported figure has not been
    -- checked by an officer. But an *existing* verified or flagged row keeps its
    -- status through an update, because the trigger only pins fields for agents
    -- and officers -- which means re-importing corrected figures would change
    -- numbers that an officer is on record as having verified. That signature
    -- would be a lie, so a row whose figures moved goes back for review and is
    -- counted in `requeued`.
    if v_changed and v_status in ('verified', 'flagged') then
      update results set status = 'submitted', flag_reason = null, flag_type = null where id = rid;
      n_requeued := n_requeued + 1;
    end if;

    delete from party_votes where result_id = rid;
    -- The alias here must not be `pvr`: inside a PL/pgSQL loop whose record is
    -- named pvr, a query alias of the same name makes every `pvr.key` ambiguous
    -- (42702).
    insert into party_votes (result_id, party_id, votes)
    select rid, p.id, jv.value::int
    from jsonb_each_text(coalesce(r.party_votes, '{}'::jsonb)) jv
    join parties p on upper(p.acronym) = upper(trim(jv.key));

    if v_status is null then n_added := n_added + 1; else n_updated := n_updated + 1; end if;
  end loop;

  return jsonb_build_object('added', n_added, 'updated', n_updated, 'requeued', n_requeued);
end $$;

-- ============ Ward grid ============
-- One row per polling unit in a ward, in sheet order, including units that have
-- not reported. The election's scope still applies, so a ward outside the
-- election's scope returns nothing rather than leaking units the election does
-- not cover.
create or replace function ward_results(p_election int, p_ward int)
returns table (
  polling_unit_id int, pu_code text, pu_name text, registered_voters int,
  status text, flag_type text, flag_reason text,
  accredited_voters int, valid_votes int, rejected_votes int, total_votes_cast int,
  over_voting int, over_accredited boolean,
  updated_at timestamptz, party_votes jsonb
) language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
begin
  if my_role() <> 'admin' then
    raise exception 'Only admins can open a ward grid' using errcode = '42501';
  end if;
  return query
  select p.id, p.pu_code, p.name, p.registered_voters,
         coalesce(r.status, 'not_reported'), r.flag_type, r.flag_reason,
         r.accredited_voters, r.valid_votes, r.rejected_votes, r.total_votes_cast,
         r.over_voting,
         -- Null-safe: where no register is published for the unit,
         -- over-accreditation is unknown, not true. A bare
         -- `accredited > registered` would flag every unit in a state that has
         -- no per-unit register at all.
         (r.id is not null and p.registered_voters is not null
            and r.accredited_voters > p.registered_voters),
         r.updated_at,
         -- Keyed by acronym, the same shape export_results uses, so the grid can
         -- read a cell by the party's acronym and the CSV export can reuse it.
         coalesce((select jsonb_object_agg(pa.acronym, pv.votes)
                   from party_votes pv join parties pa on pa.id = pv.party_id
                   where pv.result_id = r.id), '{}'::jsonb)
  from polling_units p
  left join results r on r.polling_unit_id = p.id and r.election_id = p_election
  where p.ward_id = p_ward
    and pu_in_election_scope(p.id, p_election)
  order by p.pu_code;
end $$;

-- ============ Full export ============
-- Unlike the public pages this includes every status (submitted, verified,
-- flagged) and says which one, so nothing is hidden or mixed in silently.
create or replace function export_results(p_election int, p_include_missing boolean default false)
returns table (
  state text, lga text, ward text, pu_code text, pu_name text, registered_voters int,
  status text, flag_reason text, accredited_voters int, valid_votes int, rejected_votes int,
  total_votes_cast int, submitted_at timestamptz, updated_at timestamptz, party_votes jsonb
) language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
begin
  if my_role() <> 'admin' then
    raise exception 'Only admins can export results' using errcode = '42501';
  end if;
  return query
  select s.name, l.name, w.name, p.pu_code, p.name, p.registered_voters,
         coalesce(r.status, 'not_reported'), r.flag_reason,
         r.accredited_voters, r.valid_votes, r.rejected_votes, r.total_votes_cast,
         r.created_at, r.updated_at,
         coalesce((select jsonb_object_agg(pa.acronym, pv.votes)
                   from party_votes pv join parties pa on pa.id = pv.party_id
                   where pv.result_id = r.id), '{}'::jsonb)
  from polling_units p
  join wards w on w.id = p.ward_id
  join lgas l on l.id = w.lga_id
  join states s on s.id = l.state_id
  left join results r on r.polling_unit_id = p.id and r.election_id = p_election
  where p_include_missing or r.id is not null
  order by p.pu_code;
end $$;

-- ============ Import template ============
-- The election's own register: one row per polling unit the election covers,
-- each already carrying its code and enough geography to know which row is
-- which. The admin fills in the figures and nothing else.
create or replace function election_result_template(p_election int)
returns table (
  pu_code text, pu_name text, ward text, lga text, state text, registered_voters int
)
language sql stable security invoker set search_path = public as $$
  select p.pu_code, p.name, w.name, l.name, s.name, p.registered_voters
  from polling_units p
  join wards  w on w.id = p.ward_id
  join lgas   l on l.id = w.lga_id
  join states s on s.id = l.state_id
  where pu_in_election_scope(p.id, p_election)
  -- Zero-padded codes, so the text order is the numeric one. Every level of the
  -- geography is named before the code, because the sheet is filled in a ward at
  -- a time.
  order by s.name, l.name, w.name, p.pu_code
$$;

-- ============ Election scope administration ============
-- p_areas is a JSON array: [{"level":"lga","area_id":3}, ...]. An empty array
-- clears the scope. The whole scope is replaced atomically, and every area is
-- validated before anything is written.
create or replace function set_election_scope(p_election int, p_areas jsonb)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if my_role() <> 'admin' then
    raise exception 'Only admins can set election scope' using errcode = '42501';
  end if;
  if not exists (select 1 from elections where id = p_election) then
    raise exception 'Unknown election' using errcode = 'P0001';
  end if;

  -- Validate every area before writing anything. The JSON key is `level`, which
  -- is the key the console sends; the empty-string/null check is explicit so a
  -- missing level produces this sentence rather than a not-null violation.
  if exists (
    select 1
    from jsonb_to_recordset(coalesce(p_areas, '[]'::jsonb)) as x(level text, area_id int)
    where x.level is null
       or x.level not in ('state','lga','ward')
       or x.area_id is null
       or (x.level = 'state' and not exists (select 1 from states where id = x.area_id))
       or (x.level = 'lga'   and not exists (select 1 from lgas   where id = x.area_id))
       or (x.level = 'ward'  and not exists (select 1 from wards  where id = x.area_id))
  ) then
    raise exception 'Unknown level or area in election scope' using errcode = 'P0001';
  end if;

  delete from election_areas where election_id = p_election;
  insert into election_areas (election_id, level, area_id)
  select p_election, x.level, x.area_id
  from jsonb_to_recordset(coalesce(p_areas, '[]'::jsonb)) as x(level text, area_id int)
  on conflict do nothing;
end $$;

-- ============ Incident review ============
-- Deliberately the same shape as review_result, down to the error codes and the
-- optimistic lock, so an officer who knows one knows the other. p_seen_at is the
-- updated_at of the incident as the reviewer saw it; if it has changed since,
-- nothing is written.
--
-- A dismissal must carry a note. Dismissing somebody's account of violence with
-- no word is precisely the thing that should be impossible; confirming needs no
-- explanation.
create or replace function review_incident(p_incident_id uuid, p_action text, p_note text, p_seen_at timestamptz)
returns void language plpgsql security invoker set search_path = public as $$
declare iid uuid;
begin
  if my_role() not in ('ward_officer','lga_officer','admin') then
    raise exception 'Only officers can review incidents' using errcode = '42501';
  end if;
  if p_action not in ('confirm','dismiss') then
    raise exception 'Unknown action' using errcode = 'P0001';
  end if;
  if p_action = 'dismiss' and length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'Give a reason for dismissing this report' using errcode = 'P0001';
  end if;

  update incidents set
    status = case p_action when 'confirm' then 'confirmed' else 'dismissed' end,
    review_note = nullif(trim(coalesce(p_note, '')), ''),
    reviewed_by = app_uid(),
    reviewed_at = now()
  where id = p_incident_id and updated_at = p_seen_at
  returning id into iid;

  if iid is null then
    raise exception 'This incident changed after you opened it. Reload to review the latest version.' using errcode = 'P0001';
  end if;
end $$;

-- ============ Self-service password change ============
-- Any signed-in, enabled account may change its own password. The policy on
-- app_users only lets admins write rows, so this is SECURITY DEFINER and takes
-- the already-hashed password from Django (make_password) -- the plaintext
-- never reaches the database. The caller cannot name another user: the row is
-- always app_uid().
create or replace function change_own_password(p_password text) returns boolean
language plpgsql security definer set search_path = public as $$
declare uid uuid := app_uid();
begin
  if uid is null then
    raise exception 'Sign in to change your password' using errcode = '42501';
  end if;
  if p_password is null or length(p_password) < 20 then
    raise exception 'The password was not changed' using errcode = 'P0001';
  end if;
  update app_users set password = p_password
  where id = uid and not disabled
  returning id into uid;
  if uid is null then
    raise exception 'This account cannot change its password' using errcode = '42501';
  end if;
  return true;
end $$;

-- ============ Execute privileges ============
-- The helpers above stay executable by PUBLIC: policy expressions call them on
-- every query. The application entry points are restricted to signed-in users;
-- an anonymous caller has no business invoking them.
revoke execute on function submit_result(int, int, int, int, jsonb) from public, anon;
grant execute on function submit_result(int, int, int, int, jsonb) to authenticated;

revoke execute on function review_result(uuid, text, text, timestamptz) from public, anon;
grant execute on function review_result(uuid, text, text, timestamptz) to authenticated;

revoke execute on function admin_submit_result(int, int, int, int, int, jsonb) from public, anon;
grant execute on function admin_submit_result(int, int, int, int, int, jsonb) to authenticated;

revoke execute on function import_polling_units(jsonb) from public, anon;
grant execute on function import_polling_units(jsonb) to authenticated;

revoke execute on function import_ward_results(int, jsonb, boolean) from public, anon;
grant execute on function import_ward_results(int, jsonb, boolean) to authenticated;

revoke execute on function ward_results(int, int) from public, anon;
grant execute on function ward_results(int, int) to authenticated;

revoke execute on function export_results(int, boolean) from public, anon;
grant execute on function export_results(int, boolean) to authenticated;

revoke execute on function election_result_template(int) from public, anon;
grant execute on function election_result_template(int) to authenticated;

revoke execute on function set_election_scope(int, jsonb) from public, anon;
grant execute on function set_election_scope(int, jsonb) to authenticated;

revoke execute on function review_incident(uuid, text, text, timestamptz) from public, anon;
grant execute on function review_incident(uuid, text, text, timestamptz) to authenticated;

revoke execute on function change_own_password(text) from public, anon;
grant execute on function change_own_password(text) to authenticated;
