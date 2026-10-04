-- Feature 3: officer review (verify / flag / request correction).
-- Run once in the Supabase SQL editor, after 02_agent_submit.sql.

alter table results add column if not exists flag_type text check (flag_type in ('issue','correction'));

-- Same guard as before, now also clearing flag_type when an agent edits.
create or replace function guard_result_write() returns trigger language plpgsql security definer set search_path = public as $$
declare r text := my_role();
begin
  if tg_op = 'INSERT' then
    new.submitted_by := auth.uid();
    new.status := 'submitted'; new.flag_reason := null; new.flag_type := null;
  else
    new.updated_at := now();
    if r = 'agent' then
      new.status := 'submitted'; new.flag_reason := null; new.flag_type := null;
      new.polling_unit_id := old.polling_unit_id; new.election_id := old.election_id;
    elsif r in ('ward_officer','lga_officer') then
      new.accredited_voters := old.accredited_voters; new.valid_votes := old.valid_votes;
      new.rejected_votes := old.rejected_votes; new.total_votes_cast := old.total_votes_cast;
      new.polling_unit_id := old.polling_unit_id; new.election_id := old.election_id;
      new.submitted_by := old.submitted_by;
    end if;
  end if;
  return new;
end $$;

-- p_action: 'verify' | 'correction' (ask the agent to fix) | 'flag' (raise an issue)
-- p_seen_at is the updated_at the officer reviewed. If the agent changed the result
-- since then, nothing is written, so an officer can never verify figures they did not see.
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

revoke execute on function review_result(uuid, text, text, timestamptz) from public, anon;
grant execute on function review_result(uuid, text, text, timestamptz) to authenticated;
