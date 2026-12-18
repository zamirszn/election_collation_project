"""Apply the hand-written SQL to the test database once per session.

The console relies on RLS, ``set_election_scope`` and ``import_polling_units``,
so the roles, functions, views, triggers and policies must exist before any
test runs. This mirrors the fixture the other database-backed app uses.
"""

from pathlib import Path

import pytest


@pytest.fixture(scope="session", autouse=True)
def sql_objects(django_db_setup, django_db_blocker):
    from django.core.management import call_command

    with django_db_blocker.unblock():
        call_command("apply_sql", "--required", "--force")


@pytest.fixture(autouse=True)
def console_template_dir(settings):
    """Make the console templates visible even if the app is not installed.

    The project now adds ``apps.console`` to ``INSTALLED_APPS``; naming the
    directory explicitly keeps the suite runnable on a checkout that has not
    picked up that line yet.
    """
    from django.conf import settings as django_settings

    base = django_settings.TEMPLATES[0]
    directory = str(Path(__file__).resolve().parents[1] / "templates")
    settings.TEMPLATES = [{**base, "DIRS": [directory, *base["DIRS"]]}]
