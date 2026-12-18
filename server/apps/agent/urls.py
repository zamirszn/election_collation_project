"""The polling-unit agent's pages.

These names are deliberately unprefixed: they are the names the rest of the
project (and the old React screens) already use. The include in
``collation/urls.py`` must therefore come before ``apps.core.urls``, and the
old ``agent/`` route in ``apps/core/urls.py`` must be removed.
"""

from django.urls import path

from . import views

urlpatterns = [
    path("agent/", views.agent_home, name="agent_home"),
    path("agent/results/<int:eid>/", views.agent_result_form, name="agent_result_form"),
    path("agent/submit/", views.agent_submit, name="agent_submit"),
    path("agent/incident/<int:eid>/", views.agent_incident_form, name="agent_incident_form"),
    path("agent/incident/", views.agent_incident_submit, name="agent_incident_submit"),
]
