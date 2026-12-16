"""Load the development seed in db/seed.sql.

The seed is deliberately *not* part of ``apply_sql``: that command runs on every
deployed environment, and demo geography and a fake election must never appear
on a real one. This command makes the local bootstrap one step instead of
remembering the psql incantation, while refusing to touch a non-development
database unless the operator insists with ``--force``.
"""

from __future__ import annotations

from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction


class Command(BaseCommand):
    help = "Load db/seed.sql (parties, a demo election and a toy geography)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--force",
            action="store_true",
            help="Run even when DJANGO_DEBUG is off. Never do this on a real database.",
        )

    def handle(self, *args, **options):
        if not settings.DEBUG and not options["force"]:
            raise CommandError(
                "seed_demo is for development. Set DJANGO_DEBUG=1, or pass "
                "--force only on a database you intend to fill with demo data."
            )

        sql_dir = Path(getattr(settings, "SQL_DIR", Path(settings.BASE_DIR) / "db"))
        path = sql_dir / "seed.sql"
        if not path.is_file():
            raise CommandError(f"Seed file not found: {path}")

        sql = path.read_text(encoding="utf-8")
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(sql)
        except Exception as exc:  # noqa: BLE001 - report the file, not psycopg noise
            raise CommandError(f"seed.sql failed: {exc}") from exc

        with connection.cursor() as cursor:
            cursor.execute(
                """
                select
                  (select count(*) from parties),
                  (select count(*) from states),
                  (select count(*) from polling_units),
                  (select count(*) from results)
                """
            )
            parties, states, units, results = cursor.fetchone()

        self.stdout.write(
            self.style.SUCCESS(
                "Demo data loaded: "
                f"{parties} parties, {states} state(s), {units} polling unit(s), "
                f"{results} result(s). Re-running is safe."
            )
        )
