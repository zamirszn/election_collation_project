"""Apply the hand-written SQL that Django migrations cannot express:

roles, functions, views, triggers and RLS policies. Each file is applied in
order, once, and re-applied if its contents change. The files live in db/ at
the repository root; in Docker that directory is mounted read-only.

Tables are owned by Django migrations. This command only adds the database
objects that make the tables behave: RLS, the roll-up views, and the functions
that every write goes through.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

# Dependency order. roles.sql must come first: the grants and policies refer
# to anon/authenticated.
SQL_FILES = (
    "roles.sql",
    "functions.sql",
    "views.sql",
    "triggers.sql",
    "policies.sql",
)


class Command(BaseCommand):
    help = "Apply db/*.sql (roles, functions, views, triggers, policies)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--force",
            action="store_true",
            help="Re-apply every file even if its checksum is unchanged.",
        )
        parser.add_argument(
            "--required",
            action="store_true",
            help="Fail if the SQL directory or any listed file is missing.",
        )

    def handle(self, *args, **options):
        sql_dir = Path(getattr(settings, "SQL_DIR", Path(settings.BASE_DIR) / "db"))
        if not sql_dir.is_dir():
            message = f"SQL directory not found: {sql_dir}"
            if options["required"]:
                raise CommandError(message)
            self.stdout.write(self.style.WARNING(message + " - skipping"))
            return

        with connection.cursor() as cursor:
            cursor.execute(
                """
                create table if not exists applied_sql (
                    filename text primary key,
                    sha256 text not null,
                    applied_at timestamptz not null default now()
                )
                """
            )

        for filename in SQL_FILES:
            path = sql_dir / filename
            if not path.is_file():
                message = f"Missing SQL file: {path}"
                if options["required"]:
                    raise CommandError(message)
                self.stdout.write(self.style.WARNING(message + " - skipping"))
                continue

            sql = path.read_text(encoding="utf-8")
            digest = hashlib.sha256(sql.encode("utf-8")).hexdigest()

            with connection.cursor() as cursor:
                cursor.execute(
                    "select sha256 from applied_sql where filename = %s",
                    [filename],
                )
                row = cursor.fetchone()

            if row and row[0] == digest and not options["force"]:
                self.stdout.write(f"  {filename}: unchanged")
                continue

            self.stdout.write(f"  {filename}: applying")
            try:
                # A file is one unit of work: a failure leaves the database on
                # the previous, working version.
                with transaction.atomic():
                    with connection.cursor() as cursor:
                        # psycopg sends this as one simple query, so a file may
                        # contain many statements and dollar-quoted functions.
                        cursor.execute(sql)
                        cursor.execute(
                            """
                            insert into applied_sql (filename, sha256)
                            values (%s, %s)
                            on conflict (filename) do update
                               set sha256 = excluded.sha256,
                                   applied_at = now()
                            """,
                            [filename, digest],
                        )
            except Exception as exc:  # noqa: BLE001 - report the file, not a stack of psycopg noise
                raise CommandError(f"{filename} failed: {exc}") from exc

        self.stdout.write(self.style.SUCCESS("SQL is up to date."))
