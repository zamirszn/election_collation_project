"""The officer's verification pages.

These names are deliberately unprefixed, like the agent's. The include in
``collation/urls.py`` must therefore come before ``apps.core.urls``, and the
old ``officer/`` route in ``apps/core/urls.py`` must be removed.
"""

from django.urls import path

from . import views

urlpatterns = [
    path("officer/", views.officer_home, name="officer_home"),
    # The HTMX fragment the queue polls every ten seconds.
    path("officer/queue/", views.officer_queue, name="officer_queue"),
    path("officer/pu/<int:pk>/", views.officer_verify, name="officer_verify"),
    path("officer/review/", views.officer_review, name="officer_review"),
    path(
        "officer/incident/review/",
        views.officer_incident_review,
        name="officer_incident_review",
    ),
]
