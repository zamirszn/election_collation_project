-- ============================================================================
-- Roles used by the row level security layer.
--
-- The Django process connects as the database owner. The owner bypasses RLS, so
-- every request does `SET LOCAL ROLE anon|authenticated` for the length of its
-- transaction (server/apps/core/middleware.py). For that to work the login role
-- must own the application tables and be a member of both roles.
--
-- This file only creates the roles and the schema-level privileges. Object
-- privileges live in db/policies.sql, with the policies they enable, because
-- they can only be granted once the Django migrations have created the tables.
--
-- Idempotent: safe to run any number of times. Run it as the same role that owns
-- the tables (the Django connection user), not as a separate superuser, or the
-- membership below is granted to the wrong role.
-- ============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end $$;

-- Both roles need to resolve the tables and functions in `public`. This is the
-- schema USAGE privilege; it grants no access to any object by itself.
grant usage on schema public to anon, authenticated;

-- Membership is what makes `SET LOCAL ROLE` possible. It does not by itself
-- grant object privileges -- those are explicit in db/policies.sql -- and it
-- does not change what the owner can do before the switch.
do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if not exists (
      select 1
      from pg_auth_members m
      join pg_roles granted on granted.oid = m.roleid
      join pg_roles member  on member.oid  = m.member
      where granted.rolname = r
        and member.rolname = current_user
    ) then
      execute format('grant %I to %I', r, current_user);
    end if;
  end loop;
end $$;
