"""Private media: result-sheet and incident photos.

The files live outside any public URL. Django checks that the caller may see
the row that references the file -- under RLS, so an agent sees their own unit,
an officer their scope, an admin everything, and an anonymous reader only what
the election publishes -- then hands the bytes to nginx with X-Accel-Redirect.
In development, where nginx is not in front, it streams the file itself.
"""

from __future__ import annotations

import mimetypes
from pathlib import Path

from django.conf import settings
from django.db import DatabaseError, connection
from django.http import FileResponse, Http404, HttpResponse, HttpResponseForbidden

BUCKETS = {
    "result-sheets": "result_images",
    "incident-photos": "incident_images",
}


def _authorised(bucket: str, storage_path: str) -> bool:
    table = BUCKETS.get(bucket)
    if table is None:
        return False
    try:
        with connection.cursor() as cursor:
            # The SELECT policy on the image table follows its parent row, and
            # the parent row's policy is the access rule. No extra checks here:
            # duplicating them would eventually disagree with the database.
            cursor.execute(f"select 1 from {table} where storage_path = %s limit 1", [storage_path])
            return cursor.fetchone() is not None
    except DatabaseError:
        # anon has no grant on incident_images, for example.
        return False


def _safe_path(bucket: str, storage_path: str) -> Path:
    root = (Path(settings.MEDIA_ROOT) / bucket).resolve()
    candidate = (root / storage_path).resolve()
    if root not in candidate.parents and candidate != root:
        raise Http404
    if not candidate.is_file():
        raise Http404
    return candidate


def public_logo(request, filename: str):
    """Party logos are public. The console stores them under
    MEDIA_ROOT/party-logos and keeps the URL on the party row.

    nginx serves this path directly in the Compose stack; on a host without
    nginx (Render) Django streams the file itself, so logo URLs work the same
    on both.
    """
    path = _safe_path("party-logos", filename)
    content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    response = FileResponse(path.open("rb"), content_type=content_type)
    response["Cache-Control"] = "public, max-age=86400"
    response["X-Content-Type-Options"] = "nosniff"
    return response


def private_media(request, bucket: str, storage_path: str):
    if not _authorised(bucket, storage_path):
        # A signed-in user who may not see this is forbidden; a signed-out one
        # gets the same answer as a missing file, so existence is not leaked.
        if request.user.is_authenticated:
            return HttpResponseForbidden("You do not have access to this file.")
        raise Http404

    path = _safe_path(bucket, storage_path)

    if getattr(settings, "USE_X_ACCEL_REDIRECT", False):
        response = HttpResponse()
        response["X-Accel-Redirect"] = f"/_protected/{bucket}/{storage_path}"
    else:
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        response = FileResponse(path.open("rb"), content_type=content_type)

    response["Cache-Control"] = "private, max-age=300"
    response["X-Content-Type-Options"] = "nosniff"
    return response
