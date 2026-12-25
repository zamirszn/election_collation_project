"""Create the first administrator from environment variables (idempotent).

Render's free instances have no shell, so the first superuser is created at
start from ``DJANGO_SUPERUSER_EMAIL`` and ``DJANGO_SUPERUSER_PASSWORD`` (plus
an optional ``DJANGO_SUPERUSER_NAME``). Without those variables the command
does nothing. If the email already exists it leaves the account untouched, so
it is safe to run on every start and never resets a password the owner has
since changed.

The password goes through Django's normal validators: a weak value stops the
start with a plain message rather than creating an account that can be guessed.
"""

from __future__ import annotations

import os

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError

from apps.accounts.models import User


class Command(BaseCommand):
    help = "Create the first administrator from DJANGO_SUPERUSER_* env vars."

    def handle(self, *args, **options):
        email = (os.environ.get("DJANGO_SUPERUSER_EMAIL") or "").strip().lower()
        password = os.environ.get("DJANGO_SUPERUSER_PASSWORD") or ""
        name = (os.environ.get("DJANGO_SUPERUSER_NAME") or "Administrator").strip()

        if not email and not password:
            self.stdout.write("ensure_admin: DJANGO_SUPERUSER_EMAIL not set; skipping.")
            return
        if not email or not password:
            raise CommandError(
                "Set both DJANGO_SUPERUSER_EMAIL and DJANGO_SUPERUSER_PASSWORD, or neither."
            )

        existing = User.objects.filter(email=email).first()
        if existing:
            self.stdout.write(f"ensure_admin: {email} already exists; left unchanged.")
            return

        try:
            validate_password(password)
        except ValidationError as exc:
            raise CommandError("DJANGO_SUPERUSER_PASSWORD: " + " ".join(exc.messages)) from exc

        user = User.objects.create_superuser(email=email, password=password, full_name=name)
        self.stdout.write(self.style.SUCCESS(f"ensure_admin: created administrator {user.email}."))
