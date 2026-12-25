"""Checks for the Render deployment pieces: static files without nginx,
public party logos, and the first-administrator bootstrap."""

from pathlib import Path

import pytest
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import Client, override_settings

from apps.accounts.models import User

PASSWORD = "a-long-enough-password"


def test_whitenoise_serves_collected_static_without_debug(tmp_path):
    """Render has no nginx, so Django itself must serve /static/ with DEBUG off."""
    assert "whitenoise.middleware.WhiteNoiseMiddleware" in settings.MIDDLEWARE
    assert settings.STORAGES["staticfiles"]["BACKEND"] == (
        "whitenoise.storage.CompressedStaticFilesStorage"
    )

    with override_settings(DEBUG=False, STATIC_ROOT=tmp_path, ALLOWED_HOSTS=["testserver"]):
        call_command("collectstatic", "--noinput", verbosity=0)
        assert (Path(tmp_path) / "css" / "app.css").is_file()
        assert (Path(tmp_path) / "js" / "chart.umd.min.js").is_file()

        response = Client().get("/static/css/app.css")
        assert response.status_code == 200
        assert b"--" in b"".join(response.streaming_content)


@pytest.mark.django_db
def test_party_logos_are_public_but_other_media_is_not(tmp_path):
    logos = Path(tmp_path) / "party-logos"
    logos.mkdir()
    (logos / "apc-1234.png").write_bytes(b"\x89PNG\r\n\x1a\nlogo")
    secret = Path(tmp_path) / "result-sheets"
    secret.mkdir()
    (secret / "sheet.jpg").write_bytes(b"\xff\xd8\xff\xe0private")

    with override_settings(MEDIA_ROOT=tmp_path):
        anonymous = Client()
        response = anonymous.get("/media/party-logos/apc-1234.png")
        assert response.status_code == 200
        assert response["Content-Type"] == "image/png"
        assert "public" in response["Cache-Control"]

        assert anonymous.get("/media/party-logos/../result-sheets/sheet.jpg").status_code == 404
        assert anonymous.get("/media/party-logos/missing.png").status_code == 404
        # Private photos are only reachable through the RLS-checked /files/ view.
        assert anonymous.get("/media/result-sheets/sheet.jpg").status_code == 404


@pytest.mark.django_db
def test_ensure_admin_creates_once_and_never_resets(monkeypatch):
    monkeypatch.setenv("DJANGO_SUPERUSER_EMAIL", "Owner@Example.org")
    monkeypatch.setenv("DJANGO_SUPERUSER_PASSWORD", PASSWORD)
    monkeypatch.setenv("DJANGO_SUPERUSER_NAME", "Election Owner")

    call_command("ensure_admin")
    user = User.objects.get(email="owner@example.org")
    assert user.is_superuser and user.is_staff
    assert user.role == User.Role.ADMIN
    assert user.full_name == "Election Owner"
    assert user.check_password(PASSWORD)

    user.set_password("a-different-long-password")
    user.save()
    monkeypatch.setenv("DJANGO_SUPERUSER_PASSWORD", "another-long-password-99")

    call_command("ensure_admin")
    user.refresh_from_db()
    assert User.objects.filter(email="owner@example.org").count() == 1
    assert user.check_password("a-different-long-password")


@pytest.mark.django_db
def test_ensure_admin_skips_when_unset_and_refuses_bad_input(monkeypatch):
    monkeypatch.delenv("DJANGO_SUPERUSER_EMAIL", raising=False)
    monkeypatch.delenv("DJANGO_SUPERUSER_PASSWORD", raising=False)
    call_command("ensure_admin")
    assert not User.objects.filter(is_superuser=True).exists()

    monkeypatch.setenv("DJANGO_SUPERUSER_EMAIL", "owner@example.org")
    monkeypatch.delenv("DJANGO_SUPERUSER_PASSWORD", raising=False)
    with pytest.raises(CommandError):
        call_command("ensure_admin")

    monkeypatch.setenv("DJANGO_SUPERUSER_PASSWORD", "12345")
    with pytest.raises(CommandError):
        call_command("ensure_admin")
    assert not User.objects.filter(email="owner@example.org").exists()
