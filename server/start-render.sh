#!/bin/sh
# Start command for Render's Python runtime (no nginx, no gosu).
#
# Build (see deploy/README.md) runs `collectstatic`; this script applies the
# migrations and the hand-written SQL, seeds the party register, creates the
# first administrator when DJANGO_SUPERUSER_* is set, then starts gunicorn on
# the port Render assigns ($PORT).
#
# Every step is idempotent, so a restart or a redeploy is always safe. `set -e`
# stops the start on a real failure instead of serving a half-configured app.

set -e

WORKERS="${GUNICORN_WORKERS:-2}"
THREADS="${GUNICORN_THREADS:-4}"
TIMEOUT="${GUNICORN_TIMEOUT:-60}"

echo "Applying database migrations ..."
python manage.py migrate --noinput

echo "Applying SQL objects (roles, functions, views, triggers, policies) ..."
python manage.py apply_sql --required

echo "Seeding the INEC party register ..."
python manage.py seed_parties

echo "Checking for the first administrator ..."
python manage.py ensure_admin

echo "Starting gunicorn on port ${PORT:-8000} with ${WORKERS} workers, ${THREADS} threads ..."
exec gunicorn collation.wsgi:application \
    --bind "0.0.0.0:${PORT:-8000}" \
    --worker-class gthread \
    --workers "${WORKERS}" \
    --threads "${THREADS}" \
    --timeout "${TIMEOUT}" \
    --access-logfile - \
    --error-logfile -
