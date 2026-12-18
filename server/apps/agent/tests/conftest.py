"""Apply the hand-written SQL to the test database once per session.

The views call ``submit_result`` and rely on RLS, so the functions, policies
and roles must exist before any test runs. This mirrors the fixture the other
database-backed app uses.
"""

import pytest


@pytest.fixture(scope="session", autouse=True)
def sql_objects(django_db_setup, django_db_blocker):
    from django.core.management import call_command

    with django_db_blocker.unblock():
        call_command("apply_sql", "--required", "--force")
