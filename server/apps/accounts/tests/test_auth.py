import pytest
from django.contrib.auth import authenticate

from apps.accounts.models import User


@pytest.mark.django_db
def test_login_accepts_email_or_phone():
    user = User.objects.create_user(
        email="agent@example.com",
        password="a-long-enough-password",
        phone="08012345678",
        role=User.Role.AGENT,
    )

    assert authenticate(username="agent@example.com", password="a-long-enough-password") == user
    assert authenticate(username="0801 234 5678", password="a-long-enough-password") == user
    assert authenticate(username="08012345678", password="a-long-enough-password") == user
    assert authenticate(username="agent@example.com", password="wrong") is None


@pytest.mark.django_db
def test_disabled_user_cannot_sign_in():
    user = User.objects.create_user(
        email="disabled@example.com",
        password="a-long-enough-password",
        disabled=True,
    )
    assert authenticate(username=user.email, password="a-long-enough-password") is None


@pytest.mark.django_db
def test_phone_is_normalised_on_save():
    user = User.objects.create_user(phone="0801 234 5678", password="x")
    user.refresh_from_db()
    assert user.phone == "+2348012345678"
