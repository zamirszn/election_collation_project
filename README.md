# Election Collation Platform (Monorepo): PRD

> **Rewrite in progress (2026-12-16).** The application is moving to Django,
> PostgreSQL and one Docker-hosted server, with no Supabase services and no
> React. The new code lives in `server/` and `db/`; see
> `docs/plan-django-rewrite.md` and `server/README.md`. Everything below
> describes the previous stack and remains the requirements reference until
> the rewrite reaches parity.

**Version:** 2.0 | **Status:** Draft | **Repo type:** Monorepo (web + mobile + Supabase)

> This document supersedes the original `docs/PRD.md` (v1.0, web only). v1.0 listed native mobile apps as a non-goal; that is now in scope as a WebView shell around the web app. Sections about agent, officer, public and admin behaviour in v1.0 still hold unless changed below.

> **Positioning:** This is an unofficial party/observer result tracking tool. Only INEC's official collation and the IReV portal are legally authoritative. Every public page and the mobile app's store listing carry that notice.

> **Rule for coding agents:** always pull the latest changes before starting any work. Details in section 15.

---

## 1. Overview

The platform lets polling unit agents enter results and upload the signed result sheet (EC8A), lets officers verify them, and shows live roll-ups to the public from polling unit up to state. The web app and Supabase backend exist today (Features 1 to 5 and the homepage are built). This version adds:

1. A **mobile app** (Flutter WebView shell) that loads the web app and adds native camera, permissions and connectivity handling.
2. **By-election support**: an election has a state, the state has LGAs, then wards and polling units, and an election can cover only part of that tree.
3. A **monorepo** so web, mobile and database changes ship together.
4. A clear **data shape**, taken from three sample workbooks (Ekeremor, Kolokuma/Opokuma, Ogbia) supplied by Zamir. They show the structure only and are not data to load.
5. An **admin situation room**: a drill-down from election to state to LGA to ward to polling unit, ending in a spreadsheet-style ward grid that mirrors the sample workbooks, with charts at every level.
6. **Real geography**: INEC's full polling unit register for Bayelsa, Abia and Benue, loaded through the admin console and editable there afterwards.

## 2. Goals

1. One codebase and one backend serve the website and the mobile app.
2. Agents can submit results and sheet photos reliably from the mobile app on weak networks.
3. An election only shows, counts and reports on the areas it actually covers.
4. A change to the database and the screens that use it lands in a single pull request.
5. Keep the existing integrity guarantees (RLS, audit log, image hashes, officer verification, lock switch).
6. Anyone can follow live results on the website and in the mobile app without an account.
7. An admin can watch an election the way the workbook is laid out — one screen per level, ending in a row per polling unit — and can see an over-vote on the unit where it happened rather than inside a netted total.
8. Every screen is usable by someone who is not technical: plain language with no database or developer jargon, no raw error text, large tap targets, and an obvious next step on every screen including the empty ones.

## 3. Non-Goals

- Rebuilding the web screens as native Flutter screens (revisit only if the WebView proves insufficient, see section 8).
- Any connection to INEC systems.
- OCR, SMS/USSD fallback and anomaly detection (still Phase 2).
- A separate backend server. Supabase remains the only backend.

## 4. Users and Roles

Unchanged from v1.0. All roles use the same web app, inside the mobile shell or in a browser.

| Role | Main use of the mobile app |
|---|---|
| Polling unit agent | Enter figures, photograph the EC8A, submit, see status |
| Ward / LGA officer | Review submissions, verify, flag, request correction |
| Admin | Elections, parties, imports, users, audit, export (web recommended) |
| Public viewer | Watch live results and browse the drill-down, no account needed |

Stakeholder: Zamir, who supplied the sample workbooks.

## 5. Current State (what already exists)

| Area | Status |
|---|---|
| Schema, RLS, audit triggers, roll-up views, storage policies | Done |
| Agent portal: validated form, multi-photo upload with compression and SHA-256, offline queue, atomic `submit_result` | Done |
| Officer verification: figures beside zoomable EC8A, verify / flag / request correction, stale-review protection | Done |
| Public dashboard: State to LGA to Ward to PU, progress at each level, verified-only or all-reported switch | Done |
| Admin console: elections, parties, polling unit and agent spreadsheet import, results import by workbook, users, audit log, export, lock switch | Done |
| Homepage with live track count, next-election dates, how it works and FAQ | Done |
| PWA, mobile polish, load test, security review, change-password screen | Not done (Feature 6) |

## 6. Scope of This Version

### 6.1 Election scope (by-elections)

**Problem.** An election today has no area. `elections` holds only name, type, date and lock state, and `reporting_progress` counts every polling unit in the database. A by-election in one constituency would show every other polling unit as "not reported".

**Requirements**
- R1. An election can be limited to one or more areas: a whole state, specific LGAs, or specific wards.
- R2. Progress, totals and drill-down pages for an election include only polling units inside its scope.
- R3. Agents see only elections that include their assigned polling unit.
- R4. Officer lists show only in-scope polling units for the chosen election.
- R5. Admin console lets the admin set an election's scope when creating or editing it.
- R6. Elections with no scope set behave as today (all polling units) so existing data keeps working.

**Proposed data change** (migration `06_election_scope.sql`): an `election_areas` table (election, plus a state, LGA or ward reference) and scope-aware versions of the progress and totals views.

### 6.2 Registered voters per election (decision needed)

`polling_units.registered_voters` is one number per polling unit. That is enough if the register does not change between elections. If it does, add `election_units` (election, polling unit, registered voters) and read from it first. See open question Q2.

### 6.3 Reference sheets (structure only)

The three workbooks (one per LGA, one sheet per ward, one row per polling unit) show how the data connects. Their values are samples, not data to load, and can be changed freely to test behaviour. Real registers arrive later through the admin console.

**How a sheet row maps to the platform**

| Sheet column | Platform |
|---|---|
| RA | Ward name |
| PU | `polling_units.name` |
| DELIM | `polling_units.pu_code`, format `SS-LL-WW-PPP` (state, LGA, ward, unit) |
| NO OF REG. VOTERS | `polling_units.registered_voters` |
| NO. ACCREDITED VOTERS | `results.accredited_voters` |
| Party columns (A to ZLP) | `party_votes`, one row per party |
| VALID VOTERS | `results.valid_votes` (sum of party votes) |
| REJECT VOTERS | `results.rejected_votes` |
| TOTAL VOTER CAST | `results.total_votes_cast` (valid plus rejected) |
| CHECK FOR OVER VOTING | `results.over_voting` (total cast minus accredited). Stored and flagged, never blocked — see below |
| TOTAL row | `ward_totals` and `lga_totals` views |

**Tested behaviour.** Sample values were filled into a scratch copy of one ward sheet and recalculated. Valid votes are the sum of the party columns, total cast is valid plus rejected, and the check column is total cast minus accredited, so a positive number means over-voting. The sheet's TOTAL row nets that check across units, so an over-vote in one unit can be hidden by an under-vote in another. The platform checks each polling unit on its own, and also checks that accredited does not exceed registered, which the sheet does not.

**Change (decided 2026-10-06): the checks are recorded, not enforced.** A result where total cast exceeds accredited, or where accredited exceeds registered, is **stored and shown in red** instead of being rejected. Agents work in the field on one attempt at the sheet, so a figure they can see but cannot record is worse than a figure recorded and flagged. Both conditions are computed at every level as counts of affected polling units, never as a netted total, so an over-vote can never be hidden by an under-vote elsewhere. The only rule still enforced at write time is arithmetic: `total cast = valid + rejected`.

The constraint removed to allow this is `check (total_votes_cast <= accredited_voters)` on `results`. Note that Postgres names both of that table's remaining multi-column checks `results_check` and `results_check1`, so the migration drops by discovered name and must not guess — dropping the wrong one would remove the arithmetic guard instead.

**Requirements**
- R7. The importer's columns `state, lga, ward, pu_code, pu_name, registered_voters` match the first columns of these sheets. The console reads a sheet directly (S9), so the conversion script in `data/` is how the **register** is loaded from the sample workbooks, not a step the collation officer performs.
- R8. The conversion skips TOTAL rows and handles the header sitting on row 1 or row 2.
- R9. The sheets use a fixed set of party columns. The platform keeps parties in the `parties` table so the list can change by election (see Q7).
- R10. Real register files stay outside the repo unless the owner approves committing them (Q6).
- R11. **Real geography for three states.** INEC's polling unit register is loaded for Bayelsa, Abia and Benue: the full hierarchy of state, LGA, ward and polling unit with delimitation codes. Verified counts are Bayelsa 8 LGAs / 105 wards / 2,244 polling units, Abia 17 / 184 / 4,062, Benue 23 / 276 / 5,102 — 11,408 units. Codes are stored with hyphens (`06-02-01-010`); the source returns slashes and must be converted on ingest.
- R12. **Registered voters per polling unit are available for Bayelsa only.** INEC publishes them in its PVC-collection sheet for Bayelsa (2,244 rows); for Abia and Benue only state-level totals are published. Those two states load with `registered_voters` **null**, which the UI shows as "not available" and never as zero, and turnout is not computed for them. A unit with no register must never be flagged for accredited exceeding registered. The figures are never backfilled from another source.
- R13. **The register is snapshotted, not fetched live.** A script in `data/` fetches it once and writes CSV outside the repo; the app never calls the source at runtime. The source API is undocumented, carries no licence, and its key is scraped from a browser bundle, so it is not a dependency we can rely on.
- R14. **Import reports data-quality problems rather than rejecting the file.** Observed in the three sample workbooks and expected in real ones: a repeated placeholder registered-voter figure, a unit with zero registered voters, units with implausibly small registers, a polling unit name repeated across two different codes, sheets whose RA column disagrees with the sheet name, and defective check-column formulas. These surface as a review list.

### 6.4 Mobile app

**Approach.** A Flutter app with one WebView that loads the hosted web app. No screens are duplicated natively.

Requirements
- M1. Loads the web app from a configurable URL per environment (dev, staging, production), set at build time.
- M2. Camera and photo library work from the agent's photo upload (the web uses a file input with `capture="environment"`). The shell must request the OS permissions and handle the file chooser.
- M3. Sign-in persists across app restarts. The web session lives in browser storage, so the WebView's storage must persist and be tested on low-end Android devices.
- M4. Navigation stays inside the app's own domain. External links open in the system browser.
- M5. Android back button navigates web history, then exits.
- M6. A native "no connection" screen with retry when the page cannot load.
- M7. Opens on a choice between **View live results** (no account) and **Staff sign in**. Signed-in users go straight to their role's home. The marketing homepage is skipped in the app.
- M8. HTTPS only. No secrets in the app. Debugging disabled in release builds.
- M9. Splash screen and app icon in the platform's branding, with the "unofficial" notice in the store listing and an About screen.
- M10. Share links from the web (such as a ward page) open in the app when installed (phase 2).

**Known limitations to design around**
- The offline submit queue (IndexedDB, retry every 30 seconds) only runs while the page is open. If the agent closes or backgrounds the app, queued results wait until it is reopened. The UI must keep telling agents to wait for the "sent" confirmation.
- Public pages are not available offline until the web app gets a service worker (Feature 6). A WebView alone does not add that.
- Mitigation path: ship with the limitation and clear messaging first, then add the PWA service worker, then consider a native queue that sends in the background if field testing shows lost submissions.

**Android first.** iOS follows if Q4 says it is needed. File chooser and permission handling differ between the platforms and each needs its own device testing.

### 6.5 Web changes

- W1. Election scope in the admin console and in every area view (6.1).
- W2. Feature 6 items: web manifest and service worker, mobile polish, change-password screen, load test, security review.
- W3. Cache the roll-up totals (materialized views or an edge cache) before an election with many public viewers.
- W4. A mobile-mode flag so the app can hide marketing sections without forking the UI.
- W5. The admin situation room (6.8): the drill-down routes, the ward grid and the charts at every level, built out of the existing shell rather than a second navigation model.
- W6. Geography CRUD and the workbook import (6.8 S8, S9), which the register load (R11) also uses.
- W7. The usability requirements U1 to U5, applied to the whole app — the admin console, the public home page and the agent mobile surface alike, not only to the new screens.

### 6.6 Live results for other users

**What exists.** The public pages (`/results`, `/state`, `/lga`, `/ward`, `/pu`) already work without login, with progress at every level and a 20-second refresh while the tab is visible. Realtime events reach public viewers only for rows they may read, which means verified results. Unverified submissions appear on the next timed refresh. Today each viewer queries the database directly.

**Requirements**
- L1. Anyone can open live results on the website and in the mobile app with no account.
- L2. Public figures update without manual refresh, and every page shows a "last updated" time.
- L3. The default view is verified results only, with the existing switch to include reported but unverified results. The page says which one is showing.
- L4. Totals and progress are served from a cache (materialized views or an edge cache) refreshed every few seconds, so thousands of viewers do not each hit the database.
- L5. Pages respect election scope (6.1): a by-election shows only its own areas.
- L6. In the app, if the connection drops, show the last loaded figures with a clear "offline, last updated at..." note instead of a blank page. Full offline pages need the service worker (W2).
- L7. A polling unit's entered figures and sheet photos follow the election's `public_pu_detail` setting (`verified` or `all`), so the admin controls how much the public sees.
- L8. Phase 2: push notifications when a ward or LGA finishes reporting, and share links that open in the app.

**Not changed:** public viewers have read-only access and never see unverified sheet photos unless the admin sets `public_pu_detail` to `all`.

### 6.7 Results navigation flow

The app is browsed the way the sheets are laid out: you go down one level at a time, and the polling unit screen is the equivalent of one sheet row.

1. **Elections:** the user picks an election.
2. **States:** the states the election covers (see 6.1).
3. **LGAs:** the LGAs in the chosen state.
4. **Wards:** the wards in the chosen LGA.
5. **Polling units:** the polling units in the chosen ward. This screen is the equivalent of one sheet, which is why the ward earns its own level rather than appearing as a heading inside the unit list (Q11, answered 2026-10-06).
6. **Polling unit detail:** everything known about that one unit.

**Requirements**
- N1. Every list level shows the rolled-up total and reporting progress for each item, for example "42 of 60 polling units verified".
- N2. A breadcrumb (Election > State > LGA > Ward > Unit) and the Android back button return one level at a time.
- N3. Everything shown is limited to the chosen election's scope.
- N4. The same flow works on the website and in the mobile app (the app loads the web screens).
- N5. The polling unit detail screen shows:
  - Name, `pu_code` (the DELIM code), ward, LGA and state
  - Registered voters and accredited voters
  - Votes for every party in that election
  - Valid votes, rejected votes and total votes cast
  - The over-voting check, highlighted when total cast is above accredited
  - Status: awaiting result, pending verification, verified, flagged, or no voting held (with reason)
  - Time of last update, and the sheet photos as allowed by the election's `public_pu_detail` setting
- N6. A unit with no result yet still opens and shows its register details with "Awaiting result", never zeros.

### 6.8 Admin situation room

Section 6.7 describes the public, no-login flow, which is built. The **situation room** is the same descent behind a login, for the admin watching an election and for a party's situation room on the day. It is not a different navigation model — it is the same five levels with more detail and more honesty about what is unsettled.

**What differs from the public flow**

| | Public (6.7) | Admin situation room |
|---|---|---|
| Which results | Verified only by default, with a switch to include reported | All reported results, including unverified, and officer-flagged rows marked as excluded |
| Polling unit level | A list of units with a status | A spreadsheet grid, one row per unit, matching the workbook in 6.3 |
| Charts | Party totals and progress | Votes by party, reporting progress and turnout at **every** level, plus party strength and the leading party across the level's children |
| Geography | Read-only | Fully editable |
| Import | None | Workbook (.xlsx/.xlsm) or CSV import — the template is the election's register, one tab per ward |

**Routes.** `/admin/results` (all elections), then `/admin/results/:eid`, `/admin/results/:eid/state/:id`, `/admin/results/:eid/lga/:id`, `/admin/results/:eid/ward/:id`. The election is a path segment, not a query parameter, so every level is linkable and the Android back button works.

**Requirements**

- S1. The election overview lists every election with its reporting progress and its own charts, and each row opens that election.
- S2. The ward screen is a grid with one row per polling unit and the columns of 6.3 in the same order: S/N, PU code, PU name, registered voters, accredited voters, one column per party, valid votes, rejected votes, total votes cast, and the over-voting check. It ends in a totals row.
- S3. Over-voting and over-accreditation are shown per unit in red, and at every roll-up as a **count of affected polling units** plus their excess. They are never netted into a single signed figure, so an over-vote in one unit cannot be hidden by an under-vote in another.
- S4. Every level shows votes by party, reporting progress and turnout. Every level that has children (election, state, LGA) additionally shows the children's party shares side by side as a 100% stacked bar, and a table naming the leading party in each child with its margin and how much of that child has actually counted — a lead in an area that is 4% reported is not a lead yet, and a table that hides the difference misleads. Charts are only drawn where they mean something: a "comparison" of one child is suppressed rather than drawn as a single bar.
- S5. N1 applies here too: each row of each list shows that child's own figures, for example "42 of 60 polling units verified".
- S6. Officer-flagged results are visible but excluded from totals, and the grid states how many were excluded and how many votes they hold — otherwise a ward looks finished when it is not.
- S7. N6 applies here too: an unreported unit shows its register details and "Awaiting result", never zeros. Where registered voters are unknown (R12), it shows "not available" and turnout is omitted rather than shown as zero.
- S8. Geography is editable in the admin console: add, rename and delete states, LGAs, wards and polling units. A delete is refused with a plain-language reason when children or results exist.
- S9. A workbook (`.xlsx`/`.xlsm`) or CSV can be imported into an election, resolving polling units by their code and parties by their acronym, and refusing unknown parties rather than inventing them. The import reports data-quality problems as a review list (R14). Four things make it usable by a collation officer rather than by a developer: the template the console offers **is the election's own register** — already carrying each unit's code and geography, so a sheet is filled in rather than typed out; it is handed out **in the shape the officers already fill in**, one tab per ward with that ward's own headings (`DELIM` for the code, `PU` for the name, `NO. ACCREDITED VOTERS`, `REJECT VOTERS`, `CHECK FOR OVER VOTING`) and the sheet's own arithmetic as live formulas, so the over-voting check still works as they type; the workbook is read **whole**, every tab at once, so an LGA is one upload rather than one upload per ward, with a line per tab saying what is ready and what still has a problem; and a workbook is read directly, so the conversion script in `data/` is a convenience for the register load rather than a step the officer has to run. Anything written in the sheet that is **not** understood — a column that is neither a party nor a known reference column — stops the import rather than being ignored, since the totals are derived from the columns that are read and a silently dropped party column would understate every figure without looking wrong. A tab that is not a results sheet at all (a cover page, a note) is skipped rather than treated as a mistake, but a tab that *is* one and cannot be imported stops the whole workbook, so ten wards are never imported while two are silently left out.
- S10. **These screens are admin-only.** The new database views over `results` serve flagged rows, so they must be created with `security_invoker = true` — the existing roll-up views are plain views that run with the owner's rights and bypass row-level security, which is exactly why they filter `status` themselves. Getting this wrong leaks flagged results to every role the view is granted to.
- S11. S8's deletes must also warn when the area is referenced by an election's scope, since `election_areas` holds area ids without a foreign key and would otherwise keep a pointer to a row that no longer exists.
- S12. **Spreadsheets are the default download everywhere, and CSV is the secondary.** Every download the console offers — the poll unit list, the agent list, the results template, the results export, the ward grid — offers a spreadsheet button with a small "or CSV" link beside it, and the two write the same rows. A CSV is a worse carrier for the data this app is made of: `25-10-01-001` opens in Excel as a date, a phone number loses its leading zero, and a ward named `1/2` becomes a fraction. A workbook carries each value's type with it, so a code stays a code and a figure stays summable. CSV is kept because it is still the right answer sometimes — pasting into another system, a script, a phone with no spreadsheet app — not because it is equivalent. Where a download is a workbook of several tabs, the CSV link writes the same rows as one flat sheet, since a CSV cannot hold tabs.

**Usability requirements (all three surfaces: admin, public home, agent mobile)**

- U1. No raw database or developer text is shown to a user. Failures read as a plain sentence with a short code to quote to support; the underlying text stays in the audit log.
- U2. Every screen has a next step, including empty ones, and a first-time admin sees the order of setup (polling units, parties, election, users) rather than being led straight to creating an election.
- U3. A request that fails is not reported as "nothing here". Offline is stated as offline, with a retry.
- U4. Interactive targets are at least 44px on a phone; numeric fields open a number pad; nothing depends on hover, which does not exist in the mobile WebView.
- U5. Jargon is not used in the interface: "polling unit" rather than "PU", "the areas it covers" rather than "scope", and status words from a single shared list.

## 7. Monorepo Structure

```
collation/
├── apps/
│   ├── web/              # existing React + Vite + Tailwind app, moved as-is
│   └── mobile/           # Flutter WebView shell
├── supabase/             # schema.sql, 02...05_*.sql, new migrations, seed.sql
│   └── functions/
│       └── admin-users/  # Edge Function (service_role stays here only)
├── data/                 # import conversion script and sample CSV
├── docs/                 # PRD.md, architecture notes
├── .github/workflows/    # CI, path-filtered per app
├── netlify.toml
├── package.json          # npm workspaces for JS packages only (apps/web)
└── README.md
```

**Rules**
- Flutter and Node tooling stay separate: each app keeps its own dependency files and build commands.
- `supabase/` lives at the repo root because both apps depend on it. Every schema change is a numbered SQL file or migration, reviewed with the screens that use it.
- Netlify builds only `apps/web`: set the base directory to `apps/web` and confirm the publish path on the first deploy.
- CI runs per path: web lint and build when `apps/web/**` changes, Flutter analyze and tests when `apps/mobile/**` changes, SQL checks when `supabase/**` changes.
- `.gitignore` must include `node_modules`, `dist`, `.env`, `.DS_Store`, **`supabase/.temp`** (it holds project link details and is not ignored today), Flutter build output, and keystore files.
- Environment values (Supabase URL, anon key, web app URL) come from per-environment config, never from committed files. The `service_role` key never appears in the repo.

## 8. Technical Decisions

| Decision | Choice | Reason |
|---|---|---|
| Mobile approach | Flutter WebView shell | Reuses the finished web app; native only where the browser falls short |
| WebView package | Decide in a short spike | Compare `webview_flutter` and `flutter_inappwebview` on file chooser, camera permission and storage persistence |
| Backend | Existing Supabase project | Already holds the schema, RLS, storage, realtime and the admin Edge Function |
| Hosting | Netlify for web, Play Store for Android | Existing deploy flow |
| Re-evaluate native screens | If field tests show lost submissions or unusable camera flow | A WebView is the lowest-effort start, not a promise |
| Spreadsheet read and write | Hand-rolled in `apps/web/src/lib/` (`xlsx.js`, `xlsxWrite.js`) | The only SheetJS build on npm is 0.18.5, which carries CVE-2023-30533, and the fixed releases are published off the registry and cannot be installed. An `.xlsx` is a ZIP of XML parts; both directions are a few hundred lines, and the reader is the shared path for every import, so a defect there is visible in one place |
| Workbooks out | The owner's shape — one tab per ward (`lib/wardSheet.js`) | The officers are already filling in a sheet that looks like this, and a template that does not round-trip is a template nobody uses. Read back whole, so an LGA is one upload |

## 9. Non-Functional Requirements

- **Performance:** public dashboard under 3 seconds on 3G (the page is about 220 KB gzipped today; check on a throttled profile). Photos at most 1 MB each.
- **Scalability:** design for many agents submitting within a few hours and a much larger number of public viewers watching at once (target in Q9). Upgrade the Supabase plan before election day, serve viewer totals from a cache, and load test both groups.
- **Security:** RLS on every table, private storage bucket, audit trail, authorization enforced in the database. Disabled accounts stop working at the next request.
- **Privacy:** agent phone numbers and emails are personal data under the Nigeria Data Protection Act. Publish a privacy notice with the store listing.
- **Reliability:** database backups on; point-in-time recovery on a paid plan before election day.
- **Accessibility:** large touch targets and high contrast (already in the web styling). Hausa, Yoruba, Igbo and Pidgin labels stay Phase 2.

## 10. Success Metrics (proposed targets)

- At least 90% of in-scope polling units report within 6 hours of the close of polls.
- Under 2% of submissions flagged for arithmetic errors.
- Median submission time under 90 seconds on mobile.
- Photo upload success of at least 98% on first or queued retry attempt.
- Zero unauthorised cross-polling-unit edits.
- Crash-free sessions in the mobile app of at least 99%.
- Public figures no more than 30 seconds behind the verified data, and shown with a last-updated time.

## 11. Milestones

| # | Milestone | Done when |
|---|---|---|
| M0 | Monorepo migration | Web app moved to `apps/web`, Netlify deploys from it, CI green, `.gitignore` fixed |
| M1 | Election scope | Migration, scope-aware views, admin UI and agent/officer filtering working on test data |
| M2 | Import conversion script | Script turns a ward sheet into the importer's CSV and passes the importer's checks on the sample workbooks |
| M3 | Mobile shell spike | WebView package chosen; login, persistence, camera and photo upload working on real Android devices |
| M4 | Mobile shell v1 | Items M1 to M9 done; internal test build distributed |
| M5 | Web Feature 6 and live viewing | Service worker, change-password, cached totals for viewers, load test for agents and viewers, security review |
| M6 | Dry run | Pilot with real devices on 3G/4G and fake agents across several wards |
| M7 | Release | Store listing, privacy notice and unofficial-tool notice live; election-day support plan ready |
| M8 | Admin situation room | Descent from election to ward to polling unit with charts at every level; the ward grid from 6.3; over-voting and over-accreditation stored and flagged rather than blocked; geography CRUD; INEC's register for Bayelsa, Abia and Benue loaded (R11–R13); the usability requirements U1–U5 met on all three surfaces |

M8 is being delivered **out of order, immediately after M1**, because the situation room is what makes collected results watchable and it is the milestone the owner asked for next. It absorbs **M2** (the conversion script), which S9's import needs — so M2 no longer stands alone. M3 to M7 keep their numbers and their order.

## 12. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Camera or file chooser fails inside the WebView on some phones | Early spike on low-end Android; fall back to gallery pick; consider native camera via a bridge |
| Queued submissions stuck when the app is closed | Clear "wait for sent" messaging; background send as a later option; admin can see unreported units |
| WebView storage cleared by the OS | Test on low memory; keep drafts short-lived; prompt re-login gracefully |
| By-election scope done wrong shows false "not reported" | Scope tests on a seeded multi-LGA election before real data |
| Polling unit moves after results exist (re-import changes the ward) | Block ward changes once results exist, or warn in the importer |
| Store rejection for a thin WebView wrapper or political content | Add native value (permissions, offline screen, About), clear unofficial notice, check each store's policy for election content |
| Traffic spike on election day from agents and viewers | Cached totals, paid plan, load test to the Q9 target |
| Data leakage via repo | `.env` and `supabase/.temp` ignored, no service key in the client, secret scanning in CI |
| Removing the over-voting guard weakens data integrity | Both checks are computed and shown at every level as counts of affected units, never netted; the arithmetic check `total = valid + rejected` is kept; the migration drops the constraint by discovered name so it cannot remove the arithmetic guard by mistake |
| A new view over `results` leaks flagged results | New views are created `security_invoker = true` (S10) and verified by querying them as an agent and as anon, not by inspection alone — the existing roll-up views already bypass RLS, so this is a live footgun |
| Abia and Benue have no per-unit register (R12) | Those units load with `registered_voters` null; turnout is omitted and shown as "not available", never zero, and no unit is flagged for accredited exceeding registered off a missing register |
| The geography source API changes or disappears | It is snapshotted once to CSV outside the repo and never called at runtime (R13); an MIT-licensed mirror exists as a fallback for the hierarchy, though it has no voter counts |

## 13. Open Questions

- Q1. Which elections come first, and over which areas? (Drives the scope model and test data.)
- Q2. Does the registered-voter count change between elections? (Decides whether `election_units` is needed.) **Now pressing:** the ward grid's registered-voters column and the turnout denominator both read the single `polling_units.registered_voters`, so if the register changes between elections, `election_units` is needed and both must read from it first. See also R12 — for Abia and Benue there is no per-unit register published at all.
- Q3. Do agents cover one polling unit each, or a ward? Today an agent is assigned to exactly one.
- Q4. Android only for launch, or iOS too?
- Q5. Distribution: Play Store, direct APK to agents, or both?
- Q6. When real register files arrive, may they and the generated CSVs be committed to the repo, or kept outside it?
- Q7. Is the party list for by-elections different per election? Parties are global today.
- Q8. Should the public default be verified results only, or all reported results with a label? (L3 assumes verified only.)
- Q9. What is the expected peak number of people watching at once? This sets the caching and load-test target.
- Q10. Do any viewers need a login for extra access, such as party stakeholders? L1 assumes everyone watches without an account.
- Q11. **Answered 2026-10-06:** wards keep their own screen — State > LGA > Ward > Unit. A ward is one sheet in the workbooks, so it earns its own level rather than appearing as a heading inside the unit list. See 6.7 and 6.8.
- Q12. Should election scope be able to target a **senatorial district, federal constituency or state constituency**? Most Nigerian by-elections are for one of those, but 6.1's scope model only reaches a whole state, an LGA or a ward. **Deferred 2026-10-06:** ship the four-level descent first; adding the levels later is additive (one more allowed `level` value in `election_areas` plus a lookup table), so nothing built now needs rework. This matters more now that real geography is loaded.

## 14. Out of Scope for Now

OCR of result sheets, SMS/USSD submission, anomaly detection, heatmaps, multi-language UI, and native rewrites of the web screens.

## 15. Working Agreement for Coding Agents

Several people and agents change this repo, and the web app, mobile app and database depend on each other. Stale code causes conflicts and broken builds, so:

1. **Always pull the latest changes before starting any work.** Run `git pull` on the working branch at the start of every session and every new task, before reading code or making edits.
2. **Pull again before committing and pushing.** If other changes arrived in the meantime, bring them in and re-run the checks first.
3. **Handle conflicts carefully.** If a pull brings conflicts or changes to the same files, resolve them without discarding anyone else's work, and stop to ask if the intent is unclear.
4. **Re-read this PRD after pulling.** It may have changed, and the latest version is the source of truth.
5. **Check `supabase/` for new migrations after pulling** before touching code that depends on the database.

## Public live pages

The public site exposes read-only live pages at `/results` (also `/live/results`) and `/incidents` (also `/live/incidents`).

Run `supabase/16_public_incidents.sql` after the incidents migrations (`13_incidents.sql` and `14_incidents_minimal_form.sql`) to publish only confirmed incidents. The underlying incidents table remains private to authenticated staff.
