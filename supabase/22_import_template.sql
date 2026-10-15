-- 22 — the polling units an election covers, so the import template can be a real sheet
--
-- The importer could hand out a two-row template: the required columns and one invented polling unit
-- (00-00-00-001) to show the shape. That is enough to read and useless to work from — the admin's
-- next move is to look up thousands of codes by hand, which is where transcription errors come from
-- and why the import refuses a code it cannot find.
--
-- So the template is the election's own register instead: one row per polling unit the election
-- covers, each already carrying its code and enough geography to know which row is which. The admin
-- fills in the figures and nothing else.
--
-- `election_polling_units` (06_election_scope.sql) already answers "which units are in scope", but
-- only with ids. This is the same question answered with the codes and names a sheet needs, in one
-- round trip, ordered the way the register is read: state, local government, ward, then unit.
--
-- Run once in the Supabase SQL editor after 21_admin_result_entry.sql. Idempotent.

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
  -- Zero-padded codes, so the text order is the numeric one. Every level of the geography is named
  -- before the code, because the sheet is filled in a ward at a time.
  order by s.name, l.name, w.name, p.pu_code
$$;

-- Nothing here is new information: pu_code, name and registered_voters are readable by anyone through
-- `polling_units public read` (schema.sql:183), and the geography likewise. The revoke keeps the
-- surface at the people who use it rather than widening it — an anonymous visitor has no sheet to
-- build.
revoke execute on function election_result_template(int) from public, anon;
grant execute on function election_result_template(int) to authenticated;

-- Expected state after running:
--   select * from election_result_template(<a scoped election id>) limit 3;
--     -> one row per polling unit in scope, ordered by state, LGA, ward, code
--   select count(*) from election_result_template(<id>);
--     -> equal to the election's reporting_progress.total_pus
