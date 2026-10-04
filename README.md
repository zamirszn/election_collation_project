# 🗳️ Election Result Collation Platform

A mobile-first web app for collating election results from polling units in real time. Polling unit agents log in, enter party votes, and upload a photo of the signed result sheet (EC8A). Results roll up live from Polling Unit → Ward → LGA → State and appear on a public dashboard.

> **Disclaimer:** This is an **unofficial** party/observer result tracking tool. It is not affiliated with INEC. Only INEC's official collation process and the IReV portal are legally authoritative.

## 🧭 Build Progress

| # | Feature | Status |
|---|---|---|
| 1 | **Foundation:** Supabase schema, RLS, audit trail, roll-up views, storage policies, auth, role-based routing, public shell with reporting progress | ✅ Done |
| 2 | **Agent portal:** result form with live validation, multi-photo upload with compression and SHA-256 hash, offline queue, atomic submit | ✅ Done |
| 3 | **Officer verification:** PU list with live status, figures beside the zoomable EC8A, verify / flag / request correction | ✅ Done |
| 4 | **Public dashboard:** party totals, charts, drill-down State → LGA → Ward → PU, progress at every level, live refresh | ✅ Done |
| 5 | **Admin console:** elections, parties, CSV import for polling units and agents, users, audit viewer, results export, lock switch | ✅ Done |
| H | **Homepage:** landing page at `/` with live track count, Nigerian elections guide, how it works, FAQ | ✅ Done |
| 6 | PWA, mobile polish, load test, security review | ⏳ Next |

### What Feature 1 includes
- `supabase/schema.sql`: all tables, DB-level checks (`total = valid + rejected`, `total ≤ accredited`), RLS on every table, helper functions, audit triggers on results, party votes, images, elections, parties and profiles, and the `ward_totals`, `lga_totals`, `state_totals` and `reporting_progress` views (flagged results are excluded from totals).
- Result integrity in the database: agents can only write their own PU while the election is unlocked; any agent edit resets status to `submitted`; officers can change only `status` and `flag_reason`, never the figures.
- Storage policies for the private `result-sheets` bucket (agents upload only into `<pu_code>/`).
- Realtime enabled on `results` and `party_votes`.
- App: login (phone or email), `AuthProvider`, `ProtectedRoute`, role-based portals (stubs), public page with reporting progress and the unofficial disclaimer on every page.
- `supabase/seed.sql`: five test parties, a test election, 1 state, 1 LGA, 2 wards, 4 polling units.

### What Feature 2 includes
- **Run `supabase/02_agent_submit.sql`** after `schema.sql` (SQL editor, once). It adds the `submit_result` function, which saves the figures and party votes in one transaction and rejects party votes that do not add up to valid votes. It also closes a gap from Feature 1: agents can no longer change party votes or images on a verified result.
- Agent dashboard: assigned polling unit, elections with status (Not started / Submitted / Verified / Needs correction), the officer's flag reason, and a banner for anything waiting to send.
- Result form: live checks (accredited ≤ registered, total ≤ accredited, party votes = valid votes), total cast calculated automatically, party logo or coloured badge per party, a photo is required before submitting.
- Photos: camera or gallery, several per submission, compressed to JPEG ≤ 1 MB, SHA-256 hash of the uploaded bytes stored with each image, content-addressed paths so retries never duplicate.
- Offline tolerance: the form is saved as a draft on the phone after every change. On submit, figures and photos go into an IndexedDB queue that retries on reconnect and every 30 seconds. Network failures retry; rejections (locked election, failed validation) stop and show the reason.
- Confirmation screen with timestamp and reference ID (first 8 characters of the result ID).

**Test it:** log in as the test agent, open "Test Election", submit figures with a photo, then check the `results`, `party_votes`, `result_images` and `audit_log` tables. Switch the browser to offline in dev tools and submit again to see the queue.

### What Feature 3 includes
- **Run `supabase/03_officer_review.sql`** after `02_agent_submit.sql` (once). It adds `results.flag_type`, updates the write guard, and adds the `review_result` function.
- Officer list (`/officer`): election picker, ward picker for LGA officers and admins, search by name or PU code, status filters with counts (Not started, Submitted, Flagged, Verified), a verified-progress bar, and live updates as agents submit.
- Verify screen (`/officer/pu/:id?e=<election>`): entered figures with party shares on one side, the EC8A photos on the other, with a full-screen zoom viewer (buttons, double-click, scroll to pan). Stacked on phones.
- Automatic arithmetic checks shown as ✓ / ✗ next to the figures.
- Photo integrity: each photo is downloaded through a short-lived signed URL and its SHA-256 is compared with the hash stored at upload. A mismatch is shown in red.
- Actions: **Verify**, **Request correction** (reason required, agent sees it and can resubmit), **Flag issue** (reason required). An agent edit sends a result back to "Submitted".
- Stale-review protection: `review_result` only applies if the result has not changed since the officer opened it, so figures can never be verified unseen.

### What Feature 4 includes
- **Run `supabase/04_public_dashboard.sql`** after `03_officer_review.sql` (once). It adds `elections.public_pu_detail`, public read policies for published sheets, `verified_votes` on the totals views, progress views per state / LGA / ward, and a `pu_status` view.
- Public pages, no login: `/results` (all states), `/state/:id`, `/lga/:id`, `/ward/:id`, `/pu/:id`. Breadcrumbs, shareable links (election and mode are kept in the URL).
- Each area shows: reporting progress ("1,204 of 3,500 polling units reported (34%)"), a share-of-votes strip, a bar chart and a results table, then the areas below it with their own progress and which party has the most votes there. No page declares a winner.
- **All reported / Verified only** switch. "All reported" includes results not yet verified and says so on the page.
- Polling unit page: entered figures, party votes and the EC8A photos with zoom. Controlled per election by `public_pu_detail`: `verified` (default) shows only officer-verified results, `all` also shows reported ones. Change it with `update elections set public_pu_detail = 'all' where id = 1;` until the admin console arrives.
- Live refresh: realtime events plus a 20-second timed refresh while the tab is visible.
- Routes are code-split, so agents and officers never download the chart library.

### What Feature 5 includes
- **Run `supabase/05_admin_console.sql`** after `04_public_dashboard.sql` (once), and **deploy the `admin-users` Edge Function** (see "Deploy the admin-users function"). The SQL adds `profiles.disabled` and `profiles.email`, the `import_polling_units` and `export_results` functions, audit-log indexes, and a public `party-logos` bucket that only admins can write to.
- Admin console at `/admin` (admins only, one lazy-loaded chunk): Overview, Elections, Parties, Polling units, Users, Audit log, Export.
- **Elections:** create, edit, delete (blocked by the database once results exist), the **Lock / Unlock** switch with a confirmation that says what it does, and the public polling-unit visibility setting (`verified` or `all`), which replaces the SQL command from Feature 4.
- **Parties:** add and edit acronym, name, colour and logo (PNG/JPEG/WebP under 512 KB). A party with recorded votes cannot be deleted.
- **Polling units:** CSV import. The whole file is checked in the browser first (required columns, empty cells, duplicate or unsafe `pu_code`, non-numeric registered voters) and nothing is sent until it is clean. Import runs in batches of 500 and is repeatable: existing codes are updated, new ones added. Plus a searchable list.
- **Users:** add one user of any role, import agents from CSV (with a pre-check that every polling unit exists, and a downloadable file of any rows that failed), edit role or assignment, reset a password, and **disable / enable** an account. Disabling takes effect on the next request: the database stops recognising the person's role, so every agent, officer and admin permission stops matching immediately.
- **Audit log:** filter by table, action, date and record ID; expand a row to see exactly which fields changed (old value struck through, new value beside it) and who did it. Account creation and password resets are logged with the admin who did them; passwords are never logged.
- **Export:** CSV of every polling unit's figures and party votes for an election. It includes flagged and unverified results with a `status` column (it is the raw record, not the public totals), and can optionally list polling units that have not reported. Text cells that start with `=`, `+`, `-` or `@` are prefixed with `'` so a spreadsheet never runs them as formulas.
- **Fix to login:** phone numbers typed the Nigerian way (`0801 234 5678`) are now converted to `+234…` before sign-in, because Supabase stores phones in international format.

**Why an Edge Function:** creating a login needs the `service_role` key, which must never reach the browser. The `admin-users` function holds it, checks that the caller is a signed-in, enabled admin on every request, creates the login and its profile together (rolling back the login if the profile fails), and writes the audit entry.

### What the homepage includes
The public front door is now `/` (the results dashboard moved to `/results`). No SQL changes and no new packages.
- **Hero** with the unofficial-tool notice, then the **live track count**: polling units on the platform, results reported, results verified, a progress bar and coverage (states, LGAs, wards). It reads the `reporting_progress` view and refreshes with realtime events plus a 20-second timer, the same way the results pages do.
- **Next elections**: days to go to 16 January 2027 (presidential and National Assembly) and 6 February 2027 (governorship and State Houses of Assembly).
- **Nigerian elections guide** (`#elections`): national numbers, offices and how each winner is decided, the EC8A to EC8E collation chain, PVC / BVAS / IReV, the 2027 calendar with Done / Next / Upcoming markers, and the 2023 presidential result for reference.
- **How it works** (`#how-it-works`) with the three illustrations in `public/assets`, **FAQ** (`#faq`, native `<details>`, no script) and a closing call to action.
- **Editing the facts:** every date, count and result lives in `src/lib/electionFacts.js` with a "last reviewed" note. Update that one file when INEC changes a date or publishes the 2027 register.
- **Type:** Montserrat for headings and numbers, Poppins for body text (loaded in `index.html`, set as `--font-display` and `--font-sans` in `src/index.css`). Body text is 16px or larger, with slate-700 or darker on white.

### Known gaps (planned)
- Public viewers only receive realtime events for rows they may read (verified results), so unverified submissions appear on the next 20-second refresh. For election day with many viewers, cache the totals (materialized views or an edge cache) before launch; each viewer currently queries the database directly. Feature 6 covers this.
- The public dashboard downloads about 220 KB gzipped (the chart library is about 100 KB of it). Check it on a throttled 3G profile in Feature 6; the table and share strip work without the chart if it needs trimming.
- Flagged results are excluded from every total and from public pages.
- Progress views count every polling unit on each request, which is fine for a state and needs materializing for a national election.
- There is no "change my password" screen yet, so passwords set by an admin stay until an admin resets them (Feature 6).
- Users created before Feature 5 (for example by SQL) have no stored email, so the Users list shows only their phone. This is display only; they can still log in.
- Disabling an account blocks all access through the database at once, but does not revoke the person's Supabase session token. It is harmless on its own because the token grants no role.
- Polling unit and ward moves are not blocked once results exist: re-importing a polling unit under a different ward moves its results with it.

## ✨ Features

- **Agent portal:** secure login, result entry form with live validation, multi-image upload with compression, offline draft queue
- **Verification:** ward/LGA officers compare entered figures against the uploaded sheet, then verify or flag
- **Live dashboard:** totals per party, reporting progress, drill-down from State to Polling Unit, realtime updates
- **Admin console:** manage elections, parties, polling units and agents, with CSV bulk import and results export
- **Integrity:** row-level security, versioned edits, audit log, SHA-256 image hashes, election lock switch

## 🧱 Tech Stack

| Layer | Tool |
|---|---|
| Frontend | React, Vite, Tailwind CSS (PWA) |
| Backend / DB / Auth / Storage / Realtime | Supabase (Postgres) |
| Charts | Recharts |
| Image compression | browser-image-compression |
| Hosting | Netlify |

## 📁 Project Structure

```
collation/
├── public/assets/           # logos (INEC, party logos), PWA icons
├── src/
│   ├── lib/supabase.js      # Supabase client
│   ├── pages/               # Login, agent/, officer/, admin/, public/
│   ├── components/          # Layout, SiteHeader/Footer, LiveTrackCount, ProtectedRoute, ImageUploader, ZoomImage, PartyResults
│   │   └── home/            # Hero, NextElection, ElectionsSection, HowItWorks, Faq, CallToAction
│   ├── hooks/               # useAuth, useSyncQueue, useLive, useElection, useCountUp
│   ├── lib/                 # supabase, validate, queue, images, submit, areas, status, electionFacts
│   └── App.jsx
├── supabase/schema.sql, 02…05_*.sql, seed.sql
│   └── functions/admin-users/   # Edge Function (service_role lives here only)
├── netlify.toml
└── .env.example
```

## 🚀 Getting Started

Prerequisites: Node.js 18+, a free [Supabase](https://supabase.com) account, a [Netlify](https://netlify.com) account, Git.

```bash
git clone https://github.com/<your-username>/collation.git
cd collation
npm install
cp .env.example .env     # then fill in your keys
npm run dev              # http://localhost:5173
```

### Set up Supabase

Do these in order; each step depends on the one before it.

**1. Create the project.** At supabase.com choose **New project**, pick the region closest to your users, and save the database password somewhere safe.

**2. Lock down sign-ups.** In **Authentication → Sign In / Providers**, switch **off** "Allow new users to sign up". Accounts are created only by an admin. (The dashboard's "Add user" button and the `admin-users` function still work.) Keep the **Email** provider on. If agents will log in with a phone number, also enable the **Phone** provider; if the dashboard insists on SMS provider details, use email logins instead.

**3. Create the storage bucket** `result-sheets` (private). In **SQL Editor**, run:

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('result-sheets', 'result-sheets', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;
```

(The app only ever uploads compressed JPEGs of about 1 MB, so 5 MB / JPEG-only is a safe cap. The bucket must stay private.)

**4. Run the SQL files**, each once, in this order, in the SQL Editor (paste the whole file, **Run**):

1. `supabase/schema.sql`
2. `supabase/02_agent_submit.sql`
3. `supabase/03_officer_review.sql`
4. `supabase/04_public_dashboard.sql`
5. `supabase/05_admin_console.sql`
6. `supabase/seed.sql` (test data only; skip it for a real election)

If one fails, fix the cause before running the next. Running a file twice will error on objects that already exist, which is expected.

**5. Add the keys to `.env`.** From **Settings → API** copy the **Project URL** and the **anon public** key:

```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon key>
```

> ⚠️ Never put the `service_role` key in the frontend, in `.env`, or in Git.

**6. Create the first admin** (below), then **deploy the `admin-users` function** (below). Every later account is created from the admin console.

**7. Check it works:** log in as the admin, open `/admin`, add a polling unit CSV and an agent, log in as that agent in a private window, submit a result, then open the public page `/` while logged out.

### Create the first admin
1. **Authentication → Users → Add user → Create new user**, tick **Auto Confirm User**.
2. In the SQL Editor:

```sql
insert into profiles (id, full_name, email, role)
values ('<user-uuid>', 'Admin', '<the email you used>', 'admin');
```

### Deploy the admin-users function
Needs the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) (`npm i -g supabase` or your package manager's version).

```bash
supabase login
supabase link --project-ref <your-project-ref>      # the <ref> in your project URL
supabase functions deploy admin-users --no-verify-jwt
```

`--no-verify-jwt` is intentional: the function checks the caller itself (valid session, role `admin`, not disabled) and refuses everyone else. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to the function by Supabase; you set nothing. If you prefer the dashboard, create a function named `admin-users` under **Edge Functions**, paste `supabase/functions/admin-users/index.ts`, and turn off "Verify JWT".

To confirm it deployed, log in as admin, go to **Users**, and add a user. A message saying the function "is not deployed yet" means the name or project link is wrong.

### Create a test agent
Easiest: **Admin → Users → Add a user**, role *Polling unit agent*, search the polling unit, set a password. (Or by SQL, after creating the auth user in the dashboard:)

```sql
insert into profiles (id, full_name, role, polling_unit_id)
values ('<user-uuid>', 'Test Agent', 'agent', (select id from polling_units where pu_code = '01-01-01-001'));
```

## 📥 Importing Data (Admin → Polling units / Users)

**Polling units** (`polling_units.csv`)
```csv
state,lga,ward,pu_code,pu_name,registered_voters
Lagos,Ikeja,Ward 01,25-10-01-001,Primary School I,1250
```

**Agents** (`agents.csv`)
```csv
full_name,phone,email,pu_code,password
Ada Obi,08012345678,ada@example.com,25-10-01-001,ChangeMe123!
```

## ☁️ Deploying to Netlify

1. Push to GitHub, then in Netlify: **Add new site → Import an existing project**.
2. Build command `npm run build`, publish directory `dist` (already set in `netlify.toml`, which also handles client-side routing).
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Site settings → Environment variables**.
4. Deploy. Every push to `main` redeploys; add a custom domain under **Domain management**.

## 🔐 Security Checklist

- [x] Row Level Security enabled on every table (schema.sql)
- [x] Agents can only insert/update results for their assigned PU (policy + trigger)
- [x] Storage policies restrict uploads per polling unit (bucket must be private)
- [x] `service_role` key is used only inside the `admin-users` Edge Function (never in the repo or frontend)
- [x] Public sign-ups disabled (Authentication settings)
- [ ] Election **lock** switch tested: lock, then confirm an agent cannot submit and an officer cannot verify; unlock and confirm they can
- [x] Audit triggers record every insert/update/delete on key tables
- [ ] Default agent passwords changed (admin reset until Feature 6 adds a change-password screen)

## ✅ Pre-Election Checklist

- [ ] Upgrade Supabase to a paid plan, enable point-in-time backups
- [ ] Load test with simulated agents submitting at once
- [ ] Dry run with real devices on 3G/4G
- [ ] Verify all polling units and agent assignments
- [x] "Unofficial platform" disclaimer in the shared footer

## 🗺️ Roadmap

- [ ] OCR to pre-fill figures from EC8A photos
- [ ] SMS/USSD fallback submission
- [ ] Anomaly detection (turnout above 100%, unusual swings)
- [ ] Heatmaps and PDF/Excel reports
- [ ] Multi-language UI (Hausa, Yoruba, Igbo, Pidgin)

## ⚖️ Legal and Branding

- Use INEC and party logos only with appropriate permission, and keep a visible notice that this is not an official INEC platform.
- Handle agent personal data in line with the Nigeria Data Protection Act.

## 📄 License

MIT. See `LICENSE` for details.
