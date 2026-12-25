# Database baseline (PostgreSQL, Django-owned schema)

This directory is the SQL baseline for the Django rewrite. It is the original
Supabase schema and its layered migrations, collapsed into the latest definition
of every object, with the Supabase pieces removed:

- no `auth` schema and no `auth.users`; the single user table is `app_users`
- `auth.uid()` is replaced by `app_uid()`, which reads the transaction-local
  `app.uid` setting
- `profiles` is replaced by `app_users`
- no `storage` schema, bucket rows or object policies
- no `supabase_realtime` publication
- no tables are created here; the Django migrations own the schema
- these five files do not seed parties; load the INEC register from the old
  `seed_parties.sql` through a Django fixture or data migration

All files are idempotent and safe to re-run, except that the verification
blocks in `views.sql` deliberately raise if a safety property was lost.

## Apply order

Run after `manage.py migrate` has created the tables (the grants and policies
need the tables, and the owner of the objects must be the Django connection
user):

1. `roles.sql` -- creates `anon` and `authenticated`, grants schema usage, and
   makes the current (owner) role a member of both. Safe to run before the
   migrations too; it touches no table.
2. `functions.sql` -- helpers, RPCs and execute privileges.
3. `views.sql` -- all views in dependency order, plus view privileges.
4. `triggers.sql` -- guards and audit triggers.
5. `policies.sql` -- enables RLS, creates every policy, and grants table and
   sequence privileges to `anon` / `authenticated`.

`functions.sql` must precede `views.sql` (`pu_in_election_scope` and
`my_role` are used by the views) and `triggers.sql` (the trigger functions).
`policies.sql` can go last because nothing else depends on a policy existing.

Run all five as the database owner. `roles.sql` grants membership to
`current_user`, so running it as a separate superuser would make the wrong role
a member.

## Assumptions

- PostgreSQL 16, schema `public`, and `pgcrypto` is not required.
  `gen_random_uuid()` is built in from PostgreSQL 13; no table default is
  created here anyway.
- The Django migrations create every table and column these files reference,
  including the generated `results.over_voting` column. See "Schema the SQL
  expects" below.
- The Django connection role owns the tables. It bypasses RLS as owner; the
  request middleware then runs `SET LOCAL ROLE anon|authenticated` and sets
  `app.uid` for the transaction. The connection role also needs `CREATEROLE`
  (or superuser) the first time `roles.sql` runs, to create the two roles.
  On PostgreSQL 16 a non-superuser `CREATEROLE` role (Render's managed
  Postgres) gets only `ADMIN OPTION` on the roles it creates, not `SET OPTION`,
  so `SET ROLE` fails until the explicit `GRANT ... WITH SET TRUE` in
  `roles.sql` runs; the file therefore always grants and never skips.
- `app.ip` may be set by the application (for example from
  `X-Forwarded-For`). The audit trigger records the first address if it is set
  and NULL otherwise. The current middleware does not set it yet.
- Uploaded files live on disk and are authorised by Django. `result_images`
  and `incident_images` keep their `storage_path` columns as content-addressed
  references, but there are no `storage.objects` policies in this database.
- `app_users` is the Django custom user model with the columns listed in the
  rewrite plan. There are no foreign keys from `results` or `incidents` to
  `auth.users`.

### Schema the SQL expects

These are table-level facts that the Django migrations must reproduce. They are
not created here, but a function or view below will fail without them:

- `results`: unique `(election_id, polling_unit_id)`; status check
  `submitted|verified|flagged`; `flag_type` check `issue|correction`; the
  arithmetic check `total_votes_cast = valid_votes + rejected_votes`; a
  generated column `over_voting int generated always as
  (total_votes_cast - accredited_voters) stored`. The old over-voting check
  `total_votes_cast <= accredited_voters` must NOT be recreated.
- `elections`: `public_pu_detail text not null default 'verified'` with check
  `verified|all`; `is_locked`.
- `election_areas`: `(election_id, level, area_id)` with level check
  `state|lga|ward`.
- `incidents`: `client_ref uuid`, `title text not null default 'Incident
  report'`, `category`/`severity`/`description`/`occurred_at` nullable, status
  check `reported|confirmed|dismissed`, and the severity/category checks.
- `incident_images`: unique `(incident_id, storage_path)`.
- `result_images`: unique `storage_path` (one row per stored file, so retries
  cannot duplicate).
- Indexes worth carrying over: `results(polling_unit_id)`,
  `results(election_id, status)`, `results(election_id) where over_voting > 0`,
  `polling_units(ward_id)`, `wards(lga_id)`, `lgas(state_id)`,
  `incidents(election_id, polling_unit_id)`, `incidents(status, created_at)`,
  `audit_log(created_at desc)`, `audit_log(table_name, id desc)`.

The migrations must not use `FORCE ROW LEVEL SECURITY` on any table. The plain
public views and the public incident view rely on their owner (the Django
connection role) bypassing RLS; forcing RLS on the owner would make those views
return the wrong numbers or nothing.

## Behaviours that are easy to get wrong

**Over-voting is per polling unit and is never netted.** `over_voting` is a
stored generated column (`total cast - accredited`) on `results`, and the figure
views expose it per unit. `ward_figures` and its parents report
`over_voting_pus` (a count of affected units) and `over_voting_votes` (the sum
of the positive excesses), never a signed net. A sheet's TOTAL row nets the
check, so one over-voted unit can be hidden by an under-voted unit elsewhere;
these counts cannot cancel.

**Over-voting and over-accreditation are recorded, not blocked.**
`submit_result`, `admin_submit_result` and `import_ward_results` do not reject
`total_votes_cast > accredited_voters` or `accredited_voters >
registered_voters`. The old `check (total_votes_cast <= accredited_voters)` is
gone, and the over-voting index is partial on `over_voting > 0`.

**The arithmetic rule is still enforced.**
`total_votes_cast = valid_votes + rejected_votes` remains a table check, and
every write path computes the total as `valid + rejected` rather than trusting
the sheet's total column. Valid votes must also equal the sum of party votes.

**Officer-flagged rows are excluded from totals.** Every total and public view
filters `status in ('submitted','verified')`. A `flagged` row is counted in
`ward_figures.flagged_pus` / `flagged_votes` (and its parents) so a ward is not
made to look finished, but its figures are in no total and in no public view.
The plain views bypass RLS, so that status filter is the only thing keeping
flagged rows out; do not remove it and do not sum a `results` column without it.
`views.sql` raises if the filter is lost.

**A unit with no published register is never flagged as over-accredited.**
Over-accreditation is `registered_voters is not null and accredited_voters >
registered_voters`. Written as a bare `accredited > registered`, every unit in a
state with no per-unit register would be flagged red. The same null-safe form is
used in `pu_figures` and `ward_results`.

**Flagged is not the same as over-voted.** An officer flag excludes a row from
totals; an over-voted row is a real figure and stays in, marked red. A correction
flag (`flag_type = 'correction'`) is an officer asking the agent to fix the
figures.

**The public figure views are deliberately plain, not `security_invoker`.**
An invoker view read by `anon` is filtered by RLS to the `public verified
results` policy and would show a logged-out reader only verified figures, while
silently reading everything else as nothing counted. The console figure views
(`pu_figures` ... `election_figures`) are the opposite: they serve flagged rows
and over-voting counts, so they are `security_invoker = true` and granted to
`authenticated` only. `views.sql` checks both properties and refuses to finish
if either is lost (S10).

**Scope is applied everywhere.** `election_areas` may limit an election to
states, LGAs or wards; no rows means every polling unit is in scope.
`pu_in_election_scope` is used by every total, progress and figure view and by
the import functions. An election with no scope rows still appears in
`reporting_progress` / `*_election_figures` (with zero totals if its geography
has not been imported) rather than vanishing.

**A disabled user keeps a login but loses every role.** `my_role()` returns
NULL when `app_users.disabled`, so every role policy stops matching. Only
`my_role()` needs the check; it is not repeated in each policy.

**The guards decide authorship and pin fields, not the clients.**
`guard_result_write` stamps `submitted_by` from `app_uid()` on insert, forces
`submitted`/clears flags, and on update lets an agent edit only their own unit
and an officer change only status/flag fields, never the figures.
`guard_incident_write` stamps the reporter, blocks moving a report to another
unit/election, and lets an admin correct factual fields while preserving the
review decision when the edit does not change the status. A review (any role
changing `status`, normally through `review_incident`) stamps `reviewed_by` and
`reviewed_at`. An admin result correction resets a verified/flagged row to
`submitted`.

**Reviews use an optimistic lock.** `review_result` and `review_incident` take
the `updated_at` the reviewer saw and write nothing if it has changed. This is
what stops an officer verifying figures they did not see. A dismissal or flag
must carry a reason.

**Imports refuse rather than guess.** `import_ward_results` validates the whole
payload before writing, refuses unknown party acronyms instead of creating them,
recomputes valid votes from the party columns, refuses units outside the
election's scope, and re-queues an existing verified/flagged row whose figures
changed (`requeued`). `import_polling_units` creates missing states/LGAs/wards
by name and upserts by `pu_code`; re-running the same file is safe.

**Incidents are never public.** There is no anon grant or policy on `incidents`
or `incident_images`, and no DELETE policy for anyone. `public_confirmed_incidents`
is the only public path and exposes confirmed rows only, without reporter or
review metadata. `policies.sql` grants anon nothing on those tables, and
`views.sql` checks the public view for private columns.

**Updates to a result and an incident are audited.**
`audit_trigger` is SECURITY DEFINER, stamps `app_uid()` as the actor and reads
`app.ip` if set. `audit_app_users` is the renamed profile audit trigger; note
that Django's `last_login` writes will also be audited, which may be noisier
than the old profile table was.

## What each file contains

- `roles.sql`: `anon`, `authenticated`, schema usage, owner membership.
- `functions.sql` (22 functions): `app_uid`, `my_role`, `my_pu`, `my_ward`,
  `my_lga`, `election_open`, `election_has_scope`, `pu_in_election_scope`,
  `pu_in_my_scope`, `audit_trigger`, `guard_result_write`,
  `guard_incident_write`, `submit_result`, `review_result`,
  `admin_submit_result`, `import_polling_units`, `import_ward_results`,
  `ward_results`, `export_results`, `election_result_template`,
  `set_election_scope`, `review_incident`; execute privileges on the entry
  points.
- `views.sql` (27 views): `ward_totals`, `lga_totals`, `state_totals`,
  `election_totals`, `reporting_progress`, `ward_progress`, `lga_progress`,
  `state_progress`, `pu_status`, `election_polling_units`, `election_states`,
  `election_lgas`, `election_wards`, `pu_figures`, `ward_figures`,
  `lga_figures`, `state_figures`, `election_figures`,
  `public_ward_figures`, `public_lga_figures`, `public_state_figures`,
  `public_election_figures`, `public_pu_figures`, `public_pu_party_votes`,
  `public_lga_party_votes`, `public_ward_party_votes`,
  `public_confirmed_incidents`; view privileges.
- `triggers.sql` (10 triggers): `results_guard`, `incidents_guard`; audit
  triggers on results, party_votes, result_images, elections, parties,
  app_users, incidents, incident_images.
- `policies.sql` (39 policies): reference data read/admin-write, the
  scope-aware elections read, app_users self/admin, the eight results policies,
  the three policies each on party_votes and result_images, audit read,
  election_areas read/admin-write, six incident policies and two incident-image
  policies; RLS enablement; table, audit and sequence grants.

## Decisions worth reviewing

- **The own-profile policy now exposes the password hash.** The old `profiles`
  table had no secret; `app_users` does. The policy is preserved exactly
  (`id = app_uid()`), but authentication runs as the owner before the role
  switch, so the policy is not needed for login. If column exposure matters,
  drop it or replace it with a restricted view.
- **`set_election_scope` was fixed to read the documented payload key.** The
  original migration aliased the JSON record as `lvl`, while its own comment and
  the console both send `level`; with the old alias the validation saw a null
  level and the insert failed on the table's not-null check. The function now
  aliases `level` (and checks it explicitly), so `[{"level":"lga","area_id":3}]`
  works as documented. This is the only intentional behaviour change.
- **`guard_incident_write` follows the latest migration (19), not 14.** The
  later version removed the title-required check and no longer pins `title`
  against officer edits. `title` is therefore protected only by the table's
  `not null`/default, not by the guard.
- **No `app.ip` is set today.** The audit trigger accepts it but the current
  middleware only sets `app.uid`. Set `app.ip` in the middleware if the audit
  log needs an address.
- **The view safety guards are assertions, not just comments.** The blocks in
  `views.sql` will abort a re-run if a `security_invoker` flag or a public
  status filter changes. That is intentional; remove them only with the rule.
- **`election_areas` lives in this baseline even though it has no Django model
  yet.** The scope functions and policies depend on it, so its migration must
  exist.
