# Election Result Collation Platform: PRD

> **Superseded.** This is the original v1.0 (web only). The current source of truth is the v2.0 PRD at [`/README.md`](../README.md), which adds the monorepo, the mobile app and by-election scope. Kept here for history.

**Version:** 1.0 | **Target:** MVP in 3–5 days | **Hosting:** Netlify | **Backend:** Supabase

---

## 1. Overview

A web platform where polling-unit agents log in, enter the votes recorded for each party at their polling unit, and upload a photo of the signed result sheet (EC8A). Results roll up live from Polling Unit → Ward → LGA → State, and the public (or authorised viewers) can watch totals update in real time.

> **Important positioning note:** Only INEC's official collation and the IReV portal are legally authoritative. Position this as a *party / observer / parallel result tracking tool*, not an "official result" site. Add a visible disclaimer on every public page.

## 2. Goals

1. Capture results from polling units quickly and accurately, even on weak mobile networks.
2. Keep the original EC8A photo as evidence tied to every entry.
3. Aggregate results in real time at every level.
4. Prevent fraud: only assigned agents can submit for their unit; every change is logged.
5. Stay simple enough to ship in days and handle election-day traffic.

## 3. Non-Goals (MVP)

- Replacing or connecting to INEC systems
- OCR of result sheets (Phase 2)
- Native mobile apps (a mobile-first PWA is enough)

## 4. Users and Roles

| Role | Description | Permissions |
| --- | --- | --- |
| **Polling Unit Agent** | Party/observer agent at one polling unit | Submit and edit (until locked) results and images for **their assigned PU only** |
| **Ward Collation Officer** | Reviews all PUs in a ward | View/verify PUs in ward, flag issues, lock results |
| **LGA / State Coordinator** | Oversees a wider area | View aggregates, verify, resolve flags |
| **Super Admin** | Platform owner | Manage elections, parties, polling units, users, audit logs |
| **Public Viewer** | Anyone | Read-only dashboard and verified result sheets |

## 5. Core Features

### 5.1 Agent Portal (mobile-first)

- Login with phone/email + password (admin creates accounts and assigns a polling unit).
- Dashboard showing assigned PU, election(s), and submission status.
- **Result entry form:** registered voters, accredited voters, valid votes, rejected votes, total votes cast, and votes per party (party logos and acronyms).
- **Auto-validation:** total votes must not exceed accredited voters; valid + rejected must equal total cast; party votes must sum to valid votes.
- **Image upload:** camera capture or gallery, client-side compression (≤ 1 MB), multiple images per submission, upload progress and retry.
- **Offline tolerance:** drafts saved locally; submit queue retries when network returns.
- Submission confirmation with timestamp and reference ID.

### 5.2 Verification and Collation

- Ward/LGA officers see a list of PUs with status: *Not started, Submitted, Verified, Flagged*.
- Side-by-side view: entered figures next to the uploaded EC8A image, with zoom.
- Actions: Verify, Flag (with reason), Request correction.
- Automatic roll-up totals per party at Ward, LGA and State level.

### 5.3 Public Dashboard

- Live totals per party, with charts (bar, share of votes) and a results table.
- Drill-down: State → LGA → Ward → Polling Unit.
- Reporting progress: "1,204 of 3,500 PUs reported (34%)".
- Each PU page shows entered figures and the result sheet image (verified only, configurable).
- Realtime updates, with no manual refresh.

### 5.4 Admin Console

- Create elections (type, date, scope) and manage parties (name, acronym, logo, colour).
- Bulk import states, LGAs, wards and polling units via CSV (INEC PU codes in format `SS-LL-WW-PPP`).
- Bulk create agents from CSV and assign them to PUs.
- Audit log viewer, CSV/Excel export of results, and a lock-election switch to freeze all edits.

### 5.5 Security and Integrity

- Row Level Security (RLS) in the database, so agents can only touch their own PU.
- Every result edit stored as a new version (no overwrites), with a full audit trail (who, when, old/new values, IP).
- SHA-256 hash of each uploaded image stored to detect tampering.
- Rate limiting, HTTPS only, strong password rules, optional OTP.
- Role-based routing on the frontend, and *authorisation enforced in the database*, never only in the UI.

## 6. Branding and Images

- Use official INEC logos and party logos only with appropriate permission, and keep a clear "Not an official INEC platform" notice.
- Download logos from inecnigeria.org (and party websites), then store them in `/public/assets` or Supabase Storage. Do **not** hotlink, as the host can change or block them.
- Colour palette: Nigerian green (#008751) and white, with neutral greys; party colours only on charts.

## 7. Recommended Tech Stack (the quickest path)

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend | **React + Vite + Tailwind** (PWA) | Fast to build, deploys as a static site on Netlify |
| Backend, DB, Auth, Storage, Realtime | **Supabase** (Postgres) | One service replaces a whole backend; free tier to start |
| Charts | Recharts | Easy, responsive |
| Image compression | `browser-image-compression` | Small uploads on weak networks |
| Hosting | **Netlify** | Git-based deploys, free HTTPS, CDN |

**Why this beats building your own server:** Supabase gives you login, a SQL database, file storage with access rules, and realtime subscriptions out of the box. Netlify just serves the frontend. You write almost no backend code.

## 8. Data Model (Postgres)

```sql
create table states (id serial primary key, name text unique not null);
create table lgas (id serial primary key, state_id int references states, name text not null);
create table wards (id serial primary key, lga_id int references lgas, name text not null);
create table polling_units (
  id serial primary key,
  ward_id int references wards,
  pu_code text unique not null,      -- e.g. 24-05-03-007
  name text not null,
  registered_voters int
);

create table elections (
  id serial primary key,
  name text not null,
  election_type text,                -- presidential, governorship...
  election_date date,
  is_locked boolean default false
);

create table parties (
  id serial primary key,
  acronym text unique not null,
  name text not null,
  logo_url text,
  color text
);

create table profiles (
  id uuid primary key references auth.users,
  full_name text,
  phone text,
  role text check (role in ('agent','ward_officer','lga_officer','admin')),
  polling_unit_id int references polling_units,
  ward_id int references wards,
  lga_id int references lgas
);

create table results (
  id uuid primary key default gen_random_uuid(),
  election_id int references elections,
  polling_unit_id int references polling_units,
  submitted_by uuid references profiles,
  accredited_voters int not null,
  valid_votes int not null,
  rejected_votes int not null,
  total_votes_cast int not null,
  status text default 'submitted' check (status in ('submitted','verified','flagged')),
  flag_reason text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (election_id, polling_unit_id)
);

create table party_votes (
  result_id uuid references results on delete cascade,
  party_id int references parties,
  votes int not null check (votes >= 0),
  primary key (result_id, party_id)
);

create table result_images (
  id uuid primary key default gen_random_uuid(),
  result_id uuid references results on delete cascade,
  storage_path text not null,
  sha256 text,
  uploaded_at timestamptz default now()
);

create table audit_log (
  id bigserial primary key,
  actor uuid,
  action text,
  table_name text,
  record_id text,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz default now()
);

-- Roll-up views for the dashboard
create view ward_totals as
select w.id ward_id, pv.party_id, sum(pv.votes) votes
from party_votes pv
join results r on r.id = pv.result_id
join polling_units p on p.id = r.polling_unit_id
join wards w on w.id = p.ward_id
group by w.id, pv.party_id;
-- (similar views for lga_totals, state_totals)
```

**RLS examples**

- Agents: `insert/update` on `results` only where `polling_unit_id = (select polling_unit_id from profiles where id = auth.uid())` and the election is not locked.
- Officers: `select/update status` only within their ward/LGA.
- Public: `select` on aggregate views and on `verified` results.
- Storage bucket `result-sheets`: agents upload only into a folder named after their PU code.

## 9. Key User Flows

**Agent (election day)**

1. Log in → see assigned polling unit.
2. Tap "Enter Results" → fill the form (validation runs live).
3. Take photo(s) of the EC8A → compressed, uploaded.
4. Submit → get confirmation. If offline, the submission is queued and auto-retried.

**Officer**

1. Open ward list → select a "Submitted" PU.
2. Compare figures with the image → Verify or Flag.
3. Ward total updates instantly on the dashboard.

**Public**

1. Open dashboard → see live totals → drill down to a PU and view the sheet.

## 10. Non-Functional Requirements

- **Performance:** dashboard loads \< 3 s on 3G; images ≤ 1 MB each.
- **Scalability:** designed for 10,000+ concurrent agents submitting within a few hours (use Supabase Pro plan on election day).
- **Availability:** 99.9% target; static frontend on CDN; database backups on.
- **Accessibility:** large touch targets, high contrast, English plus Hausa/Yoruba/Igbo/Pidgin labels (Phase 2).
- **Data protection:** comply with the Nigeria Data Protection Act (agent phone numbers, etc.).

## 11. Success Metrics

- ≥ 90% of polling units reported within 6 hours of close of polls.
- \< 2% of submissions flagged for arithmetic errors.
- Median submission time \< 90 seconds.
- Zero unauthorised cross-PU edits.

## 12. Build Plan: Fastest Route

| Day | Deliverable |
| --- | --- |
| 1 | Supabase project, run schema SQL, RLS, storage bucket, seed parties and test PUs |
| 2 | Vite + React app, login, agent result form, image upload |
| 3 | Officer verification screen, roll-up views, public dashboard with charts and realtime |
| 4 | Admin CSV imports (PUs, agents), audit log, polish, PWA, mobile testing |
| 5 | Load test, security review, deploy, dry-run with 20 fake agents |

### Shortcut: let AI scaffold it

Use **Claude Code** or a builder like **Bolt / Lovable** with Supabase integration, and paste Sections 4–9 of this PRD as the prompt. You will get a working first version in a few hours, then refine.

## 13. Deploy to Netlify (step by step)

1. **Create the Supabase project** at supabase.com → run the SQL from Section 8 in the SQL editor → create a Storage bucket `result-sheets` (private).
2. **Copy keys:** Project URL and `anon` public key from Settings → API. (Never expose the `service_role` key in the frontend.)
3. **Build locally:**

   ```bash
   npm create vite@latest collation -- --template react
   cd collation
   npm i @supabase/supabase-js recharts react-router-dom browser-image-compression
   npm i -D tailwindcss @tailwindcss/vite
   ```

   Create `.env`:

   ```
   VITE_SUPABASE_URL=your-url
   VITE_SUPABASE_ANON_KEY=your-anon-key
   ```
4. **Push to GitHub.**
5. **On Netlify:** Add new site → Import from Git → select the repo.
   - Build command: `npm run build`
   - Publish directory: `dist`
   - Environment variables: add the two `VITE_` keys.
6. **Add `netlify.toml`** so client-side routing works:

   ```toml
   [build]
     command = "npm run build"
     publish = "dist"

   [[redirects]]
     from = "/*"
     to = "/index.html"
     status = 200
   ```
7. **Deploy.** Every `git push` redeploys automatically. Add a custom domain under Domain settings (HTTPS is automatic).

## 14. Risks and Mitigations

| Risk | Mitigation |
| --- | --- |
| Poor network at polling units | Offline draft queue, image compression, retry logic |
| Fake or fraudulent submissions | Admin-assigned accounts, PU-locked RLS, image hashes, officer verification |
| Traffic spike on election day | Upgrade Supabase plan, CDN-served frontend, load test beforehand |
| Legal or reputational misuse | Clear "unofficial" disclaimer, no claims of declaring winners |
| Data leakage | RLS everywhere, private storage, audit logs, no service key in the client |

## 15. Phase 2 Ideas

- OCR to pre-fill figures from the EC8A photo and flag mismatches
- SMS/USSD fallback submission
- Anomaly detection (turnout > 100%, outlier swings vs. neighbouring PUs)
- Heatmap by state/LGA
- Multi-language UI and Excel/PDF report export