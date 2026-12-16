"""A URLconf for the officer tests only.

The real project mounts this app at the root before ``apps.core.urls`` (see
``apps/officer/urls.py``). That wiring belongs in ``collation/urls.py`` and is
deliberately not changed here, so the tests bring their own root instead.
"""

from django.urls import include, path

urlpatterns = [
    # The officer app first: its unprefixed names win, just as they will once
    # the real project includes it before apps.core.urls.
    path("", include("apps.officer.urls")),
    # The shared shell's login/logout names and the other role landing pages.
    path("", include("apps.core.urls")),
]
