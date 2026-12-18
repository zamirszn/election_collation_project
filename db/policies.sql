-- ============================================================================
-- Row level security policies and object grants.
--
-- These are the policies from the original schema and its later migrations,
-- with the old profile table replaced by `app_users` and the auth helper
-- replaced by `app_uid()`. The role each policy targets is preserved exactly: a
-- policy without a `to` clause applies to PUBLIC (anon and authenticated), while
-- a policy written `to authenticated` is staff-only.
--
-- The Django process connects as the owner and bypasses these policies; every
-- request then does `SET LOCAL ROLE anon|authenticated` so the policy applies to
-- its queries. `my_role()` and the other helpers are SECURITY DEFINER, so they
-- can read `app_users` without the caller needing a grant on it.
-- ============================================================================

-- ============ Enable RLS ============
alter table states          enable row level security;
alter table lgas            enable row level security;
alter table wards           enable row level security;
alter table polling_units   enable row level security;
alter table elections       enable row level security;
alter table parties         enable row level security;
alter table app_users       enable row level security;
alter table results         enable row level security;
alter table party_votes     enable row level security;
alter table result_images   enable row level security;
alter table audit_log       enable row level security;
alter table election_areas  enable row level security;
alter table incidents       enable row level security;
alter table incident_images enable row level security;

-- ============ Reference data ============
-- Readable by everyone, writable by admins. The `admin write` policy is FOR ALL,
-- so it covers insert, update and delete; RLS is what restricts it to admins,
-- not the grant.
do $$
declare t text;
begin
  foreach t in array array['states','lgas','wards','polling_units','parties'] loop
    execute format('drop policy if exists "%1$s public read" on %1$s', t);
    execute format('create policy "%1$s public read" on %1$s for select using (true)', t);
    execute format('drop policy if exists "%1$s admin write" on %1$s', t);
    execute format('create policy "%1$s admin write" on %1$s for all using (my_role() = ''admin'') with check (my_role() = ''admin'')', t);
  end loop;
end $$;

-- Elections: the public read policy was replaced by a scope-aware one. An agent
-- only sees elections that cover their polling unit; every other role sees all.
drop policy if exists "elections public read" on elections;
drop policy if exists "elections read" on elections;
create policy "elections read" on elections for select using (
  my_role() is distinct from 'agent' or pu_in_election_scope(my_pu(), id));

drop policy if exists "elections admin write" on elections;
create policy "elections admin write" on elections for all
  using (my_role() = 'admin') with check (my_role() = 'admin');

-- ============ Users ============
-- A signed-in caller may read their own row; admins manage every row. The row
-- includes the password hash, so this is the one policy worth revisiting if
-- column-level exposure ever matters; authentication itself runs as the owner
-- before the role switch and does not rely on it.
drop policy if exists "own app_user row" on app_users;
create policy "own app_user row" on app_users for select using (id = app_uid());

drop policy if exists "admin app_users" on app_users;
create policy "admin app_users" on app_users for all
  using (my_role() = 'admin') with check (my_role() = 'admin');

-- ============ Results ============
drop policy if exists "agent read own pu" on results;
create policy "agent read own pu" on results for select
  using (my_role() = 'agent' and polling_unit_id = my_pu());

drop policy if exists "agent insert own pu" on results;
create policy "agent insert own pu" on results for insert with check (
  my_role() = 'agent' and polling_unit_id = my_pu() and election_open(election_id));

drop policy if exists "agent update own pu" on results;
create policy "agent update own pu" on results for update
  using (my_role() = 'agent' and polling_unit_id = my_pu() and status in ('submitted','flagged') and election_open(election_id))
  with check (polling_unit_id = my_pu() and election_open(election_id));

drop policy if exists "officer read scope" on results;
create policy "officer read scope" on results for select
  using (pu_in_my_scope(polling_unit_id));

drop policy if exists "officer update scope" on results;
create policy "officer update scope" on results for update
  using (my_role() in ('ward_officer','lga_officer') and pu_in_my_scope(polling_unit_id) and election_open(election_id))
  with check (pu_in_my_scope(polling_unit_id));

drop policy if exists "admin all results" on results;
create policy "admin all results" on results for all
  using (my_role() = 'admin') with check (my_role() = 'admin');

drop policy if exists "public verified results" on results;
create policy "public verified results" on results for select using (status = 'verified');

-- Admin-controlled: do public polling-unit pages show only verified results, or
-- all reported ones? This admits submitted rows only for elections that opted in.
drop policy if exists "public results when election allows all" on results;
create policy "public results when election allows all" on results for select using (
  status in ('submitted','verified')
  and exists (select 1 from elections e where e.id = election_id and e.public_pu_detail = 'all'));

-- ============ Result children ============
-- Child rows follow the parent result's visibility. The subquery runs under the
-- caller's RLS, so it only sees results they may see. An agent may write only
-- while the result is still submitted or flagged: once an officer has verified
-- it, the figures are no longer the agent's to change.
do $$
declare t text;
begin
  foreach t in array array['party_votes','result_images'] loop
    execute format('drop policy if exists "%1$s read" on %1$s', t);
    execute format('create policy "%1$s read" on %1$s for select using (exists (select 1 from results r where r.id = result_id))', t);

    execute format('drop policy if exists "%1$s agent write" on %1$s', t);
    execute format($p$create policy "%1$s agent write" on %1$s for all
      using (my_role() = 'agent' and exists (select 1 from results r where r.id = result_id and r.polling_unit_id = my_pu() and r.status in ('submitted','flagged') and election_open(r.election_id)))
      with check (my_role() = 'agent' and exists (select 1 from results r where r.id = result_id and r.polling_unit_id = my_pu() and r.status in ('submitted','flagged') and election_open(r.election_id)))$p$, t);

    execute format('drop policy if exists "%1$s admin write" on %1$s', t);
    execute format('create policy "%1$s admin write" on %1$s for all using (my_role() = ''admin'') with check (my_role() = ''admin'')', t);
  end loop;
end $$;

-- ============ Audit log ============
-- Admins read only. Rows are written by the SECURITY DEFINER audit trigger, so no
-- caller has an INSERT grant or policy.
drop policy if exists "admin read audit" on audit_log;
create policy "admin read audit" on audit_log for select using (my_role() = 'admin');

-- ============ Election scope ============
drop policy if exists "election_areas public read" on election_areas;
create policy "election_areas public read" on election_areas for select using (true);

drop policy if exists "election_areas admin write" on election_areas;
create policy "election_areas admin write" on election_areas for all
  using (my_role() = 'admin') with check (my_role() = 'admin');

-- ============ Incidents ============
-- NOT PUBLISHED, AND THAT IS THE POINT. An incident is an unreviewed claim, in
-- somebody's own words, sometimes naming people, sometimes with a photograph of
-- them. This table is readable by signed-in staff only: no anon grant, no policy
-- that admits an unauthenticated role. The public results pages say nothing about
-- incidents, exactly as they say nothing about flagged results.
--
-- The reporter may correct their own report while it is still unreviewed. An
-- officer or admin may move it between states; the facts of the report are not
-- theirs to rewrite (guard_incident_write). There is no DELETE policy for anyone:
-- an incident that was filed stays filed, and a report that turned out to be
-- wrong is `dismissed` with a note.
drop policy if exists "agent read own pu incidents" on incidents;
create policy "agent read own pu incidents" on incidents for select to authenticated
  using (my_role() = 'agent' and polling_unit_id = my_pu());

drop policy if exists "officer read scope incidents" on incidents;
create policy "officer read scope incidents" on incidents for select to authenticated
  using (pu_in_my_scope(polling_unit_id));

drop policy if exists "file an incident in scope" on incidents;
create policy "file an incident in scope" on incidents for insert to authenticated
  with check (
    reported_by = app_uid()
    and (
      (my_role() = 'agent' and polling_unit_id = my_pu())
      or pu_in_my_scope(polling_unit_id)
    )
  );

drop policy if exists "reporter update own incident" on incidents;
create policy "reporter update own incident" on incidents for update to authenticated
  using (my_role() = 'agent' and reported_by = app_uid() and status = 'reported')
  with check (polling_unit_id = my_pu());

drop policy if exists "officer review incidents" on incidents;
create policy "officer review incidents" on incidents for update to authenticated
  using (pu_in_my_scope(polling_unit_id));

-- Admins can review every incident and may correct any incident regardless of
-- polling-unit scope.
drop policy if exists "admin edit all incidents" on incidents;
create policy "admin edit all incidents" on incidents for update to authenticated
  using (my_role() = 'admin')
  with check (my_role() = 'admin');

drop policy if exists "incident images read in scope" on incident_images;
create policy "incident images read in scope" on incident_images for select to authenticated
  using (exists (
    select 1 from incidents i
    where i.id = incident_id
      and ((my_role() = 'agent' and i.polling_unit_id = my_pu()) or pu_in_my_scope(i.polling_unit_id))
  ));

drop policy if exists "incident images write own incident" on incident_images;
create policy "incident images write own incident" on incident_images for insert to authenticated
  with check (exists (
    select 1 from incidents i
    where i.id = incident_id
      and i.reported_by = app_uid()
      and ((my_role() = 'agent' and i.polling_unit_id = my_pu()) or pu_in_my_scope(i.polling_unit_id))
  ));

-- ============================================================================
-- Object privileges
--
-- RLS decides which rows and commands a role may use; a GRANT is still required
-- first. These grants mirror the effective privileges the application relied on,
-- but deliberately omit the ones that were only ever inert:
--
--   * anon gets no privilege on app_users, audit_log, incidents or
--     incident_images -- there is no policy that would admit it, and the
--     incidents table must never be published.
--   * authenticated gets no DELETE on incidents or incident_images, because no
--     policy allows one and an incident is not deleted.
--   * writes to reference data are granted to authenticated only; the RLS policy
--     is what narrows them to admins.
-- ============================================================================

-- Reference data.
grant select on states, lgas, wards, polling_units, elections, parties, election_areas
  to anon, authenticated;
grant insert, update, delete on states, lgas, wards, polling_units, elections, parties, election_areas
  to authenticated;

-- Results and their children. Public select policies exist for anon; writes are
-- for signed-in staff, narrowed by RLS.
grant select on results, party_votes, result_images to anon, authenticated;
grant insert, update, delete on results, party_votes, result_images to authenticated;

-- The user table: a caller may read their own row; admins manage all rows.
-- The password hash is deliberately not selectable by either request role.
-- Login authenticates as the owner before SET LOCAL ROLE runs, so it does not
-- need the grant; a caller who is already signed in has no reason to read it.
revoke select on app_users from authenticated;
grant select (
  id, email, phone, full_name, role,
  polling_unit_id, ward_id, lga_id,
  disabled, is_active, is_staff, is_superuser,
  date_joined, last_login
) on app_users to authenticated;
grant insert, update, delete on app_users to authenticated;

-- Audit rows are written by the definer trigger; staff may read them if admin.
grant select on audit_log to authenticated;

-- Incidents are staff-only and are never deleted.
grant select, insert, update on incidents to authenticated;
grant select, insert on incident_images to authenticated;

-- Serial keys on the reference tables, used when an admin imports geography or
-- creates an election. `results` and the incident tables use uuid keys and need
-- no sequence privilege.
grant usage, select on all sequences in schema public to authenticated;
