import json
import struct
from pathlib import Path

import pytest
from django.conf import settings
from django.template.loader import render_to_string
from django.test import Client, RequestFactory
from django.urls import reverse

from apps.core import pwa

STATIC_ROOT = Path(settings.BASE_DIR) / "static"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def png_dimensions(path: Path):
    header = path.read_bytes()[:24]
    assert header[:8] == PNG_SIGNATURE, f"{path} is not a PNG"
    width, height = struct.unpack(">II", header[16:24])
    return width, height


# --------------------------------------------------------------------------
# Views called directly (no middleware, no database) -- these also run in an
# environment without PostgreSQL, which is useful for local checks.
# --------------------------------------------------------------------------


def test_manifest_view_is_database_free_and_valid():
    response = pwa.manifest(RequestFactory().get("/manifest.webmanifest"))
    assert response.status_code == 200
    assert response["Content-Type"] == "application/manifest+json"
    assert "max-age" in response["Cache-Control"]

    manifest = json.loads(response.content)
    assert manifest["name"] == "Election Collation"
    assert manifest["short_name"] == "Collation"
    assert manifest["start_url"] == "/"
    assert manifest["scope"] == "/"
    assert manifest["display"] == "standalone"
    assert manifest["background_color"] == "#f7f6f1"
    assert manifest["theme_color"] == "#0f6b43"

    icons = {icon["sizes"]: icon for icon in manifest["icons"]}
    assert "192x192" in icons
    assert "512x512" in icons
    assert icons["192x192"]["type"] == "image/png"
    assert icons["512x512"]["type"] == "image/png"
    assert any(icon["type"] == "image/svg+xml" for icon in manifest["icons"])
    for icon in manifest["icons"]:
        assert icon["src"].startswith("/static/icons/")


def test_manifest_icon_files_exist_and_are_valid():
    for size in (192, 512):
        path = STATIC_ROOT / "icons" / f"icon-{size}.png"
        assert path.is_file()
        assert path.stat().st_size > 0
        assert png_dimensions(path) == (size, size)

    svg = STATIC_ROOT / "icons" / "icon.svg"
    assert svg.is_file()
    assert "<svg" in svg.read_text(encoding="utf-8")


def test_service_worker_view_is_database_free():
    response = pwa.service_worker(RequestFactory().get("/service-worker.js"))
    assert response.status_code == 200
    assert response["Content-Type"].startswith("text/javascript")
    assert response["Service-Worker-Allowed"] == "/"
    assert response["Cache-Control"] == "no-cache"

    body = response.content.decode("utf-8")
    assert 'addEventListener("install"' in body
    assert 'addEventListener("activate"' in body
    assert 'addEventListener("fetch"' in body
    assert "clients.claim()" in body
    assert "/offline/" in body
    assert "/agent/" in body
    # Private areas and auth routes are bypassed, and no-store is respected.
    for path in ("/admin", "/django-admin", "/files/", "/media", "/login", "/logout", "/healthz"):
        assert f'"{path}"' in body
    assert "no-store" in body


def test_offline_view_is_database_free_and_self_contained():
    response = pwa.offline(RequestFactory().get("/offline/"))
    assert response.status_code == 200
    assert response["Content-Type"].startswith("text/html")

    body = response.content.decode("utf-8")
    assert "<html" in body
    assert "You are offline" in body
    assert "INEC" in body and "legally authoritative" in body
    assert "Try again" in body
    assert "location.reload()" in body
    # Standalone: no external stylesheet/script or base layout markup.
    assert "/static/" not in body
    assert "site-header" not in body
    assert "{%" not in body


def test_base_template_links_manifest_and_registers_worker():
    html = render_to_string("base.html")
    assert '<link rel="manifest" href="/manifest.webmanifest">' in html
    assert '<meta name="theme-color" content="#0f6b43">' in html
    assert 'rel="apple-touch-icon"' in html
    assert "/static/icons/icon-192.png" in html
    assert '"serviceWorker" in navigator' in html
    assert 'navigator.serviceWorker.register("/service-worker.js"' in html


# --------------------------------------------------------------------------
# Full routes through the URLconf. The RLS middleware opens a transaction on
# PostgreSQL, so these need the test database like the rest of test_core.py.
# --------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_pwa_routes_resolve_and_serve():
    client = Client()

    assert reverse("pwa_manifest") == "/manifest.webmanifest"
    assert reverse("pwa_service_worker") == "/service-worker.js"
    assert reverse("pwa_offline") == "/offline/"

    manifest = client.get(reverse("pwa_manifest"))
    assert manifest.status_code == 200
    assert manifest["Content-Type"] == "application/manifest+json"
    assert json.loads(manifest.content)["display"] == "standalone"

    worker = client.get(reverse("pwa_service_worker"))
    assert worker.status_code == 200
    assert worker["Content-Type"].startswith("text/javascript")
    assert worker["Service-Worker-Allowed"] == "/"
    assert worker["Cache-Control"] == "no-cache"
    assert b"install" in worker.content and b"fetch" in worker.content

    offline = client.get(reverse("pwa_offline"))
    assert offline.status_code == 200
    assert offline["Content-Type"].startswith("text/html")
    assert b"legally authoritative" in offline.content
