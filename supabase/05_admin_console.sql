-- Feature 5: admin console. Run once after 04_public_dashboard.sql.

-- 1. Accounts can be switched off instantly (lost phone, agent replaced).
--    A disabled user keeps a login but my_role() returns null, so every
--    role-based policy, function and storage rule stops matching them at once.
alter table profiles add column if not exists disabled boolean not null default false;
alter table profiles add column if not exists email text;   -- for display in the admin list only

create or replace function my_role() returns text language sql stable security definer set search_path = public
  as $$ select role from profiles where id = auth.uid() and not disabled $$;

-- 2. Faster audit viewer.
create index if not exists audit_log_created_idx on audit_log (created_at desc);
create index if not exists audit_log_table_idx on audit_log (table_name, id desc);

-- 3. Bulk import of polling units. Creates missing states / LGAs / wards by name and
--    upserts polling units by pu_code, so re-running the same file is safe.
--    p_rows: [{"state":"Lagos","lga":"Ikeja","ward":"Ward 01","pu_code":"25-10-01-001","pu_name":"Primary School I","registered_voters":1250}, ...]
create or replace function import_polling_units(p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  r record; sid int; lid int; wid int; existed boolean; added int := 0; updated int := 0;
begin
  if my_role() <> 'admin' then
    raise exception 'Only admins can import polling units' using errcode = '42501';
  end if;

  for r in
    select * from jsonb_to_recordset(p_rows)
      as x(state text, lga text, ward text, pu_code text, pu_name text, registered_voters int)
  loop
    begin
      if coalesce(trim(r.state), '') = '' or coalesce(trim(r.lga), '') = ''
         or coalesce(trim(r.ward), '') = '' or coalesce(trim(r.pu_code), '') = ''
         or coalesce(trim(r.pu_name), '') = '' then
        raise exception 'state, lga, ward, pu_code and pu_name are all required';
      end if;

      insert into states (name) values (trim(r.state))
        on conflict (name) do update set name = excluded.name returning id into sid;
      insert into lgas (state_id, name) values (sid, trim(r.lga))
        on conflict (state_id, name) do update set name = excluded.name returning id into lid;
      insert into wards (lga_id, name) values (lid, trim(r.ward))
        on conflict (lga_id, name) do update set name = excluded.name returning id into wid;

      select exists (select 1 from polling_units where pu_code = trim(r.pu_code)) into existed;
      insert into polling_units (ward_id, pu_code, name, registered_voters)
        values (wid, trim(r.pu_code), trim(r.pu_name), r.registered_voters)
        on conflict (pu_code) do update
          set ward_id = excluded.ward_id, name = excluded.name, registered_voters = excluded.registered_voters;

      if existed then updated := updated + 1; else added := added + 1; end if;
    exception when others then
      raise exception 'Row with pu_code "%": %', r.pu_code, sqlerrm using errcode = 'P0001';
    end;
  end loop;

  return jsonb_build_object('added', added, 'updated', updated);
end $$;

revoke execute on function import_polling_units(jsonb) from public, anon;
grant execute on function import_polling_units(jsonb) to authenticated;

-- 4. Full results export for admins. Unlike the public pages this includes every status
--    (submitted, verified, flagged) and says which one, so nothing is hidden or mixed in silently.
create or replace function export_results(p_election int, p_include_missing boolean default false)
returns table (
  state text, lga text, ward text, pu_code text, pu_name text, registered_voters int,
  status text, flag_reason text, accredited_voters int, valid_votes int, rejected_votes int,
  total_votes_cast int, submitted_at timestamptz, updated_at timestamptz, party_votes jsonb
) language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
begin
  if my_role() <> 'admin' then
    raise exception 'Only admins can export results' using errcode = '42501';
  end if;
  return query
  select s.name, l.name, w.name, p.pu_code, p.name, p.registered_voters,
         coalesce(r.status, 'not_reported'), r.flag_reason,
         r.accredited_voters, r.valid_votes, r.rejected_votes, r.total_votes_cast,
         r.created_at, r.updated_at,
         coalesce((select jsonb_object_agg(pa.acronym, pv.votes)
                   from party_votes pv join parties pa on pa.id = pv.party_id
                   where pv.result_id = r.id), '{}'::jsonb)
  from polling_units p
  join wards w on w.id = p.ward_id
  join lgas l on l.id = w.lga_id
  join states s on s.id = l.state_id
  left join results r on r.polling_unit_id = p.id and r.election_id = p_election
  where p_include_missing or r.id is not null
  order by p.pu_code;
end $$;

revoke execute on function export_results(int, boolean) from public, anon;
grant execute on function export_results(int, boolean) to authenticated;

-- 5. Public bucket for party logos (small images only). Only admins can write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('party-logos', 'party-logos', true, 524288, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

create policy "party logos public read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'party-logos');
create policy "party logos admin insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'party-logos' and my_role() = 'admin');
create policy "party logos admin update" on storage.objects for update to authenticated
  using (bucket_id = 'party-logos' and my_role() = 'admin')
  with check (bucket_id = 'party-logos' and my_role() = 'admin');
create policy "party logos admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'party-logos' and my_role() = 'admin');
