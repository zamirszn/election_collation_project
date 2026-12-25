"""Progressive Web App plumbing: manifest, service worker and offline page.

All three are public, database-free responses served from the site root so the
service worker can control the whole origin (``/service-worker.js`` has to be
at the root unless the ``Service-Worker-Allowed`` header widens its scope; we
send that header too, for clients that honour it).
"""

from __future__ import annotations

import json
from pathlib import Path

from django.conf import settings
from django.http import Http404, HttpResponse
from django.template.loader import render_to_string
from django.templatetags.static import static
from django.views.decorators.http import require_GET

# Brand palette from static/css/app.css.
BACKGROUND_COLOR = "#f7f6f1"  # --paper
THEME_COLOR = "#0f6b43"  # --green

SW_PATH = Path(settings.BASE_DIR) / "static" / "js" / "sw.js"


@require_GET
def manifest(request):
    """The web app manifest, served at /manifest.webmanifest."""
    payload = {
        "id": "/",
        "name": "Election Collation",
        "short_name": "Collation",
        "description": "An unofficial result-tracking and collation tool.",
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "background_color": BACKGROUND_COLOR,
        "theme_color": THEME_COLOR,
        "icons": [
            {
                "src": static("icons/icon-192.png"),
                "sizes": "192x192",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": static("icons/icon-512.png"),
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": static("icons/icon.svg"),
                "sizes": "any",
                "type": "image/svg+xml",
                "purpose": "any",
            },
        ],
    }
    response = HttpResponse(
        json.dumps(payload, indent=2), content_type="application/manifest+json"
    )
    response["Cache-Control"] = "public, max-age=3600"
    return response


@require_GET
def service_worker(request):
    """The service worker script, served from the root scope at /service-worker.js."""
    try:
        source = SW_PATH.read_text(encoding="utf-8")
    except OSError as exc:  # pragma: no cover - the file ships with the app
        raise Http404("Service worker script is missing.") from exc

    response = HttpResponse(source, content_type="text/javascript")
    # Belt and braces: the root path already gives the worker root scope.
    response["Service-Worker-Allowed"] = "/"
    # Browsers must revalidate the worker on every navigation so updates land.
    response["Cache-Control"] = "no-cache"
    return response


@require_GET
def offline(request):
    """A self-contained offline fallback page that never touches the database.

    Rendered without ``RequestContext`` so no auth/session context processor
    runs (and no user row is loaded) for a signed-in browser.
    """
    html = render_to_string("offline.html")
    response = HttpResponse(html, content_type="text/html; charset=utf-8")
    response["Cache-Control"] = "public, max-age=300"
    return response
