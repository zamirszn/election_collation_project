from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path

from apps.core import media as core_media

urlpatterns = [
    # Django's own back office, for superusers only. The product's admin
    # console lives at /admin/ and is a normal Django app.
    path("django-admin/", admin.site.urls),

    # The situation room nests under the console prefix, so it must be matched
    # first: console's /admin/ include has no results/ route and would 404.
    path("admin/results/", include("apps.situation.urls")),
    path("admin/", include("apps.console.urls")),

    # Public pages and the two staff apps share the root namespace. Agent and
    # officer come before core because their unprefixed names win over the
    # project's shell routes.
    path("", include("apps.public.urls")),
    path("", include("apps.agent.urls")),
    path("", include("apps.officer.urls")),
    path("", include("apps.core.urls")),

    # Public party logos. nginx serves /media/party-logos/ directly in the
    # Compose stack; this route is what makes logo URLs work without nginx
    # (Render). Private uploads are never under /media/ -- they go through
    # /files/<bucket>/... which checks RLS first.
    path("media/party-logos/<path:filename>", core_media.public_logo, name="public_logo"),
]

# Development uploads. In production only party logos are public; private
# photos are served by the authorised /files/ view.
if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
