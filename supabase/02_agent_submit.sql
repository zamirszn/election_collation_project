-- Feature 2: atomic result submission + tighter agent write rules.
-- Run once in the Supabase SQL editor, after schema.sql.

-- 1. Agents must not touch party votes / images once a result is verified.
drop policy "party_votes agent write" on party_votes;
drop policy "result_images agent write" on result_images;
create policy "party_votes agent write" on party_votes for all
  using (my_role() = 'agent' and exists (select 1 from results r where r.id = result_id and r.polling_unit_id = my_pu() and r.status in ('submitted','flagged') and election_open(r.election_id)))
  with check (my_role() = 'agent' and exists (select 1 from results r where r.id = result_id and r.polling_unit_id = my_pu() and r.status in ('submitted','flagged') and election_open(r.election_id)));
create policy "result_images agent write" on result_images for all
  using (my_role() = 'agent' and exists (select 1 from results r where r.id = result_id and r.polling_unit_id = my_pu() and r.status in ('submitted','flagged') and election_open(r.election_id)))
  with check (my_role() = 'agent' and exists (select 1 from results r where r.id = result_id and r.polling_unit_id = my_pu() and r.status in ('submitted','flagged') and election_open(r.election_id)));

-- 2. One image row per stored file, so retries cannot duplicate.
create unique index if not exists result_images_path_key on result_images (storage_path);

-- 3. Atomic submit. Runs as the caller, so RLS still applies.
-- p_party_votes is a JSON object: {"<party_id>": votes, ...}
create or replace function submit_result(
  p_election_id int, p_accredited int, p_valid int, p_rejected int, p_party_votes jsonb
) returns uuid language plpgsql security invoker set search_path = public as $$
declare pu int := my_pu(); reg int; rid uuid; psum bigint;
begin
  if my_role() <> 'agent' or pu is null then
    raise exception 'Only an assigned agent can submit results' using errcode = '42501';
  end if;
  if not election_open(p_election_id) then
    raise exception 'This election is locked' using errcode = 'P0001';
  end if;
  -- Superseded by 07_checks_relaxed.sql: over-accreditation is now recorded and flagged rather than
  -- blocked, and that file replaces this whole function. Kept as applied history.
  select registered_voters into reg from polling_units where id = pu;
  if reg is not null and p_accredited > reg then
    raise exception 'Accredited voters cannot exceed registered voters' using errcode = 'P0001';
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
