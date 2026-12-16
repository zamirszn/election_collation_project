"""Officer verification: the queue, one polling unit, and the review action.

The rules live in the database, not here. Row visibility is RLS's job (the
``officer read scope`` policy), a review goes through ``review_result``, and
that function refuses a stale ``seen_at``, a locked election, or a missing
reason in a sentence written for a person. This module parses the form, keeps
the officer's scope untouched, and turns a database refusal into a message
instead of a 500.

Officers never get an edit form for the figures. They can change status and the
flag fields, which ``guard_result_write`` pins down, and that is all.
"""

from __future__ import annotations

import logging
import uuid

import psycopg
from django.contrib import messages
from django.db import DatabaseError, connection, transaction
from django.http import Http404
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.http import require_GET, require_POST

from apps.core.db import one, rows
from apps.core.roles import role_required
from apps.incidents.labels import CATEGORY_LABELS, SEVERITY_LABELS, STATUS_LABELS

logger = logging.getLogger(__name__)

OFFICER_ROLES = ("ward_officer", "lga_officer", "admin")
ACTIONS = ("verify", "correction", "flag")

_STATUS_LABELS = {
    "submitted": "Submitted",
    "verified": "Verified",
    "flagged": "Flagged",
}
_FLAG_LABELS = {
    "correction": "Correction requested",
    "issue": "Issue flagged",
}
_SUCCESS_MESSAGES = {
    "verify": "Result verified.",
    "correction": "Correction requested. The agent can resubmit.",
    "flag": "Result flagged.",
}


# ---------------------------------------------------------------------------
# Queries
# ---------------------------------------------------------------------------

# The results table is read directly on purpose: RLS narrows the rows to the
# officer's scope, and `pu_in_election_scope` additionally keeps a result whose
# election does not cover the unit out of the queue. There is no hand-written
# ward/LGA filter that could disagree with pu_in_my_scope().
_QUEUE_SQL = """
select r.id, r.polling_unit_id, r.election_id, r.status, r.flag_type,
       r.updated_at,
       p.pu_code, p.name as pu_name,
       w.name as ward_name, l.name as lga_name, s.name as state_name,
       e.name as election_name, e.is_locked as election_locked
from results r
join polling_units p on p.id = r.polling_unit_id
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
join states s on s.id = l.state_id
join elections e on e.id = r.election_id
where r.status in ('submitted', 'flagged')
  and pu_in_election_scope(p.id, e.id)
order by r.updated_at asc, p.pu_code
"""

_RESULT_SQL = """
select r.id, r.status, r.flag_type, r.flag_reason,
       r.accredited_voters, r.valid_votes, r.rejected_votes, r.total_votes_cast,
       r.over_voting, r.created_at, r.updated_at,
       p.id as polling_unit_id, p.pu_code, p.name as pu_name,
       p.registered_voters,
       w.name as ward_name, l.name as lga_name, s.name as state_name,
       e.id as election_id, e.name as election_name, e.is_locked
from results r
join polling_units p on p.id = r.polling_unit_id
join wards w on w.id = p.ward_id
join lgas l on l.id = w.lga_id
join states s on s.id = l.state_id
join elections e on e.id = r.election_id
where r.polling_unit_id = %s
  and r.election_id = %s
  and pu_in_election_scope(p.id, e.id)
"""

# One row per party, whether or not it has a vote row for this result. The
# party_votes SELECT policy follows the parent result, so the same RLS decision
# that made the result visible makes its votes visible.
_PARTY_SQL = """
select pa.id, pa.acronym, pa.name, pa.color,
       coalesce(pv.votes, 0) as votes
from parties pa
left join party_votes pv
  on pv.party_id = pa.id and pv.result_id = %s
order by pa.acronym
"""

_IMAGE_SQL = """
select id, storage_path, sha256, uploaded_at
from result_images
where result_id = %s
order by uploaded_at, storage_path
"""


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

_SEVERITY_RANK = {"minor": 0, "serious": 1, "critical": 2}
_SEVERITY_BY_RANK = {rank: name for name, rank in _SEVERITY_RANK.items()}


def _queue_context() -> dict:
    queue = rows(_QUEUE_SQL)
    for item in queue:
        item["status_label"] = _STATUS_LABELS.get(item["status"], item["status"].title())

    # A marker on each row so an officer does not have to open every polling
    # unit to find out which ones had an incident reported. RLS narrows these
    # rows to the officer's scope, just like the queue itself. Severity is
    # mapped to a rank in SQL because Postgres cannot order these labels
    # alphabetically into minor < serious < critical.
    incidents = {
        (row["election_id"], row["polling_unit_id"]): row
        for row in rows(
            """
            select election_id, polling_unit_id, count(*) as n,
                   max(case coalesce(severity, 'serious')
                         when 'critical' then 2
                         when 'serious' then 1
                         else 0
                       end) as worst
            from incidents
            group by election_id, polling_unit_id
            """
        )
    }
    for item in queue:
        info = incidents.get((item["election_id"], item["polling_unit_id"]))
        item["incident_count"] = info["n"] if info else 0
        worst = _SEVERITY_BY_RANK.get(info["worst"], "serious") if info else ""
        item["incident_worst"] = worst
        item["incident_worst_label"] = SEVERITY_LABELS.get(worst, "")

    return {
        "queue": queue,
        # The HTMX fragment replaces this line every ten seconds, so it says
        # when the server last answered rather than when the page was opened.
        "refreshed_at": timezone.localtime(),
    }


def _incidents_for(election_id: int, polling_unit_id: int) -> list[dict]:
    """Every incident reported at one polling unit in one election.

    RLS (``officer read scope incidents``) narrows this to the officer's
    scope; there is no hand-written ward/LGA filter that could disagree with
    ``pu_in_my_scope``.
    """
    found = rows(
        """
        select i.id, i.title, i.category, i.severity, i.description,
               i.occurred_at, i.status, i.review_note, i.reviewed_at,
               i.created_at, i.updated_at
        from incidents i
        where i.election_id = %s and i.polling_unit_id = %s
        order by i.created_at desc, i.id desc
        """,
        [election_id, polling_unit_id],
    )
    if not found:
        return []

    images: dict = {}
    for image in rows(
        """
        select incident_id, storage_path
        from incident_images
        where incident_id = any(%s)
        order by uploaded_at, id
        """,
        [[row["id"] for row in found]],
    ):
        images.setdefault(image["incident_id"], []).append(
            reverse("private_media", args=["incident-photos", image["storage_path"]])
        )

    for row in found:
        row["category_label"] = CATEGORY_LABELS.get(
            row["category"], row["title"] or "Incident report"
        )
        row["severity_label"] = SEVERITY_LABELS.get(row["severity"], "")
        row["status_label"] = STATUS_LABELS.get(row["status"], row["status"])
        row["images"] = images.get(row["id"], [])
    return found


def _plain_refusal(exc: Exception) -> str:
    """The sentence the database wrote, or a safe generic one.

    psycopg puts the RAISE sentence in ``diag.message_primary``, but Django
    wraps the driver error, so the cause chain is where it is found. Only the
    application's own error classes are trusted: anything else might carry SQL.
    """
    cause = getattr(exc, "__cause__", None) or exc
    sqlstate = getattr(cause, "sqlstate", None) or getattr(exc, "sqlstate", None)
    diag = getattr(cause, "diag", None)
    message = getattr(diag, "message_primary", None)

    if sqlstate in {"P0001", "42501"} and message:
        return message.strip()

    logger.exception("review_result refused a review with an unexpected error", exc_info=exc)
    return "That review could not be saved just now. Reload the page and try again."


def _safe_next(request, fallback: str) -> str:
    """Only this app's own pages are accepted as a return path."""
    candidate = (request.POST.get("next") or "").strip()
    if candidate.startswith("/officer/") and not candidate.startswith("//"):
        return candidate
    return fallback


def _parse_review_form(request):
    """Return (result_id, action, reason, seen_at) or raise ValueError."""
    result_id = uuid.UUID((request.POST.get("result_id") or "").strip())
    action = (request.POST.get("action") or "").strip()
    if action not in ACTIONS:
        raise ValueError("unknown action")

    seen_at = parse_datetime((request.POST.get("seen_at") or "").strip())
    if seen_at is None or timezone.is_naive(seen_at):
        raise ValueError("bad seen_at")

    # The database enforces the three-character minimum too; trimming here
    # makes a whitespace-only reason the same value a person typed.
    reason = (request.POST.get("reason") or "").strip()
    return result_id, action, reason, seen_at


def _checks(result: dict, parties: list[dict]) -> list[dict]:
    valid = result["valid_votes"] or 0
    rejected = result["rejected_votes"] or 0
    total = result["total_votes_cast"] or 0
    accredited = result["accredited_voters"] or 0
    registered = result["registered_voters"]
    over_voting = result["over_voting"] or 0
    party_sum = sum(party["votes"] or 0 for party in parties)

    checks = [
        {
            "tone": "ok" if party_sum == valid else "bad",
            "text": f"Party votes add up to valid votes ({party_sum} / {valid}).",
        },
        {
            "tone": "ok" if total == valid + rejected else "bad",
            "text": "Valid votes plus rejected votes equal the total votes cast.",
        },
    ]

    if over_voting > 0:
        checks.append(
            {
                "tone": "warn",
                "text": (
                    f"Over-voting: total cast is {over_voting} above accredited "
                    "voters. It is recorded, not blocked."
                ),
            }
        )
    else:
        checks.append(
            {
                "tone": "ok",
                "text": "Total votes cast is within the accredited voters.",
            }
        )

    if registered is None:
        # Never red for an unknown register: the unit has no published figure
        # to compare against, so the answer is "not available", not "over".
        checks.append(
            {
                "tone": "muted",
                "text": (
                    "Over-accreditation cannot be checked: no registered-voter "
                    "figure is published for this polling unit."
                ),
            }
        )
    elif accredited > registered:
        checks.append(
            {
                "tone": "warn",
                "text": (
                    f"Over-accreditation: {accredited - registered} above the "
                    f"register ({registered}). It is recorded, not blocked."
                ),
            }
        )
    else:
        checks.append(
            {
                "tone": "ok",
                "text": f"Accredited voters are within the register ({registered}).",
            }
        )

    return checks


# ---------------------------------------------------------------------------
# Queue
# ---------------------------------------------------------------------------

def _render_queue(request):
    return render(request, "officer/_queue_table.html", _queue_context())


@require_GET
@role_required(*OFFICER_ROLES)
def officer_home(request):
    context = _queue_context()
    return render(request, "officer/queue.html", context)


@require_GET
@role_required(*OFFICER_ROLES)
def officer_queue(request):
    """The polling fragment. Without HTMX this URL is simply never called."""
    return _render_queue(request)


# ---------------------------------------------------------------------------
# One polling unit
# ---------------------------------------------------------------------------

@require_GET
@role_required(*OFFICER_ROLES)
def officer_verify(request, pk: int):
    try:
        election_id = int(request.GET.get("e", ""))
    except (TypeError, ValueError):
        raise Http404("Choose an election for this polling unit.")

    result = one(_RESULT_SQL, [pk, election_id])
    if result is None:
        # Either the unit has no result for this election, or RLS says the
        # signed-in officer may not see it. Both are a 404: the page must not
        # confirm that a row exists outside the caller's scope.
        raise Http404("That result is not available to you.")

    parties = rows(_PARTY_SQL, [result["id"]])
    valid = result["valid_votes"] or 0
    for party in parties:
        party["share"] = (
            f"{party['votes'] * 100 / valid:.1f}" if valid else None
        )

    result["status_label"] = _STATUS_LABELS.get(result["status"], result["status"].title())
    result["flag_label"] = _FLAG_LABELS.get(result["flag_type"], "Flagged")

    return render(
        request,
        "officer/verify.html",
        {
            "result": result,
            "parties": parties,
            "images": rows(_IMAGE_SQL, [result["id"]]),
            "checks": _checks(result, parties),
            "is_locked": bool(result["is_locked"]),
            "incidents": _incidents_for(election_id, pk),
        },
    )


# ---------------------------------------------------------------------------
# Review
# ---------------------------------------------------------------------------

@require_POST
@role_required(*OFFICER_ROLES)
def officer_review(request):
    fallback = reverse("officer_home")
    next_url = _safe_next(request, fallback)

    try:
        result_id, action, reason, seen_at = _parse_review_form(request)
    except (TypeError, ValueError, AttributeError):
        messages.error(request, "That review could not be sent. Reload the page and try again.")
        return redirect(next_url)

    try:
        # A savepoint, not a bare call: if review_result raises, the request's
        # outer transaction (ATOMIC_REQUESTS) stays usable and the redirect can
        # still be answered cleanly.
        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute(
                    "select review_result(%s::uuid, %s, %s, %s::timestamptz)",
                    [str(result_id), action, reason or None, seen_at],
                )
    except (DatabaseError, psycopg.Error) as exc:
        messages.error(request, _plain_refusal(exc))
        return redirect(next_url)

    messages.success(request, _SUCCESS_MESSAGES[action])
    return redirect(next_url)


@require_POST
@role_required(*OFFICER_ROLES)
def officer_incident_review(request):
    """Confirm or dismiss one incident report, through ``review_incident``.

    Same shape as ``officer_review`` for a result: the database enforces the
    stale ``seen_at`` lock, the reason-on-dismiss rule and the scope policy.
    """
    fallback = reverse("officer_home")
    next_url = _safe_next(request, fallback)

    try:
        incident_id = uuid.UUID((request.POST.get("incident_id") or "").strip())
    except (TypeError, ValueError, AttributeError):
        messages.error(request, "That review could not be sent. Reload the page and try again.")
        return redirect(next_url)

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
        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute(
                    "select review_incident(%s::uuid, %s, %s, %s::timestamptz)",
                    [str(incident_id), action, note or None, seen_at],
                )
    except (DatabaseError, psycopg.Error) as exc:
        messages.error(request, _plain_refusal(exc))
        return redirect(next_url)

    messages.success(
        request,
        "Incident confirmed."
        if action == "confirm"
        else "Incident dismissed.",
    )
    return redirect(next_url)
