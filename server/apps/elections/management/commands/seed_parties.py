"""Ensure the INEC party register exists in the database.

The 22 parties below mirror the party block in ``db/seed.sql`` (the
development seed). That file also carries demo geography and a fake election,
so it is never run on a server; this command is the production-safe subset.

Every container start runs it. It upserts by ``acronym``: ``name`` and
``color`` are refreshed from the register, an existing ``logo_url`` is left
alone, and parties an admin added by hand are never deleted. Re-running on an
already-seeded database changes nothing.
"""

from __future__ import annotations

from django.core.management.base import BaseCommand
from django.db import transaction

from apps.elections.models import Party

# (acronym, name, color) — keep in sync with db/seed.sql.
PARTIES = (
    ("A", "Accord", "#E0CF33"),
    ("AA", "Action Alliance", "#0692DA"),
    ("ADC", "African Democratic Congress", "#069808"),
    ("ADP", "Action Democratic Party", "#E22807"),
    ("APM", "Allied Peoples Movement", "#1676BF"),
    ("APGA", "All Progressives Grand Alliance", "#FDF204"),
    ("APC", "All Progressives Congress", "#53A035"),
    ("NRM", "National Rescue Movement", "#EBB905"),
    ("PRP", "Peoples Redemption Party", "#F74903"),
    ("LP", "Labour Party", "#D60804"),
    ("NNPP", "New Nigeria Peoples Party", "#029242"),
    ("PDP", "Peoples Democratic Party", "#039051"),
    ("SDP", "Social Democratic Party", "#F69005"),
    ("YPP", "Young Progressives Party", "#D52A29"),
    ("ZLP", "Zenith Labour Party", "#59A824"),
    ("AAC", "African Action Congress", "#7B3FA0"),
    ("APP", "Action Peoples Party", "#0E7C7B"),
    ("BP", "Boot Party", "#6B4A2F"),
    ("DLA", "Democratic Leadership Alliance", "#C2185B"),
    ("NDC", "Nigeria Democratic Congress", "#1F3A93"),
    ("NDP", "National Democratic Party", "#808000"),
    ("YP", "Youth Party", "#546E7A"),
)


class Command(BaseCommand):
    help = "Create or update the 22 INEC parties (idempotent; safe on every start)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Report what would change without writing to the database.",
        )

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        total = len(PARTIES)

        if dry_run:
            existing = set(
                Party.objects.filter(acronym__in=[a for a, _, _ in PARTIES]).values_list(
                    "acronym", flat=True
                )
            )
            added = sum(1 for acronym, _, _ in PARTIES if acronym not in existing)
            updated = total - added
            self.stdout.write(
                self.style.SUCCESS(
                    f"Party register ready: {total} parties "
                    f"({added} would be added, {updated} would be updated; dry run)."
                )
            )
            return

        added = 0
        with transaction.atomic():
            for acronym, name, color in PARTIES:
                _, created = Party.objects.update_or_create(
                    acronym=acronym,
                    defaults={"name": name, "color": color},
                )
                if created:
                    added += 1

        updated = total - added
        self.stdout.write(
            self.style.SUCCESS(
                f"Party register ready: {total} parties ({added} added, {updated} updated)."
            )
        )
