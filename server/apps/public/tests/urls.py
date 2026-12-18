from django.urls import include, path

# The same public and core routes the project serves, without the admin. Keeping
# this local lets the app's tests run before the root URLconf includes it.
urlpatterns = [
    path("", include("apps.core.urls")),
    path("", include("apps.public.urls")),
]
