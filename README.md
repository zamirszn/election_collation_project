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
| 5 | Admin console: elections, parties, CSV import for PUs and agents, audit viewer, export, lock switch | ⏳ Next |
| 6 | PWA, mobile polish, load test, security review | ⬜ |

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
- Public pages, no login: `/` (all states), `/state/:id`, `/lga/:id`, `/ward/:id`, `/pu/:id`. Breadcrumbs, shareable links (election and mode are kept in the URL).
- Each area shows: reporting progress ("1,204 of 3,500 polling units reported (34%)"), a share-of-votes strip, a bar chart and a results table, then the areas below it with their own progress and which party has the most votes there. No page declares a winner.
- **All reported / Verified only** switch. "All reported" includes results not yet verified and says so on the page.
- Polling unit page: entered figures, party votes and the EC8A photos with zoom. Controlled per election by `public_pu_detail`: `verified` (default) shows only officer-verified results, `all` also shows reported ones. Change it with `update elections set public_pu_detail = 'all' where id = 1;` until the admin console arrives.
- Live refresh: realtime events plus a 20-second timed refresh while the tab is visible.
- Routes are code-split, so agents and officers never download the chart library.

### Known gaps (planned)
- Public viewers only receive realtime events for rows they may read (verified results), so unverified submissions appear on the next 20-second refresh. For election day with many viewers, cache the totals (materialized views or an edge cache) before launch; each viewer currently queries the database directly. Feature 6 covers this.
- The public dashboard downloads about 220 KB gzipped (the chart library is about 100 KB of it). Check it on a throttled 3G profile in Feature 6; the table and share strip work without the chart if it needs trimming.
- Flagged results are excluded from every total and from public pages.
- Progress views count every polling unit on each request, which is fine for a state and needs materializing for a national election.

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
│   ├── components/          # Layout, ProtectedRoute, ImageUploader, ZoomImage, PartyResults
│   ├── hooks/               # useAuth, useSyncQueue, useLive, useElection
│   ├── lib/                 # supabase, validate, queue, images, submit, areas, status
│   └── App.jsx
├── supabase/schema.sql, seed.sql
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
1. Create a project at supabase.com.
2. Create a **private** Storage bucket named `result-sheets` **first** (the schema adds policies on it).
3. In **SQL Editor**, run `supabase/schema.sql`, then `supabase/02_agent_submit.sql`, then `supabase/03_officer_review.sql`, then `supabase/04_public_dashboard.sql`, then `supabase/seed.sql`.
4. Copy **Project URL** and **anon public key** from **Settings → API** into `.env`.

> ⚠️ Never put the `service_role` key in the frontend or commit it to Git.

### Create the first admin
1. Add a user in **Supabase → Authentication → Users** (tick "Auto confirm").
2. In the SQL editor:

```sql
insert into profiles (id, full_name, role) values ('<user-uuid>', 'Admin', 'admin');
```

### Create a test agent
Add another auth user, then:

```sql
insert into profiles (id, full_name, role, polling_unit_id)
values ('<user-uuid>', 'Test Agent', 'agent', (select id from polling_units where pu_code = '01-01-01-001'));
```

## 📥 Importing Data (arrives in Feature 5)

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
- [ ] `service_role` key is not in the repo or the frontend
- [ ] Election **lock** switch tested (policies already respect `is_locked`)
- [x] Audit triggers record every insert/update/delete on key tables
- [ ] Default agent passwords changed on first login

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
