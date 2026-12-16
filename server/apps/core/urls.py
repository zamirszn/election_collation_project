from django.contrib.auth.views import LogoutView
from django.urls import path

from . import media, views

urlpatterns = [
    path("", views.HomeView.as_view(), name="home"),
    path("healthz", views.healthz, name="healthz"),
    path("track-count/", views.track_count, name="track_count"),
    path("files/<str:bucket>/<path:storage_path>", media.private_media, name="private_media"),
    path("login/", views.AppLoginView.as_view(), name="login"),
    path("account/password/", views.change_password, name="change_password"),
    path("logout/", LogoutView.as_view(next_page="/"), name="logout"),
]
