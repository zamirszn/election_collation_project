# Plan: Django rewrite, greenfield, one server, Docker

**Status:** proposed | **Date:** 2026-12-16 | **Branch:** `django-rewrite`

## 1. Decisions

| Decision | Choice | Why |
|---|---|---|
| Supabase | Remove every Supabase service | Owner's requirement |
| Existing data | **Not migrated** — fresh database | Owner confirmed; removes auth-hash porting, cutover and dual-running |
| Database | PostgreSQL 16 | The SQL views, functions and RLS are plain Postgres and are worth keeping |
| Authorization | Postgres RLS | A missed filter in a Django view still cannot leak data |
| Frontend | Django templates + HTMX, small vanilla JS | One language, one deployable, server-rendered |
| Charts | Chart.js (vendored) | Replaces Recharts; no build step |
| Spreadsheets | openpyxl | Replaces ~1,056 lines of hand-rolled JS and their tests |
| Hosting | **Docker Compose on one rented server** | Reproducible, moves intact, one place |
| Domain/TLS | Deferred; serve on the server IP over HTTP for now | Owner will supply a domain later |

"Everything Django" means no Supabase, no React build and no second application. HTMX, Chart.js and the offline-queue script are page-level behaviour, not another stack.

## 2. Greenfield: what is kept and what is dropped

Kept as **logic to port**, not as data:

- The 22 SQL functions and ~27 views (over-voting per unit and never netted, scoped totals, `security_invoker`, flagged rows excluded).
- The integrity rules and their reasons, from the PRD and the migration comments.
- The public URL shape, so the Flutter WebView shell and old links keep working.
- Spreadsheet rules: one tab per ward, live formulas, unknown columns stop the import, per-tab review report.
- The offline submission queue's semantics (content-addressed paths, permanent vs retryable errors).

Dropped:

- Supabase auth, GoTrue users, storage buckets, realtime, edge function.
- All existing rows, media, logins and audit history.
- The 31-file migration history — replaced by one readable baseline, now that there are no databases to upgrade.
- `apps/web` (React) and `supabase/` as runtime code. They stay on the branch as reference until the Django app reaches parity, then are deleted.

## 3. Target architecture

```
Internet → nginx (container, :80 for now, TLS later)
              ├── /static/ → volume (collected static)
              ├── /media/party-logos/ → volume, public
              ├── /_protected/ → volume, internal; private photos only via X-Accel-Redirect
              └── / → web (gunicorn, N workers)
                          └── db (PostgreSQL 16, private network)
```

Docker Compose services:

| Service | Image | Notes |
|---|---|---|
| `db` | `postgres:16-alpine` | named volume `pgdata`; no host port |
| `web` | built from `server/Dockerfile` | gunicorn; mounted `media` and `static` volumes |
| `nginx` | `nginx:1.27-alpine` | only published ports 80 (443 later) |

Local development uses the same `compose.yml` with `docker compose up`; no local Postgres install.

## 4. The hard parts

### 4.1 Users (greenfield, simplified)

Because there is no `auth.users` to migrate, the two-table `auth.users` + `profiles` split disappears. One table:

```
app_users
  id uuid pk
  email citext unique null
  phone text unique null
  password (Django hash)
  full_name text
  role: agent | ward_officer | lga_officer | admin
  polling_unit_id int null
  ward_id int null
  lga_id int null
  disabled bool default false
  is_staff bool, is_superuser bool, is_active bool
```

- Custom user model `accounts.User`, session auth (signed-cookie sessions; no session table).
- Login accepts **email or phone** (`accounts/backends.py`; Nigerian `0…` normalises to `+234…`).
- Initial admin via `manage.py createsuperuser`; bulk agent creation is an admin screen later (replaces the old edge function).
- Every SQL policy/function that said `profiles` now reads `app_users`.

### 4.2 RLS without Supabase

Greenfield means no `auth.uid()` to rename; the baseline is written correctly from the start.

1. Roles `anon` and `authenticated`; the app's login role is a member of both but is also the table owner.
2. `app_uid()` reads `current_setting('app.uid', true)`.
3. Middleware, after `AuthenticationMiddleware`:
   ```python
   with transaction.atomic():
       cur.execute(sql.SQL("SET LOCAL ROLE {}").format(sql.Identifier("authenticated" if uid else "anon")))
       cur.execute("select set_config('app.uid', %s, true)", [str(uid or "")])
       return get_response(request)
   ```
   `ATOMIC_REQUESTS = True`; `SET LOCAL` is transaction-scoped, so connection reuse is safe.
4. The owner role bypasses RLS; `SET ROLE` moves the request to a non-owner role, so policies apply. Auth queries run before the switch (the session is a signed cookie; the user row is read as owner).
5. `SECURITY DEFINER` functions remain the intentional bypass, used by `submit_result` and friends.
6. Django's own admin is served at `/django-admin/` and exempt from RLS (superuser only). The product console at `/admin/` is not.

**RLS tests are mandatory**: the same queries as `anon`, agent, officer, admin and disabled user, asserting the exact visibility the old migrations specified.

### 4.3 Storage (local disk in a volume, served by nginx)

```
media/result-sheets/      private
media/incident-photos/    private
media/party-logos/        public
```

- Uploads go through Django (multipart); Pillow resizes, `hashlib` computes SHA-256, file written to `<pu_code>/<result_id>/<hash>.jpg`.
- Public logos: nginx `location /media/party-logos/`.
- Private files: Django authorises using the same rules as the old storage policies (owner/scope/verification/`public_pu_detail`), returns `X-Accel-Redirect: /_protected/<path>`; nginx serves from an `internal` location.
- Links are Django-signed with a 3600 s expiry.
- The `media` volume is backed up with the database (4.9).

### 4.4 Live updates

No Channels. HTMX partials: public totals every 20 s, officer queue every 10 s, with a "last updated" time. The PRD target is ≤30 s, so this meets it. SSE via `LISTEN/NOTIFY` is additive later if the officer queue needs to feel instant.

### 4.5 Images

No `browser-image-compression`. The agent form posts the original; Django compresses with Pillow and hashes the stored bytes. The camera input is native HTML. The only JS on the agent page is the offline queue.

### 4.6 Spreadsheets

Port `xlsx.js`, `xlsxWrite.js`, `wardSheet.js`, `importRows.js` and their 744 lines of tests to openpyxl + pytest. Keep the rules exactly: read the whole workbook, skip non-results tabs, stop on unknown columns, one tab per ward, live formulas in the template, data-quality review list.

### 4.7 Offline queue (the one real JS requirement)

A small framework-free module on `/agent` pages, included as a static file:

- IndexedDB first; retry every 30 s.
- Keep the permanence rule: Postgres error code or 4xx (except 408/429) stops; network errors retry.
- Post to a normal Django endpoint with CSRF; the endpoint calls the same `submit_result` SQL, so upsert semantics and content-addressed images keep retries idempotent.
- Optional service worker so the agent page itself loads offline — Feature 6, not a blocker.

### 4.8 SQL baseline

One fresh `db/schema.sql` built from the existing files, in dependency order:

- tables (with `app_users` replacing `auth.users` + `profiles`),
- functions (`my_role`, `my_pu`, `my_ward`, `app_uid`, `submit_result`, `review_result`, `import_*`, `ward_results`, `export_results`, …),
- views (all roll-ups, `security_invoker` on views over `results`),
- triggers (audit, guards),
- RLS policies and grants,
- indexes on `results(election_id, polling_unit_id, status)`, `party_votes(result_id)`, `polling_units(ward_id)`, `incidents(election_id, status)`,
- seed parties and a small demo election for tests.

The old migrations are read as the specification; comments that explain a decision are copied into the baseline.

### 4.9 Deployment: Docker Compose on one server

**Server:** Ubuntu 24.04, 4 vCPU / 8 GB RAM / 80–160 GB NVMe, provider snapshots enabled. Docker Engine + Compose plugin. Firewall: 22 (key-only), 80 (443 later).

**Compose layout:**

```
server/Dockerfile          python:3.12-slim, psycopg, gunicorn
compose.yml                db + web + nginx
deploy/nginx.conf          static, public media, internal media, proxy
deploy/entrypoint.sh       wait for db → migrate → collectstatic → gunicorn
.env.example               SECRET_KEY, POSTGRES_*, DJANGO_*
```

Volumes: `pgdata`, `media`, `static`. Restart policy `unless-stopped`. Healthchecks on `db` and `web`.

**Domain/TLS later:** nginx listens on `:80` with `server_name _;`. When the domain and DNS are ready, add a TLS server block (certbot on the host, certificates mounted read-only, or a Caddy front). Nothing in the app assumes a domain; `ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS` come from `.env`, so the change is configuration only. The Flutter shell's URL is set at build time, so it is also a later change.

**Backups (non-negotiable):**

- Nightly `pg_dump -Fc` from the `db` container to a host directory, plus `restic` off-site (Backblaze B2 or second provider).
- The `media` volume in the same snapshot.
- 30 daily / 12 weekly / 6 monthly; encrypted off-site.
- Monthly restore drill into a scratch Compose project, then run the test suite. An untested backup is not a backup.
- `pgBackRest` + WAL archiving is the upgrade path for point-in-time recovery.

**Deploy flow:** `git pull` → `docker compose build web` → `docker compose up -d` (entrypoint migrates and collects static) → smoke test. Roll back by checking out the previous commit and rebuilding.

**Single point of failure — stated plainly.** If the server or the box dies on election day, the whole platform is down. Mitigations: provider snapshots, a documented rebuild, a spare server with the same Compose project and a restored backup, low DNS TTL once a domain exists. A live standby with streaming replication is the only real HA answer and is outside "one server."

## 5. URL map

Public (no login): `/`, `/results`, `/results/<eid>`, `/state/<id>`, `/lga/<id>`, `/ward/<id>`, `/pu/<id>`, `/incidents`.

Staff: `/login`, `/agent`, `/agent/results/<eid>`, `/agent/incident/<eid>`, `/officer`, `/officer/pu/<id>`, `/admin/...` (election → state → LGA → ward situation room, import, export, geography, users, audit), `/django-admin/` (Django superuser only).

## 6. Phases

One experienced developer, full time, tests included.

| Phase | Work | Estimate |
|---|---|---|
| 0. Foundation | Compose stack, Dockerfile, nginx; Django skeleton; custom user; RLS middleware; clean SQL baseline; seed parties + demo election; login by email/phone | 1–1.5 weeks |
| 1. Public pages | Home, results, four drill-down levels, unit detail, incidents; HTMX polling; Chart.js; plain-language errors | 1.5–2 weeks |
| 2. Agent | Role landing, result form, incident form, photo upload + compress + hash, offline queue, status | 1.5 weeks |
| 3. Officer | Verification queue, figures beside zoomable sheets, verify/flag/request correction, stale-review protection | 1 week |
| 4. Admin console | Situation room to ward grid, import/export, geography CRUD, elections/parties/scope, users, audit, setup checklist, admin result entry | 3–4 weeks |
| 5. Hardening | Ported tests, RLS tests, load test, accessibility, security pass, backup/restore drill | 1.5 weeks |
| 6. Launch | Server purchase, DNS (when supplied), go-live, monitor | 0.5 week |

**Total: ≈9–11.5 weeks solo.** Using Django admin for parties/users/audit (D3) saves 2–3 weeks at a usability cost.

## 7. Testing

| Layer | Test |
|---|---|
| SQL integrity | over-vote counts per unit, flagged rows excluded, no-register units never flagged, arithmetic guard |
| RLS | same queries as anon/agent/officer/admin/disabled; `security_invoker` verified by querying |
| Auth | email and phone login, disabled account, role landing |
| Import/export | ported JS suites; template round-trip through Excel with formulas |
| Offline queue | stopped request, retry, duplicate suppression, permanent error |
| Load | 10k concurrent readers on cached/read views; 1k agent submissions |

## 8. Risks

| Risk | Mitigation |
|---|---|
| RLS regressions | suite runs on every deploy as each role; query views, don't inspect them |
| Offline submissions lost | keep the queue protocol and permanence rule; throttled-network test before launch |
| Docker adds an ops layer | keep Compose small (3 services), pin image tags, healthchecks, one deploy script |
| Single server dies | snapshots, rebuild doc, spare box, backups tested monthly |
| Domain arrives late | HTTP on IP first; configuration-only switch later; Flutter URL is build-time |
| Disk fills with photos | ≤1 MB each; 11,408 units × 4 ≈ 44 GB worst case; alert at 70%, archive old elections |
| Admin console slips | ship public + agent + officer first; admin console can follow after launch if the deadline demands it |

## 9. Open decisions

- **D1. Server.** Buy the 4 vCPU / 8 GB box, Ubuntu 24.04, near Nigeria (Lagos/Johannesburg region preferred over Europe for 3G latency). Who holds SSH?
- **D2. Deadline.** If an election is close, reorder to public → agent → officer → admin.
- **D3. Admin console scope.** All custom, or Django admin for parties/users/audit in v1? Recommendation: custom for the situation room, import/export and setup; Django admin for low-frequency back office.
- **D4. Domain.** Supply when ready; no app change required.
