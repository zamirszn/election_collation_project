-- ============================================================================
-- 13 — incidents at a polling unit
--
-- Results are the only thing this platform records about a polling unit, and everything that goes
-- wrong on the day has nowhere to go. The nearest thing today is a *flagged result*: `results.flag_type`
-- ('issue' | 'correction'), set by `review_result` (03_officer_review.sql). That is a judgement about
-- the quality of figures somebody already submitted. It cannot express a ballot box snatched before
-- any figure exists, it holds no photo of the scene, it belongs to a result rather than to a unit, and
-- a unit can have exactly one. An incident is a different thing: an event, recorded against a
-- polling unit, of which there may be none or several.
--
-- ============================ NOT PUBLISHED, AND THAT IS THE POINT ============================
-- An incident is an unreviewed claim, in somebody's own words, sometimes naming people, sometimes
-- with a photograph of them. This table is readable by signed-in staff only: no `anon` grant, no
-- policy that admits an unauthenticated role, and no public read policy on its photo bucket. The
-- console shows incidents; the public results pages say nothing about them whatsoever, exactly as
-- they say nothing about flagged results. Section 8 fails the migration if that ever stops being true.
--
-- Run once in the Supabase SQL editor after 12_public_figures.sql. Idempotent: safe to re-run.
-- ============================================================================

-- ============ 1. The table ============
-- Note what is NOT here: a unique constraint. `results` is unique on (election_id, polling_unit_id),
-- and an incident deliberately is not. One event — a box snatched in front of a crowd — can be
-- reported by several people who were all there, and each report is a real thing a person saw. Which
-- of them are the same event is a judgement for a reviewer, not for a constraint.
--
-- `guard_incident_write()` below, not the client, decides `reported_by` and the initial `status`.
create table if not exists incidents (
  id uuid primary key default gen_random_uuid(),
  election_id int not null references elections,
  polling_unit_id int not null references polling_units,
  reported_by uuid references profiles,
  -- The sending device's own name for this report. `results` gets retry-safety for free: a unit has
  -- one result and `submit_result` upserts on (election_id, polling_unit_id). An incident deliberately
  -- has no such key — several people may report one event, and each report is real — so the sender
  -- supplies one, and the unique index below is what stops a queue retrying a lost response into a
  -- second copy of the same report. A report filed by hand carries none; nulls never collide.
  client_ref uuid,
  -- The categories are the ones election observers actually report, rather than invented here: see
  -- the docblock on the console list page for the sources. Adding one is a one-line migration.
  category text not null check (category in (
    'violence',                   -- violence, thuggery, armed attack
    'intimidation',               -- voter intimidation or harassment
    'ballot_snatching',           -- snatching or destruction of ballot papers and materials
    'vote_buying',                -- inducement of voters
    'bvas_failure',               -- the accreditation machine malfunctioned or failed
    'late_materials',             -- officials or materials arrived late
    'material_shortage',          -- materials missing or insufficient
    'result_manipulation',        -- figures falsified or altered
    'observer_obstruction',       -- agents or observers obstructed or attacked
    'accreditation_irregularity', -- voting without accreditation, or denied though on the register
    'security_interference',      -- security agents acting outside their duty
    'other'
  )),
  -- Three levels, because the reports distinguish a death from a late ballot box and a list that
  -- cannot be read in order of seriousness is not much use while counting is going on.
  severity text not null default 'serious' check (severity in ('minor','serious','critical')),
  description text not null check (length(btrim(description)) >= 10),
  -- When it happened, which is not when it was written down. Defaults to now.
  occurred_at timestamptz not null default now(),
  status text not null default 'reported' check (status in ('reported','confirmed','dismissed')),
  review_note text,
  reviewed_by uuid references profiles,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists incidents_pu_idx on incidents (election_id, polling_unit_id);
create index if not exists incidents_review_idx on incidents (status, created_at desc);
-- What makes `sendIncident` safe to run twice. See `client_ref` above.
create unique index if not exists incidents_client_ref_idx on incidents (client_ref);

-- The photos, shaped like `result_images` so the upload path and the integrity check already written
-- for result sheets are the ones this uses — with one addition. `result_images` has no uniqueness
-- rule at all, which is survivable for a sheet uploaded once from a console and is not survivable
-- here: paths are content-addressed, so the same photo re-sent after a lost response is the same path,
-- and without this a retry leaves a second row pointing at the one object. `sendIncident` relies on the
-- 23505 this raises.
create table if not exists incident_images (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references incidents on delete cascade,
  storage_path text not null,
  sha256 text,
  uploaded_at timestamptz not null default now(),
  unique (incident_id, storage_path)
);

create index if not exists incident_images_incident_idx on incident_images (incident_id);

-- ============ 2. Row-level security ============
-- Reuses `my_role()`, `my_pu()` and `pu_in_my_scope()` (schema.sql). `pu_in_my_scope` already returns
-- true for an admin, so the officer policies cover admins without saying so twice. There is no delete
-- policy for anyone: an incident that was filed stays filed, and a report that turned out to be wrong
-- is `dismissed` with a note — which is the record an audit wants anyway.
alter table incidents enable row level security;
alter table incident_images enable row level security;

drop policy if exists "agent read own pu incidents" on incidents;
create policy "agent read own pu incidents" on incidents for select to authenticated
  using (my_role() = 'agent' and polling_unit_id = my_pu());

drop policy if exists "officer read scope incidents" on incidents;
create policy "officer read scope incidents" on incidents for select to authenticated
  using (pu_in_my_scope(polling_unit_id));

drop policy if exists "file an incident in scope" on incidents;
create policy "file an incident in scope" on incidents for insert to authenticated
  with check (
    reported_by = auth.uid()
    and (
      (my_role() = 'agent' and polling_unit_id = my_pu())
      or pu_in_my_scope(polling_unit_id)
    )
  );

-- The reporter may correct their own report while it is still unreviewed.
drop policy if exists "reporter update own incident" on incidents;
create policy "reporter update own incident" on incidents for update to authenticated
  using (my_role() = 'agent' and reported_by = auth.uid() and status = 'reported')
  with check (polling_unit_id = my_pu());

-- An officer or admin may move it between states. What they may change is narrowed by the trigger
-- below: the facts of the report are not theirs to edit.
drop policy if exists "officer review incidents" on incidents;
create policy "officer review incidents" on incidents for update to authenticated
  using (pu_in_my_scope(polling_unit_id));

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
      and i.reported_by = auth.uid()
      and ((my_role() = 'agent' and i.polling_unit_id = my_pu()) or pu_in_my_scope(i.polling_unit_id))
  ));

-- ============ 3. The guard: who wrote this, and what may be changed later ============
-- Same shape as `guard_result_write` (schema.sql:137-165). Two jobs.
--
-- On insert: the author is the caller, not whatever the client claimed, and a report cannot be filed
-- as already confirmed or dismissed.
--
-- On update: nobody moves a report to another unit or election, and nobody changes who filed it. An
-- agent may fix their own wording or an earlier wrong category while it is still unreviewed, but
-- cannot confirm their own report. An officer or admin judges the report — they do not rewrite it:
-- the category, the severity, the words and the time are what somebody saw, and editing them would
-- leave no trace of what was actually reported. Changing the state puts the actor on the record.
create or replace function guard_incident_write() returns trigger language plpgsql security definer set search_path = public as $$
declare r text := my_role();
begin
  if tg_op = 'INSERT' then
    new.reported_by := auth.uid();
    new.status := 'reported';
    new.review_note := null; new.reviewed_by := null; new.reviewed_at := null;
    new.created_at := now(); new.updated_at := now();
    if new.occurred_at is null then new.occurred_at := now(); end if;
  else
    new.updated_at := now();
    new.created_at := old.created_at;
    new.election_id := old.election_id;
    new.polling_unit_id := old.polling_unit_id;
    new.reported_by := old.reported_by;
    new.client_ref := old.client_ref;
    if r = 'agent' then
      new.status := 'reported';
      new.review_note := null; new.reviewed_by := null; new.reviewed_at := null;
    else
      new.category := old.category;
      new.severity := old.severity;
      new.description := old.description;
      new.occurred_at := old.occurred_at;
      if new.status is distinct from old.status then
        new.reviewed_by := auth.uid();
        new.reviewed_at := now();
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists incidents_guard on incidents;
create trigger incidents_guard before insert or update on incidents
  for each row execute function guard_incident_write();

-- ============ 4. Reviewing one: confirm or dismiss ============
-- Deliberately the same shape as `review_result` (03_officer_review.sql:31-55), down to the error
-- codes and the optimistic lock, so an officer who knows one knows the other. `p_seen_at` is the
-- `updated_at` of the incident as the reviewer saw it; if it has changed since, nothing is written.
--
-- A dismissal must carry a note. Dismissing somebody's account of violence with no word is precisely
-- the thing that should be impossible; confirming needs no explanation.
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
    reviewed_by = auth.uid(),
    reviewed_at = now()
  where id = p_incident_id and updated_at = p_seen_at
  returning id into iid;

  if iid is null then
    raise exception 'This incident changed after you opened it. Reload to review the latest version.' using errcode = 'P0001';
  end if;
end $$;

revoke execute on function review_incident(uuid, text, text, timestamptz) from public, anon;
grant execute on function review_incident(uuid, text, text, timestamptz) to authenticated;

-- ============ 5. Audit ============
-- The generic trigger already written for results (schema.sql:119-135); it keys on `rec->>'id'`, so
-- nothing needs adapting. A dismissal is then attributable like every other act in this system.
drop trigger if exists audit_incidents on incidents;
create trigger audit_incidents after insert or update or delete on incidents
  for each row execute function audit_trigger();

drop trigger if exists audit_incident_images on incident_images;
create trigger audit_incident_images after insert or update or delete on incident_images
  for each row execute function audit_trigger();

-- ============ 6. Realtime ============
-- An incident is something somebody needs to see now, not up to twenty seconds from now. Guarded,
-- because `alter publication ... add table` errors on a table already in the publication and this
-- file promises to be re-runnable.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'incidents'
  ) then
    alter publication supabase_realtime add table incidents;
  end if;
end $$;

-- ============ 7. Storage: a private bucket for the photos ============
-- Private, with no policy for `anon` anywhere. Created here rather than by hand in the dashboard (the
-- way `result-sheets` was) so this file is the whole feature.
--
-- The object key keeps the convention `result-sheets` already uses — <pu_code>/<incident_id>/<sha256>.jpg
-- — so the policies below are the ones in schema.sql:257-274 with the bucket swapped, and the first
-- folder segment identifies the polling unit in both.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('incident-photos', 'incident-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "agent upload own pu incident photos" on storage.objects;
create policy "agent upload own pu incident photos" on storage.objects for insert to authenticated
with check (
  bucket_id = 'incident-photos' and my_role() = 'agent'
  and (storage.foldername(name))[1] = (select pu_code from polling_units where id = my_pu())
);

drop policy if exists "agent read own pu incident photos" on storage.objects;
create policy "agent read own pu incident photos" on storage.objects for select to authenticated
using (
  bucket_id = 'incident-photos' and my_role() = 'agent'
  and (storage.foldername(name))[1] = (select pu_code from polling_units where id = my_pu())
);

drop policy if exists "officer incident photos in scope" on storage.objects;
create policy "officer incident photos in scope" on storage.objects for insert to authenticated
with check (
  bucket_id = 'incident-photos' and my_role() in ('ward_officer','lga_officer','admin')
  and pu_in_my_scope((select id from polling_units where pu_code = (storage.foldername(name))[1]))
);

drop policy if exists "officer read scope incident photos" on storage.objects;
create policy "officer read scope incident photos" on storage.objects for select to authenticated
using (
  bucket_id = 'incident-photos' and my_role() in ('ward_officer','lga_officer','admin')
  and pu_in_my_scope((select id from polling_units where pu_code = (storage.foldername(name))[1]))
);

-- The privileges are restated rather than assumed: Supabase grants ALL on every new table in `public`
-- to `anon` as well as `authenticated` by default (see the note in 08_situation_room_views.sql:167-175),
-- so the revoke is what removes a grant that was never intended. No DELETE grant: there is no policy
-- that would let anyone use it, and an incident is not deleted.
revoke all on incidents, incident_images from public, anon;
grant select, insert, update on incidents to authenticated;
grant select, insert on incident_images to authenticated;

-- ============ 8. The footgun, made loud ============
-- Everything above rests on this being unpublished, and every way of getting that wrong is silent: a
-- stray default grant, or a storage policy written without its role check, would put unreviewed
-- allegations and photographs of identifiable people on the open internet with no error raised
-- anywhere. So the migration refuses to finish instead.
do $$
declare bad text;
begin
  if to_regrole('anon') is not null then
    if has_table_privilege('anon', 'public.incidents', 'select')
       or has_table_privilege('anon', 'public.incidents', 'insert')
       or has_table_privilege('anon', 'public.incidents', 'update')
       or has_table_privilege('anon', 'public.incident_images', 'select') then
      raise exception 'Role anon holds a privilege on the incidents tables, which are never published'
        using errcode = 'P0001';
    end if;
  end if;

  select string_agg(p.policyname, ', ') into bad
  from pg_policies p
  where p.schemaname = 'storage' and p.tablename = 'objects'
    and 'anon' = any(p.roles)
    and (coalesce(p.qual, '') like '%incident-photos%' or coalesce(p.with_check, '') like '%incident-photos%');
  if bad is not null then
    raise exception 'Storage policy on incident-photos admits anon: %', bad using errcode = 'P0001';
  end if;
end $$;

-- Expected state after running, worth checking directly rather than by reading this file:
--   As `anon`:  select * from incidents;                        -> nothing (no policy admits it)
--   As `anon`:  select * from storage.objects where bucket_id = 'incident-photos';  -> nothing
--   As an agent: insert an incident for their OWN polling unit -> succeeds
--   As an agent: the same for another polling unit             -> refused
--   As a ward officer: incidents for units outside their ward  -> invisible
--   review_incident(id, 'dismiss', '', <updated_at>)           -> refused, "Give a reason"
--   review_incident(id, 'dismiss', 'the agent misread it', <stale updated_at>) -> refused, reload
