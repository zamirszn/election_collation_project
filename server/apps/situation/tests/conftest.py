"""Apply the hand-written SQL to the test database once per session.

The situation room reads the figure views and writes through
``admin_submit_result``, so the roles, functions, views and policies in db/
must exist before any test runs.
"""

import pytest


@pytest.fixture(scope="session", autouse=True)
def sql_objects(django_db_setup, django_db_blocker):
    from django.core.management import call_command

    with django_db_blocker.unblock():
        call_command("apply_sql", "--required", "--force")
