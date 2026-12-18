from django.contrib.auth.backends import ModelBackend

from .models import User
from .phone import normalize_phone


class EmailOrPhoneBackend(ModelBackend):
    """Agents may not have an email address, and some cannot type one. The
    login field accepts either; an at-sign decides which column is read."""

    def authenticate(self, request, username=None, password=None, **kwargs):
        identifier = (username or kwargs.get("identifier") or "").strip()
        if not identifier or password is None:
            return None

        if "@" in identifier:
            lookup = {"email__iexact": identifier}
        else:
            lookup = {"phone": normalize_phone(identifier)}

        try:
            user = User.objects.get(**lookup)
        except User.DoesNotExist:
            # Run the hasher anyway so a missing account and a wrong password
            # take the same time to answer.
            User().set_password(password)
            return None

        if user.disabled or not user.check_password(password):
            return None
        if not self.user_can_authenticate(user):
            return None
        return user
