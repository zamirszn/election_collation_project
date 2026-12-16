from functools import wraps

from django.contrib.auth.decorators import login_required
from django.shortcuts import redirect


def role_url(user):
    """Where a signed-in person belongs. The equivalent of homeForRole in the
    old React app."""
    return {
        "agent": "/agent/",
        "ward_officer": "/officer/",
        "lga_officer": "/officer/",
        "admin": "/admin/",
    }.get(getattr(user, "role", ""), "/")


def role_required(*roles):
    def decorator(view):
        @wraps(view)
        @login_required
        def wrapper(request, *args, **kwargs):
            if request.user.role not in roles:
                return redirect(role_url(request.user))
            return view(request, *args, **kwargs)

        return wrapper

    return decorator
