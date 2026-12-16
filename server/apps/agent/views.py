"""Polling-unit agent pages: home, result entry, incident reporting.

The figures are written through the database's own ``submit_result`` function,
never with an INSERT on ``results``. That function resolves the polling unit
from the signed-in agent (``my_pu()``), refuses a locked election or an
out-of-scope unit, and upserts on ``(election_id, polling_unit_id)`` so a retry
is safe. This module's job is to parse a form, hand the numbers over, and store
the photos afterwards without ever letting a photo failure undo the figures.

Errors aimed at an agent are always plain sentences. A raw Postgres message is
logged for support and replaced before it reaches the screen.
"""

from __future__ import annotations

import json
import logging
import uuid

from django.db import DatabaseError, connection, transaction
from django.http import JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.http import require_GET, require_POST

from apps.core.db import one, rows, scalar
from apps.core.roles import role_required
from apps.incidents.models import Incident

from .images import PhotoError, prepare_jpeg, storage_path, write_photo

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def _wants_json(request) -> bool:
    """The offline queue always asks for JSON; a plain browser form does not.

    That single distinction is what lets both work: JavaScript gets a machine
    readable answer and can decide whether to retry, while a phone with no
    JavaScript gets an ordinary server-rendered page.
    """
    return (
        request.headers.get("x-requested-with") == "XMLHttpRequest"
        or "application/json" in request.headers.get("accept", "")
    )


def _json_error(message: str, *, permanent: bool, status: int = 400) -> JsonResponse:
    return JsonResponse(
        {"ok": False, "error": message, "permanent": bool(permanent)}, status=status
    )


def _failure(request, message: str, *, permanent: bool, status: int = 400):
    if _wants_json(request):
        return _json_error(message, permanent=permanent, status=status)
    return render(
        request,
        "agent/error.html",
        {
            "title": "Could not save that",
            "message": message,
            "back_url": "/agent/",
            "back_label": "Back to my polling unit",
        },
        status=status,
    )


def _polling_unit(user):
    """The unit this account is assigned to, with the geography around it."""
    pu_id = getattr(user, "polling_unit_id", None)
    if not pu_id:
        return None
    return one(
        """
        select p.id, p.pu_code, p.name, p.registered_voters,
               w.name as ward_name, l.name as lga_name, s.name as state_name
        from polling_units p
        join wards w  on w.id = p.ward_id
        join lgas l   on l.id = w.lga_id
        join states s on s.id = l.state_id
        where p.id = %s
        """,
        [pu_id],
    )


def _parse_int(raw, label: str):
    text = "" if raw is None else str(raw).strip()
    if text == "":
        return None, f"{label} is required."
    try:
        value = int(text)
    except (TypeError, ValueError):
        return None, f"{label} must be a whole number."
    if value < 0:
        return None, f"{label} cannot be negative."
    return value, None


def _parse_party_votes(form, party_ids):
    """One value per party, in acronym order. A blank box means zero.

    The JSON object is keyed by party id as a string because that is the shape
    ``submit_result`` documents: ``{"1": 50, "7": 40}``.
    """
    votes: dict[str, int] = {}
    for party_id in party_ids:
        text = (form.get(f"party_{party_id}") or "").strip()
        if text == "":
            votes[str(party_id)] = 0
            continue
        try:
            value = int(text)
        except (TypeError, ValueError):
            return None, "Every party vote must be a whole number."
        if value < 0:
            return None, "Party votes cannot be negative."
        votes[str(party_id)] = value
    return votes, None


def _looks_like_database_noise(message: str) -> bool:
    lowered = message.lower()
    return any(
        phrase in lowered
        for phrase in (
            "new row violates row-level security",
            "permission denied for",
            "duplicate key value",
            "violates foreign key",
            "null value in column",
            "column \"",
            "relation \"",
            "syntax error",
        )
    )


def _sql_failure(exc: DatabaseError) -> tuple[str, int, bool]:
    """Translate a database refusal into (sentence, status, permanent).

    Only validation and permission failures are permanent: those will fail
    identically on retry, so the queue should stop. A transient database fault
    returns ``permanent=False`` and a 503, which the browser retries.
    """
    cause = getattr(exc, "__cause__", None) or exc
    sqlstate = getattr(cause, "sqlstate", None) or getattr(exc, "sqlstate", None)
    raw = (str(cause) or str(exc) or "").strip()
    lowered = raw.lower()

    if "row-level security" in lowered or "permission denied" in lowered:
        return (
            "This account cannot save that for this polling unit. "
            "Ask your coordinator to check your assignment.",
            403,
            True,
        )

    if sqlstate == "42501":
        # Raised by our own functions ("Only an assigned agent…").
        return raw or "This account is not allowed to do that.", 400, True

    if sqlstate == "P0001" and not _looks_like_database_noise(raw):
        # submit_result speaks in sentences: locked election, out of scope,
        # party votes that do not add up, an unknown party.
        return raw, 400, True

    if sqlstate and str(sqlstate).startswith("22"):
        return "One of the values was not in the form expected. Check the figures and try again.", 400, True

    if sqlstate and str(sqlstate).startswith("23"):
        return (
            "Those figures do not add up, so nothing was saved. "
            "Check them against the sheet and try again.",
            400,
            True,
        )

    logger.exception("database refused an agent submission", exc_info=exc)
    return (
        "Your results could not be saved just now. They are still on this phone; "
        "the app will try again.",
        503,
        False,
    )


def _process_photos(request, bucket: str, pu_code: str, parent_id) -> tuple[list[tuple[str, str]], int]:
    """Normalise and write every uploaded photo.

    Returns the stored ``(relative_path, sha256)`` pairs and how many failed.
    A photo that cannot be read is counted and skipped; it never raises, because
    by this point the figures are already saved.
    """
    stored: list[tuple[str, str]] = []
    failed = 0
    for upload in request.FILES.getlist("photos"):
        try:
            data, sha256 = prepare_jpeg(upload)
            relative_path = storage_path(pu_code, parent_id, sha256)
            write_photo(bucket, relative_path, data)
            stored.append((relative_path, sha256))
        except (PhotoError, OSError, ValueError):
            logger.exception("agent photo could not be stored", extra={"bucket": bucket})
            failed += 1
    return stored, failed


def _record_result_images(result_id, stored) -> tuple[int, int]:
    saved = failed = 0
    for relative_path, sha256 in stored:
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    # Content-addressed: a retried upload is a no-op.
                    cursor.execute(
                        """
                        insert into result_images (result_id, storage_path, sha256)
                        values (%s, %s, %s)
                        on conflict (storage_path) do nothing
                        """,
                        [result_id, relative_path, sha256],
                    )
            saved += 1
        except DatabaseError:
            logger.exception("result image row could not be written")
            failed += 1
    return saved, failed


def _record_incident_images(incident_id, stored) -> tuple[int, int]:
    saved = failed = 0
    for relative_path, sha256 in stored:
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(
                        """
                        insert into incident_images (incident_id, storage_path, sha256)
                        values (%s, %s, %s)
                        on conflict (incident_id, storage_path) do nothing
                        """,
                        [incident_id, relative_path, sha256],
                    )
            saved += 1
        except DatabaseError:
            logger.exception("incident image row could not be written")
            failed += 1
    return saved, failed


def _save_result_photos(request, pu_code, result_id):
    stored, failed = _process_photos(request, "result-sheets", pu_code, result_id)
    saved, insert_failed = _record_result_images(result_id, stored)
    return saved, failed + insert_failed


def _save_incident_photos(request, pu_code, incident_id):
    stored, failed = _process_photos(request, "incident-photos", pu_code, incident_id)
    saved, insert_failed = _record_incident_images(incident_id, stored)
    return saved, failed + insert_failed


def _parse_occurred_at(raw):
    text = (raw or "").strip()
    if not text:
        return None, None
    value = parse_datetime(text)
    if value is None:
        return None, "That date and time could not be read. Pick it again."
    if timezone.is_naive(value):
        value = timezone.make_aware(value, timezone.get_current_timezone())
    return value, None


def _parse_client_ref(raw) -> uuid.UUID:
    """The id the browser minted for this report.

    A browser that has JavaScript always sends one, which is what makes a
    retried report land on the same row. Without JavaScript there is no way to
    mint it client-side, so the server does: the plain form is not retried by
    the queue, and the unique constraint still protects an accidental double
    post.
    """
    text = (raw or "").strip()
    if text:
        try:
            return uuid.UUID(text)
        except (ValueError, AttributeError, TypeError):
            pass
    return uuid.uuid4()


# ---------------------------------------------------------------------------
# Home
# ---------------------------------------------------------------------------

_RESULT_STATES = {
    "submitted": ("Submitted", "Edit results"),
    "verified": ("Verified", "View results"),
    "flagged": ("Correction requested", "Fix results"),
}


@require_GET
@role_required("agent")
def agent_home(request):
    pu = _polling_unit(request.user)
    elections = []
    locked_elections = []

    if pu is not None:
        # Open means not locked *and* covering this unit. The RLS policy on
        # elections already narrows an agent to their scope; the explicit
        # function keeps the page honest if that policy is ever widened.
        elections = rows(
            """
            select e.id, e.name, e.election_type, e.election_date,
                   r.status, r.flag_reason, r.flag_type
            from elections e
            left join results r
              on r.election_id = e.id and r.polling_unit_id = %s
            where not e.is_locked
              and pu_in_election_scope(%s, e.id)
            order by e.election_date desc nulls last, e.name
            """,
            [pu["id"], pu["id"]],
        )
        for election in elections:
            label, action = _RESULT_STATES.get(
                election["status"], ("Not entered", "Enter results")
            )
            election["status_label"] = label
            election["result_action"] = action

        # Locking freezes the figures; it does not close the incident form. The
        # home page still needs a way in for an agent whose election was locked
        # before they reported what happened at the unit.
        locked_elections = rows(
            """
            select e.id, e.name, e.election_type, e.election_date
            from elections e
            where e.is_locked
              and pu_in_election_scope(%s, e.id)
            order by e.election_date desc nulls last, e.name
            """,
            [pu["id"]],
        )

    return render(
        request,
        "agent/agent_home.html",
        {"pu": pu, "elections": elections, "locked_elections": locked_elections},
    )


# ---------------------------------------------------------------------------
# Result entry
# ---------------------------------------------------------------------------

@require_GET
@role_required("agent")
def agent_result_form(request, eid: int):
    pu = _polling_unit(request.user)
    if pu is None:
        return render(
            request,
            "agent/error.html",
            {
                "title": "No polling unit yet",
                "message": (
                    "No polling unit has been assigned to you, so there is no result "
                    "to enter. Contact your coordinator."
                ),
                "back_url": "/agent/",
                "back_label": "Back to my polling unit",
            },
            status=403,
        )

    election = one(
        """
        select id, name, election_type, election_date, is_locked
        from elections
        where id = %s and pu_in_election_scope(%s, id)
        """,
        [eid, pu["id"]],
    )
    if election is None:
        return render(
            request,
            "agent/error.html",
            {
                "title": "Nothing to enter here",
                "message": (
                    "This election does not cover your polling unit, or it no longer "
                    "exists. Go back to your polling unit page."
                ),
                "back_url": "/agent/",
                "back_label": "Back to my polling unit",
            },
            status=404,
        )

    parties = rows(
        "select id, acronym, name, color, logo_url from parties order by acronym"
    )

    existing = one(
        """
        select id, accredited_voters, valid_votes, rejected_votes,
               status, flag_reason, flag_type
        from results
        where election_id = %s and polling_unit_id = %s
        """,
        [eid, pu["id"]],
    )
    party_votes: dict[str, int] = {}
    image_count = 0
    if existing is not None:
        for vote in rows(
            "select party_id, votes from party_votes where result_id = %s",
            [existing["id"]],
        ):
            party_votes[str(vote["party_id"])] = vote["votes"]
        image_count = scalar(
            "select count(*) from result_images where result_id = %s",
            [existing["id"]],
            default=0,
        )
        label, _ = _RESULT_STATES.get(
            existing["status"], (existing["status"].title(), "")
        )
        existing["status_label"] = label
        existing["image_count"] = image_count

    # Every party gets a box; one with no votes is a 0, not a missing row. That
    # is the rule on the paper sheet and the reason `valid` can be derived.
    for party in parties:
        party["votes"] = party_votes.get(str(party["id"]), 0)

    initial_valid = sum(int(party["votes"] or 0) for party in parties)
    initial_rejected = existing["rejected_votes"] if existing else 0

    # A verified result is a statement about figures an officer has read; an
    # agent cannot change it. A locked election is frozen for everyone.
    locked = bool(election["is_locked"] or (existing and existing["status"] == "verified"))

    return render(
        request,
        "agent/result_form.html",
        {
            "pu": pu,
            "election": election,
            "parties": parties,
            "existing": existing,
            "accredited_initial": existing["accredited_voters"] if existing else "",
            "rejected_initial": initial_rejected,
            "initial_valid": initial_valid,
            "initial_total": initial_valid + initial_rejected,
            "locked": locked,
            "locked_reason": (
                "This election is locked, so results can no longer be changed."
                if election["is_locked"]
                else "These results are verified and can no longer be changed."
            )
            if locked
            else "",
        },
    )


@require_POST
@role_required("agent")
def agent_submit(request):
    pu = _polling_unit(request.user)
    if pu is None:
        return _failure(
            request,
            "No polling unit is assigned to you, so there is nowhere to send these "
            "results. Contact your coordinator.",
            permanent=True,
            status=403,
        )

    election_id, error = _parse_int(request.POST.get("election_id"), "Election")
    if error:
        return _failure(request, error, permanent=True)
    accredited, error = _parse_int(request.POST.get("accredited"), "Accredited voters")
    if error:
        return _failure(request, error, permanent=True)
    rejected, error = _parse_int(request.POST.get("rejected"), "Rejected votes")
    if error:
        return _failure(request, error, permanent=True)

    party_ids = [row["id"] for row in rows("select id from parties order by acronym")]
    votes, error = _parse_party_votes(request.POST, party_ids)
    if error:
        return _failure(request, error, permanent=True)

    # valid is the sum of the party boxes; total is valid + rejected. The agent
    # never types either, so they cannot disagree with their own sheet.
    valid = sum(votes.values())

    try:
        # A savepoint: if the function raises, the request's outer transaction
        # (ATOMIC_REQUESTS) stays usable, so the photos can still be attempted
        # and a clean JSON answer can still be returned.
        with transaction.atomic():
            result_id = scalar(
                "select submit_result(%s, %s, %s, %s, %s::jsonb)",
                [election_id, accredited, valid, rejected, json.dumps(votes)],
            )
    except DatabaseError as exc:
        message, status, permanent = _sql_failure(exc)
        return _failure(request, message, permanent=permanent, status=status)

    if not result_id:
        return _failure(
            request,
            "Your results were not saved. They are still on this phone; the app "
            "will try again.",
            permanent=False,
            status=503,
        )

    saved, failed = _save_result_photos(request, pu["pu_code"], result_id)
    payload = {
        "ok": True,
        "resultId": str(result_id),
        "photosSaved": saved,
        "photosFailed": failed,
    }

    if _wants_json(request):
        return JsonResponse(payload)

    return render(
        request,
        "agent/submitted.html",
        {
            "kind": "result",
            "title": "Results received",
            "message": f"Your results for {_election_name(election_id)} were received.",
            "reference": str(result_id)[:8].upper(),
            "photos_saved": saved,
            "photos_failed": failed,
        },
    )


def _election_name(election_id) -> str:
    found = one("select name from elections where id = %s", [election_id])
    return found["name"] if found else "this election"


# ---------------------------------------------------------------------------
# Incident reporting
# ---------------------------------------------------------------------------

@require_GET
@role_required("agent")
def agent_incident_form(request, eid: int):
    pu = _polling_unit(request.user)
    if pu is None:
        return render(
            request,
            "agent/error.html",
            {
                "title": "No polling unit yet",
                "message": (
                    "No polling unit has been assigned to you, so there is nowhere "
                    "to report from. Contact your coordinator."
                ),
                "back_url": "/agent/",
                "back_label": "Back to my polling unit",
            },
            status=403,
        )

    election = one(
        "select id, name, election_type, election_date, is_locked from elections "
        "where id = %s and pu_in_election_scope(%s, id)",
        [eid, pu["id"]],
    )
    if election is None:
        return render(
            request,
            "agent/error.html",
            {
                "title": "Nothing to report here",
                "message": (
                    "This election does not cover your polling unit, or it no longer "
                    "exists. Go back to your polling unit page."
                ),
                "back_url": "/agent/",
                "back_label": "Back to my polling unit",
            },
            status=404,
        )

    category_labels = dict(Incident.Category.choices)
    severity_labels = dict(Incident.Severity.choices)
    status_labels = dict(Incident.Status.choices)
    incidents = rows(
        """
        select i.id, i.title, i.category, i.severity, i.status, i.description,
               i.occurred_at, i.review_note, i.created_at,
               (select count(*) from incident_images ii where ii.incident_id = i.id)
                   as photo_count
        from incidents i
        where i.election_id = %s and i.polling_unit_id = %s
        order by i.created_at desc
        """,
        [eid, pu["id"]],
    )
    for incident in incidents:
        incident["category_label"] = category_labels.get(
            incident["category"], "Incident"
        )
        incident["severity_label"] = severity_labels.get(incident["severity"], "")
        incident["status_label"] = status_labels.get(
            incident["status"], incident["status"]
        )

    return render(
        request,
        "agent/incident_form.html",
        {
            "pu": pu,
            "election": election,
            "categories": Incident.Category.choices,
            "severities": Incident.Severity.choices,
            "incidents": incidents,
        },
    )


@require_POST
@role_required("agent")
def agent_incident_submit(request):
    pu = _polling_unit(request.user)
    if pu is None:
        return _failure(
            request,
            "No polling unit is assigned to you, so there is nowhere to report from. "
            "Contact your coordinator.",
            permanent=True,
            status=403,
        )

    election_id, error = _parse_int(request.POST.get("election_id"), "Election")
    if error:
        return _failure(request, error, permanent=True)

    # A locked election does not close the incident form: locking freezes the
    # figures, not the record of what happened at the unit.
    election = one(
        "select id from elections where id = %s and pu_in_election_scope(%s, id)",
        [election_id, pu["id"]],
    )
    if election is None:
        return _failure(
            request,
            "This election does not cover your polling unit. Go back and choose the "
            "right election.",
            permanent=True,
        )

    title = (request.POST.get("title") or "").strip()
    if not title:
        return _failure(request, "Give the report a title.", permanent=True)

    category = (request.POST.get("category") or "").strip() or None
    if category is not None and category not in Incident.Category.values:
        return _failure(
            request, "Choose one of the listed categories.", permanent=True
        )

    severity = (request.POST.get("severity") or "").strip() or None
    if severity is not None and severity not in Incident.Severity.values:
        return _failure(request, "Choose one of the listed severities.", permanent=True)

    description = (request.POST.get("description") or "").strip() or None

    occurred_at, error = _parse_occurred_at(request.POST.get("occurred_at"))
    if error:
        return _failure(request, error, permanent=True)

    client_ref = _parse_client_ref(request.POST.get("client_ref"))

    try:
        with transaction.atomic():
            with connection.cursor() as cursor:
                # client_ref is unique, so a retried report is the same report.
                # The guard trigger stamps the reporter and the reported status.
                cursor.execute(
                    """
                    insert into incidents (
                        client_ref, election_id, polling_unit_id, reported_by,
                        title, category, severity, description, occurred_at
                    ) values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                    on conflict (client_ref) do nothing
                    """,
                    [
                        str(client_ref),
                        election_id,
                        pu["id"],
                        str(request.user.pk),
                        title,
                        category,
                        severity,
                        description,
                        occurred_at,
                    ],
                )
            incident_id = scalar(
                "select id from incidents where client_ref = %s", [str(client_ref)]
            )
    except DatabaseError as exc:
        message, status, permanent = _sql_failure(exc)
        return _failure(request, message, permanent=permanent, status=status)

    if not incident_id:
        return _failure(
            request,
            "This report could not be filed. Go back and try again.",
            permanent=True,
            status=400,
        )

    saved, failed = _save_incident_photos(request, pu["pu_code"], incident_id)
    payload = {
        "ok": True,
        "incidentId": str(incident_id),
        "photosSaved": saved,
        "photosFailed": failed,
    }

    if _wants_json(request):
        return JsonResponse(payload)

    return render(
        request,
        "agent/submitted.html",
        {
            "kind": "incident",
            "title": "Report received",
            "message": "Your incident report was filed. An officer will see it.",
            "reference": str(incident_id)[:8].upper(),
            "photos_saved": saved,
            "photos_failed": failed,
        },
    )
