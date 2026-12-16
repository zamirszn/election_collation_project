# Production image for the election collation Django app.
#
# psycopg is installed with its binary extra, so there is no libpq-dev in the
# image and no compiler toolchain. Pillow and openpyxl also ship manylinux
# wheels for CPython 3.12, so this stays a slim image with no build stage.

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /srv/app

# gosu lets the entrypoint start as root only long enough to fix the ownership
# of the volume mount points, then drop to the unprivileged app user. Without
# this, Docker creates the named volumes owned by root and uploads fail.
RUN apt-get update \
    && apt-get install -y --no-install-recommends gosu \
    && rm -rf /var/lib/apt/lists/*

# A fixed, unprivileged account. Gunicorn listens on 8000, above 1024, so it
# needs no capabilities.
RUN groupadd --system app \
    && useradd --system --gid app --home-dir /srv/app --shell /usr/sbin/nologin app

# Dependencies first, so editing application code does not reinstall them.
COPY requirements.txt /srv/app/requirements.txt
RUN pip install --no-cache-dir -r /srv/app/requirements.txt

COPY . /srv/app

# settings.py puts MEDIA_ROOT at <base>/media and STATIC_ROOT at
# <base>/staticfiles, where <base> is /srv/app. The Docker volumes are mounted
# at /srv/media and /srv/static instead, so link the two together: uploads and
# collected static land in the volumes, and nginx can serve them without the
# app's code path. The rm -rf makes this idempotent even if an old media or
# staticfiles directory slipped into the build context (they are also listed in
# .dockerignore).
RUN rm -rf /srv/app/media /srv/app/staticfiles \
    && mkdir -p /srv/media /srv/static \
    && ln -s /srv/media /srv/app/media \
    && ln -s /srv/static /srv/app/staticfiles \
    && sed -i 's/\r$//' /srv/app/entrypoint.sh \
    && chmod +x /srv/app/entrypoint.sh \
    && chown -R app:app /srv/app /srv/media /srv/static

# Deliberately still root here: the entrypoint fixes volume ownership and then
# drops to `app` with gosu before running migrations and gunicorn.
EXPOSE 8000

ENTRYPOINT ["/srv/app/entrypoint.sh"]
