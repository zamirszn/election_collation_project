"""The officer verification surface, against the real database rules.

These tests deliberately use the RLS role switch and ``review_result`` rather
than a mocked scope filter. The point of the surface is that row visibility is
the database's answer, and that a review cannot be saved over figures the
officer did not see.
"""

import re
from datetime import date, timedelta

import pytest
from django.test import Client
from django.urls import reverse
from django.utils.dateparse import parse_datetime

from apps.accounts.models import User
from apps.core.db import one
from django.db import connection
from apps.elections.models import Election
from apps.geography.models import LGA, PollingUnit, State, Ward
from apps.results.models import Result, ResultImage

PASSWORD = "a-long-enough-password"

pytestmark = [
    # A real transaction per test: ATOMIC_REQUESTS gives each request its own
    # transaction in production, and the RLS role must be cleared between
    # requests. A normal pytest-django test wraps the whole test in one
    # transaction, which would leave `authenticated` switched on.
    pytest.mark.django_db(transaction=True),
    pytest.mark.urls("apps.officer.tests.urls"),
]


def make_world():
    state = State.objects.create(name="TEST STATE")
    lga = LGA.objects.create(state=state, name="TEST LGA")
    ward = Ward.objects.create(lga=lga, name="TEST WARD")
    unit = PollingUnit.objects.create(
        ward=ward,
        pu_code="00-00-00-001",
        name="Test Primary School",
        registered_voters=100,
    )
    election = Election.objects.create(
        name="Test Election", election_date=date(2027, 2, 6)
    )
    return state, lga, ward, unit, election


def make_result(
    election, unit, *, status="submitted", flag_type=None, flag_reason=None
):
    result = Result.objects.create(
        election=election,
        polling_unit=unit,
        accredited_voters=80,
        valid_votes=70,
        rejected_votes=5,
        total_votes_cast=75,
    )
    # The insert guard forces 'submitted'; as the owner (no RLS identity in the
    # test setup) a later update may set the status the test needs.
    Result.objects.filter(pk=result.pk).update(
        status=status, flag_type=flag_type, flag_reason=flag_reason
    )
    result.refresh_from_db()
    return result


def make_officer(ward):
    return User.objects.create_user(
        email="officer@test.example",
        password=PASSWORD,
        role=User.Role.WARD_OFFICER,
        ward_id=ward.id,
    )


def test_ward_officer_sees_their_ward_only_in_the_queue():
    state, lga, ward, unit, election = make_world()
    other_ward = Ward.objects.create(lga=lga, name="OTHER WARD")
    other_unit = PollingUnit.objects.create(
        ward=other_ward,
        pu_code="00-00-00-002",
        name="Other Primary School",
        registered_voters=50,
    )
    make_result(election, unit)
    make_result(election, other_unit)

    client = Client()
    client.force_login(make_officer(ward))

    response = client.get(reverse("officer_home"))

    assert response.status_code == 200
    body = response.content.decode()
    assert "00-00-00-001" in body
    assert "Test Primary School" in body
    assert "Submitted" in body
    assert "Last updated" in body
    # The other ward's result exists, but RLS keeps it out of this officer's
    # query and therefore out of the page.
    assert "00-00-00-002" not in body
    assert "Other Primary School" not in body

    # The HTMX polling route serves the same rows as a standalone fragment.
    fragment = client.get(reverse("officer_queue"))
    assert fragment.status_code == 200
    assert "00-00-00-001" in fragment.content.decode()
    assert "00-00-00-002" not in fragment.content.decode()


def test_verifying_changes_status_and_removes_the_result_from_the_queue():
    state, lga, ward, unit, election = make_world()
    result = make_result(election, unit)
    ResultImage.objects.create(
        result=result,
        storage_path=f"{unit.pu_code}/{result.id}/sheet.jpg",
        sha256="a" * 64,
    )

    client = Client()
    client.force_login(make_officer(ward))

    page = client.get(f"/officer/pu/{unit.id}/?e={election.id}")
    assert page.status_code == 200
    page_body = page.content.decode()
    # The current row version travels in the form, and the photo is beside the
    # figures with a literal private-media URL.
    seen_field = re.search(r'name="seen_at" value="([^"]+)"', page_body)
    assert seen_field is not None
    # The template renders in the project timezone, so the offset need not be
    # the UTC one; the instant it names is the row's updated_at.
    assert parse_datetime(seen_field.group(1)) == result.updated_at
    assert "/files/result-sheets/" in page_body
    assert "No photo of the result sheet" not in page_body

    response = client.post(
        reverse("officer_review"),
        {
            "result_id": str(result.id),
            "action": "verify",
            "reason": "",
            "seen_at": seen_field.group(1),
            "next": reverse("officer_home"),
        },
        follow=True,
    )

    assert response.status_code == 200
    body = response.content.decode()
    assert "Result verified." in body
    assert "Nothing is waiting for you." in body

    result.refresh_from_db()
    assert result.status == "verified"


def test_a_stale_seen_at_is_refused_and_the_row_is_unchanged():
    state, lga, ward, unit, election = make_world()
    result = make_result(election, unit)
    original_updated_at = result.updated_at

    client = Client()
    client.force_login(make_officer(ward))

    response = client.post(
        reverse("officer_review"),
        {
            "result_id": str(result.id),
            "action": "verify",
            "reason": "",
            # One second before the version the officer is looking at.
            "seen_at": (original_updated_at - timedelta(seconds=1)).isoformat(),
            "next": reverse("officer_home"),
        },
        follow=True,
    )

    assert response.status_code == 200
    body = response.content.decode()
    assert "This result changed after you opened it, or its election is locked." in body

    result.refresh_from_db()
    assert result.status == "submitted"
    assert result.updated_at == original_updated_at


def test_a_flagged_result_is_visible_to_the_officer_but_not_in_public_totals():
    state, lga, ward, unit, election = make_world()
    make_result(
        election,
        unit,
        status="flagged",
        flag_type="issue",
        flag_reason="The photo is unreadable.",
    )

    public = one(
        """
        select total_pus, reported_pus, verified_pus
        from public_election_figures
        where election_id = %s
        """,
        [election.id],
    )
    assert public["total_pus"] == 1
    assert public["reported_pus"] == 0
    assert public["verified_pus"] == 0

    client = Client()
    client.force_login(make_officer(ward))
    response = client.get(reverse("officer_home"))

    assert response.status_code == 200
    body = response.content.decode()
    assert "00-00-00-001" in body
    assert "Flagged" in body


# ---------------------------------------------------------------------------
# Incidents
# ---------------------------------------------------------------------------


def make_incident(election, unit, *, status="reported", severity="serious",
                  description="A long enough report of what happened."):
    from apps.incidents.models import Incident

    incident = Incident.objects.create(
        election=election,
        polling_unit=unit,
        title="Ballot box snatched",
        category=Incident.Category.BALLOT_SNATCHING,
        severity=severity,
        description=description,
    )
    if status != "reported":
        with connection.cursor() as cursor:
            cursor.execute(
                "update incidents set status = %s where id = %s", [status, incident.pk]
            )
        incident.refresh_from_db()
    return incident


def test_officer_verify_page_shows_incidents_for_the_unit():
    state, lga, ward, unit, election = make_world()
    make_result(election, unit)
    incident = make_incident(election, unit, severity="critical")

    client = Client()
    client.force_login(make_officer(ward))

    response = client.get(f"/officer/pu/{unit.id}/?e={election.id}")

    assert response.status_code == 200
    body = response.content.decode()
    assert "Incidents at this polling unit" in body
    assert "Ballot box snatched" in body
    assert "Confirm this happened" in body
    assert "Awaiting review" in body


def test_officer_confirms_an_incident_through_review_incident():
    state, lga, ward, unit, election = make_world()
    make_result(election, unit)
    incident = make_incident(election, unit)
    officer = make_officer(ward)

    client = Client()
    client.force_login(officer)

    response = client.post(
        reverse("officer_incident_review"),
        {
            "incident_id": str(incident.pk),
            "action": "confirm",
            "seen_at": incident.updated_at.isoformat(),
            "note": "",
            "next": f"/officer/pu/{unit.id}/?e={election.id}",
        },
        follow=True,
    )

    assert response.status_code == 200
    assert "Incident confirmed." in response.content.decode()
    incident.refresh_from_db()
    assert incident.status == "confirmed"
    assert incident.reviewed_by_id == officer.id
    assert incident.reviewed_at is not None


def test_officer_dismissal_requires_a_reason():
    state, lga, ward, unit, election = make_world()
    make_result(election, unit)
    incident = make_incident(election, unit)

    client = Client()
    client.force_login(make_officer(ward))

    no_reason = client.post(
        reverse("officer_incident_review"),
        {
            "incident_id": str(incident.pk),
            "action": "dismiss",
            "seen_at": incident.updated_at.isoformat(),
            "note": "",
            "next": reverse("officer_home"),
        },
        follow=True,
    )
    assert no_reason.status_code == 200
    assert "Give a reason for dismissing this report" in no_reason.content.decode()
    incident.refresh_from_db()
    assert incident.status == "reported"

    with_reason = client.post(
        reverse("officer_incident_review"),
        {
            "incident_id": str(incident.pk),
            "action": "dismiss",
            "seen_at": incident.updated_at.isoformat(),
            "note": "The agent misread the time.",
            "next": reverse("officer_home"),
        },
        follow=True,
    )
    assert with_reason.status_code == 200
    assert "Incident dismissed." in with_reason.content.decode()
    incident.refresh_from_db()
    assert incident.status == "dismissed"
    assert incident.review_note == "The agent misread the time."


def test_officer_cannot_see_or_review_another_wards_incidents():
    state, lga, ward, unit, election = make_world()
    make_result(election, unit)
    other_ward = Ward.objects.create(lga=lga, name="OTHER WARD")
    other_unit = PollingUnit.objects.create(
        ward=other_ward,
        pu_code="00-00-00-002",
        name="Other Primary School",
        registered_voters=50,
    )
    other_result = make_result(election, other_unit)
    other_incident = make_incident(election, other_unit)

    client = Client()
    client.force_login(make_officer(ward))

    # Their own queue does not mark or expose the other ward's incident.
    queue = client.get(reverse("officer_home")).content.decode()
    assert "Other Primary School" not in queue

    # RLS makes the other ward's result a 404 and leaves its incident alone.
    page = client.get(f"/officer/pu/{other_unit.id}/?e={election.id}")
    assert page.status_code == 404

    response = client.post(
        reverse("officer_incident_review"),
        {
            "incident_id": str(other_incident.pk),
            "action": "confirm",
            "seen_at": other_incident.updated_at.isoformat(),
            "note": "",
            "next": reverse("officer_home"),
        },
        follow=True,
    )
    assert response.status_code == 200
    other_incident.refresh_from_db()
    assert other_incident.status == "reported"


def test_the_queue_marks_polling_units_with_incident_reports():
    state, lga, ward, unit, election = make_world()
    make_result(election, unit)
    make_incident(election, unit, severity="critical")
    make_incident(election, unit, severity="minor")

    client = Client()
    client.force_login(make_officer(ward))
    response = client.get(reverse("officer_home"))

    assert response.status_code == 200
    body = response.content.decode()
    assert "incident-marker--critical" in body
    assert "Critical incident reported:" in body
    # Two reports on the same unit: the marker carries the count.
    marker = re.search(r'incident-marker--critical[\s\S]*?</span>\s*(\d+)', body)
    assert marker is not None and marker.group(1) == "2"
