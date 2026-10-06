# Admin situation room: election drill-down, workbook grid, charts, geography

## Context

Results can already be collected — agents submit per polling unit, officers verify — but the admin
has no way to *watch* an election. `apps/web/src/pages/admin/Home.jsx` shows four count cards and a
flat elections list with a "42 of 60 reported" string. You cannot click into an election, and nothing
in the app reproduces the workbook the field teams actually work from.

The owner's stated flow:

> I can create an election as the admin so we can watch the results in our situation rooms. Agents
> will be able to send in the votes data from polling units. We need a dashboard to see an overview
> of the election (it can have other elections too). Once I click it, it shows the state; if I enter
> the state it should show the LGA; if I enter the LGA it shows the polling units and the data — like
> rejected ones, each party's votes, total number of votes, over-casting — all similar to the excel
> file logic. And when I enter each page it should show some data about its children.

This is the PRD's own §6.7 "Results navigation flow" (N1–N6), which already specifies the descent,
the breadcrumb, the per-level roll-ups and the polling-unit detail — but the PRD describes the
**public, no-login** flow, and that already exists (`apps/web/src/pages/public/Area.jsx`). What is
new is the **admin situation room**: the same descent including unverified and flagged data, ending
in a spreadsheet-style ward grid, with charts and with the geography fully editable.

The mobile app is the **agents'** collation surface — a Flutter WebView over the same web routes
(PRD §6.4), so agent-facing changes here run on phone and desktop alike.

### Decisions taken by the owner (2026-10-06)

1. **Ward gets its own screen** — `election → state → LGA → ward → polling unit`. This answers PRD
   **Q11** in favour of the four-screen descent, matching one sheet per ward in the workbooks.
2. **Over-voting (total cast above accredited) is stored and flagged red**, never blocked.
3. **Over-accreditation (accredited above registered) is also flagged, not blocked.**
4. **Charts at every level** — the same three shapes on the election overview, state, LGA and ward.
5. **Geography = INEC's full register for Bayelsa, Abia and Benue**, and it must not be static —
   states/LGAs/wards/PUs all addable, removable and updatable from the admin console.
6. **Import button**, alongside the grid.
7. **Constituency levels deferred** — senatorial district / federal constituency / state constituency
   are *not* added now; the four-level descent ships first and districts follow additively.
8. **The UI/UX must be navigable by inexperienced, non-technical users** — on the admin console, the
   public home page and the agent mobile surface alike. This is a deliverable, not polish (Part G).

**Where this document lives.** Committed at `docs/plan-admin-situation-room.md` so it travels with
the branch and survives a machine switch. `docs/` already holds `PRD.md` (the superseded v1.0) and
`CHANGELOG-homepage.md`, the established home for documents of this kind. Work continues on the branch
`m1-election-scope`, which was clean at `738f788` and unpushed when this plan was written.

Decisions 2, 3 and 7 plus Q11 change the authoritative spec, so this work includes **README updates**.

## The two checks, and why this is more than one line

Both checks are currently enforced in **three** places, and relaxing them is the highest-risk part of
this change. Neither is a database-side-only edit: the agents' form must also stop blocking, or a
figure observed in the field becomes unrecordable in the mobile app.

| Check | Site | Today | Change |
|---|---|---|---|
| **Over-voting** `cast > accredited` | `supabase/schema.sql:59` | table constraint, hard reject | **drop it** |
| | `apps/web/src/lib/validate.js:13` | error → blocks submit | **warning** |
| **Over-accreditation** `accredited > registered` | `supabase/02_agent_submit.sql:31-33` | `raise exception` | **remove the raise** |
| | `apps/web/src/lib/validate.js:12` | error → blocks submit | **warning** |
| Copy asserting the old rules | `components/home/HowItWorks.jsx:20`, `pages/officer/Verify.jsx:75-76` | "cannot exceed" | reword to "flagged" |

Verified facts that make this safe:

- **`submit_result` never checked over-voting.** Its only figure checks are `accredited <= registered`
  and party-sum-equals-valid. So dropping the constraint plus the `validate.js` change is *sufficient*
  for over-voting to store through the normal path.
- **The over-accreditation raise is the only server block for that rule** and lives at
  `02_agent_submit.sql:31-33`.
- **Officers are not blocked by failing checks.** `pages/officer/Verify.jsx:72-77` renders the checks
  as an advisory ✓/✗ list, and the Verify button (line ~152) is gated only by `busy` and
  `status === 'verified'`. So a flagged result can still be verified and reach the public — correct
  for "flag, don't block", and it means **only the wording needs changing**, not the flow.
- **Keep `check (total_votes_cast = valid_votes + rejected_votes)`.** That is arithmetic, not a
  judgement, and it must survive.

**Constraint-naming trap (do not guess).** Both remaining checks are *table-level* (they reference
several columns), so Postgres auto-names them `results_check` and `results_check1`; the column-level
`>= 0` checks are named `results_total_votes_cast_check` etc. A naive
`drop constraint results_check` can therefore drop the **arithmetic** guard and keep the over-voting
one — the exact opposite of the intent. Drop by discovered name:

```sql
do $$
declare cname text;
begin
  select conname into cname from pg_constraint
  where conrelid = 'public.results'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) ~ 'total_votes_cast\s*<=\s*accredited_voters';
  if cname is not null then
    execute format('alter table public.results drop constraint %I', cname);
  end if;
end $$;
```

**Make over-voting a value, not an expression.** A stored generated column gives one definition
(matching the sheet's `CHECK FOR OVER VOTING`) and a cheap partial index:

```sql
alter table public.results
  add column if not exists over_voting int
  generated always as (total_votes_cast - accredited_voters) stored;
create index if not exists results_over_voting_idx
  on public.results (election_id) where over_voting > 0;
```

Generated columns are computed after `BEFORE` triggers, so `guard_result_write()` — which assigns
`total_votes_cast` — is unaffected. **Over-accreditation cannot be a generated column**: it compares
against `polling_units.registered_voters`, a different table, so it is computed in the views and RPC
below as `r.accredited_voters > p.registered_voters`.

**Never zeros (PRD N6).** An unreported unit renders as "Awaiting result" with its register figures,
never `0`. A zero is a real result.

**Over-voted ≠ officer-flagged.** `status = 'flagged'` means an officer raised an issue, and the
existing totals views deliberately exclude those rows. An over-voted result is a real reported figure
and stays **in** the roll-ups, marked red. Over-voting is a computed condition, not a status.

## Part A — migrations (flat numbered convention, idempotent, applied in a transaction)

**`supabase/07_checks_relaxed.sql`** — the constraint drop above; the `over_voting` generated column
and its partial index; and `create or replace` of `submit_result` with the `accredited > registered`
raise removed (body otherwise identical to `06_election_scope.sql`'s version, preserving the scope
guard).

**`supabase/08_situation_room_views.sql`** — the figures the existing views do not carry.

> **Security, non-negotiable.** The existing aggregate views
> (`06_election_scope.sql`, `04_public_dashboard.sql`) are **plain views** — no `security_invoker` —
> so they execute with the *owner's* rights and **bypass RLS**. That is precisely why they hard-filter
> `status in ('submitted','verified')`. Any **new** view over `results` that includes flagged rows
> **must** be created `with (security_invoker = true)`, or it leaks flagged data to every role it is
> granted to. Grant the new views to `authenticated`; do **not** grant to `anon`.

New, all `security_invoker = true`:
- `pu_figures` — per polling unit: status, flag fields, accredited/valid/rejected/cast, `over_voting`,
  `registered_voters`, and `ward_id`/`lga_id`/`state_id` for roll-up. Scope-filtered.
- `ward_figures` / `lga_figures` / `state_figures` / `election_figures` — one row per (election, area)
  carrying what no existing view provides: `registered_voters` summed over **all** in-scope PUs (the
  turnout denominator, reported or not); `accredited`/`valid`/`rejected`/`cast` over
  `status in ('submitted','verified')`; `flagged_pus` and `flagged_votes` (so the grid can say what it
  excluded); and — because PRD §6.3 warns the sheet's TOTAL row *nets* the check and can hide an
  over-vote — **counts, never nets**: `over_voting_pus`, `over_voting_votes`,
  `over_accredited_pus`.

Existing `*_progress`/`*_totals`/`reporting_progress` are **left untouched**; public pages keep their
current views, and the admin screens read the `*_figures` views. Preserve column names *and order* on
any `create or replace`.

**`supabase/09_ward_grid.sql`** — `ward_results(p_election int, p_ward int)`, `security invoker`, with
the house admin guard (`if my_role() <> 'admin' then raise ... errcode '42501'`).

Returns one row per polling unit **in the ward** — including not-reported (via `left join results`)
and flagged rows — with `polling_unit_id`, `pu_code`, `pu_name`, `registered_voters`, `status`,
`flag_reason`, the figures, `over_voting`, `over_accredited`, and `party_votes` jsonb keyed by
**acronym** (the same `jsonb_object_agg` lateral used by `export_results`,
`05_admin_console.sql:82-84`), ordered by `pu_code`.

**Why a new RPC rather than extending `export_results`:** changing a `returns table` shape requires
`drop function` + recreate (Postgres will not `or replace` a changed return type), which momentarily
invalidates grants and the Export page; `export_results` is the whole election with no ward filter and
no `polling_unit_id`; and the grid needs not-reported rows. Additive is zero-risk to Export.

## Part B — routes and components

Relative routes in `apps/web/src/pages/admin/index.jsx` (all already under `/admin/*` behind
`roles={['admin']}` in `App.jsx`), nav entries in the hard-coded `LINKS` array in
`pages/admin/AdminPage.jsx`:

| Route | Component | Level |
|---|---|---|
| `results` | `pages/admin/Results.jsx` (new) | election list + charts |
| `results/:eid` | `pages/admin/ResultsArea.jsx` (new), `level="election"` | children = states |
| `results/:eid/state/:id` | `ResultsArea level="state"` | children = LGAs |
| `results/:eid/lga/:id` | `ResultsArea level="lga"` | children = wards |
| `results/:eid/ward/:id` | `pages/admin/WardGrid.jsx` (new) | the grid |
| `geography` | `pages/admin/Geography.jsx` (new) | CRUD |
| `import` | `pages/admin/ImportWorkbook.jsx` (new) | workbook import |

React Router v6 ranks by specificity, so `results/:eid` does not shadow the deeper paths.

**Reuse, don't fork.** `apps/web/src/lib/areas.js` already exports `sumByParty`, `fmt`, `pct`,
`loadElectionScope`, `scopeForLevel`, `LEVELS`. Import the helpers as-is. **Do not mutate `LEVELS`** —
`pages/public/Area.jsx` imports it and a changed shape risks the public view. Add a parallel
`apps/web/src/lib/resultLevels.js` with `ADMIN_LEVELS` (level → figures view, totals view, keys,
child table/FK, label) plus `turnout()` and `overVoteRate()`.

**Do not reuse `hooks/useElection.js`** — it reads `?e=`/`?m=` and is built for the public pages'
session-style selection. In the admin drill-down the election is a path segment (`:eid`). Keep only
the reported/verified toggle as a `?m=` param, reusing the button-group markup from
`pages/public/Area.jsx:100-104`.

New `components/admin/DrilldownCrumbs.jsx` mirrors the breadcrumb markup at `Area.jsx:88-91`. Every
level is addressable because the full path is in the URL, so the Android back button (PRD M5) and
share links work for free.

## Part C — the grid (`WardGrid` + `components/admin/WardResultsGrid.jsx`)

One call: `supabase.rpc('ward_results', { p_election, p_ward })`. The grid is always **one ward**, so
this is "PUs in a ward" (a handful to ~200), not the whole register.

- **Columns in sheet order:** `S/N · PU code (DELIM) · PU name · NO OF REG. VOTERS ·
  NO. ACCREDITED VOTERS · one column per party · VALID VOTERS · REJECT VOTERS · TOTAL VOTER CAST ·
  CHECK FOR OVER VOTING`. Party columns from `parties.order('acronym')`, header carrying the party
  colour swatch as `PartyResults.jsx` does.
- **Both axes scroll, header sticks:** one wrapper `<div className="max-h-[70vh] overflow-auto
  rounded-2xl border border-slate-200">` (note: `overflow-x-auto` alone would not give a usable sticky
  header — `overflow-auto` + `max-h` handles both axes), `<table className="w-full min-w-max ...">`,
  `thead` with the house classes (`bg-slate-50 font-display text-xs font-bold uppercase
  tracking-wider text-slate-700`) and `sticky top-0 z-10`. **Freeze the first columns**
  (`sticky left-0 z-20 bg-white`; header cell `z-30`) so PU identity stays visible across ~15 party
  columns.
- **Totals row** in a sticky `tfoot`, summing over **submitted+verified only** — so admin totals
  reconcile with the public dashboard. Because an over-vote must never be netted away, the over-voting
  footer cell shows the **count of over-voting units**, not a signed sum, and a labelled line beneath
  reads e.g. "*2 units over-voted. 1 flagged unit excluded (540 votes).*"
- **Flagging:** an over-voted or over-accredited cell renders red (`bg-red-50 font-semibold
  text-red-800`) with an `aria-label` naming the excess, and the row is tinted so the eye lands on it.
  Status badges reuse the existing tone map in `lib/status.js` — do not invent a second palette.
- **Not-reported rows:** register figures shown, result cells `—`, grey "Not reported" badge. Never
  zeros (N6).
- **No virtualisation dependency.** Client-side `PAGE = 100` paging plus a 250 ms debounced filter on
  PU code/name, sanitising `[%,()*]` — the `PollingUnits.jsx` convention. A few hundred rows render
  fine; virtualisation is deferrable.
- **CSV export** reusing `lib/csv.js` (`toCsv` is already formula-injection guarded, `downloadCsv`
  adds the BOM) with the dynamic party-column shape from `pages/admin/Export.jsx:27-32`.
- Each row links to the existing public PU page `/pu/:id` (an admin can already read it).

## Part D — charts (recharts is already a dependency; no new library)

`components/PartyResults.jsx` already renders a share-of-votes strip + a Recharts horizontal bar with
per-party `Cell` colours + a table + a total, with `role="img"` and an aria-label. **Reuse it
verbatim** for the votes-by-party chart. One `components/admin/ResultCharts.jsx`, taking
`{ level, area, parties, totals, childFigures, children }`, used unchanged on all four levels:

1. **Votes by party** — `PartyResults` fed by `sumByParty` over `*_totals` (already the public pages'
   approach) or, at ward level, the grid's column sums.
2. **Reporting progress** — a compact Recharts `BarChart layout="vertical"`, one bar per child
   (`reported_pus`, with `total_pus` in the tooltip), plus the plain progress bars
   (`h-2 rounded bg-slate-100` / `bg-ng`) already used at `Area.jsx:115-118`.
3. **Turnout** — `total_votes_cast / registered_voters` per child from `*_figures`, with accreditation
   rate (accredited/registered) as a secondary figure since INEC distinguishes the two.

Each chart needs an empty state, as `PartyResults.jsx:10` already does. On `pages/admin/Home.jsx`, add
the same three alongside the four count cards. Every list row at every level also carries its own
figures (N1: "42 of 60 polling units verified") — the "data about its children" the owner asked for.

## Part E — geography CRUD and import

**`pages/admin/Geography.jsx`** — the same four-level descent, editable. Add/rename/delete for
states, LGAs, wards and PUs, using the existing `admin write` policies (`schema.sql:178-183`) so no
new grants are needed. Copy the `PAGE = 25` `.range()` paging, 250 ms debounced search sanitising
`[%,()*]`, and list markup from `PollingUnits.jsx`; inline add/rename forms per `Parties.jsx:62-79`.

Delete safety, per the codebase's existing idiom:
- `23503` (FK) — child FKs already RESTRICT, so a state with LGAs, an LGA with wards, a ward with PUs
  or a PU with results cannot be deleted; give a specific message per level.
- `23505` (unique) — `states(name)`, `lgas(state_id,name)`, `wards(lga_id,name)`,
  `polling_units(pu_code)`; give a specific message.
- **The gap the FKs miss:** `election_areas.area_id` has **no foreign key** to
  `states`/`lgas`/`wards`, so deleting a scoped area that has no children leaves a dangling scope row
  pointing at a row that no longer exists. Check `election_areas` in the delete handler and warn.
- **Moving a PU between wards after results exist** is a listed PRD risk (§12): warn or block.

**Import** is PRD §6.3 R7–R10 and milestone **M2**; `data/README.md` already reserves the slot for "a
conversion script that turns a ward sheet into the admin importer's CSV". R8 is explicit: **skip TOTAL
rows and handle the header on row 1 or row 2** — matching the real files (EKEREMOR and KOLOKUMA put
the header on row 2, OGBIA on row 1; the total row is the one with `Total`/`TOTAL` in column D with
A/B/C blank).

- **No xlsx library exists** (only hand-rolled `lib/csv.js`). Follow the PRD's own path: a Node
  conversion script in `data/` (sheet → CSV) plus the existing CSV importer, keeping xlsx parsing out
  of the browser bundle and out of the agent's WebView. Revisit only if the admin must drop a workbook
  straight into the console.
- New RPC `import_ward_results(p_election, p_rows jsonb)` — admin-only; resolves `pu_code` →
  `polling_unit_id` (geography must be imported first, and an unknown code errors naming the code);
  resolves party acronyms against `parties` and **refuses unknown ones** rather than auto-creating;
  validates party-sum-equals-valid; recomputes `total_votes_cast = valid + rejected` (ignoring the
  sheet's stated total, which the arithmetic constraint would reject anyway); upserts on
  `(election_id, polling_unit_id)` then replaces `party_votes`, exactly as `submit_result` does; and
  uses the per-row exception block pattern from `import_polling_units` (`05_admin_console.sql:53-55`).
  Refuse a locked election unless an explicit force flag is passed.
- **Consequence to confirm with the owner:** `guard_result_write` forces `status = 'submitted'` on
  every insert, so imported results land as *submitted by the importing admin* and appear publicly
  only after an officer verifies them. That is correct for live entry but may surprise for historical
  back-fill. Flagging rather than silently relaxing the trigger.

**Data-quality warnings the importer must surface** (all observed in the three real workbooks, so they
will recur on the real register): a repeated placeholder `registered_voters` value (750 appears 23× in
EKEREMOR, 9× in OGBIA, 3× in KOLOKUMA), a polling unit with **zero** registered voters, 21 units with
fewer than 25 voters, a duplicated PU **name** across two different DELIM codes (`ASEIBIRI TOWN HALL`
in KOLOKUMA — harmless, since uniqueness is on `pu_code`, but worth showing), five sheets whose `RA`
column disagrees with the sheet name, a sheet named `OGBIA .` with a trailing space and period, and two
formula defects in the CHECK column. The importer should report these as a review list rather than
rejecting the file. Schema note: `polling_units.pu_code` is already `text unique`, so leading-zero
DELIM codes are safe, and uniqueness is global on the code rather than on the name.

## Part E2 — The INEC register (Bayelsa, Abia, Benue)

Verified live, so this is a data-loading job, not a research job.

**Source.** IREV's JSON API (`https://dolphin-app-sleqh.ondigitalocean.app/api/v1/`), reached with
`GET /elections/<_id>/pus`, which returns **every polling unit in the state** with a nested
`ward{name,code}` and `lga{name,code}`. Confirmed counts, matching INEC's official 2023 figures
exactly:

| State | LGAs | Wards | Polling units | Registered voters per PU |
|---|---|---|---|---|
| Bayelsa | 8 | 105 | 2,244 | **yes** — INEC PVC-collection PDF |
| Abia | 17 | 184 | 4,062 | no — aggregate only |
| Benue | 23 | 276 | 5,102 | no — aggregate only |
| **Total** | **48** | **565** | **11,408** | |

Cross-checked against the owner's own workbook: `06/02/01/010` resolves to LARAMA ZION TOWN SQUARE,
Tarakiri 01, Ekeremor 02 — an exact match, so the API is authoritative.

**Two format conversions that will silently corrupt data if missed:**
- **Separators.** The API returns `pu_code` as `06/05/13/043` (slashes); our schema and the workbooks
  use `06-05-13-043` (hyphens). Convert on ingest. The API also offers `pu_code_string`
  (`060513043`), which is a handy cross-check but is **not** the code we store.
- **Join on the code, never on names.** Bayelsa's voter counts come from a second source (the INEC
  PVC-collection PDF, `pdftotext`-extractable, exactly 2,244 rows, with its own `Registration Area`
  and `Delimitation` columns). Join the two sources on the **normalised delimitation code**, not on
  ward or PU names — name drift between two INEC publications is exactly how a silent mis-join
  happens.

**Where the data lives.** Per the decision taken: a script in `data/` fetches the hierarchy **once**
and writes a CSV **outside the repo**; the app never calls IREV at runtime. The API is undocumented,
its key is scraped from a browser bundle, and it carries no licence or terms — so a pinned snapshot is
both more honest and more robust than a runtime dependency. This also satisfies PRD **R10** and feeds
open question **Q6** (whether register files may be committed). A MIT-licensed GitHub mirror exists as
a fallback source for the hierarchy, but it has no voter counts and may lag current delimitation.

**Loading the data.** The output must be the importer's exact shape —
`state, lga, ward, pu_code, pu_name, registered_voters` — so the **existing `import_polling_units` RPC
does the work**: it creates missing states/LGAs/wards by name and upserts on `pu_code`. 11,408 rows at
the existing `CHUNK = 500` is ~23 calls. Assert the three counts and spot-check `06-02-01-010` after
loading. Note `import_polling_units` merges wards by `(lga_id, name)`, so an unexpected duplicate ward
name inside one LGA would be merged silently — have the script report duplicates rather than trust it.

**The subtlety that would otherwise break Abia and Benue.** Those two states have **no** registered
voters, so `polling_units.registered_voters` is `null`. Every consequence must be handled rather than
defaulted to zero:
- **The over-accreditation flag must be null-safe**: `registered_voters is not null and
  accredited_voters > registered_voters`. Written naively, `null` comparisons yield `null`/false in
  SQL but a bare `accredited > registered` in JS is `false`-ish in some paths and `NaN` in others —
  either way, every one of the 9,164 Abia and Benue units must **not** flag red.
- **Turnout is not computable**, so it is hidden, not shown as 0%. Same for any "accredited ÷
  registered" chart at those levels — the chart needs a "registered voters not available" state.
- The existing null handling is already correct in both places and must be preserved:
  `submit_result` guards with `if reg is not null and ...` (`02_agent_submit.sql:31`) and
  `lib/validate.js:12` with `if (registered != null && ...)`. The over-accreditation change must not
  regress these.
- The grid's REG column shows "not available" (PRD N6's "never zeros" applies to missing register
  data too — a 0 would read as a real register of nobody).
- Nothing may backfill these figures from another source. If real register files arrive later (which
  PRD §6.3 anticipates), they load through the same importer.

## Part F — spec updates (`README.md` is the authoritative PRD)

- **Q11** — record the answer: wards keep their own screen (`State > LGA > Ward > Unit`).
- **§6.3** — the over-voting rule becomes "total cast above accredited is stored and flagged red",
  and the accredited-vs-registered rule likewise. The table maps CHECK to both conditions.
- **§13** — note that constituency levels (senatorial district, federal constituency, state
  constituency) remain unexpressible and are deferred, with the recommendation recorded.
- **Q2** (does the register change between elections?) becomes newly pressing: the grid's REG column
  and the turnout denominator both read `polling_units.registered_voters`, a *single global number per
  unit*. If registers change per election, `election_units` is needed and both must read from it first.

## Part G — UX/UI for inexperienced, non-technical users

A full audit of all three surfaces found the foundations are **already good** and should not be
rebuilt: `.btn`/`.input` are `py-3` (≈48 px taps, past the 44 px guideline) with `text-base` (16 px, so
iOS does not zoom on focus), `:focus-visible` has a 3 px brand-green ring (`index.css:18`), there is a
skip link, `prefers-reduced-motion` is honoured, every interactive element is a real `<button>` or
`<Link>` (no clickable divs anywhere), and `lib/status.js` is a single vocabulary for status labels and
tones. The problems below are consistency, plain language and failure handling — not the design system.

### G1 — Blocks a non-technical user (do these first)

- **The agent form hangs on "Loading…" forever when the network drops.**
  `pages/agent/ResultForm.jsx:80` treats "no data" as "still loading" and the loader effect (`:29-55`)
  never inspects `error`. For an agent in the field a dropped connection *is* the normal case. Fix:
  capture `error` and render a real error state with a **Retry** button and a back link.
- **Raw database errors are shown to users.** Agents see them at
  `pages/agent/ResultForm.jsx:111` and `pages/agent/Home.jsx:40` (originating in
  `hooks/useSyncQueue.jsx:40-41`, which stores `e.message` verbatim); the admin console falls back to
  bare `error.message` at `admin/Elections.jsx:24,45,48,71,78`, `Parties.jsx:20,36,45,52`,
  `Users.jsx:39,109,159,166,179,227`, `Audit.jsx:39`, `Export.jsx:40`, `PollingUnits.jsx:69`. Nobody
  can act on "new row violates row-level security policy". Fix: one shared **`lib/messages.js`
  `friendlyError(error)`** keyed on `error.code`, with a plain fallback that still surfaces a short
  code for support ("Something went wrong saving this. Try again — if it keeps failing quote code
  `XXXX`."). Keep the raw text in `audit_log` only. Route every existing site through it.
- **`ProtectedRoute` dead-ends.** `components/ProtectedRoute.jsx:9-11` renders bare `<p>` outside
  `Layout`, with no header, no nav and no way to log out, for "no role yet" and "account disabled".
  Fix: wrap in `Layout` and offer **Log out**.
- **Offline is misreported as empty.** `pages/agent/Home.jsx:18-20` ignores every `error`, so `:55`
  says "No elections have been set up yet." when the request simply failed. Fix: branch on error vs
  genuinely empty — "We could not reach the server. Check your connection and try again." with Retry.
- **No first-run path for a new admin.** Nothing in the codebase says "welcome" or "getting started";
  an empty database (`admin/Home.jsx:50`) leads straight to *create an election*, which is the **wrong
  order** — an election created before parties and polling units exist produces a broken agent form.
  Fix: a **setup checklist** on `admin/Home.jsx` driven by the counts it already fetches:
  1. Import polling units → 2. Add parties → 3. Create an election → 4. Add agents, each ticking off
  and linking to its page.

### G2 — Confusing but workable

- **The admin home election list is a dead end** and is the direct entry point to the new situation
  room: `admin/Home.jsx:52-60` renders each election as a `<li>` of `<span>`s with no `Link`, while
  the stat cards above it *are* links — so the page teaches "cards are clickable" and then breaks the
  rule. Fix: make each row link to `/admin/results/:eid` (Part B) with a persistent chevron.
- **Developer vocabulary reaches users.** Rewrite: "Logins are created by the `admin-users` Edge
  Function…" (`admin/Users.jsx:234`), "Phone provider enabled in Supabase" (`:54`), "Copy
  `.env.example` to `.env`…" (`components/LiveTrackCount.jsx:62`, `public/Area.jsx:73`,
  `pages/Login.jsx:30` — this one is **public-facing** on a misconfigured deploy), the raw table names
  `results`/`party_votes`/`result_images` and actions `INSERT`/`CREATE_USER`/`RESET_PASSWORD` plus the
  raw JSON `<pre>` dump in `admin/Audit.jsx:6-7,20,55-56`, and "scope" where the UI says "Covers"
  (`admin/Elections.jsx:56` → "…but the areas it covers were not saved."). Also settle the
  **"PU" vs "polling unit" inconsistency** (`admin/PollingUnits.jsx:87,112`, `officer/Home.jsx:79` say
  "PU code"; `lib/areas.js:10` spells it out) — spell it out everywhere.
- **Agent election rows show raw data:** `agent/Home.jsx:64` renders `governorship · 2027-02-06`.
  Reuse the existing `fmtDate` from `components/home/ElectionsSection.jsx:3` and title-case the type.
- **Login blames the password for network failures.** `pages/Login.jsx:22` shows "Phone/email or
  password is incorrect." for *any* error, which invites repeated retries that can lock an account.
  Distinguish network from auth. Also add `inputMode` to the phone field (`:32`).
- **Validation errors sit far from the offending field** (`agent/ResultForm.jsx:135` one block, with
  inputs above) and **nothing is marked required** (`:99-132`). On a 360 px phone the message and the
  wrong field are usually off-screen from each other. Fix: `aria-invalid` + red border per field, and
  state the "every box needs a number, 0 is valid" rule **before** submit, not after.
- **"Submitting…" can hang with no way out** (`ResultForm.jsx:143`, awaiting a Storage upload with no
  timeout). The item is already in IndexedDB, so after ~5–8 s switch to "Still sending — you can close
  this, it is saved on this phone."
- **Destructive actions use native `window.confirm`/`window.prompt`** (`Elections.jsx:66,77`,
  `Parties.jsx:50`, `Users.jsx:157,163`) — unstyled, blocking, unreliable in a WebView, and the
  `prompt` reveals a generated password in an OS dialog. Fix: one shared `components/ConfirmDialog.jsx`.
- **The temporary-password field is plain text with no copy button** (`admin/Users.jsx:57-58`) — a
  shoulder-surfing risk and awkward to transcribe. Add `type="password"` with a show/hide toggle and a
  **Copy** button.
- **Party colour depends on an OS colour picker** (`Parties.jsx:70`), which is inconsistent or absent
  in low-end Android WebViews. Keep the swatch, add a hex text input as fallback.
- **The computed "Total votes cast" is styled like an input** (`ResultForm.jsx:117-120`,
  `rounded-lg bg-slate-100 px-3 py-3`) so agents try to tap it. Present it as a result.
- **No all-clear for the queue.** A successful sync makes the row silently vanish
  (`hooks/useSyncQueue.jsx:36-37`). Add a transient "All results sent" confirmation.
- **Empty states lack a next action** (`agent/Home.jsx:55`, `officer/Home.jsx:93`, `Area.jsx:125`,
  `Users.jsx:246`, `PollingUnits.jsx:113`, `Audit.jsx:62`). Apply the model already used at
  `admin/Home.jsx:50` ("Create one"). Fix with one shared `components/EmptyState.jsx`.

### G3 — Polish

- **Tap targets below 44 px:** `SiteHeader.jsx:14` nav links (≈36 px), `AdminPage.jsx:20` nav pills
  (≈34 px), `ScopePicker.jsx:53,79` chips and the `×` (≈20 px), `ImageUploader.jsx:31` remove
  (24 px), `ZoomImage.jsx:16-20` (≈36 px).
- **`ZoomImage` modal:** no focus trap, Escape only works once focus is inside, background scroll is
  not locked, no pinch-zoom (`components/ZoomImage.jsx:14-23`). This matters — officers read result
  sheets on a phone.
- **Clickability signalled by hover only** (`public/Area.jsx:132,142`, `officer/Home.jsx:97`,
  `admin/AreaPicker.jsx:41`, `admin/Home.jsx:43`) — there is no hover in a WebView, so rows do not read
  as tappable. Add a persistent affordance.
- **Accessibility:** no `aria-live` anywhere (the live counts, queue banners and "Updated {time}"
  labels all change silently); `LiveTrackCount.jsx:80` can render `aria-valuemax={0}` before load;
  `Audit.jsx:59` "Record ID" input has a placeholder but no `aria-label`; `App.jsx:16` Suspense
  fallback is bare text outside `Layout`.
- **Consistency drift:** bespoke buttons beside `.btn`/`.btn-ghost` (`SiteHeader.jsx:41,45`,
  `AdminPage.jsx:20`, `ScopePicker.jsx:53`, `CallToAction.jsx:12-13`, `Hero.jsx:19`); card radius
  varies `rounded-3xl`/`rounded-2xl`/`rounded-xl` by surface; heading scale differs between public and
  admin; and **status pills have two sources of truth** — `public/Area.jsx:130` and `PuDetail.jsx:55`
  hard-code `bg-ng-soft text-ng-dark` instead of using `lib/status.js`. `officer/Verify.jsx:143` also
  re-implements the admin `Msg` component. Consolidate on the existing shared pieces.

### G4 — The agent WebView specifically

`pages/agent/*` mount `components/Layout.jsx`, which always renders the **full public marketing
header** — so an agent on a phone gets a hamburger offering "Home / Live results / Nigerian elections /
How it works / FAQ" (`SiteHeader.jsx:20-24`) plus "My portal". None of that belongs in the field tool.
Fix: make the header **role-aware** in `Layout.jsx`/`SiteHeader.jsx` — agents and officers get their
unit, their name and **Log out**; nothing else. This also satisfies PRD M7 (skip the marketing
homepage in the app).

### What to keep

The numeric keypads (`ResultForm.jsx:101,129` — `inputMode="numeric" pattern="[0-9]*"`), the
plain-language queue states at `agent/Home.jsx:39,46` (internal `pending`/`queued`/`failed` are never
shown raw), real `<button>`/`<Link>` throughout, the widespread `aria-label`/`role="alert"`, the shared
`Msg` component, the skip link, breadcrumbs on every drill-down, the success screen that distinguishes
"sent" from "saved on this phone" (`ResultForm.jsx:82-97`), `lib/status.js` as the status vocabulary,
and the image pipeline (`capture="environment"`, compression, SHA-256, size on the thumbnail).

**New pages must be built to these standards, not retrofitted.** Every new admin screen in Parts B–E
gets: a plain-language title, an empty state with a call to action, a loading state, `friendlyError`
for failures, ≥44 px targets, a persistent (not hover-only) affordance on any clickable row, and a
`skip-link`-reachable heading order.

## Critical files

**New:** `supabase/07_checks_relaxed.sql`, `supabase/08_situation_room_views.sql`,
`supabase/09_ward_grid.sql`; `apps/web/src/pages/admin/{Results,ResultsArea,WardGrid,Geography,
ImportWorkbook}.jsx`; `apps/web/src/components/admin/{DrilldownCrumbs,ResultCharts,WardResultsGrid,
SetupChecklist}.jsx`; `apps/web/src/lib/{resultLevels,messages}.js`;
`apps/web/src/components/{ConfirmDialog,EmptyState}.jsx`; the `data/` conversion script; and the
`data/` register fetch + convert scripts (Part E2), which write their CSV outside the repo.

**Modified:** `supabase/schema.sql` (note the dropped constraint in a comment),
`supabase/02_agent_submit.sql`, `apps/web/src/lib/validate.js`, `apps/web/src/pages/admin/index.jsx`,
`apps/web/src/pages/admin/AdminPage.jsx`, `apps/web/src/pages/admin/Home.jsx`,
`apps/web/src/pages/officer/Verify.jsx`, `apps/web/src/components/home/HowItWorks.jsx`, `README.md`.
For Part G: `components/{Layout,SiteHeader,ProtectedRoute,ZoomImage,ImageUploader}.jsx`,
`pages/Login.jsx`, `pages/agent/{Home,ResultForm}.jsx`, `hooks/useSyncQueue.jsx`, and the
error-handling and copy sites listed in G1–G3 (`pages/admin/{Elections,Parties,Users,Audit,Export,
PollingUnits,AreaPicker,ScopePicker}.jsx`, `pages/public/{Area,PuDetail}.jsx`, `lib/status.js`).

**Reuse:** `lib/areas.js`, `lib/csv.js`, `lib/status.js`, `components/PartyResults.jsx`,
`pages/admin/Export.jsx` (paged RPC + dynamic party columns), `pages/admin/PollingUnits.jsx` (import
UX, debounced search, counters), `supabase/05_admin_console.sql` (`import_polling_units` and
`export_results` as RPC patterns).

## Verification

1. **Migration applies cleanly** and re-running is a no-op. Assert via `pg_constraint` that the
   over-voting check is **gone** and that the `total = valid + rejected` check is **still present** —
   the naming trap makes this the single most important assertion.
2. **Both checks are storable end-to-end:** submit a result that is over-voted *and* one that is
   over-accredited so that each is stored — the agent form warns but does not block. Note the
   arithmetic constraint still applies, so the RPC recomputes `cast = valid + rejected`.
3. **Flagged red at every level:** the row is red in the ward grid, its CHECK cell shows the positive
   excess, and it is **counted** in the ward/LGA/state/election roll-ups (not excluded like an
   officer-flagged row).
4. **An over-vote cannot be hidden:** the per-unit check is shown separately from the totals row, so
   one over-voted unit among under-voted ones is visibly counted, not netted away.
5. **RLS:** as an agent or anon, a direct select against each new view/RPC returns **no flagged rows**
   and is otherwise refused — proving `security_invoker` is doing its job.
6. **Drill-down:** election → state → LGA → ward → PU navigation works; breadcrumbs and the Android
   back button return one level at a time; every child row shows its own figures (N1).
7. **M1 scope regression:** a scoped by-election's situation room lists only in-scope areas and its
   totals match `reporting_progress` (36 / 12 / 4 on the live fixture).
8. **Never-zeros (N6):** an unreported PU shows "Awaiting result" with register figures, not zeros.
9. **Geography CRUD:** add/edit/delete at all four levels; deleting something with children is refused
   with a readable message; deleting a scoped-but-childless area warns about the scope row.
10. **Register loads correctly (Part E2):** re-running the fetch script produces exactly 2,244 / 4,062 /
    5,102 polling units for Bayelsa / Abia / Benue across 8 / 17 / 23 LGAs, `06-02-01-010` is LARAMA
    ZION TOWN SQUARE, and every `pu_code` uses hyphens rather than the API's slashes.
11. **The missing-register path is honest:** a Bayelsa polling unit shows a real registered-voter
    figure and a computable turnout; an Abia or Benue unit shows "not available", hides turnout, and —
    critically — is **not** flagged red for over-accreditation. Then submit a genuine over-accredited
    result *for a unit that does have a register* and confirm that one **is** flagged.
12. **Import (M2 acceptance):** the conversion script turns a ward sheet into importer CSV and passes
    the importer's checks on all three sample workbooks — both header-row variants, TOTAL row skipped,
    and the data-quality defects listed in Part E reported as a review list.
13. **Charts** render at all four levels and agree with the tables beside them.
14. **UX, walked through on a 360 px viewport with no mouse** — the acceptance test for Part G. As a
    first-time admin on an empty database: the setup checklist appears and each step links to its page.
    As an agent with the network **off**: the result form shows a retryable error, not a permanent
    "Loading…"; the home says it cannot reach the server, not that no elections exist; and a submission
    queued while offline is unmistakably "saved on this phone", then confirmed when it sends.
15. **No raw backend text reaches a user** — grep the built app for `error.message` renders and for
    Postgres/Supabase phrasing; trigger one FK delete failure and one RLS rejection and confirm both
    read as plain sentences with a short support code.
16. **Tap targets and keyboard:** every interactive element ≥44 px on a 360 px screen; numeric fields
    open a number pad; the audit's "keep" list is intact (real buttons, aria roles, skip link,
    breadcrumbs, numeric keypads).
17. `npm run build` at the repo root stays green; `git pull` again before committing (PRD §15).
    Commit on a branch; do not push without authorisation.

## Risks

- **The relaxed checks are the one data-integrity guard being removed.** Mitigated by computing and
  surfacing both conditions at every level, by keeping the arithmetic constraint, and by the
  constraint-name assertion in verification step 1.
- **A new view over `results` that forgets `security_invoker` leaks flagged data** — the existing
  plain views already bypass RLS, so this is a live footgun, not a hypothetical.
- **Scale:** 11,408 polling units across the three states. Aggregate server-side, page every list;
  never load a state into the browser.
- **Missing register data for Abia and Benue (9,164 units) is permanent until real files arrive.**
  It is a data limitation, not a bug to fix, and the UI must state it plainly rather than render 0%.
- **The IREV API is unsupported** — undocumented, a scraped key, no licence. Hence the snapshot
  decision; do not introduce a runtime dependency on it, and do not commit register files without
  the owner's answer to Q6.
