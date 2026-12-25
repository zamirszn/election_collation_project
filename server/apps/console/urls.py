"""The admin console.

The project include owns the ``/admin/`` prefix, so these paths are written
without it. The names are deliberately flat (``console_home`` rather than a
namespace) because that is what the rest of the project expects, and the old
placeholder ``admin/`` route in ``apps.core.urls`` must be removed.
"""

from django.urls import path

from . import incident_views, views

urlpatterns = [
    path("", views.home, name="console_home"),

    path("elections/", views.elections, name="console_elections"),
    path("elections/new/", views.election_new, name="console_election_new"),
    path("elections/<int:pk>/", views.election_edit, name="console_election_edit"),
    path("elections/<int:pk>/lock/", views.election_lock, name="console_election_lock"),
    path("elections/<int:pk>/delete/", views.election_delete, name="console_election_delete"),

    path("parties/", views.parties, name="console_parties"),
    path("parties/new/", views.party_new, name="console_party_new"),
    path("parties/<int:pk>/", views.party_edit, name="console_party_edit"),
    path("parties/<int:pk>/delete/", views.party_delete, name="console_party_delete"),

    path("geography/", views.geography, name="console_geography"),
    path("geography/import/", views.geography_import, name="console_geography_import"),
    path("geography/import/template.csv", views.geography_template, name="console_geography_template"),
    path(
        "geography/<str:level>/<int:pk>/delete/",
        views.geography_delete,
        name="console_geography_delete",
    ),

    path("users/", views.users, name="console_users"),
    path("users/new/", views.user_new, name="console_user_new"),
    path("users/import/", views.user_import, name="console_user_import"),
    path(
        "users/import/template.csv",
        views.user_import_template,
        name="console_user_import_template",
    ),
    path("users/<uuid:pk>/", views.user_edit, name="console_user_edit"),

    path("audit/", views.audit, name="console_audit"),

    path("incidents/", incident_views.incidents, name="console_incidents"),
    path(
        "incidents/<uuid:pk>/review/",
        incident_views.incident_review,
        name="console_incident_review",
    ),
    path(
        "incidents/<uuid:pk>/edit/",
        incident_views.incident_edit,
        name="console_incident_edit",
    ),
]
