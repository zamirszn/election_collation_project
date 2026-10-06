# Election Collation Platform (Monorepo): PRD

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

## 2. Goals

1. One codebase and one backend serve the website and the mobile app.
2. Agents can submit results and sheet photos reliably from the mobile app on weak networks.
3. An election only shows, counts and reports on the areas it actually covers.
4. A change to the database and the screens that use it lands in a single pull request.
5. Keep the existing integrity guarantees (RLS, audit log, image hashes, officer verification, lock switch).
6. Anyone can follow live results on the website and in the mobile app without an account.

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
| Admin console: elections, parties, polling unit CSV import, agent CSV import, users, audit log, export, lock switch | Done |
| Homepage with live track count and elections guide | Done |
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
| CHECK FOR OVER VOTING | Rule: total cast must not exceed accredited |
| TOTAL row | `ward_totals` and `lga_totals` views |

**Tested behaviour.** Sample values were filled into a scratch copy of one ward sheet and recalculated. Valid votes are the sum of the party columns, total cast is valid plus rejected, and the check column is total cast minus accredited, so a positive number means over-voting. The sheet's TOTAL row nets that check across units, so an over-vote in one unit can be hidden by an under-vote in another. The platform checks each polling unit on its own, and also checks that accredited does not exceed registered, which the sheet does not.

**Requirements**
- R7. The importer's columns `state, lga, ward, pu_code, pu_name, registered_voters` match the first columns of these sheets. A conversion script in `data/` turns a sheet into import CSV when real data is ready.
- R8. The conversion skips TOTAL rows and handles the header sitting on row 1 or row 2.
- R9. The sheets use a fixed set of party columns. The platform keeps parties in the `parties` table so the list can change by election (see Q7).
- R10. Real register files stay outside the repo unless the owner approves committing them (Q6).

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
4. **Polling units:** the polling units in the chosen LGA. Units are grouped under their ward heading (see Q11).
5. **Polling unit detail:** everything known about that one unit.

**Requirements**
- N1. Every list level shows the rolled-up total and reporting progress for each item, for example "42 of 60 polling units verified".
- N2. A breadcrumb (Election > State > LGA > Unit) and the Android back button return one level at a time.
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

## 13. Open Questions

- Q1. Which elections come first, and over which areas? (Drives the scope model and test data.)
- Q2. Does the registered-voter count change between elections? (Decides whether `election_units` is needed.)
- Q3. Do agents cover one polling unit each, or a ward? Today an agent is assigned to exactly one.
- Q4. Android only for launch, or iOS too?
- Q5. Distribution: Play Store, direct APK to agents, or both?
- Q6. When real register files arrive, may they and the generated CSVs be committed to the repo, or kept outside it?
- Q7. Is the party list for by-elections different per election? Parties are global today.
- Q8. Should the public default be verified results only, or all reported results with a label? (L3 assumes verified only.)
- Q9. What is the expected peak number of people watching at once? This sets the caching and load-test target.
- Q10. Do any viewers need a login for extra access, such as party stakeholders? L1 assumes everyone watches without an account.
- Q11. The flow in 6.7 goes from LGA straight to polling units, but the sheets and the built app have a ward level between them. Should wards stay as their own screen (State > LGA > Ward > Unit), or only appear as headings inside the unit list as 6.7 assumes?

## 14. Out of Scope for Now

OCR of result sheets, SMS/USSD submission, anomaly detection, heatmaps, multi-language UI, and native rewrites of the web screens.

## 15. Working Agreement for Coding Agents

Several people and agents change this repo, and the web app, mobile app and database depend on each other. Stale code causes conflicts and broken builds, so:

1. **Always pull the latest changes before starting any work.** Run `git pull` on the working branch at the start of every session and every new task, before reading code or making edits.
2. **Pull again before committing and pushing.** If other changes arrived in the meantime, bring them in and re-run the checks first.
3. **Handle conflicts carefully.** If a pull brings conflicts or changes to the same files, resolve them without discarding anyone else's work, and stop to ask if the intent is unclear.
4. **Re-read this PRD after pulling.** It may have changed, and the latest version is the source of truth.
5. **Check `supabase/` for new migrations after pulling** before touching code that depends on the database.
