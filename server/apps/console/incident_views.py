"""The admin console's incident review: list, review (confirm/dismiss), edit.

Incidents are filed by agents (and, in the legacy app, by officers reviewing a
unit). They are never public until an officer or administrator confirms one;
the public page reads ``public_confirmed_incidents``. This module is the only
place in the Django app that calls ``review_incident()`` and reads the
``incidents`` table.

The rules live in the database and are not repeated here:

* RLS narrows what an admin can see (``admin`` sees every incident).
* ``review_incident`` is the state change: it refuses a stale ``seen_at``, a
  missing reason on dismissal, and a caller who is not an officer/admin.
* ``guard_incident_write`` stamps the reviewer when the status changes and
  keeps the review decision intact on a plain factual edit.
* ``audit_incidents`` records every insert and update.

This module parses the form, turns a refusal into one plain sentence, and
sends the person back to the list they came from.
"""

from __future__ import annotations

import logging
import uuid
from urllib.parse import quote

from django.contrib import messages
from django.core.paginator import Paginator
from django.db import DatabaseError, connection, transaction
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from apps.core.db import one, rows
from apps.core.roles import role_required
from apps.incidents.labels import CATEGORY_LABELS, SEVERITY_LABELS, STATUS_LABELS

from .views import _database_sentence, _query_string

logger = logging.getLogger(__name__)

PAGE_SIZE = 20

STATUS_CHOICES = (
    ("", "All incidents"),
    ("reported", STATUS_LABELS["reported"]),
    ("confirmed", STATUS_LABELS["confirmed"]),
    ("dismissed", STATUS_LABELS["dismissed"]),
)

_SUCCESS_MESSAGES = {
    "confirm": "Incident confirmed and published to the public results data.",
    "dismiss": "Incident dismissed.",
}

_INCIDENT_COLUMNS = """
    i.id, i.election_id, i.polling_unit_id, i.title, i.category, i.severity,
    i.description, i.occurred_at, i.status, i.review_note, i.reviewed_by,
    i.reviewed_at, i.created_at, i.updated_at,
    e.name as election_name,
    p.pu_code, p.name as pu_name,
    w.name as ward_name, l.name as lga_name, s.name as state_name,
    coalesce(nullif(ru.full_name, ''), ru.email) as reporter_name,
    coalesce(nullif(u.full_name, ''), u.email) as reviewer_name
"""

_INCIDENT_FROM = """
    from incidents i
    join elections e on e.id = i.election_id
    join polling_units p on p.id = i.polling_unit_id
    join wards w on w.id = p.ward_id
    join lgas l on l.id = w.lga_id
    join states s on s.id = l.state_id
    left join app_users ru on ru.id = i.reported_by
    left join app_users u on u.id = i.reviewed_by
"""


def _decorate(row) -> dict:
    """Add every display string the templates need to one incident row."""
    row["category_label"] = CATEGORY_LABELS.get(
        row["category"], row["title"] or "Incident report"
    )
    row["severity_label"] = SEVERITY_LABELS.get(row["severity"], "")
    row["status_label"] = STATUS_LABELS.get(row["status"], row["status"])
    row["location"] = " · ".join(
        part
        for part in (
            row["pu_name"] or row["pu_code"],
            row["ward_name"],
            row["lga_name"],
            row["state_name"],
        )
        if part
    )
    return row


def _incident(pk):
    row = one(
        f"select {_INCIDENT_COLUMNS} {_INCIDENT_FROM} where i.id = %s",
        [str(pk)],
    )
    if row is not None:
        _decorate(row)
    return row


def _incident_images(ids):
    """{incident_id: [url, ...]} for the evidence photos on this page."""
    if not ids:
        return {}
    found: dict = {}
    for image in rows(
        """
        select incident_id, storage_path
        from incident_images
        where incident_id = any(%s)
        order by uploaded_at, id
        """,
        [list(ids)],
    ):
        found.setdefault(image["incident_id"], []).append(
            reverse("private_media", args=["incident-photos", image["storage_path"]])
        )
    return found


def _elections():
    return rows("select id, name from elections order by election_date desc nulls last, name")


def _filtered(request):
    """The list query shared by the page and the return path after a review."""
    try:
        election_id = int(request.GET.get("election") or 0)
    except (TypeError, ValueError):
        election_id = 0
    if election_id <= 0:
        election_id = None

    status = (request.GET.get("status") or "").strip()
    if status not in STATUS_LABELS:
        status = ""

    q = (request.GET.get("q") or "").strip()

    where = []
    params = []
    if election_id is not None:
        where.append("i.election_id = %s")
        params.append(election_id)
    if status:
        where.append("i.status = %s")
        params.append(status)
    if q:
        like = f"%{q}%"
        where.append(
            "(i.title ilike %s or i.description ilike %s or p.pu_code ilike %s "
            "or p.name ilike %s or w.name ilike %s or l.name ilike %s or s.name ilike %s)"
        )
        params.extend([like] * 7)

    sql = f"select {_INCIDENT_COLUMNS} {_INCIDENT_FROM}"
    if where:
        sql += " where " + " and ".join(where)
    sql += " order by i.created_at desc, i.id desc"
    return rows(sql, params), election_id, status, q


@require_GET
@role_required("admin")
def incidents(request):
    found, election_id, status, q = _filtered(request)

    page_obj = Paginator(found, PAGE_SIZE).get_page(request.GET.get("page"))
    images = _incident_images([row["id"] for row in page_obj.object_list])
    for row in page_obj.object_list:
        _decorate(row)
        row["images"] = images.get(row["id"], [])

    # Status-tab counts respect the election and search filters but not the
    # status filter itself, so each tab shows how many reports it would show.
    count_where = []
    count_params = []
    if election_id is not None:
        count_where.append("i.election_id = %s")
        count_params.append(election_id)
    if q:
        like = f"%{q}%"
        count_where.append(
            "(i.title ilike %s or i.description ilike %s or p.pu_code ilike %s "
            "or p.name ilike %s or w.name ilike %s or l.name ilike %s or s.name ilike %s)"
        )
        count_params.extend([like] * 7)
    count_sql = f"select i.status, count(*) as n {_INCIDENT_FROM}"
    if count_where:
        count_sql += " where " + " and ".join(count_where)
    count_sql += " group by i.status"

    counts = {}
    for row in rows(count_sql, count_params):
        counts[row["status"]] = row["n"]

    base_url = reverse("console_incidents")
    tabs = []
    for value, label in STATUS_CHOICES:
        params = []
        if election_id is not None:
            params.append(f"election={election_id}")
        if value:
            params.append(f"status={value}")
        if q:
            params.append(f"q={quote(q)}")
        tabs.append(
            {
                "value": value,
                "label": label,
                "url": f"{base_url}?{'&'.join(params)}" if params else base_url,
                "active": status == value,
                "count": sum(counts.values()) if not value else counts.get(value, 0),
            }
        )
    total = counts.get(status, 0) if status else sum(counts.values())

    return render(
        request,
        "console/incidents.html",
        {
            "section": "incidents",
            "title": "Incidents",
            "subtitle": (
                "Reports filed at polling units. A report is private until an "
                "officer or administrator confirms it."
            ),
            "page_obj": page_obj,
            "total": total,
            "elections": _elections(),
            "election_id": election_id,
            "status": status,
            "q": q,
            "tabs": tabs,
            "base_query": _query_string(request),
        },
    )


def _safe_next(request, fallback: str) -> str:
    """Only this app's own incident list is accepted as a return path."""
    candidate = (request.POST.get("next") or "").strip()
    if candidate.startswith("/admin/incidents") and not candidate.startswith("//"):
        return candidate
    return fallback


@require_POST
@role_required("admin")
def incident_review(request, pk: uuid.UUID):
    fallback = reverse("console_incidents")
    next_url = _safe_next(request, fallback)

    action = (request.POST.get("action") or "").strip()
    if action not in ("confirm", "dismiss"):
        messages.error(request, "That review could not be sent. Reload the page and try again.")
        return redirect(next_url)

    seen_at = parse_datetime((request.POST.get("seen_at") or "").strip())
    if seen_at is None or timezone.is_naive(seen_at):
        messages.error(request, "That review could not be sent. Reload the page and try again.")
        return redirect(next_url)

    note = (request.POST.get("note") or "").strip()

    try:
        # A savepoint, so a refusal leaves the request's outer transaction
        # usable and the redirect can still be answered cleanly.
        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute(
                    "select review_incident(%s::uuid, %s, %s, %s::timestamptz)",
                    [str(pk), action, note or None, seen_at],
                )
    except DatabaseError as exc:
        messages.error(
            request,
            _database_sentence(
                exc, "That review could not be saved just now. Reload the page and try again."
            ),
        )
        return redirect(next_url)

    messages.success(request, _SUCCESS_MESSAGES[action])
    return redirect(next_url)


def _parse_local_datetime(raw):
    """datetime-local value -> aware datetime, or (None, None) when blank."""
    text = (raw or "").strip()
    if not text:
        return None, None
    value = parse_datetime(text)
    if value is None:
        return None, "That date and time could not be read. Choose it again."
    if timezone.is_naive(value):
        value = timezone.make_aware(value, timezone.get_current_timezone())
    return value, None


def _edit_form(row):
    occurred = row["occurred_at"]
    if occurred is not None:
        occurred = timezone.localtime(occurred).strftime("%Y-%m-%dT%H:%M")
    return {
        "title": row["title"] or "",
        "category": row["category"] or "",
        "severity": row["severity"] or "",
        "description": row["description"] or "",
        "occurred_at": occurred or "",
        "election_id": str(row["election_id"]),
        "pu_code": row["pu_code"] or "",
    }


def _form_from_post(post):
    return {
        "title": (post.get("title") or "").strip(),
        "category": (post.get("category") or "").strip(),
        "severity": (post.get("severity") or "").strip(),
        "description": (post.get("description") or "").strip(),
        "occurred_at": (post.get("occurred_at") or "").strip(),
        "election_id": (post.get("election_id") or "").strip(),
        "pu_code": (post.get("pu_code") or "").strip(),
    }


def _validate_edit(form):
    """Return (error, values) for the admin edit form."""
    title = form["title"]
    if not title:
        return "Give the report a title.", None
    if len(title) > 200:
        return "The title is too long. Use 200 characters or fewer.", None

    category = form["category"] or None
    if category is not None and category not in CATEGORY_LABELS:
        return "Choose one of the listed categories.", None

    severity = form["severity"] or None
    if severity is not None and severity not in SEVERITY_LABELS:
        return "Choose one of the listed severities.", None

    occurred_at, error = _parse_local_datetime(form["occurred_at"])
    if error:
        return error, None

    try:
        election_id = int(form["election_id"] or 0)
    except (TypeError, ValueError):
        election_id = 0
    if election_id <= 0 or one("select id from elections where id = %s", [election_id]) is None:
        return "Choose the election this incident happened in.", None

    code = form["pu_code"]
    if not code:
        return "Give the codes of the polling unit where it happened.", None
    unit = one("select id from polling_units where pu_code = %s", [code])
    if unit is None:
        return f"No polling unit has the code {code}.", None

    return None, {
        "title": title,
        "category": category,
        "severity": severity,
        "description": form["description"] or None,
        "occurred_at": occurred_at,
        "election_id": election_id,
        "polling_unit_id": unit["id"],
    }


@require_http_methods(["GET", "POST"])
@role_required("admin")
def incident_edit(request, pk: uuid.UUID):
    row = _incident(pk)
    if row is None:
        return render(
            request,
            "console/incident_error.html",
            {
                "section": "incidents",
                "title": "Incident not found",
                "message": "That incident could not be found. It may have been removed, or the link is old.",
            },
            status=404,
        )

    error = None
    form = _edit_form(row)

    if request.method == "POST":
        form = _form_from_post(request.POST)
        error, cleaned = _validate_edit(form)
        if error is None:
            try:
                with transaction.atomic():
                    with connection.cursor() as cursor:
                        cursor.execute(
                            """
                            update incidents
                            set title = %s, category = %s, severity = %s,
                                description = %s, occurred_at = %s,
                                election_id = %s, polling_unit_id = %s
                            where id = %s
                            """,
                            [
                                cleaned["title"],
                                cleaned["category"],
                                cleaned["severity"],
                                cleaned["description"],
                                cleaned["occurred_at"],
                                cleaned["election_id"],
                                cleaned["polling_unit_id"],
                                str(pk),
                            ],
                        )
            except DatabaseError as exc:
                error = _database_sentence(
                    exc, "That change could not be saved just now. Please try again."
                )
            else:
                messages.success(request, "Incident details updated.")
                return redirect(reverse("console_incidents"))

    row = _incident(pk) or row
    images = _incident_images([row["id"]]).get(row["id"], [])

    return render(
        request,
        "console/incident_form.html",
        {
            "section": "incidents",
            "title": "Edit incident",
            "subtitle": f"{row['category_label']} · {row['location']}",
            "incident": row,
            "images": images,
            "form": form,
            "error": error,
            "elections": _elections(),
            "categories": list(CATEGORY_LABELS.items()),
            "severities": list(SEVERITY_LABELS.items()),
        },
        status=400 if error else 200,
    )
