from django.contrib import messages
from django.contrib.auth import update_session_auth_hash
from django.contrib.auth.decorators import login_required
from django.contrib.auth.hashers import make_password
from django.contrib.auth.views import LoginView
from django.db import DatabaseError, connection, transaction
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.http import require_GET, require_http_methods
from django.views.generic import TemplateView

from apps.accounts.forms import AppAuthenticationForm, AppPasswordChangeForm
from apps.core.db import one, scalar
from apps.core.home_facts import home_facts_context
from apps.core.roles import role_url


def _track_context():
    """The live track count on the homepage.

    Every number is public: the election is the most recent one, the progress
    figures come from ``reporting_progress`` (a plain view granted to anon),
    and the geography counts are the reference tables. A database that is not
    reachable yet leaves the count blank rather than failing the homepage --
    the static content still renders.
    """
    try:
        election = one(
            """
            select e.id, e.name, e.election_type, e.election_date,
                   p.total_pus, p.reported_pus, p.verified_pus
            from elections e
            left join reporting_progress p on p.election_id = e.id
            order by e.election_date desc nulls last, e.id desc
            limit 1
            """
        )
        counts = {
            "states": scalar("select count(*) from states", default=0),
            "lgas": scalar("select count(*) from lgas", default=0),
            "wards": scalar("select count(*) from wards", default=0),
        }
    except DatabaseError:
        return {"election": None, "track": None, "geography": None}

    total = int(election["total_pus"] or 0) if election else 0
    reported = int(election["reported_pus"] or 0) if election else 0
    verified = int(election["verified_pus"] or 0) if election else 0
    track = {
        "total": total,
        "reported": reported,
        "verified": verified,
        "reported_pct": round(reported * 100.0 / total, 1) if total else 0,
        "verified_pct": round(verified * 100.0 / total, 1) if total else 0,
        "awaiting_pct": 0,
    }
    track["awaiting_pct"] = round(
        max(0.0, track["reported_pct"] - track["verified_pct"]), 1
    )
    return {"election": election, "track": track, "geography": counts}


class HomeView(TemplateView):
    template_name = "home.html"

    def get_context_data(self, **kwargs):
        context = super().get_context_data(**kwargs)
        context.update(home_facts_context())
        context.update(_track_context())
        return context


class AppLoginView(LoginView):
    template_name = "login.html"
    authentication_form = AppAuthenticationForm
    redirect_authenticated_user = True

    def get_success_url(self):
        # The person who just signed in is the one who knows where they should
        # land. `next` is deliberately ignored: a stale link should not drop an
        # agent on an admin page they cannot use.
        return role_url(self.request.user)


def _password_refusal(exc: DatabaseError) -> str:
    """The sentence the database wrote, or something plain and safe.

    ``change_own_password`` raises P0001 for a rejected change and 42501 for an
    account that may not change its password. Anything else (a lost
    connection, a permission error on an object) is replaced: raw database text
    must not reach the screen.
    """
    cause = getattr(exc, "__cause__", None) or exc
    sqlstate = getattr(cause, "sqlstate", None) or getattr(exc, "sqlstate", None)
    diag = getattr(cause, "diag", None) or getattr(exc, "diag", None)
    message = getattr(diag, "message_primary", None) if diag else None
    if sqlstate in {"P0001", "42501"} and message:
        return message.strip()
    return "Your password was not changed. Try again in a moment."


@login_required
@require_http_methods(["GET", "POST"])
def change_password(request):
    """A signed-in person may change their own password.

    The policy on ``app_users`` lets only admins write rows, so the update goes
    through the SECURITY DEFINER ``change_own_password`` function. Django
    validates the current password, the confirmation and every password rule;
    only the new hash is handed to the database, never the plaintext.
    """
    form = AppPasswordChangeForm(request.user, data=request.POST or None)

    if request.method == "POST" and form.is_valid():
        hashed = make_password(form.cleaned_data["new_password1"])
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute("select change_own_password(%s)", [hashed])
        except DatabaseError as exc:
            messages.error(request, _password_refusal(exc))
        else:
            # The session cookie carries a hash of the password, so changing
            # the row would otherwise sign this request out. Point it at the
            # new hash first.
            request.user.password = hashed
            update_session_auth_hash(request, request.user)
            messages.success(request, "Your password has been changed.")
            return redirect(role_url(request.user))

    return render(request, "change_password.html", {"form": form})


@require_GET
def healthz(request):
    return JsonResponse({"ok": True})


@require_GET
def track_count(request):
    """The homepage's live track count, refreshed in place by HTMX."""
    return render(request, "partials/_track_count.html", _track_context())


def not_found(request, exception=None):
    return render(request, "404.html", status=404)


def server_error(request):
    return render(request, "500.html", status=500)


def redirect_home(request):
    if request.user.is_authenticated:
        return redirect(role_url(request.user))
    return redirect("/")
