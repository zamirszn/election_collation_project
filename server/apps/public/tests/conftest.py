import pytest


@pytest.fixture(scope="session", autouse=True)
def sql_objects(django_db_setup, django_db_blocker):
    """The views, roles and policies the public pages read do not come from
    migrations, so apply db/*.sql to the test database before any test runs."""
    from django.core.management import call_command

    with django_db_blocker.unblock():
        call_command("apply_sql", "--required", "--force")


@pytest.fixture(autouse=True)
def public_app_installed(settings):
    """The app's templates and template tags are discovered through the app
    registry. The project adds ``apps.public`` to INSTALLED_APPS; this keeps the
    tests runnable before that line lands, and is a no-op afterwards."""
    if not any(
        entry == "apps.public" or entry.startswith("apps.public.")
        for entry in settings.INSTALLED_APPS
    ):
        settings.INSTALLED_APPS = [*settings.INSTALLED_APPS, "apps.public"]
