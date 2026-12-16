from pathlib import Path

import pytest
from django.conf import settings as django_settings

APP_TEMPLATES = Path(__file__).resolve().parents[1] / "templates"


@pytest.fixture(scope="session", autouse=True)
def sql_objects(django_db_setup, django_db_blocker):
    """The test database is created from Django migrations, but the roles,
    functions, views and policies live in db/*.sql. Apply them once per test
    session, exactly as a real deployment does after ``migrate``."""
    from django.core.management import call_command

    with django_db_blocker.unblock():
        call_command("apply_sql", "--required", "--force")


@pytest.fixture(autouse=True)
def officer_templates(settings):
    """Make the officer app's templates visible to the test engine.

    The app is added to ``INSTALLED_APPS`` by the wiring this branch still has
    to apply (see the module docstring in ``apps/officer/urls.py``). The tests
    must run before that one-line settings change exists, so they name the app's
    template directory explicitly. With the app installed this is simply an
    extra entry for the same directory.
    """
    base = django_settings.TEMPLATES[0]
    settings.TEMPLATES = [
        {**base, "DIRS": [str(APP_TEMPLATES), *base["DIRS"]]}
    ]
