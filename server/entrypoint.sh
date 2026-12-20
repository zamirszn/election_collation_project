#!/bin/sh
# Container entrypoint: wait for PostgreSQL, apply migrations, apply SQL,
# seed the party register, collect static, then hand the process over to
# gunicorn.
#
# Every step here runs on each container start, so it must stay idempotent:
# migrate with no pending migrations, apply_sql with unchanged checksums,
# seed_parties over an existing register and collectstatic over an existing
# tree are all no-ops. `set -e` means a failed step stops the container
# instead of serving a half-configured app; the restart policy will try again.

set -e

WORKERS="${GUNICORN_WORKERS:-4}"
THREADS="${GUNICORN_THREADS:-2}"
TIMEOUT="${GUNICORN_TIMEOUT:-60}"

# Named volumes are created by Docker owned by root, whatever the image did at
# build time. Fix that while we still have root, then run the application as
# the unprivileged user.
mkdir -p /srv/media /srv/static
chown -R app:app /srv/media /srv/static 2>/dev/null || true

echo "Waiting for PostgreSQL at ${POSTGRES_HOST:-db}:${POSTGRES_PORT:-5432} ..."

# Django's own connection helpers are not usable until settings import
# succeeds, and settings import opens no connection. A direct psycopg loop is
# the smallest dependency and the clearest failure.
python - <<'PY'
import os
import sys
import time

import psycopg

params = {
    "host": os.environ.get("POSTGRES_HOST", "db"),
    "port": os.environ.get("POSTGRES_PORT", "5432"),
    "dbname": os.environ.get("POSTGRES_DB", "collation"),
    "user": os.environ.get("POSTGRES_USER", "collation"),
    "password": os.environ.get("POSTGRES_PASSWORD", ""),
    "connect_timeout": 3,
}

last_error = None
for attempt in range(1, 61):
    try:
        with psycopg.connect(**params):
            print(f"Database is accepting connections (attempt {attempt}).", flush=True)
            break
    except psycopg.Error as exc:
        last_error = exc
        print(f"  not ready (attempt {attempt}/60): {exc}", flush=True)
        time.sleep(2)
else:
    print(f"Database did not become ready: {last_error}", file=sys.stderr, flush=True)
    sys.exit(1)
PY

echo "Applying database migrations ..."
gosu app python manage.py migrate --noinput

echo "Applying SQL objects (roles, functions, views, triggers, policies) ..."
gosu app python manage.py apply_sql --required

echo "Seeding the INEC party register ..."
gosu app python manage.py seed_parties

echo "Collecting static files ..."
gosu app python manage.py collectstatic --noinput

echo "Starting gunicorn with ${WORKERS} workers, ${THREADS} threads, ${TIMEOUT}s timeout ..."

# gthread keeps each worker able to serve several requests while a database
# query is in flight. exec replaces the shell so gunicorn receives signals
# (SIGTERM on `docker compose stop`) directly and shuts workers down gracefully.
exec gosu app gunicorn collation.wsgi:application \
    --bind 0.0.0.0:8000 \
    --worker-class gthread \
    --workers "${WORKERS}" \
    --threads "${THREADS}" \
    --timeout "${TIMEOUT}" \
    --access-logfile - \
    --error-logfile -
