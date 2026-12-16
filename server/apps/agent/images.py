"""Turn an uploaded photo into the bytes that are stored on disk.

Everything an agent sends is a phone photograph of a paper sheet: several
megabytes, often sideways, sometimes a PNG screenshot. The stored copy is
normalised to RGB JPEG with the longest side at most 1600 px and (where the
photo allows it) under 1 MB, then identified by the SHA-256 of exactly the
bytes written. That hash is the file name and the row's ``sha256``, so sending
the same photo twice cannot make two different files.
"""

from __future__ import annotations

import hashlib
from io import BytesIO
from pathlib import Path

from django.conf import settings
from PIL import Image, ImageOps

MAX_LONG_SIDE = 1600
TARGET_BYTES = 1_000_000


class PhotoError(ValueError):
    """The upload could not be read as an image."""


def _encode(image: Image.Image, quality: int) -> bytes:
    buffer = BytesIO()
    image.save(buffer, format="JPEG", quality=quality, optimize=True)
    return buffer.getvalue()


def prepare_jpeg(uploaded) -> tuple[bytes, str]:
    """Return ``(jpeg_bytes, sha256_hex)`` for one uploaded file.

    Raises ``PhotoError`` for anything Pillow cannot open. The caller reports a
    count, never the exception, so a bad photo cannot spoil the figures.
    """
    try:
        with Image.open(uploaded) as source:
            # Phone cameras record orientation in EXIF; without this a sheet can
            # be stored on its side. Transpose first, then flatten to RGB so a
            # PNG with transparency becomes a real JPEG rather than failing.
            image = ImageOps.exif_transpose(source).convert("RGB")
    except Exception as exc:  # Pillow raises several unrelated types
        raise PhotoError("That file could not be read as a photo.") from exc

    image.thumbnail((MAX_LONG_SIDE, MAX_LONG_SIDE), Image.LANCZOS)

    data = _encode(image, 80)
    if len(data) > TARGET_BYTES:
        for quality in (70, 60, 50, 40, 30):
            data = _encode(image, quality)
            if len(data) <= TARGET_BYTES:
                break

    # A very noisy photo can still exceed the target at quality 30. Halving the
    # dimensions is the only remaining lever; stop before the image is useless.
    while len(data) > TARGET_BYTES and max(image.size) > 200:
        image = image.resize(
            (max(1, image.width // 2), max(1, image.height // 2)), Image.LANCZOS
        )
        data = _encode(image, 70)

    return data, hashlib.sha256(data).hexdigest()


def storage_path(pu_code: str, parent_id, sha256: str) -> str:
    """The path inside the bucket, which is also what the database stores."""
    return f"{pu_code}/{parent_id}/{sha256}.jpg"


def write_photo(bucket: str, relative_path: str, data: bytes) -> Path:
    """Write the bytes under ``MEDIA_ROOT/bucket`` and return the full path.

    Content-addressed, so an existing file is already the right file and is
    left alone. The write goes through a temporary name so a half-written JPEG
    can never be served.
    """
    full_path = Path(settings.MEDIA_ROOT) / bucket / relative_path
    full_path.parent.mkdir(parents=True, exist_ok=True)
    if not full_path.exists():
        temporary = full_path.with_name(full_path.name + ".part")
        temporary.write_bytes(data)
        temporary.replace(full_path)
    return full_path
