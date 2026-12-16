-- ============================================================================
-- Triggers.
--
-- The trigger functions themselves live in db/functions.sql; this file only
-- attaches them. `drop trigger if exists` makes the file safe to re-run.
--
-- `results` and `incidents` are the two tables with a guard that normalises who
-- wrote a row and pins what a non-admin may change. Every table below is audited;
-- the audit trigger is SECURITY DEFINER, so the caller needs no privilege on
-- audit_log to have their action recorded.
--
-- There is no generic updated_at trigger: guard_result_write() and
-- guard_incident_write() set updated_at themselves, and no other table carries
-- one.
-- ============================================================================

-- ============ Guards ============
-- An agent's edit puts a result back to "submitted"; it can never self-verify.
-- An officer may change status and the flag, never the figures.
drop trigger if exists results_guard on results;
create trigger results_guard before insert or update on results
  for each row execute function guard_result_write();

-- The author of an incident is the caller, not the client; nobody moves a report
-- to another unit or election; an admin edit leaves the review decision alone.
drop trigger if exists incidents_guard on incidents;
create trigger incidents_guard before insert or update on incidents
  for each row execute function guard_incident_write();

-- ============ Audit ============
-- The actor is app_uid(), so an anonymous write (there should be none) records
-- a null actor rather than an invented one. The generic trigger keys the record
-- on `id`, falling back to `result_id` for child rows that have no id of their
-- own.
drop trigger if exists audit_results on results;
create trigger audit_results after insert or update or delete on results
  for each row execute function audit_trigger();

drop trigger if exists audit_party_votes on party_votes;
create trigger audit_party_votes after insert or update or delete on party_votes
  for each row execute function audit_trigger();

drop trigger if exists audit_result_images on result_images;
create trigger audit_result_images after insert or update or delete on result_images
  for each row execute function audit_trigger();

drop trigger if exists audit_elections on elections;
create trigger audit_elections after insert or update or delete on elections
  for each row execute function audit_trigger();

drop trigger if exists audit_parties on parties;
create trigger audit_parties after insert or update or delete on parties
  for each row execute function audit_trigger();

-- Renamed from the old profile table. Note that this also records
-- `last_login` writes by the auth layer; see db/README.md.
drop trigger if exists audit_app_users on app_users;
create trigger audit_app_users after insert or update or delete on app_users
  for each row execute function audit_trigger();

drop trigger if exists audit_incidents on incidents;
create trigger audit_incidents after insert or update or delete on incidents
  for each row execute function audit_trigger();

drop trigger if exists audit_incident_images on incident_images;
create trigger audit_incident_images after insert or update or delete on incident_images
  for each row execute function audit_trigger();
