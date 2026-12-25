# Deploying on one server

Three containers, one host:

```
Internet -> nginx :80
              |-- /static/            -> static volume  (read-only)
              |-- /media/party-logos/ -> media volume   (read-only, public)
              |-- /_protected/        -> media volume   (internal, X-Accel-Redirect only)
              `-- everything else     -> web :8000 (gunicorn) -> db :5432 (private)

volumes: pgdata (database), media (uploads), static (collectstatic output)
```

`web` waits for `db` to pass its health check, then the entrypoint runs
`migrate --noinput`, `apply_sql --required` (the hand-written SQL in `db/`:
roles, functions, views, triggers and RLS policies, mounted read-only at
`/srv/db`), `seed_parties` (creates or updates the 22 INEC parties),
`collectstatic --noinput` and finally gunicorn. On each start those steps are
no-ops if nothing is pending, so a restart is always safe. In particular a
fresh production database gets the party register automatically without
loading `db/seed.sql` (which is dev-only demo data), and re-running
`seed_parties` updates names and colors in place, preserves existing logos
and never deletes parties an admin added.

The image copies the app to `/srv/app`; `settings.py`'s `MEDIA_ROOT`
(`/srv/app/media`) and `STATIC_ROOT` (`/srv/app/staticfiles`) are symlinks to
`/srv/media` and `/srv/static`, which is where the named volumes are mounted.
That is why nginx can serve them without touching application code.

## Prerequisites on the server

Ubuntu 24.04, Docker Engine plus the Compose plugin, 4 vCPU / 8 GB RAM.
Firewall: 22/tcp (key-only), 80/tcp now, 443/tcp when TLS arrives.

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
# sudo ufw allow 443/tcp      # later, with TLS
```

## First run

```bash
git clone <repo> /opt/election-collation
cd /opt/election-collation

cp .env.example .env
chmod 600 .env
# Edit .env:
#   POSTGRES_PASSWORD   long random value
#   DJANGO_SECRET_KEY   python -c "import secrets; print(secrets.token_urlsafe(64))"
#   DJANGO_ALLOWED_HOSTS  the server IP for now (keep 127.0.0.1 for the health check)

# Optional but useful: show the fully resolved config, and fail early on a
# missing required variable.
docker compose config >/dev/null

docker compose up -d --build
docker compose ps
docker compose logs -f web      # watch migrate, seed_parties, collectstatic, gunicorn start
```

Create the first superuser (inside the running web container, which is where
`manage.py` and the database settings live):

```bash
docker compose exec -u app web python manage.py createsuperuser
```

Then browse to `http://<server-ip>/` and `http://<server-ip>/django-admin/`.

### Run the same stack locally

Docker Desktop on Windows or Docker Engine on Linux, then the same commands:

```bash
cp .env.example .env            # Windows cmd: copy .env.example .env
# edit .env, then
docker compose up -d --build
docker compose exec -u app web python manage.py createsuperuser
```

Open `http://localhost/`. If port 80 is already taken locally, change the nginx
mapping in `compose.yml` to `"8080:80"` and use `http://localhost:8080/`.

Stop with `docker compose down`. **`docker compose down -v` deletes the
database and media volumes — never use it on the server.**

## Backups (non-negotiable)

Back up the database and the media volume together; a dump without the photos
(or vice versa) is not a restore point. Keep dumps off the server.

### Database dump

```bash
mkdir -p /srv/backups/collation
cd /opt/election-collation

docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "/srv/backups/collation/db-$(date +%F-%H%M).dump"

# A zero-byte dump is a failure, not a backup.
LATEST=$(ls -t /srv/backups/collation/db-*.dump | head -n1)
test -s "$LATEST" && echo "OK: $LATEST ($(du -h "$LATEST" | cut -f1))"
```

`-T` is required in scripts: without it, `docker compose exec` wants a TTY and
the dump is empty or the command hangs.

### Media, off-site with restic

```bash
MEDIA_PATH=$(docker volume inspect --format '{{ .Mountpoint }}' election-collation_media)

sudo restic -r "$RESTIC_REPOSITORY" backup \
  --tag collation-media "$MEDIA_PATH" /srv/backups/collation

sudo restic -r "$RESTIC_REPOSITORY" forget \
  --keep-daily 30 --keep-weekly 12 --keep-monthly 6 --prune
```

Set `RESTIC_REPOSITORY` (Backblaze B2, S3, or a second provider) and
`RESTIC_PASSWORD` in root's environment or a root-only file. One restic
snapshot covers both the volume and that night's dump. If you would rather not
install restic on the host, run the same thing in a one-off container:

```bash
docker run --rm -v election-collation_media:/data:ro \
  -e RESTIC_REPOSITORY -e RESTIC_PASSWORD \
  restic/restic backup /data --tag collation-media
```

### Suggested cron

```cron
15 2 * * * cd /opt/election-collation && f="/srv/backups/collation/db-$(date +\%F-\%H\%M).dump" && docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$f" && test -s "$f"
30 2 * * * root . /etc/restic.env && restic -r "$RESTIC_REPOSITORY" backup --tag collation-media /srv/backups/collation "$(docker volume inspect --format '{{ .Mountpoint }}' election-collation_media)"
```

Also keep provider disk snapshots enabled, but treat them as an extra copy, not
the backup plan.

## Restore drill (monthly, timed and recorded)

An untested backup is not a backup. Restore into a **scratch** database, verify,
then drop it. Never rehearse directly against `collation`.

```bash
cd /opt/election-collation
DUMP=/srv/backups/collation/db-YYYY-MM-DD-HHMM.dump

docker compose exec -T db createdb -U collation collation_restore_test
docker compose exec -T db pg_restore -U collation -d collation_restore_test \
  --clean --if-exists --no-owner < "$DUMP"

# Sanity: table count, and the row counts your test suite expects.
docker compose exec -T db psql -U collation -d collation_restore_test \
  -c "select count(*) from information_schema.tables where table_schema = 'public';"
docker compose exec -T db psql -U collation -d collation_restore_test \
  -c "select count(*) from elections;"

docker compose exec -T db dropdb -U collation collation_restore_test
```

For media, into a temporary directory:

```bash
sudo restic -r "$RESTIC_REPOSITORY" restore latest --tag collation-media --target /srv/restore
find /srv/restore -type f | wc -l
```

Every month or two, go further: build a scratch Compose project from the same
image on another host, restore the dump and media into it, and click through
login, a result page and one private photo. Record how long it took; that is the
real recovery time.

### Restoring production

```bash
cd /opt/election-collation
docker compose stop web                    # nginx will return 502, nothing writes

docker compose exec -T db pg_restore -U collation -d collation \
  --clean --if-exists --no-owner < /srv/backups/collation/db-<chosen>.dump

# Replace the media volume contents (run as root; cases must match).
docker run --rm -v election-collation_media:/data -v /srv/restore:/backup:ro \
  alpine sh -c 'rm -rf /data/* && cp -a /backup/. /data/'

docker compose start web
docker compose logs -f web
```

The database user is the superuser of its own cluster (it is the
`POSTGRES_USER`), so restoring extensions, roles and triggers works without
extra flags. Stop `web` first: `ATOMIC_REQUESTS` means every request holds a
transaction, and `pg_restore` cannot drop objects someone is using.

## Upgrading and rolling back

Take a dump first, every time:

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "/srv/backups/collation/pre-upgrade-$(date +%F-%H%M).dump"
```

Then keep the running image under a rollback tag, build the new one, and
replace only `web` (nginx and db keep running):

```bash
cd /opt/election-collation
docker tag election-collation-web:latest election-collation-web:previous
git pull
docker compose build web
docker compose up -d --no-deps web
docker compose ps
docker compose logs -f web        # migrations run here
```

Smoke test: home page, login, one result page, one private photo.

Roll back to the previous image:

```bash
IMAGE_TAG=previous docker compose up -d --no-deps web
```

`compose.yml` names the image `election-collation-web:${IMAGE_TAG:-latest}`,
which is what makes `IMAGE_TAG=previous` pick up the saved image. Code rollback
only works while the database schema is compatible. If the upgrade ran a
migration that changed or dropped something the old code needs, restore the
pre-upgrade dump as well (see above), then roll back.

Old images accumulate; `docker image prune` occasionally.

## Turning on the domain and HTTPS later

Nothing in the app assumes a domain; `ALLOWED_HOSTS` and
`CSRF_TRUSTED_ORIGINS` come from `.env`, so this is a configuration change.
When the domain exists and its DNS A record points at this server:

1. Open 443: `sudo ufw allow 443/tcp`.
2. Obtain a certificate. Run certbot on the host (it needs port 80 for the
   HTTP-01 challenge) or in a one-off container, and keep the certificate
   directory on the host, e.g. `/etc/letsencrypt/live/<domain>/`.
3. In `deploy/nginx.conf`, follow the marked HTTPS block at the bottom:
   uncomment the two server blocks, set the real `server_name`, copy the
   locations (and `client_max_body_size`/gzip) from the port 80 server, and
   make port 80 redirect while leaving `/.well-known/acme-challenge/` open.
4. In `compose.yml`, add `"443:443"` to nginx's `ports:` and mount the
   certificate directory read-only, e.g.
   `- /etc/letsencrypt:/etc/letsencrypt:ro`. The paths in the commented server
   block already point at `/etc/letsencrypt/live/<domain>/`; change them if you
   mount the files somewhere else.
5. In `.env`, set `DJANGO_HTTPS=1`, `DJANGO_ALLOWED_HOSTS=<domain>` (keep
   `127.0.0.1` for the health check), and
   `DJANGO_CSRF_TRUSTED_ORIGINS=https://<domain>`.
6. `docker compose up -d` and verify: HTTPS loads, login works, a form post
   succeeds (CSRF), and `http://` redirects to `https://`.

Do not set `DJANGO_HTTPS=1` before TLS works: the app then sends secure
cookies and redirects to HTTPS, so sign-in and CSRF posts fail in a way that
looks like a broken login. Do not add certbot to the Compose stack now; there
is no domain for it to validate yet.

## Deploying on Render

Render runs the same Django app with its native Python runtime: one web
service and one Render Postgres, in the same region. There is no nginx and no
Docker, so three things differ from the Compose stack:

- **Static files** are served by WhiteNoise from `server/staticfiles`, which
  the build command fills with `collectstatic`.
- **Public party logos** (`/media/party-logos/...`) are streamed by Django
  instead of nginx. Private photos still go through the RLS-checked `/files/`
  view; `USE_X_ACCEL_REDIRECT` stays off.
- **The port** comes from Render's `PORT` variable, which `start-render.sh`
  passes to gunicorn.

### Service settings

| Setting | Value |
|---|---|
| Repository / branch | `zamirszn/election_collation_project`, `main` |
| Root directory | `server` |
| Runtime | Python 3.12 (`PYTHON_VERSION=3.12.10`) |
| Build command | `pip install -r requirements.txt && python manage.py collectstatic --noinput` |
| Start command | `sh start-render.sh` |
| Health check path | `/healthz` |
| Instance type | Free (or Starter to attach a persistent disk, see below) |

`start-render.sh` runs `migrate`, `apply_sql --required`, `seed_parties`,
`ensure_admin` and then gunicorn on `$PORT`. Every step is idempotent, so
restarts and redeploys are safe. `SQL_DIR` needs no override: the whole
repository is cloned, so the default `../db` resolves to the `db/` directory.

### Environment variables

| Variable | Value |
|---|---|
| `DJANGO_SECRET_KEY` | `python -c "import secrets; print(secrets.token_urlsafe(64))"` |
| `DJANGO_DEBUG` | `0` |
| `DJANGO_HTTPS` | `1` (Render terminates TLS; `/healthz` is exempt from the redirect) |
| `DJANGO_ALLOWED_HOSTS` | `election-collation.onrender.com,127.0.0.1,localhost` |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | `https://election-collation.onrender.com` |
| `POSTGRES_HOST` | the Render Postgres **internal** hostname (`dpg-...-a`) |
| `POSTGRES_PORT` | `5432` |
| `POSTGRES_DB` | `election_collation_db` |
| `POSTGRES_USER` | `election_collation_db_user` |
| `POSTGRES_PASSWORD` | the database's password |
| `GUNICORN_WORKERS` / `GUNICORN_THREADS` | `2` / `4` (fits the 512 MB free instance) |
| `DJANGO_SUPERUSER_EMAIL` | first administrator's email (optional, see below) |
| `DJANGO_SUPERUSER_PASSWORD` | a strong password for that account |
| `DJANGO_SUPERUSER_NAME` | display name (optional, defaults to `Administrator`) |

### First administrator

Free Render instances have no shell, so `createsuperuser` cannot be run
interactively. Set `DJANGO_SUPERUSER_EMAIL` and `DJANGO_SUPERUSER_PASSWORD`
(the optional name too) on the service: `ensure_admin` creates that account on
the next start if it does not exist, and leaves it untouched if it does. It
never resets a password that was changed later. Once the account exists the
two variables may be removed.

The party register (22 INEC parties) is seeded automatically. Geography and
elections are not: sign in at `/login/` and load them from the console, or run
`python manage.py seed_demo --force` only on a demo database.

### Media on Render

The filesystem is ephemeral on Render. Result-sheet photos, incident photos
and party logos live under `server/media` and are **lost on every redeploy or
restart** unless a persistent disk is attached. To keep uploads, move the
service to a paid instance type and add a disk mounted at `server/media`
(and set `MEDIA_ROOT` to that path if you mount it elsewhere).

### Redeploying

Push to `main`; the service auto-deploys. A manual deploy is also possible
from the Render dashboard or with `render deploys create <service-id>`.

## Single point of failure

Stated plainly: one host means the app, database and nginx share a fate. If the
server dies on election day, the platform is down until it is rebuilt.

What is in place to make that survivable:

- provider snapshots enabled (fast whole-disk recovery);
- nightly encrypted off-site backups of both the database dump and the media
  volume, with retention;
- a monthly restore drill, so the rebuild is a rehearsed procedure rather than
  a first attempt;
- restart policies and health checks, so ordinary crashes self-heal;
- this document, so a replacement server can run the same three commands.

Realistic targets with this setup are roughly an hour of data loss (last
night's backup) and a few hours of downtime (rebuild plus restore). A spare
server with the same Compose project and restored backups shortens that, and a
low DNS TTL once a domain exists makes switching it quick. True high
availability needs streaming replication and a standby, which is outside "one
server"; `pgBackRest` with WAL archiving is the next step if RPO must drop to
minutes.

## Troubleshooting

```bash
docker compose ps                       # health and restart counts
docker compose logs -f web nginx db
docker compose config >/dev/null        # validates .env interpolation
docker compose exec web python manage.py check
docker compose exec web python manage.py shell
docker compose exec db psql -U collation -d collation
```

- `docker compose up` stops with `POSTGRES_PASSWORD is not set`: `.env` is
  missing or was copied to the wrong directory; Compose reads the `.env` next
  to `compose.yml`.
- Login or CSRF posts fail while `DJANGO_HTTPS=1`: TLS is not actually in
  front yet; set it back to `0` until step 5 above is complete.
- CSS or admin styling 404s: check `collectstatic` in the web logs, then
  `docker compose exec web ls /srv/static/`.
- Health check unhealthy but the site works: `DJANGO_ALLOWED_HOSTS` no longer
  includes `127.0.0.1`, so `/healthz` inside the container returns 400.
- Database volume owned by root after a manual restore: `docker compose exec
  -u root db chown -R postgres:postgres /var/lib/postgresql/data` as a last
  resort, then restart.
