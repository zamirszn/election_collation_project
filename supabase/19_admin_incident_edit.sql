-- 19 — allow administrators to correct incident details
--
-- The original incident migration intentionally made officers review-only. The admin console now
-- has an explicit edit workflow, so administrators may correct the election/unit, category, severity,
-- description and occurrence time. The original reporter, client retry key, creation time and review
-- decision remain protected. Every edit still passes through the audit trigger on incidents.

create or replace function guard_incident_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r text := my_role();
begin
  if tg_op = 'INSERT' then
    new.reported_by := auth.uid();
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
      -- Admins can correct the factual fields and location. Review state is not changed by Edit.
      new.status := old.status;
      new.review_note := old.review_note;
      new.reviewed_by := old.reviewed_by;
      new.reviewed_at := old.reviewed_at;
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
          new.reviewed_by := auth.uid();
          new.reviewed_at := now();
        end if;
      end if;
    end if;
  end if;
  return new;
end $$;

-- Admins can review every incident and may correct any incident regardless of polling-unit scope.
drop policy if exists "admin edit all incidents" on incidents;
create policy "admin edit all incidents" on incidents for update to authenticated
  using (my_role() = 'admin')
  with check (my_role() = 'admin');

revoke all on incidents from anon, public;
grant select, insert, update on incidents to authenticated;
