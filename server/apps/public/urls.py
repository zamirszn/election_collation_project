from django.urls import path, re_path
from django.views.generic import RedirectView

from . import views

urlpatterns = [
    # The mobile shell and links written for the old React app use the /live/
    # aliases. They are the same public pages, so redirect rather than serve a
    # duplicate URL that search engines and the WebView would treat separately.
    # The trailing slash is optional: both forms land on the canonical page and
    # query parameters (an election id, for instance) are carried over.
    re_path(
        r"^live/results/?$",
        RedirectView.as_view(pattern_name="public_results", query_string=True),
        name="live_results",
    ),
    re_path(
        r"^live/incidents/?$",
        RedirectView.as_view(pattern_name="public_incidents", query_string=True),
        name="live_incidents",
    ),
    path("results/", views.results_index, name="public_results"),
    path("results/<int:eid>/", views.election_results, name="public_election"),
    path(
        "results/<int:eid>/figures/",
        views.election_figures_block,
        name="public_election_figures_block",
    ),
    path("state/<int:pk>/", views.state_results, name="public_state"),
    path(
        "state/<int:pk>/figures/",
        views.state_figures_block,
        name="public_state_figures_block",
    ),
    path("lga/<int:pk>/", views.lga_results, name="public_lga"),
    path(
        "lga/<int:pk>/figures/",
        views.lga_figures_block,
        name="public_lga_figures_block",
    ),
    path("ward/<int:pk>/", views.ward_results, name="public_ward"),
    path(
        "ward/<int:pk>/figures/",
        views.ward_figures_block,
        name="public_ward_figures_block",
    ),
    path("pu/<int:pk>/", views.pu_detail, name="public_pu"),
    path("incidents/", views.incidents, name="public_incidents"),
]
