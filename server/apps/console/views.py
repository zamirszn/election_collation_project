"""The admin console: setup, reference data, elections, users and the audit log.

Every view here is for the ``admin`` role. RLS remains the security boundary --
the queries and writes in this module do not add a scope filter of their own --
but the role check is still made on every route, because a redirect is a better
answer than an empty page for somebody who is signed in as an agent.

The rules this module keeps:

* every write is a POST with CSRF;
* destructive actions go through a confirmation page (or a confirmation box);
* a refusal is one plain sentence, never a raw database error;
* the scope of an election is written only through ``set_election_scope`` and
  geography is imported only through ``import_polling_units``;
* the authenticated role cannot read ``app_users.password``, so user rows are
  selected column by column, never with ``SELECT *``.
"""

from __future__ import annotations

import csv
import io
import json
import re
import uuid
from pathlib import Path
from urllib.parse import urlencode

from django.conf import settings
from django.contrib import messages
from django.core.exceptions import ValidationError
from django.core.paginator import Paginator
from django.core.validators import validate_email
from django.db import DatabaseError, IntegrityError, connection, transaction
from django.db.models import Count, Q
from django.db.models.deletion import ProtectedError
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils.dateparse import parse_date
from django.views.decorators.http import require_GET, require_http_methods, require_POST
from PIL import Image, ImageOps, UnidentifiedImageError

from apps.accounts.models import User
from apps.accounts.phone import normalize_phone
from apps.core.db import one, rows, scalar
from apps.core.roles import role_required
from apps.elections.models import Election, Party
from apps.geography.models import LGA, PollingUnit, State, Ward
from apps.results import import_service
from apps.results.xlsx_io import (
    NotXlsxError,
    OldXlsError,
    WorkbookReadError,
    records_from_grid,
    read_workbook,
)

PAGE_SIZE = 25
AUDIT_PAGE_SIZE = 50

ROLE_LABELS = dict(User.Role.choices)
SCOPE_LEVELS = {
    "state": {"label": "states", "singular": "state"},
    "lga": {"label": "local government areas", "singular": "local government area"},
    "ward": {"label": "wards", "singular": "ward"},
}
LEVEL_SINGULAR = {key: value["singular"] for key, value in SCOPE_LEVELS.items()}


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------


def _query_string(request, exclude=("page",)):
    """The current GET parameters, minus ``exclude``, ending in ``&``.

    Pagination links need to keep the search and the active tab. Building the
    string once here is how the template avoids a chain of ``{% if %}``.
    """
    pairs = []
    for key, values in request.GET.lists():
        if key in exclude:
            continue
        for value in values:
            pairs.append((key, value))
    return (urlencode(pairs) + "&") if pairs else ""


def _database_sentence(exc, fallback):
    """Translate a database refusal into a sentence a person can act on.

    The functions in db/functions.sql raise ``P0001`` with the sentence the
    screen should show. Everything else -- a duplicate key, an RLS refusal, a
    broken connection -- is replaced rather than shown: U1 says no raw database
    text reaches the user.
    """
    cause = getattr(exc, "__cause__", None) or exc
    sqlstate = getattr(cause, "sqlstate", None) or getattr(exc, "sqlstate", None)
    diag = getattr(cause, "diag", None) or getattr(exc, "diag", None)
    primary = getattr(diag, "message_primary", None) if diag else None
    if sqlstate == "P0001" and primary and not _looks_like_database_noise(primary):
        return primary.strip()
    if sqlstate == "42501":
        return "You do not have permission to make that change."
    return fallback


def _looks_like_database_noise(message):
    lowered = message.lower()
    return any(
        phrase in lowered
        for phrase in (
            "duplicate key value",
            "violates foreign key",
            "null value in column",
            "column \"",
            "relation \"",
            "syntax error",
            "row-level security",
            "permission denied",
        )
    )


def _int_or_none(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------------------
# Home
# ---------------------------------------------------------------------------


@require_GET
@role_required("admin")
def home(request):
    counts = {
        "polling_units": scalar("select count(*) from polling_units", default=0),
        "parties": scalar("select count(*) from parties", default=0),
        "elections": scalar("select count(*) from elections", default=0),
        # count(*) would need table-level SELECT, which authenticated
        # deliberately does not have (the password hash stays unreadable).
        # Counting the granted id column asks for exactly the privilege we mean.
        "users": scalar("select count(id) from app_users", default=0),
        "results": scalar("select count(*) from results", default=0),
    }

    steps = [
        {
            "done": counts["polling_units"] > 0,
            "count": counts["polling_units"],
            "unit": "polling unit",
            "label": "Import your polling units",
            "why": (
                "The list of polling units an agent reports from. Without it no "
                "agent has a unit to enter results for, and an election covers "
                "nothing."
            ),
            "cta": "Add or import polling units",
            "url": reverse("console_geography") + "?level=polling_units",
        },
        {
            "done": counts["parties"] > 0,
            "count": counts["parties"],
            "unit": "party",
            "label": "Add the parties",
            "why": (
                "One entry per party on the ballot. The agent's form shows a box "
                "for each one, so no parties means an agent finds nothing to fill in."
            ),
            "cta": "Add parties",
            "url": reverse("console_parties"),
        },
        {
            "done": counts["elections"] > 0,
            "count": counts["elections"],
            "unit": "election",
            "label": "Create an election",
            "why": (
                "Then choose the states, local government areas or wards it "
                "covers. An election with no areas chosen covers every polling "
                "unit you have imported."
            ),
            "cta": "Create an election",
            "url": reverse("console_elections"),
        },
        {
            "done": counts["users"] > 0,
            "count": counts["users"],
            "unit": "person",
            "label": "Add your users",
            "why": (
                "One login per person: agents for polling units, ward and local "
                "government officers for checking, and other administrators."
            ),
            "cta": "Add users",
            "url": reverse("console_users"),
        },
    ]

    return render(
        request,
        "console/home.html",
        {
            "section": "home",
            "title": "Admin console",
            "subtitle": "Set up the election and watch what comes in.",
            "counts": counts,
            "steps": steps,
            "done_count": sum(1 for step in steps if step["done"]),
        },
    )


# ---------------------------------------------------------------------------
# Elections
# ---------------------------------------------------------------------------


def _scope_counts_summary(counts):
    """{'state': 1, 'ward': 2} -> '1 state, 2 wards'; no rows -> every unit."""
    if not counts:
        return "All polling units"
    parts = []
    for level in ("state", "lga", "ward"):
        number = counts.get(level, 0)
        if not number:
            continue
        word = LEVEL_SINGULAR[level]
        parts.append(f"{number} {word if number == 1 else word + 's'}")
    return ", ".join(parts)


def _scope_rows(election_id):
    found = rows(
        """
        select ea.level, ea.area_id,
               case ea.level
                 when 'state' then s.name
                 when 'lga' then l.name
                 else w.name
               end as name
        from election_areas ea
        left join states s on ea.level = 'state' and s.id = ea.area_id
        left join lgas l on ea.level = 'lga' and l.id = ea.area_id
        left join wards w on ea.level = 'ward' and w.id = ea.area_id
        where ea.election_id = %s
        order by ea.level, name
        """,
        [election_id],
    )
    for row in found:
        row["level_label"] = LEVEL_SINGULAR.get(row["level"], row["level"])
    return found


def _scope_level(scope_rows):
    levels = {row["level"] for row in scope_rows}
    return levels.pop() if len(levels) == 1 else ""


def _scope_groups(level, selected_ids=()):
    """The multi-select options for one level, grouped where names repeat."""
    selected = {int(value) for value in selected_ids}
    if level not in SCOPE_LEVELS:
        return []

    if level == "state":
        return [
            {
                "label": None,
                "options": [
                    {"id": row["id"], "label": row["name"], "selected": row["id"] in selected}
                    for row in rows("select id, name from states order by name")
                ],
            }
        ]

    if level == "lga":
        grouped: dict[str, list] = {}
        for row in rows(
            """
            select l.id, l.name, s.name as state_name
            from lgas l join states s on s.id = l.state_id
            order by s.name, l.name
            """
        ):
            grouped.setdefault(row["state_name"], []).append(
                {
                    "id": row["id"],
                    "label": row["name"],
                    "selected": row["id"] in selected,
                }
            )
        return [{"label": key, "options": value} for key, value in grouped.items()]

    grouped = {}
    for row in rows(
        """
        select w.id, w.name, l.name as lga_name, s.name as state_name
        from wards w
        join lgas l on l.id = w.lga_id
        join states s on s.id = l.state_id
        order by s.name, l.name, w.name
        """
    ):
        key = f"{row['lga_name']} — {row['state_name']}"
        grouped.setdefault(key, []).append(
            {"id": row["id"], "label": row["name"], "selected": row["id"] in selected}
        )
    return [{"label": key, "options": value} for key, value in grouped.items()]


def _scope_payload(level, area_ids):
    if level not in SCOPE_LEVELS:
        return []
    return [{"level": level, "area_id": area_id} for area_id in sorted(set(area_ids))]


def _progress_sentence(total_pus, reported_pus, verified_pus):
    if not total_pus:
        message = "This election does not cover any polling units yet."
    elif not reported_pus:
        message = f"No results yet. It covers {total_pus} polling units."
    elif reported_pus >= total_pus:
        message = f"All {total_pus} polling units have reported."
    else:
        message = f"{reported_pus} of {total_pus} polling units have reported."
    return message, f"{verified_pus} of them verified"


def _election(pk):
    return one(
        """
        select id, name, election_type, election_date, is_locked, public_pu_detail
        from elections where id = %s
        """,
        [pk],
    )


@require_GET
@role_required("admin")
def elections(request):
    election_rows = rows(
        """
        select e.id, e.name, e.election_type, e.election_date, e.is_locked,
               e.public_pu_detail,
               coalesce(p.total_pus, 0) as total_pus,
               coalesce(p.reported_pus, 0) as reported_pus,
               coalesce(p.verified_pus, 0) as verified_pus
        from elections e
        left join reporting_progress p on p.election_id = e.id
        order by e.election_date desc nulls last, e.name
        """
    )

    scopes: dict[int, dict[str, int]] = {}
    for row in rows(
        "select election_id, level, count(*) as n from election_areas group by election_id, level"
    ):
        scopes.setdefault(row["election_id"], {})[row["level"]] = row["n"]

    for row in election_rows:
        row["scope_summary"] = _scope_counts_summary(scopes.get(row["id"], {}))
        row["progress"], row["verified_summary"] = _progress_sentence(
            row["total_pus"], row["reported_pus"], row["verified_pus"]
        )

    return render(
        request,
        "console/elections.html",
        {
            "section": "elections",
            "title": "Elections",
            "subtitle": "Each election, how far it has got, and the areas it covers.",
            "elections": election_rows,
        },
    )


def _blank_election_form():
    return {
        "name": "",
        "election_type": "",
        "election_date": "",
        "is_locked": False,
        "public_pu_detail": Election.PublicUnitDetail.VERIFIED,
    }


def _election_form_from_row(election):
    return {
        "name": election["name"] or "",
        "election_type": election["election_type"] or "",
        "election_date": election["election_date"].isoformat() if election["election_date"] else "",
        "is_locked": bool(election["is_locked"]),
        "public_pu_detail": election["public_pu_detail"] or Election.PublicUnitDetail.VERIFIED,
    }


def _validate_election(form, scope_level, area_ids):
    if not form["name"]:
        return "Give the election a name."
    if len(form["name"]) > 200:
        return "The election name is too long. Use 200 characters or fewer."
    if form["election_date"] and parse_date(form["election_date"]) is None:
        return "That election date could not be read. Choose a date, or leave it blank."
    if form["public_pu_detail"] not in Election.PublicUnitDetail.values:
        return "Choose whether public polling unit pages show verified results or all reported results."
    if scope_level:
        if scope_level not in SCOPE_LEVELS:
            return "Choose states, local government areas or wards, or leave the election covering every polling unit."
        if area_ids:
            table = {"state": "states", "lga": "lgas", "ward": "wards"}[scope_level]
            found = scalar(
                f"select count(*) from {table} where id = any(%s)",
                [sorted(set(area_ids))],
                default=0,
            )
            if found != len(set(area_ids)):
                return "One of the areas you chose no longer exists. Reload and choose again."
    elif area_ids:
        return "Choose the level of area first, then choose the areas."
    return None


def _save_election(election, form):
    election_date = parse_date(form["election_date"]) if form["election_date"] else None
    election_type = form["election_type"] or None
    with connection.cursor() as cursor:
        if election is None:
            cursor.execute(
                """
                insert into elections (name, election_type, election_date, is_locked, public_pu_detail)
                values (%s, %s, %s, %s, %s)
                returning id
                """,
                [
                    form["name"],
                    election_type,
                    election_date,
                    form["is_locked"],
                    form["public_pu_detail"],
                ],
            )
            return cursor.fetchone()[0]
        cursor.execute(
            """
            update elections
            set name = %s, election_type = %s, election_date = %s,
                is_locked = %s, public_pu_detail = %s
            where id = %s
            """,
            [
                form["name"],
                election_type,
                election_date,
                form["is_locked"],
                form["public_pu_detail"],
                election["id"],
            ],
        )
        return election["id"]


def _election_form_page(request, election):
    is_new = election is None

    if request.method == "POST":
        form = {
            "name": (request.POST.get("name") or "").strip(),
            "election_type": (request.POST.get("election_type") or "").strip(),
            "election_date": (request.POST.get("election_date") or "").strip(),
            "is_locked": bool(request.POST.get("is_locked")),
            "public_pu_detail": (
                request.POST.get("public_pu_detail") or Election.PublicUnitDetail.VERIFIED
            ).strip(),
        }
        scope_level = (request.POST.get("scope_level") or "").strip()
        if scope_level not in SCOPE_LEVELS:
            scope_level = ""
        selected_area_ids = []
        error = None
        for raw in request.POST.getlist("area_ids"):
            value = _int_or_none(raw)
            if value is None:
                error = "One of the areas you chose was not understood. Choose again."
                break
            selected_area_ids.append(value)
        if error is None:
            error = _validate_election(form, scope_level, selected_area_ids)

        if error is None:
            payload = _scope_payload(scope_level, selected_area_ids)
            try:
                with transaction.atomic():
                    election_id = _save_election(election, form)
                    with connection.cursor() as cursor:
                        cursor.execute(
                            "select set_election_scope(%s, %s::jsonb)",
                            [election_id, json.dumps(payload)],
                        )
            except DatabaseError as exc:
                error = _database_sentence(
                    exc, "The election could not be saved just now. Please try again."
                )
            else:
                messages.success(request, "Election updated." if not is_new else "Election created.")
                return redirect("console_elections")
    else:
        form = _election_form_from_row(election) if election else _blank_election_form()
        selected_area_ids = []
        stored_scope = _scope_rows(election["id"]) if election else []
        stored_level = _scope_level(stored_scope)
        raw_level = request.GET.get("level")
        if raw_level is None:
            scope_level = stored_level
        else:
            scope_level = raw_level if raw_level in SCOPE_LEVELS else ""
        if scope_level:
            selected_area_ids = [
                row["area_id"] for row in stored_scope if row["level"] == scope_level
            ]
        error = None

    stored_scope = _scope_rows(election["id"]) if election else []
    scope_counts = {}
    for row in stored_scope:
        scope_counts[row["level"]] = scope_counts.get(row["level"], 0) + 1

    return render(
        request,
        "console/election_form.html",
        {
            "section": "elections",
            "title": "New election" if is_new else "Edit election",
            "subtitle": (
                "Give it a name and a date, then choose the areas it covers."
                if is_new
                else "Change the election, or change the areas it covers."
            ),
            "form": form,
            "error": error,
            "is_new": is_new,
            "scope_rows": stored_scope,
            "scope_summary": _scope_counts_summary(scope_counts),
            "scope_level": scope_level,
            "scope_level_label": SCOPE_LEVELS.get(scope_level, {}).get("singular", ""),
            "scope_groups": _scope_groups(scope_level, selected_area_ids),
            "selected_area_ids": selected_area_ids,
        },
        status=400 if error else 200,
    )


@require_http_methods(["GET", "POST"])
@role_required("admin")
def election_new(request):
    return _election_form_page(request, None)


@require_http_methods(["GET", "POST"])
@role_required("admin")
def election_edit(request, pk):
    election = _election(pk)
    if election is None:
        raise Http404
    return _election_form_page(request, election)


@require_POST
@role_required("admin")
def election_lock(request, pk):
    election = _election(pk)
    if election is None:
        raise Http404
    locked = request.POST.get("locked") == "1"
    try:
        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("update elections set is_locked = %s where id = %s", [locked, pk])
    except DatabaseError as exc:
        messages.error(
            request,
            _database_sentence(exc, "The election could not be changed just now. Please try again."),
        )
    else:
        messages.success(
            request,
            f"{election['name']} is {'locked' if locked else 'open'}.",
        )
    return redirect("console_elections")


@require_http_methods(["GET", "POST"])
@role_required("admin")
def election_delete(request, pk):
    election = _election(pk)
    if election is None:
        raise Http404

    referenced = one(
        """
        select (select count(*) from results where election_id = %s) as results,
               (select count(*) from incidents where election_id = %s) as incidents
        """,
        [pk, pk],
    )
    reason = None
    if referenced and (referenced["results"] or referenced["incidents"]):
        reason = (
            "This election already has results or incident reports, so it cannot "
            "be deleted. Lock it instead."
        )

    if request.method == "POST" and reason is None:
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute("delete from elections where id = %s", [pk])
        except DatabaseError as exc:
            reason = _database_sentence(
                exc, "This election could not be deleted just now. Please try again."
            )
        else:
            messages.success(request, f"{election['name']} deleted.")
            return redirect("console_elections")

    return render(
        request,
        "console/confirm_delete.html",
        {
            "section": "elections",
            "title": "Delete election",
            "object_name": election["name"],
            "reason": reason,
            "confirm_url": reverse("console_election_delete", args=[pk]),
            "cancel_url": reverse("console_elections"),
            "warning": (
                "Deleting this election also removes the areas it covers. Any "
                "results or incident reports must be gone first."
            ),
        },
    )


# ---------------------------------------------------------------------------
# Parties
# ---------------------------------------------------------------------------


def _party(pk):
    return one(
        "select id, acronym, name, color, logo_url from parties where id = %s", [pk]
    )


def _blank_party_form():
    return {"id": "", "acronym": "", "name": "", "color": "#64748b", "logo_url": ""}


def _party_form_from_row(party):
    return {
        "id": str(party["id"]),
        "acronym": party["acronym"] or "",
        "name": party["name"] or "",
        "color": party["color"] or "",
        "logo_url": party["logo_url"] or "",
    }


def _prepare_logo(upload):
    """Return (bytes, extension, error) for a logo the console can store."""
    if upload is None:
        return None, None, None
    try:
        with Image.open(upload) as source:
            image = ImageOps.exif_transpose(source)
            image.thumbnail((512, 512), Image.LANCZOS)
            has_alpha = image.mode in ("RGBA", "LA") or (
                image.mode == "P" and "transparency" in image.info
            )
            buffer = io.BytesIO()
            if has_alpha:
                image.convert("RGBA").save(buffer, format="PNG", optimize=True)
                extension = "png"
            else:
                image.convert("RGB").save(buffer, format="JPEG", quality=88, optimize=True)
                extension = "jpg"
    except (UnidentifiedImageError, OSError, ValueError):
        return None, None, "That file is not an image this console can read. Use a PNG or JPEG."
    return buffer.getvalue(), extension, None


def _logo_target(acronym, extension):
    safe = re.sub(r"[^a-z0-9]+", "-", (acronym or "party").lower()).strip("-") or "party"
    filename = f"{safe}-{uuid.uuid4().hex[:8]}.{extension}"
    path = Path(settings.MEDIA_ROOT) / "party-logos" / filename
    url = settings.MEDIA_URL.rstrip("/") + "/party-logos/" + filename
    return path, url


def _party_form_page(request, party):
    is_new = party is None
    error = None

    if request.method == "POST":
        form = {
            "id": str(party["id"]) if party else "",
            "acronym": (request.POST.get("acronym") or "").strip().upper(),
            "name": (request.POST.get("name") or "").strip(),
            "color": (request.POST.get("color") or "").strip(),
            "logo_url": party["logo_url"] if party else "",
        }
        remove_logo = bool(request.POST.get("remove_logo"))
        upload = request.FILES.get("logo")

        if not form["acronym"]:
            error = "Give the party an acronym."
        elif not re.fullmatch(r"[A-Za-z0-9&+.\-]{1,12}", form["acronym"]):
            error = "An acronym uses letters and numbers, up to 12 characters."
        elif not form["name"]:
            error = "Give the party its full name."
        elif form["color"] and not re.fullmatch(r"#[0-9A-Fa-f]{6}", form["color"]):
            error = "Choose a colour in the form #RRGGBB, or leave it blank."

        if error is None:
            duplicate = one(
                "select id from parties where upper(acronym) = upper(%s)", [form["acronym"]]
            )
            if duplicate and (party is None or duplicate["id"] != party["id"]):
                error = "A party with that acronym already exists."

        logo_bytes = logo_extension = None
        logo_path = None
        if error is None and upload is not None:
            logo_bytes, logo_extension, error = _prepare_logo(upload)
            if error is None:
                logo_path, form["logo_url"] = _logo_target(form["acronym"], logo_extension)
        elif error is None and remove_logo:
            form["logo_url"] = ""

        if error is None:
            try:
                if logo_path is not None:
                    logo_path.parent.mkdir(parents=True, exist_ok=True)
                    logo_path.write_bytes(logo_bytes)
                with transaction.atomic():
                    with connection.cursor() as cursor:
                        if party is None:
                            cursor.execute(
                                """
                                insert into parties (acronym, name, color, logo_url)
                                values (%s, %s, %s, %s)
                                """,
                                [
                                    form["acronym"],
                                    form["name"],
                                    form["color"] or None,
                                    form["logo_url"] or None,
                                ],
                            )
                        else:
                            cursor.execute(
                                """
                                update parties
                                set acronym = %s, name = %s, color = %s, logo_url = %s
                                where id = %s
                                """,
                                [
                                    form["acronym"],
                                    form["name"],
                                    form["color"] or None,
                                    form["logo_url"] or None,
                                    party["id"],
                                ],
                            )
            except IntegrityError:
                error = "A party with that acronym already exists."
            except DatabaseError as exc:
                error = _database_sentence(
                    exc, "The party could not be saved just now. Please try again."
                )
            else:
                messages.success(request, "Party updated." if not is_new else "Party added.")
                return redirect("console_parties")
            finally:
                if error and logo_path is not None:
                    logo_path.unlink(missing_ok=True)
    else:
        form = _party_form_from_row(party) if party else _blank_party_form()

    return render(
        request,
        "console/party_form.html",
        {
            "section": "parties",
            "title": "Edit party" if not is_new else "Add party",
            "subtitle": "Parties appear on the agent's form and on the public pages.",
            "form": form,
            "error": error,
            "is_new": is_new,
        },
        status=400 if error else 200,
    )


@require_GET
@role_required("admin")
def parties(request):
    party_rows = rows(
        "select id, acronym, name, color, logo_url from parties order by acronym"
    )
    return render(
        request,
        "console/parties.html",
        {
            "section": "parties",
            "title": "Parties",
            "subtitle": "One entry per party on the ballot.",
            "parties": party_rows,
        },
    )


@require_http_methods(["GET", "POST"])
@role_required("admin")
def party_new(request):
    return _party_form_page(request, None)


@require_http_methods(["GET", "POST"])
@role_required("admin")
def party_edit(request, pk):
    party = _party(pk)
    if party is None:
        raise Http404
    return _party_form_page(request, party)


@require_http_methods(["GET", "POST"])
@role_required("admin")
def party_delete(request, pk):
    party = _party(pk)
    if party is None:
        raise Http404

    votes = scalar(
        "select count(*) from party_votes where party_id = %s", [pk], default=0
    )
    reason = None
    if votes:
        reason = (
            f"{party['acronym']} already has votes recorded, so it cannot be deleted."
        )

    if request.method == "POST" and reason is None:
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute("delete from parties where id = %s", [pk])
        except DatabaseError as exc:
            reason = _database_sentence(
                exc, "That party could not be deleted just now. Please try again."
            )
        else:
            messages.success(request, f"{party['acronym']} deleted.")
            return redirect("console_parties")

    return render(
        request,
        "console/confirm_delete.html",
        {
            "section": "parties",
            "title": "Delete party",
            "object_name": f"{party['acronym']} — {party['name']}",
            "reason": reason,
            "confirm_url": reverse("console_party_delete", args=[pk]),
            "cancel_url": reverse("console_parties"),
            "warning": "Deleting a party cannot be undone.",
        },
    )


# ---------------------------------------------------------------------------
# Geography
# ---------------------------------------------------------------------------

GEO_LEVELS = {
    "states": {
        "label": "States",
        "singular": "state",
        "model": State,
        "area_level": "state",
        "child_model": LGA,
        "child_fk": "state_id",
        "child_noun": "local government area",
        "search": "Search by state name",
    },
    "lgas": {
        "label": "Local government areas",
        "singular": "local government area",
        "model": LGA,
        "area_level": "lga",
        "child_model": Ward,
        "child_fk": "lga_id",
        "child_noun": "ward",
        "search": "Search by local government or state name",
    },
    "wards": {
        "label": "Wards",
        "singular": "ward",
        "model": Ward,
        "area_level": "ward",
        "child_model": PollingUnit,
        "child_fk": "ward_id",
        "child_noun": "polling unit",
        "search": "Search by ward, local government or state name",
    },
    "polling_units": {
        "label": "Polling units",
        "singular": "polling unit",
        "model": PollingUnit,
        "area_level": None,
        "child_model": None,
        "child_fk": None,
        "child_noun": None,
        "search": "Search by polling unit code or name",
    },
}


def _geo_list(level, q, page_number):
    if level == "states":
        queryset = State.objects.all()
        if q:
            queryset = queryset.filter(name__icontains=q)
        queryset = queryset.annotate(child_count=Count("lgas")).order_by("name")
    elif level == "lgas":
        queryset = LGA.objects.select_related("state")
        if q:
            queryset = queryset.filter(
                Q(name__icontains=q) | Q(state__name__icontains=q)
            )
        queryset = queryset.annotate(child_count=Count("wards")).order_by(
            "state__name", "name"
        )
    elif level == "wards":
        queryset = Ward.objects.select_related("lga__state")
        if q:
            queryset = queryset.filter(
                Q(name__icontains=q)
                | Q(lga__name__icontains=q)
                | Q(lga__state__name__icontains=q)
            )
        queryset = queryset.annotate(child_count=Count("polling_units")).order_by(
            "lga__state__name", "lga__name", "name"
        )
    else:
        queryset = PollingUnit.objects.select_related("ward__lga__state")
        if q:
            queryset = queryset.filter(
                Q(name__icontains=q) | Q(pu_code__icontains=q)
            )
        queryset = queryset.order_by("name", "pu_code")
    return Paginator(queryset, PAGE_SIZE).get_page(page_number)


def _geo_object(level, pk):
    model = GEO_LEVELS[level]["model"]
    queryset = model.objects.all()
    if level == "lgas":
        queryset = queryset.select_related("state")
    elif level == "wards":
        queryset = queryset.select_related("lga__state")
    elif level == "polling_units":
        queryset = queryset.select_related("ward__lga__state")
    return get_object_or_404(queryset, pk=pk)


def _geo_form(level, obj=None, post=None):
    form = {
        "id": "",
        "name": "",
        "state_id": "",
        "lga_id": "",
        "ward_id": "",
        "pu_code": "",
        "registered_voters": "",
    }
    if obj is not None:
        form["id"] = str(obj.pk)
        form["name"] = obj.name
        if level == "lgas":
            form["state_id"] = str(obj.state_id)
        elif level == "wards":
            form["lga_id"] = str(obj.lga_id)
        elif level == "polling_units":
            form["pu_code"] = obj.pu_code
            form["ward_id"] = str(obj.ward_id)
            form["registered_voters"] = (
                "" if obj.registered_voters is None else str(obj.registered_voters)
            )
    if post is not None:
        form = {key: (post.get(key) or "") for key in form}
    return form


def _geo_parent(model, raw, message):
    pk = _int_or_none(raw)
    if pk is None:
        raise ValueError(message)
    try:
        return model.objects.get(pk=pk)
    except model.DoesNotExist:
        raise ValueError("That area no longer exists. Reload the page and choose again.")


def _save_geography(level, action, post):
    form = _geo_form(level, post=post)
    name = form["name"].strip()
    if not name:
        raise ValueError(f"Give this {GEO_LEVELS[level]['singular']} a name.")

    if level == "states":
        if action == "add":
            State.objects.create(name=name)
        else:
            updated = State.objects.filter(pk=form["id"]).update(name=name)
            if not updated:
                raise ValueError("That state no longer exists. Reload the page.")
        return

    if level == "lgas":
        state = _geo_parent(
            State, form["state_id"], "Choose the state this local government area belongs to."
        )
        if action == "add":
            LGA.objects.create(state=state, name=name)
        else:
            updated = LGA.objects.filter(pk=form["id"]).update(state=state, name=name)
            if not updated:
                raise ValueError("That local government area no longer exists. Reload the page.")
        return

    if level == "wards":
        lga = _geo_parent(
            LGA, form["lga_id"], "Choose the local government area this ward belongs to."
        )
        if action == "add":
            Ward.objects.create(lga=lga, name=name)
        else:
            updated = Ward.objects.filter(pk=form["id"]).update(lga=lga, name=name)
            if not updated:
                raise ValueError("That ward no longer exists. Reload the page.")
        return

    code = form["pu_code"].strip().replace("/", "-")
    if not code:
        raise ValueError("Give this polling unit a code.")
    if not re.fullmatch(r"[A-Za-z0-9-]+", code):
        raise ValueError("A polling unit code may only contain letters, numbers and hyphens.")
    ward = _geo_parent(
        Ward, form["ward_id"], "Choose the ward this polling unit belongs to."
    )
    registered_raw = form["registered_voters"].strip().replace(",", "")
    if registered_raw == "":
        registered = None
    else:
        try:
            registered = int(registered_raw)
        except ValueError:
            raise ValueError("Registered voters must be a whole number, or left blank.")
        if registered < 0:
            raise ValueError("Registered voters cannot be negative.")

    if action == "add":
        PollingUnit.objects.create(
            ward=ward, pu_code=code, name=name, registered_voters=registered
        )
    else:
        updated = PollingUnit.objects.filter(pk=form["id"]).update(
            ward=ward, pu_code=code, name=name, registered_voters=registered
        )
        if not updated:
            raise ValueError("That polling unit no longer exists. Reload the page.")


def _geo_duplicate_message(level):
    return {
        "states": "There is already a state with that name.",
        "lgas": "That local government area already exists in the chosen state.",
        "wards": "That ward already exists in the chosen local government area.",
        "polling_units": "A polling unit with that code already exists.",
    }[level]


def _geo_options(level, form):
    context = {}
    if level == "lgas":
        context["state_options"] = [
            {
                "id": str(row.id),
                "name": row.name,
                "selected": str(row.id) == form["state_id"],
            }
            for row in State.objects.order_by("name")
        ]
    elif level == "wards":
        context["lga_options"] = [
            {
                "id": str(row.id),
                "label": f"{row.name} — {row.state.name}",
                "selected": str(row.id) == form["lga_id"],
            }
            for row in LGA.objects.select_related("state").order_by(
                "state__name", "name"
            )
        ]
    elif level == "polling_units":
        grouped: dict[str, list] = {}
        for row in (
            Ward.objects.select_related("lga__state")
            .order_by("lga__state__name", "lga__name", "name")
        ):
            key = f"{row.lga.name} — {row.lga.state.name}"
            grouped.setdefault(key, []).append(
                {
                    "id": str(row.id),
                    "label": row.name,
                    "selected": str(row.id) == form["ward_id"],
                }
            )
        context["ward_groups"] = [
            {"label": key, "options": value} for key, value in grouped.items()
        ]
    return context


@require_http_methods(["GET", "POST"])
@role_required("admin")
def geography(request):
    level = request.POST.get("level") or request.GET.get("level") or "states"
    if level not in GEO_LEVELS:
        level = "states"
    q = (request.GET.get("q") or "").strip()

    error = None
    editing = False
    form = None

    if request.method == "POST":
        action = request.POST.get("action")
        if action not in ("add", "edit"):
            error = "That action was not understood. Reload the page and try again."
        else:
            try:
                with transaction.atomic():
                    _save_geography(level, action, request.POST)
            except ValueError as exc:
                error = str(exc)
            except IntegrityError:
                error = _geo_duplicate_message(level)
            except DatabaseError as exc:
                error = _database_sentence(
                    exc, "That change could not be saved just now. Please try again."
                )
            else:
                messages.success(request, f"{GEO_LEVELS[level]['singular'].capitalize()} saved.")
                return redirect(f"{reverse('console_geography')}?level={level}")
        form = _geo_form(level, post=request.POST)
        editing = action == "edit"
    else:
        edit_id = _int_or_none(request.GET.get("edit"))
        if edit_id is not None:
            try:
                obj = _geo_object(level, edit_id)
            except Http404:
                obj = None
            if obj is not None:
                form = _geo_form(level, obj=obj)
                editing = True
        if form is None:
            form = _geo_form(level)

    page_obj = _geo_list(level, q, request.GET.get("page"))
    counts = {
        "states": State.objects.count(),
        "lgas": LGA.objects.count(),
        "wards": Ward.objects.count(),
        "polling_units": PollingUnit.objects.count(),
        "with_register": PollingUnit.objects.filter(
            registered_voters__isnull=False
        ).count(),
    }
    levels = [
        {
            "key": key,
            "label": value["label"],
            "count": counts[key],
        }
        for key, value in GEO_LEVELS.items()
    ]

    context = {
        "section": "geography",
        "title": "Geography",
        "subtitle": (
            "States, local government areas, wards and polling units. Results are "
            "recorded against polling units, so everything above them has to exist first."
        ),
        "level": level,
        "level_label": GEO_LEVELS[level]["label"],
        "level_singular": GEO_LEVELS[level]["singular"],
        "levels": levels,
        "q": q,
        "search_hint": GEO_LEVELS[level]["search"],
        "page_obj": page_obj,
        "base_query": _query_string(request, exclude=("page", "edit")),
        "form": form,
        "editing": editing,
        "error": error,
        "counts": counts,
    }
    context.update(_geo_options(level, form))
    return render(request, "console/geography.html", context, status=400 if error else 200)


def _reference_counts(level, pk):
    sql = {
        "states": """
            select
              (select count(*) from results r
                 join polling_units p on p.id = r.polling_unit_id
                 join wards w on w.id = p.ward_id
                 join lgas l on l.id = w.lga_id
                where l.state_id = %s) as results,
              (select count(*) from incidents i
                 join polling_units p on p.id = i.polling_unit_id
                 join wards w on w.id = p.ward_id
                 join lgas l on l.id = w.lga_id
                where l.state_id = %s) as incidents
        """,
        "lgas": """
            select
              (select count(*) from results r
                 join polling_units p on p.id = r.polling_unit_id
                 join wards w on w.id = p.ward_id
                where w.lga_id = %s) as results,
              (select count(*) from incidents i
                 join polling_units p on p.id = i.polling_unit_id
                 join wards w on w.id = p.ward_id
                where w.lga_id = %s) as incidents
        """,
        "wards": """
            select
              (select count(*) from results r
                 join polling_units p on p.id = r.polling_unit_id
                where p.ward_id = %s) as results,
              (select count(*) from incidents i
                 join polling_units p on p.id = i.polling_unit_id
                where p.ward_id = %s) as incidents
        """,
        "polling_units": """
            select
              (select count(*) from results where polling_unit_id = %s) as results,
              (select count(*) from incidents where polling_unit_id = %s) as incidents
        """,
    }[level]
    return one(sql, [pk, pk])


def _delete_reason(level, obj):
    spec = GEO_LEVELS[level]

    if spec["area_level"]:
        covered = rows(
            """
            select e.name
            from election_areas ea
            join elections e on e.id = ea.election_id
            where ea.level = %s and ea.area_id = %s
            order by e.name
            """,
            [spec["area_level"], obj.pk],
        )
        if covered:
            names = ", ".join(row["name"] for row in covered)
            pronoun = "election" if len(covered) == 1 else "elections"
            return (
                f"This {spec['singular']} is one of the areas covered by "
                f"{pronoun} {names}. Remove it from that election first."
            )

    if spec["child_model"] is not None:
        children = spec["child_model"].objects.filter(
            **{spec["child_fk"]: obj.pk}
        ).count()
        if children:
            noun = spec["child_noun"]
            plural = noun if children == 1 else noun + "s"
            return (
                f"{obj.name} still has {children} {plural}. Delete or move those first."
            )

    references = _reference_counts(level, obj.pk)
    if references and (references["results"] or references["incidents"]):
        parts = []
        if references["results"]:
            parts.append(f"{references['results']} saved result")
        if references["incidents"]:
            parts.append(f"{references['incidents']} incident report")
        return f"{obj.name} is used by {' and '.join(parts)}, so it cannot be deleted."

    return None


@require_http_methods(["GET", "POST"])
@role_required("admin")
def geography_delete(request, level, pk):
    if level not in GEO_LEVELS:
        raise Http404
    obj = _geo_object(level, pk)
    reason = _delete_reason(level, obj)

    if request.method == "POST" and reason is None:
        try:
            with transaction.atomic():
                obj.delete()
        except ProtectedError:
            reason = (
                f"{obj.name} is still used by other records, so it cannot be deleted."
            )
        except DatabaseError as exc:
            reason = _database_sentence(
                exc, "That area could not be deleted just now. Please try again."
            )
        else:
            messages.success(request, f"{obj.name} deleted.")
            return redirect(f"{reverse('console_geography')}?level={level}")

    return render(
        request,
        "console/confirm_delete.html",
        {
            "section": "geography",
            "title": f"Delete {GEO_LEVELS[level]['singular']}",
            "object_name": obj.name,
            "reason": reason,
            "confirm_url": reverse("console_geography_delete", args=[level, pk]),
            "cancel_url": f"{reverse('console_geography')}?level={level}",
            "warning": (
                "Deleting an area cannot be undone. Its children are not deleted "
                "for you, because that would hide what was removed."
            ),
        },
    )


# ---------------------------------------------------------------------------
# Geography import
# ---------------------------------------------------------------------------

IMPORT_COLUMNS = (
    "state",
    "lga",
    "ward",
    "pu_code",
    "pu_name",
    "registered_voters",
)


def _records_from_upload(upload, required_columns=IMPORT_COLUMNS):
    columns = tuple(required_columns)
    columns_text = ", ".join(columns)
    filename = (upload.name or "").lower()
    if filename.endswith(".csv"):
        try:
            text = upload.read().decode("utf-8-sig", errors="replace")
        except Exception:
            return None, "That file could not be read as text. Save it as a CSV and try again."
        grid = list(csv.reader(io.StringIO(text)))
        records = records_from_grid(grid)
        if not records.headers:
            return None, "The file needs a header row with: " + columns_text + "."
        missing = [column for column in columns if column not in records.headers]
        if missing:
            return None, (
                "The file is missing " + ", ".join(missing) + ". Expected columns: "
                + columns_text + "."
            )
        return records, None

    if filename.endswith(".xlsx") or filename.endswith(".xlsm"):
        try:
            sheets = read_workbook(upload.read())
        except OldXlsError:
            return None, (
                "That is an old .xls file. Open it in Excel, save it as .xlsx, then upload that."
            )
        except NotXlsxError:
            return None, "That file is not a .xlsx or .xlsm workbook. Choose a .csv, .xlsx or .xlsm file."
        except WorkbookReadError:
            return None, "That workbook could not be read. Save it again and upload it."

        last_missing = None
        for sheet in sheets:
            records = records_from_grid(sheet.rows)
            if records.headers:
                missing = [column for column in columns if column not in records.headers]
                if not missing:
                    return records, None
                last_missing = missing
        if last_missing:
            return None, (
                "The workbook is missing " + ", ".join(last_missing) + ". Expected columns: "
                + columns_text + "."
            )
        return None, (
            "The workbook needs a header row with: " + columns_text + "."
        )

    return None, "Choose a .csv, .xlsx or .xlsm file."


def _validate_import_records(records):
    good = []
    problems = []
    seen_codes = set()
    for record in records.rows:
        line = record.get("_line") or "?"
        issues = []
        values = {}
        for column in ("state", "lga", "ward", "pu_code", "pu_name"):
            value = (record.get(column) or "").strip()
            values[column] = value
            if not value:
                issues.append(f"{column} is empty")

        code = values["pu_code"].replace("/", "-")
        values["pu_code"] = code
        if code and not re.fullmatch(r"[A-Za-z0-9-]+", code):
            issues.append("pu_code may only contain letters, numbers and hyphens")
        elif code and code in seen_codes:
            issues.append("pu_code appears twice in this file")

        raw = (record.get("registered_voters") or "").strip().replace(",", "")
        if raw == "":
            registered = None
        else:
            try:
                registered = int(raw)
            except ValueError:
                issues.append("registered_voters must be a whole number")
                registered = None
            else:
                if registered < 0:
                    issues.append("registered_voters cannot be negative")

        if issues:
            problems.append(f"Line {line}: " + "; ".join(issues))
        else:
            seen_codes.add(code)
            good.append({**values, "registered_voters": registered})
    return good, problems


@require_http_methods(["GET", "POST"])
@role_required("admin")
def geography_import(request):
    error = None
    row_errors = []
    result = None
    file_name = ""

    if request.method == "POST":
        upload = request.FILES.get("file")
        if upload is None:
            error = "Choose a file to import."
        else:
            file_name = upload.name
            records, error = _records_from_upload(upload)
            if error is None:
                if not records.rows:
                    error = "The file has no data rows."
                else:
                    good, row_errors = _validate_import_records(records)
                    if row_errors:
                        error = (
                            "Fix these rows and choose the file again. Nothing has been imported."
                        )
                    elif not good:
                        error = "The file has no data rows."
                    else:
                        try:
                            with transaction.atomic():
                                result = import_service.import_polling_units(good)
                        except import_service.ImportFailed as exc:
                            error = str(exc)
                        except DatabaseError as exc:
                            error = _database_sentence(
                                exc, "The import could not be saved just now. Please try again."
                            )
                        else:
                            messages.success(
                                request,
                                f"Import finished: {result.get('added', 0)} added, "
                                f"{result.get('updated', 0)} updated.",
                            )

    return render(
        request,
        "console/geography_import.html",
        {
            "section": "import",
            "title": "Import polling units",
            "subtitle": "Load or update polling units from a spreadsheet or CSV.",
            "error": error,
            "row_errors": row_errors,
            "result": result,
            "file_name": file_name,
            "columns": IMPORT_COLUMNS,
        },
        status=400 if error else 200,
    )


@require_GET
@role_required("admin")
def geography_template(request):
    sample = (
        "state,lga,ward,pu_code,pu_name,registered_voters\r\n"
        "Lagos,Ikeja,Ward 01,25-10-01-001,Primary School I,1250\r\n"
    )
    response = HttpResponse(sample, content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = 'attachment; filename="polling_units_template.csv"'
    return response


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------


def _assignment_text(user_row):
    role = user_row["role"]
    if role == User.Role.ADMIN:
        return "No area (administrator)"
    if role == User.Role.AGENT and user_row["pu_code"]:
        return f"{user_row['pu_code']} · {user_row['pu_name']}"
    if role == User.Role.WARD_OFFICER and user_row["ward_name"]:
        return f"Ward: {user_row['ward_name']}"
    if role == User.Role.LGA_OFFICER and user_row["lga_name"]:
        return f"LGA: {user_row['lga_name']}"
    return "No area assigned"


def _user_row(pk):
    return one(
        """
        select u.id, u.email, u.phone, u.full_name, u.role, u.disabled,
               u.polling_unit_id, u.ward_id, u.lga_id,
               p.pu_code, p.name as pu_name,
               w.name as ward_name,
               l.name as lga_name
        from app_users u
        left join polling_units p on p.id = u.polling_unit_id
        left join wards w on w.id = u.ward_id
        left join lgas l on l.id = u.lga_id
        where u.id = %s
        """,
        [pk],
    )


def _blank_user_form():
    return {
        "full_name": "",
        "email": "",
        "phone": "",
        "pu_code": "",
        "ward_id": "",
        "lga_id": "",
    }


def _user_form_from_row(user_row):
    form = _blank_user_form()
    form.update(
        {
            "full_name": user_row["full_name"] or "",
            "email": user_row["email"] or "",
            "phone": user_row["phone"] or "",
            "ward_id": str(user_row["ward_id"] or ""),
            "lga_id": str(user_row["lga_id"] or ""),
        }
    )
    if user_row["polling_unit_id"]:
        found = one(
            "select pu_code from polling_units where id = %s",
            [user_row["polling_unit_id"]],
        )
        form["pu_code"] = found["pu_code"] if found else ""
    return form


def _user_form_from_post(post):
    return {
        "full_name": (post.get("full_name") or "").strip(),
        "email": (post.get("email") or "").strip(),
        "phone": (post.get("phone") or "").strip(),
        "pu_code": (post.get("pu_code") or "").strip(),
        "ward_id": post.get("ward_id") or "",
        "lga_id": post.get("lga_id") or "",
    }


def _role_links(base_url, current_role):
    return [
        {
            "role": value,
            "label": label,
            "url": f"{base_url}?role={value}",
            "active": value == current_role,
        }
        for value, label in User.Role.choices
    ]


def _user_options(role, form):
    context = {}
    if role == User.Role.WARD_OFFICER:
        grouped: dict[str, list] = {}
        for row in rows(
            """
            select w.id, w.name, l.name as lga_name, s.name as state_name
            from wards w
            join lgas l on l.id = w.lga_id
            join states s on s.id = l.state_id
            order by s.name, l.name, w.name
            """
        ):
            key = f"{row['lga_name']} — {row['state_name']}"
            grouped.setdefault(key, []).append(
                {
                    "id": str(row["id"]),
                    "label": row["name"],
                    "selected": str(row["id"]) == form["ward_id"],
                }
            )
        context["ward_groups"] = [
            {"label": key, "options": value} for key, value in grouped.items()
        ]
    elif role == User.Role.LGA_OFFICER:
        context["lga_options"] = [
            {
                "id": str(row["id"]),
                "label": f"{row['name']} — {row['state_name']}",
                "selected": str(row["id"]) == form["lga_id"],
            }
            for row in rows(
                """
                select l.id, l.name, s.name as state_name
                from lgas l join states s on s.id = l.state_id
                order by s.name, l.name
                """
            )
        ]
    return context


def _validate_user(form, role, password, existing_id=None):
    """Return (error, cleaned) for one user form.

    ``password`` is passed separately so it is never put into the template
    context or echoed back after a validation failure.
    """
    name = form["full_name"].strip()
    if not name:
        return "Give this person a full name.", None

    email = form["email"].strip().lower()
    phone = normalize_phone(form["phone"])
    if not email and not phone:
        return "Give this person an email address, a phone number, or both.", None

    if email:
        try:
            validate_email(email)
        except ValidationError:
            return "That email address does not look right.", None
    if phone and not re.fullmatch(r"\+?[0-9]{7,15}", phone):
        return (
            "That phone number does not look right. Use the number as it is dialled "
            "locally, or with the country code.",
            None,
        )

    if existing_id is None:
        extra = ""
        params = []
    else:
        extra = " and id <> %s"
        params = [existing_id]

    if email and one(
        f"select id from app_users where lower(email) = lower(%s){extra}",
        [email, *params],
    ):
        return "Another account already uses that email address.", None
    if phone and one(
        f"select id from app_users where phone = %s{extra}", [phone, *params]
    ):
        return "Another account already uses that phone number.", None

    if password is not None and len(password) < 8:
        return "Choose a password of at least 8 characters.", None

    assignment = {"polling_unit_id": None, "ward_id": None, "lga_id": None}
    if role == User.Role.AGENT:
        code = form["pu_code"].strip()
        if not code:
            return "Choose the polling unit this agent reports from.", None
        found = one("select id from polling_units where pu_code = %s", [code])
        if found is None:
            return f"No polling unit has the code {code}.", None
        assignment["polling_unit_id"] = found["id"]
    elif role == User.Role.WARD_OFFICER:
        ward_id = _int_or_none(form["ward_id"])
        if ward_id is None:
            return "Choose the ward this officer works in.", None
        if not Ward.objects.filter(pk=ward_id).exists():
            return "That ward no longer exists. Reload and choose again.", None
        assignment["ward_id"] = ward_id
    elif role == User.Role.LGA_OFFICER:
        lga_id = _int_or_none(form["lga_id"])
        if lga_id is None:
            return "Choose the local government area this officer works in.", None
        if not LGA.objects.filter(pk=lga_id).exists():
            return "That local government area no longer exists. Reload and choose again.", None
        assignment["lga_id"] = lga_id

    return None, {
        "full_name": name,
        "email": email or None,
        "phone": phone or None,
        "assignment": assignment,
    }


def _create_user(cleaned, role, password):
    assignment = cleaned["assignment"]
    if cleaned["email"]:
        return User.objects.create_user(
            email=cleaned["email"],
            password=password,
            phone=cleaned["phone"],
            full_name=cleaned["full_name"],
            role=role,
            **assignment,
        )
    # The manager requires an email; a phone-only account is the one case that
    # has to be built directly. set_password is still the only way the hash is
    # produced.
    user = User(
        email=None,
        phone=cleaned["phone"],
        full_name=cleaned["full_name"],
        role=role,
        **assignment,
    )
    user.set_password(password)
    user.save()
    return user


def _update_user(user_id, role, cleaned):
    assignment = cleaned["assignment"]
    with connection.cursor() as cursor:
        cursor.execute(
            """
            update app_users
            set full_name = %s, email = %s, phone = %s, role = %s,
                polling_unit_id = %s, ward_id = %s, lga_id = %s
            where id = %s
            """,
            [
                cleaned["full_name"],
                cleaned["email"],
                cleaned["phone"],
                role,
                assignment["polling_unit_id"],
                assignment["ward_id"],
                assignment["lga_id"],
                user_id,
            ],
        )


@require_GET
@role_required("admin")
def users(request):
    q = (request.GET.get("q") or "").strip()
    sql = """
        select u.id, u.email, u.phone, u.full_name, u.role, u.disabled,
               u.polling_unit_id, u.ward_id, u.lga_id,
               p.pu_code, p.name as pu_name,
               w.name as ward_name,
               l.name as lga_name
        from app_users u
        left join polling_units p on p.id = u.polling_unit_id
        left join wards w on w.id = u.ward_id
        left join lgas l on l.id = u.lga_id
    """
    params = []
    if q:
        sql += " where u.full_name ilike %s or u.email ilike %s or u.phone ilike %s"
        params = [f"%{q}%"] * 3
    sql += " order by coalesce(nullif(u.full_name, ''), u.email, u.phone), u.id"

    found = rows(sql, params)
    page_obj = Paginator(found, PAGE_SIZE).get_page(request.GET.get("page"))
    for row in page_obj.object_list:
        row["role_label"] = ROLE_LABELS.get(row["role"], row["role"] or "No role")
        row["assignment"] = _assignment_text(row)

    return render(
        request,
        "console/users.html",
        {
            "section": "users",
            "title": "Users",
            "subtitle": "Agents, officers and administrators who can sign in.",
            "page_obj": page_obj,
            "total": len(found),
            "q": q,
            "base_query": _query_string(request),
            "roles": User.Role.choices,
        },
    )


@require_http_methods(["GET", "POST"])
@role_required("admin")
def user_new(request):
    role = request.GET.get("role") or User.Role.AGENT
    if role not in User.Role.values:
        role = User.Role.AGENT
    error = None
    form = _blank_user_form()

    if request.method == "POST":
        role = request.POST.get("role") or User.Role.AGENT
        if role not in User.Role.values:
            error = "Choose one of the listed roles."
            role = User.Role.AGENT
        form = _user_form_from_post(request.POST)
        password = request.POST.get("password") or ""
        if error is None:
            error, cleaned = _validate_user(form, role, password)
            if error is None:
                try:
                    with transaction.atomic():
                        _create_user(cleaned, role, password)
                except IntegrityError:
                    error = "Another account already uses that email address or phone number."
                except DatabaseError as exc:
                    error = _database_sentence(
                        exc, "That account could not be created just now. Please try again."
                    )
                else:
                    messages.success(
                        request,
                        f"{cleaned['full_name']} can now sign in with the password you set.",
                    )
                    return redirect("console_users")

    return render(
        request,
        "console/user_form.html",
        {
            "section": "users",
            "title": "Add user",
            "subtitle": "Create a login for an agent, an officer or another administrator.",
            "form": form,
            "error": error,
            "is_new": True,
            "role": role,
            "roles": User.Role.choices,
            "role_links": _role_links(reverse("console_user_new"), role),
            **_user_options(role, form),
        },
        status=400 if error else 200,
    )


@require_http_methods(["GET", "POST"])
@role_required("admin")
def user_edit(request, pk):
    user_row = _user_row(pk)
    if user_row is None:
        raise Http404

    role = request.GET.get("role") or user_row["role"] or User.Role.AGENT
    if role not in User.Role.values:
        role = user_row["role"] or User.Role.AGENT

    save_error = password_error = toggle_error = None
    form = _user_form_from_row(user_row)

    if request.method == "POST":
        action = request.POST.get("action") or "save"

        if action == "password":
            new_password = request.POST.get("new_password") or ""
            if len(new_password) < 8:
                password_error = "Choose a password of at least 8 characters."
            else:
                try:
                    with transaction.atomic():
                        target = User.objects.only("id").get(pk=pk)
                        target.set_password(new_password)
                        target.save(update_fields=["password"])
                except User.DoesNotExist:
                    password_error = "That account no longer exists."
                except DatabaseError as exc:
                    password_error = _database_sentence(
                        exc, "The password could not be changed just now. Please try again."
                    )
                else:
                    messages.success(request, f"Password changed for {user_row['full_name']}.")
                    return redirect("console_user_edit", pk=pk)

        elif action == "toggle":
            disable = request.POST.get("disabled") == "1"
            is_self = str(user_row["id"]) == str(request.user.pk)
            if disable and is_self:
                toggle_error = "You cannot disable your own account."
            elif disable and request.POST.get("confirm") != "yes":
                toggle_error = "Tick the box to confirm you want to disable this account."
            else:
                try:
                    with transaction.atomic():
                        target = User.objects.only("id", "disabled").get(pk=pk)
                        target.disabled = disable
                        target.save(update_fields=["disabled"])
                except User.DoesNotExist:
                    toggle_error = "That account no longer exists."
                except DatabaseError as exc:
                    toggle_error = _database_sentence(
                        exc, "That account could not be changed just now. Please try again."
                    )
                else:
                    messages.success(
                        request,
                        f"{user_row['full_name']} is {'disabled' if disable else 'enabled'}.",
                    )
                    return redirect("console_user_edit", pk=pk)

        else:
            role = request.POST.get("role") or user_row["role"]
            if role not in User.Role.values:
                save_error = "Choose one of the listed roles."
                role = user_row["role"] or User.Role.AGENT
            form = _user_form_from_post(request.POST)
            is_self = str(user_row["id"]) == str(request.user.pk)
            if save_error is None and is_self and role != user_row["role"]:
                save_error = "You cannot change your own role. Ask another administrator."
            if save_error is None:
                save_error, cleaned = _validate_user(
                    form, role, None, existing_id=user_row["id"]
                )
                if save_error is None:
                    try:
                        with transaction.atomic():
                            _update_user(user_row["id"], role, cleaned)
                    except IntegrityError:
                        save_error = (
                            "Another account already uses that email address or phone number."
                        )
                    except DatabaseError as exc:
                        save_error = _database_sentence(
                            exc, "That account could not be saved just now. Please try again."
                        )
                    else:
                        messages.success(request, f"{cleaned['full_name']} updated.")
                        return redirect("console_user_edit", pk=pk)

    # After a password or enable/disable action, the profile form still shows
    # the stored values; a failed save keeps what was typed.
    if request.method != "POST" or (request.POST.get("action") or "save") in (
        "password",
        "toggle",
    ):
        form = _user_form_from_row(user_row)

    return render(
        request,
        "console/user_form.html",
        {
            "section": "users",
            "title": "Edit user",
            "subtitle": f"{user_row['full_name'] or user_row['email'] or user_row['phone']}",
            "form": form,
            "error": save_error,
            "password_error": password_error,
            "toggle_error": toggle_error,
            "is_new": False,
            "user_row": user_row,
            "role": role,
            "roles": User.Role.choices,
            "role_links": _role_links(reverse("console_user_edit", args=[pk]), role),
            "is_self": str(user_row["id"]) == str(request.user.pk),
            "assignment": _assignment_text(user_row),
            **_user_options(role, form),
        },
        status=400 if (save_error or password_error or toggle_error) else 200,
    )


# ---------------------------------------------------------------------------
# Agent import
# ---------------------------------------------------------------------------

AGENT_IMPORT_REQUIRED = ("full_name", "pu_code", "password")
AGENT_IMPORT_OPTIONAL = ("email", "phone")
AGENT_IMPORT_COLUMNS = AGENT_IMPORT_REQUIRED + AGENT_IMPORT_OPTIONAL
# The old web app's rule (apps/web/src/lib/phone.js): after normalisation a
# number is international, starting with + and holding 8 to 15 digits.
AGENT_PHONE = re.compile(r"\+[0-9]{8,15}")


def _clean_agent_record(record):
    """Normalise one uploaded row -> (values, issues), before database checks."""
    values = {
        "line": record.get("_line") or "?",
        "full_name": (record.get("full_name") or "").strip(),
        "pu_code": (record.get("pu_code") or "").strip(),
        "email": (record.get("email") or "").strip().lower(),
        "phone": normalize_phone(record.get("phone") or ""),
        "password": record.get("password") or "",
    }
    issues = []
    if not values["full_name"]:
        issues.append("name is empty")
    if not values["email"] and not values["phone"]:
        issues.append("needs an email or a phone")
    if values["email"]:
        try:
            validate_email(values["email"])
        except ValidationError:
            issues.append("email looks invalid")
    if values["phone"] and not AGENT_PHONE.fullmatch(values["phone"]):
        issues.append("phone looks invalid")
    if not values["pu_code"]:
        issues.append("pu_code is empty")
    if len(values["password"]) < 8:
        issues.append("password under 8 characters")
    return values, issues


def _validate_agent_records(records):
    """Return (ready_rows, problems) for uploaded agent records.

    ``ready_rows`` carry the resolved ``polling_unit_id``. ``problems`` are
    plain sentences with the spreadsheet's own line number. Contact details
    that already belong to an account are reported as problems, so the review
    step skips them instead of hitting the unique constraint at creation time.
    """
    raw_rows = []
    codes = set()
    for record in records.rows:
        values, issues = _clean_agent_record(record)
        raw_rows.append((values, issues))
        if values["pu_code"]:
            codes.add(values["pu_code"])

    known_units = {}
    if codes:
        for row in rows(
            "select id, pu_code, name from polling_units where pu_code = any(%s::text[])",
            [sorted(codes)],
        ):
            known_units[row["pu_code"]] = row

    emails = {values["email"] for values, _ in raw_rows if values["email"]}
    phones = {values["phone"] for values, _ in raw_rows if values["phone"]}
    existing_emails = set()
    existing_phones = set()
    if emails:
        for row in rows(
            "select lower(email) as email from app_users where lower(email) = any(%s::text[])",
            [sorted(emails)],
        ):
            existing_emails.add(row["email"])
    if phones:
        for row in rows(
            "select phone from app_users where phone = any(%s::text[])",
            [sorted(phones)],
        ):
            existing_phones.add(row["phone"])

    ready = []
    problems = []
    seen_contacts = set()
    for values, issues in raw_rows:
        unit = known_units.get(values["pu_code"])
        if values["pu_code"] and unit is None:
            issues.append(f'unknown polling unit "{values["pu_code"]}"')
        for key in (values["email"], values["phone"]):
            if not key:
                continue
            if key in seen_contacts:
                issues.append(f"{key} appears twice in this file")
            seen_contacts.add(key)
        if values["email"] and values["email"] in existing_emails:
            issues.append("an account already uses that email address")
        if values["phone"] and values["phone"] in existing_phones:
            issues.append("an account already uses that phone number")

        if issues:
            label = values["full_name"] or "no name"
            problems.append(f"Line {values['line']} ({label}): " + "; ".join(issues))
        else:
            ready.append(
                {
                    "line": values["line"],
                    "full_name": values["full_name"],
                    "pu_code": values["pu_code"],
                    "polling_unit_id": unit["id"],
                    "pu_name": unit["name"],
                    "email": values["email"] or None,
                    "phone": values["phone"] or None,
                    "password": values["password"],
                }
            )
    return ready, problems


def _create_imported_agents(items):
    """Create the reviewed rows in one transaction; return (created, failures).

    Each row runs in its own savepoint so one refused row (a contact taken in
    the meantime, a polling unit removed since the review) does not undo the
    others and is reported with its line number.
    """
    created = 0
    failures = []
    with transaction.atomic():
        for item in items:
            line = item.get("line") if isinstance(item, dict) else "?"
            name = (item.get("full_name") or "").strip() if isinstance(item, dict) else ""
            label = name or "no name"
            try:
                with transaction.atomic():
                    if not isinstance(item, dict):
                        raise ValueError("row was not understood")
                    full_name = (item.get("full_name") or "").strip()
                    pu_code = (item.get("pu_code") or "").strip()
                    email = (item.get("email") or "").strip().lower()
                    phone = normalize_phone(item.get("phone") or "")
                    password = item.get("password") or ""
                    if not full_name:
                        raise ValueError("name is empty")
                    if not email and not phone:
                        raise ValueError("needs an email or a phone")
                    if email:
                        try:
                            validate_email(email)
                        except ValidationError:
                            raise ValueError("email looks invalid")
                    if phone and not AGENT_PHONE.fullmatch(phone):
                        raise ValueError("phone looks invalid")
                    if len(password) < 8:
                        raise ValueError("password under 8 characters")
                    if not pu_code:
                        raise ValueError("pu_code is empty")
                    unit = one("select id from polling_units where pu_code = %s", [pu_code])
                    if unit is None:
                        raise ValueError(f'unknown polling unit "{pu_code}"')
                    if email and one(
                        "select id from app_users where lower(email) = lower(%s)", [email]
                    ):
                        raise ValueError("an account already uses that email address")
                    if phone and one(
                        "select id from app_users where phone = %s", [phone]
                    ):
                        raise ValueError("an account already uses that phone number")
                    cleaned = {
                        "full_name": full_name,
                        "email": email or None,
                        "phone": phone or None,
                        "assignment": {
                            "polling_unit_id": unit["id"],
                            "ward_id": None,
                            "lga_id": None,
                        },
                    }
                    _create_user(cleaned, User.Role.AGENT, password)
            except ValueError as exc:
                failures.append({"line": line, "name": label, "reason": str(exc)})
            except IntegrityError:
                failures.append(
                    {
                        "line": line,
                        "name": label,
                        "reason": (
                            "another account already uses that email address or phone number"
                        ),
                    }
                )
            except DatabaseError as exc:
                failures.append(
                    {
                        "line": line,
                        "name": label,
                        "reason": _database_sentence(
                            exc, "That account could not be created just now. Please try again."
                        ),
                    }
                )
            else:
                created += 1
    return created, failures


@require_http_methods(["GET", "POST"])
@role_required("admin")
def user_import(request):
    error = None
    problems = []
    good_rows = []
    payload_json = ""
    file_name = ""
    result = None

    if request.method == "POST":
        action = (request.POST.get("action") or "").strip()
        if action == "create":
            raw_payload = request.POST.get("payload") or ""
            try:
                items = json.loads(raw_payload)
            except (TypeError, ValueError):
                items = None
            if not isinstance(items, list) or not items:
                error = "The list of rows could not be read. Upload the file again."
            else:
                created, failures = _create_imported_agents(items)
                result = {"created": created, "failures": failures, "total": len(items)}
                if created:
                    messages.success(
                        request,
                        f"{created} agent{'s' if created != 1 else ''} created.",
                    )
        else:
            upload = request.FILES.get("file")
            if upload is None:
                error = "Choose a file to import."
            else:
                file_name = upload.name
                records, error = _records_from_upload(upload, AGENT_IMPORT_REQUIRED)
                if error is None:
                    if not records.rows:
                        error = "The file has no data rows."
                    else:
                        ready, problems = _validate_agent_records(records)
                        if ready:
                            good_rows = [
                                {key: value for key, value in row.items() if key != "password"}
                                for row in ready
                            ]
                            payload = [
                                {
                                    "line": row["line"],
                                    "full_name": row["full_name"],
                                    "pu_code": row["pu_code"],
                                    "email": row["email"],
                                    "phone": row["phone"],
                                    "password": row["password"],
                                }
                                for row in ready
                            ]
                            payload_json = json.dumps(payload, ensure_ascii=False)

    return render(
        request,
        "console/user_import.html",
        {
            "section": "users",
            "title": "Import agents",
            "subtitle": "Create agent logins from a spreadsheet or CSV.",
            "error": error,
            "problems": problems,
            "good_rows": good_rows,
            "payload_json": payload_json,
            "file_name": file_name,
            "result": result,
            "columns": AGENT_IMPORT_COLUMNS,
            "required_columns": AGENT_IMPORT_REQUIRED,
            "optional_columns": AGENT_IMPORT_OPTIONAL,
        },
        status=400 if error else 200,
    )


@require_GET
@role_required("admin")
def user_import_template(request):
    sample = (
        "full_name,pu_code,password,email,phone\r\n"
        "Ada Obi,25-10-01-001,ChangeMe123!,ada@example.com,08012345678\r\n"
    )
    response = HttpResponse(sample, content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = 'attachment; filename="agents_template.csv"'
    return response


# ---------------------------------------------------------------------------
# Audit log
# ---------------------------------------------------------------------------

AUDIT_TABLES = (
    "results",
    "party_votes",
    "result_images",
    "elections",
    "parties",
    "app_users",
    "incidents",
    "incident_images",
)


def _short_value(value):
    if isinstance(value, (dict, list)):
        text = json.dumps(value, ensure_ascii=False)
    else:
        text = str(value)
    return text if len(text) <= 60 else text[:57] + "…"


def _audit_summary(data):
    if not data:
        return "—"
    if isinstance(data, dict):
        parts = [f"{key}: {_short_value(value)}" for key, value in list(data.items())[:4]]
        text = ", ".join(parts)
        if len(data) > 4:
            text += " …"
    else:
        text = _short_value(data)
    return text if len(text) <= 200 else text[:197] + "…"


@require_GET
@role_required("admin")
def audit(request):
    table = (request.GET.get("table") or "").strip()
    actor_text = (request.GET.get("actor") or "").strip()

    conditions = []
    params = []
    if table:
        conditions.append("table_name = %s")
        params.append(table)

    actor_id = None
    actor_not_found = False
    if actor_text:
        if "@" in actor_text:
            found = one(
                "select id from app_users where lower(email) = lower(%s)", [actor_text]
            )
            if found:
                actor_id = found["id"]
            else:
                actor_not_found = True
        else:
            try:
                actor_id = uuid.UUID(actor_text)
            except ValueError:
                actor_not_found = True
        if actor_id is not None:
            conditions.append("actor = %s")
            params.append(actor_id)

    if actor_not_found:
        found = []
    else:
        sql = (
            "select id, actor, action, table_name, record_id, new_data, created_at "
            "from audit_log"
        )
        if conditions:
            sql += " where " + " and ".join(conditions)
        sql += " order by created_at desc, id desc"
        found = rows(sql, params)

    page_obj = Paginator(found, AUDIT_PAGE_SIZE).get_page(request.GET.get("page"))
    actor_ids = {
        row["actor"] for row in page_obj.object_list if row["actor"] is not None
    }
    names = {}
    if actor_ids:
        for row in rows(
            "select id, email, full_name from app_users where id = any(%s)",
            [list(actor_ids)],
        ):
            names[row["id"]] = row["email"] or row["full_name"] or str(row["id"])[:8]

    for row in page_obj.object_list:
        if row["actor"] is None:
            row["actor_label"] = "System"
        else:
            row["actor_label"] = names.get(row["actor"], str(row["actor"])[:8])
        row["summary"] = _audit_summary(row["new_data"])

    return render(
        request,
        "console/audit.html",
        {
            "section": "audit",
            "title": "Audit log",
            "subtitle": "Every recorded change, newest first. This page is read-only.",
            "page_obj": page_obj,
            "table": table,
            "actor": actor_text,
            "tables": AUDIT_TABLES,
            "base_query": _query_string(request),
        },
    )
