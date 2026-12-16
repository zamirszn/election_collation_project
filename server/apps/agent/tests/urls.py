from django.urls import include, path

# The project URLconf does not include this app yet (the wiring lines are
# reported with the change). Tests use this tiny URLconf so the agent screens
# can be exercised without editing collation/urls.py.
urlpatterns = [path("", include("apps.agent.urls"))]
