-- M8 / Part A: the ward grid's data — one row per polling unit in a ward, in sheet order.
--
-- This is the equivalent of one sheet of the reference workbook: every polling unit in the ward,
-- including the ones that have not reported, with the columns the sheet has.
--
-- Why a new function rather than extending export_results:
--   1. `returns table` cannot be changed by `create or replace` — a different column list needs
--      `drop function` + recreate, which momentarily invalidates the grants and the Export page.
--   2. export_results is the whole election with no ward filter, and it does not return
--      polling_unit_id, which the grid needs in order to link a row to its polling unit page.
--   3. The grid needs not-reported units as rows; export_results only includes them behind a flag.
-- Adding a function is zero-risk to Export.
--
-- Run once in the Supabase SQL editor after 08_situation_room_views.sql. Idempotent: safe to re-run.

-- p_election and p_ward are both explicit, so the grid is always exactly one ward. The election's
-- scope still applies, so a ward outside the election's scope returns nothing rather than leaking
-- units the election does not cover (PRD N3).
create or replace function ward_results(p_election int, p_ward int)
returns table (
  polling_unit_id int, pu_code text, pu_name text, registered_voters int,
  status text, flag_type text, flag_reason text,
  accredited_voters int, valid_votes int, rejected_votes int, total_votes_cast int,
  over_voting int, over_accredited boolean,
  updated_at timestamptz, party_votes jsonb
) language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
begin
  if my_role() <> 'admin' then
    raise exception 'Only admins can open a ward grid' using errcode = '42501';
  end if;
  return query
  select p.id, p.pu_code, p.name, p.registered_voters,
         coalesce(r.status, 'not_reported'), r.flag_type, r.flag_reason,
         r.accredited_voters, r.valid_votes, r.rejected_votes, r.total_votes_cast,
         r.over_voting,
         -- Null-safe: where no register is published for the unit, over-accreditation is unknown,
         -- not true. A bare `accredited > registered` would flag all 9,164 Abia and Benue units.
         (r.id is not null and p.registered_voters is not null
            and r.accredited_voters > p.registered_voters),
         r.updated_at,
         -- Keyed by acronym, the same shape export_results uses, so the grid can read a cell by
         -- the party's acronym and the CSV export can reuse it directly.
         coalesce((select jsonb_object_agg(pa.acronym, pv.votes)
                   from party_votes pv join parties pa on pa.id = pv.party_id
                   where pv.result_id = r.id), '{}'::jsonb)
  from polling_units p
  left join results r on r.polling_unit_id = p.id and r.election_id = p_election
  where p.ward_id = p_ward
    and pu_in_election_scope(p.id, p_election)
  order by p.pu_code;
end $$;

revoke execute on function ward_results(int, int) from public, anon;
grant execute on function ward_results(int, int) to authenticated;

-- Expected state after running (verification steps 6 and 8):
--   As an admin, for a ward with 4 polling units of which 2 have reported:
--     select count(*) from ward_results(<eid>, <ward>);                       -> 4
--     select count(*) filter (where status = 'not_reported') from ... ;       -> 2
--     the two unreported rows carry registered_voters and NULL figures      -> never zeros (N6)
--   As an agent: the call raises 42501 rather than returning another unit's rows.
