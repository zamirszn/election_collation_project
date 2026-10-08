-- Minimal incident reporting form.
-- Title is the only required user-entered field. Category and photo are optional;
-- legacy severity/description/time fields remain in the table for backwards compatibility.
alter table incidents add column if not exists title text;

update incidents
set title = coalesce(nullif(btrim(title), ''), left(coalesce(description, 'Incident report'), 160))
where title is null or btrim(title) = '';

alter table incidents alter column title set default 'Incident report';
alter table incidents alter column title set not null;

alter table incidents alter column category drop not null;
alter table incidents alter column severity drop not null;
alter table incidents alter column description drop not null;
alter table incidents alter column occurred_at drop not null;

alter table incidents drop constraint if exists incidents_description_check;

create or replace function guard_incident_write() returns trigger language plpgsql security definer set search_path = public as $$
declare r text := my_role();
begin
  if tg_op = 'INSERT' then
    new.reported_by := auth.uid();
    new.status := 'reported';
    new.review_note := null; new.reviewed_by := null; new.reviewed_at := null;
    new.created_at := now(); new.updated_at := now();
    if new.occurred_at is null then new.occurred_at := now(); end if;
    if new.title is null or btrim(new.title) = '' then raise exception 'Incident title is required'; end if;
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
      new.title := old.title;
      new.category := old.category;
      new.severity := old.severity;
      new.description := old.description;
      new.occurred_at := old.occurred_at;
    end if;
  end if;
  return new;
end;
$$;
