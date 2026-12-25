# server — Django app

The whole application: server-rendered pages, HTMX fragments, PostgreSQL
schema helpers, and the spreadsheet import/export.

## Running locally

Docker is the intended path (the same stack as the server):

```bash
cp .env.example .env      # from the repository root
docker compose up -d --build
docker compose exec -u app web python manage.py createsuperuser
```

Then open http://localhost/.

Without Docker, you need Python 3.12 and a PostgreSQL 16 server:

```bash
python -m venv .venv
.venv/Scripts/pip install -r requirements-dev.txt

# Point at a database you created, then:
export POSTGRES_DB=collation POSTGRES_USER=collation POSTGRES_PASSWORD=...
export POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=5432
python manage.py migrate
python manage.py apply_sql --required
python manage.py seed_parties
python manage.py createsuperuser
python manage.py runserver
```

`apply_sql` runs `db/*.sql` (roles, functions, views, triggers, policies)
after migrations create the tables. It records a checksum per file, so it is
safe to re-run; use `--force` while editing those files.

`seed_parties` upserts the 22 INEC parties (acronym, name, color). It is
idempotent, preserves existing logos and leaves custom parties alone, so it is
safe to run repeatedly; the container entrypoint runs it on every start.
For local demo geography and a sample election, use `manage.py seed_demo`
instead (development only).

## Layout

```
collation/           settings, URLs, WSGI
apps/accounts/       custom user, email-or-phone login
apps/geography/      states, LGAs, wards, polling units
apps/elections/      elections, parties, by-election scope
apps/results/        results, party votes, images, audit log,
                     XLSX read/write and the ward sheet
apps/incidents/      incidents and their photos
apps/core/           home, login routes, RLS middleware, apply_sql
templates/           server-rendered pages
static/              one small CSS file; no JS build
```

## Environment

Everything is read from the environment; see `../.env.example`. The ones that
matter most:

| Variable | Meaning |
|---|---|
| `DJANGO_SECRET_KEY` | Required in production; signs sessions and media links |
| `DJANGO_DEBUG` | `0` on every deployed environment |
| `DJANGO_ALLOWED_HOSTS` | Include the server IP and, later, the domain |
| `DJANGO_HTTPS` | `1` only after TLS works |
| `POSTGRES_*` | Database connection |
| `SQL_DIR` | Directory holding the hand-written SQL (default `../db`) |

## Checks

```bash
python manage.py check
python manage.py makemigrations --check --dry-run
python -m pytest
```

There is deliberately no SQLite fallback. The schema depends on PostgreSQL
views, generated columns, triggers and RLS; running on anything else would
hide exactly the bugs this project cares about.
