import pytest


@pytest.fixture(scope="session", autouse=True)
def sql_objects(django_db_setup, django_db_blocker):
    """The test database is created from Django migrations, but the views,
    roles and policies live in db/*.sql. Apply them once per test session."""
    from django.core.management import call_command

    with django_db_blocker.unblock():
        call_command("apply_sql", "--required", "--force")
