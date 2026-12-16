from django.db import connection, transaction
from psycopg import sql

# Paths that must not run under the RLS role switch: Django's own back office
# (superusers), the login page (it has to read app_users before an identity
# exists), the static/media nginx handles, and the health check (which must
# answer even before the database roles exist).
RLS_EXEMPT_PREFIXES = ("/django-admin/", "/login/", "/logout/", "/static/", "/media/", "/healthz")


class RlsMiddleware:
    """Run every request as `anon` or `authenticated` in PostgreSQL.

    The application connects as the database owner, which bypasses RLS.
    SET LOCAL ROLE switches to the matching non-owner role for the length of
    the request's transaction, so the policies in db/ apply to every query a
    view makes -- including one that forgot a filter.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if connection.vendor != "postgresql" or request.path.startswith(RLS_EXEMPT_PREFIXES):
            return self.get_response(request)

        user = getattr(request, "user", None)
        authenticated = user is not None and user.is_authenticated
        uid = str(user.pk) if authenticated else ""
        role = "authenticated" if authenticated else "anon"
        forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
        ip = forwarded.split(",")[0].strip() or request.META.get("REMOTE_ADDR", "")

        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute(
                    sql.SQL("SET LOCAL ROLE {}").format(sql.Identifier(role))
                )
                cursor.execute("select set_config('app.uid', %s, true)", [uid])
                # Read by the audit trigger; an empty string becomes NULL in SQL.
                cursor.execute("select set_config('app.ip', %s, true)", [ip])
            return self.get_response(request)
