"""The admin situation room: election -> state -> LGA -> ward -> polling unit.

The project URLconf includes this app at ``/admin/results/``, before the
console's own ``/admin/`` routes. Every name below is unprefixed and is the
name the rest of the project (and the old React screens) use.

The two download routes carry an extension so a browser saves the file with
the right type; ``import/`` and ``export/`` are ordinary pages.
"""

from django.urls import path

from . import views

urlpatterns = [
    path("", views.situation_elections, name="situation_elections"),
    path("<int:eid>/", views.situation_election, name="situation_election"),
    path("<int:eid>/state/<int:state_id>/", views.situation_state, name="situation_state"),
    path("<int:eid>/lga/<int:lga_id>/", views.situation_lga, name="situation_lga"),
    path("<int:eid>/ward/<int:ward_id>/", views.situation_ward, name="situation_ward"),
    path(
        "<int:eid>/ward/<int:ward_id>/pu/<int:pu_id>/",
        views.situation_pu,
        name="situation_pu",
    ),
    path(
        "<int:eid>/ward/<int:ward_id>/pu/<int:pu_id>/save/",
        views.situation_pu_save,
        name="situation_pu_save",
    ),
    path("import/", views.situation_import, name="situation_import"),
    path("export/", views.situation_export, name="situation_export"),
    path("<int:eid>/template.xlsx", views.situation_template, name="situation_template"),
    path("<int:eid>/export.xlsx", views.situation_export_xlsx, name="situation_export_xlsx"),
    path("<int:eid>/export.csv", views.situation_export_csv, name="situation_export_csv"),
]
