from django.urls import include, path

# The console's routes at /admin/, with the shared shell (login/logout) that its
# templates reverse. The project URLconf adds the same includes; this local root
# keeps the console tests independent of the other apps' pages.
urlpatterns = [
    path("admin/results/", include("apps.situation.urls")),
    path("admin/", include("apps.console.urls")),
    path("", include("apps.core.urls")),
]
