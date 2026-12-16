"""The console's write paths, against a real PostgreSQL database.

These tests deliberately use the database's own roles and policies: the point
of the console is that RLS is the boundary and that scope and imports go
through the SQL functions. Mocks would test this module's intentions rather
than the rules.
"""

from __future__ import annotations

import uuid

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.urls import reverse

from apps.accounts.models import User
from apps.elections.models import Election, ElectionArea
from apps.geography.models import LGA, PollingUnit, State, Ward

pytestmark = [
    # transaction=True so each request really commits, as it does in
    # production. The RLS middleware's SET LOCAL ROLE lasts for the request's
    # transaction; under a test-wide transaction it would leak into the next
    # request and its session lookup would run as ``authenticated``.
    pytest.mark.django_db(transaction=True),
    pytest.mark.urls("apps.console.tests.urls"),
]


def as_owner():
    """Undo the request's ``SET LOCAL ROLE authenticated`` before asserting.

    The RLS middleware changes the role for the request's transaction; in a test
    that transaction outlives the request, so ORM reads would otherwise be
    filtered by the admin's own policy.
    """
    with connection.cursor() as cursor:
        cursor.execute("reset role")


def make_admin():
    suffix = uuid.uuid4().hex[:8]
    return User.objects.create_user(
        email=f"admin-{suffix}@example.com",
        password="a-long-enough-password",
        full_name="Test Administrator",
        role=User.Role.ADMIN,
    )


def make_geography():
    suffix = uuid.uuid4().hex[:6]
    state = State.objects.create(name=f"State {suffix}")
    lga = LGA.objects.create(state=state, name=f"LGA {suffix}")
    ward = Ward.objects.create(lga=lga, name=f"Ward {suffix}")
    pu = PollingUnit.objects.create(
        ward=ward,
        pu_code=f"{suffix[:2].upper()}-01-01-001",
        name=f"Primary School {suffix}",
        registered_voters=500,
    )
    return state, lga, ward, pu


# ---------------------------------------------------------------------------
# Access
# ---------------------------------------------------------------------------


def test_non_admin_is_redirected_away_from_admin(client):
    agent = User.objects.create_user(
        email=f"agent-{uuid.uuid4().hex[:8]}@example.com",
        password="a-long-enough-password",
        role=User.Role.AGENT,
    )
    client.force_login(agent)

    response = client.get(reverse("console_home"))

    assert response.status_code == 302
    assert response["Location"] == "/agent/"


def test_admin_can_open_every_console_section(client):
    client.force_login(make_admin())
    urls = [
        reverse("console_home"),
        reverse("console_elections"),
        reverse("console_election_new"),
        reverse("console_parties"),
        reverse("console_party_new"),
        reverse("console_geography"),
        reverse("console_geography") + "?level=lgas",
        reverse("console_geography") + "?level=wards",
        reverse("console_geography") + "?level=polling_units",
        reverse("console_geography_import"),
        reverse("console_users"),
        reverse("console_user_new"),
        reverse("console_incidents"),
        reverse("console_audit"),
    ]

    for url in urls:
        response = client.get(url)
        assert response.status_code == 200, (url, response.content[:400])


def test_home_shows_the_setup_checklist_in_order(client):
    client.force_login(make_admin())

    body = client.get(reverse("console_home")).content.decode()

    positions = [
        body.index("Import your polling units"),
        body.index("Add the parties"),
        body.index("Create an election"),
        body.index("Add your users"),
    ]
    assert positions == sorted(positions)


# ---------------------------------------------------------------------------
# Geography
# ---------------------------------------------------------------------------


def test_admin_can_add_each_geography_level(client):
    client.force_login(make_admin())
    suffix = uuid.uuid4().hex[:6]

    state_name = f"State {suffix}"
    response = client.post(
        reverse("console_geography"),
        {"action": "add", "level": "states", "name": state_name},
    )
    assert response.status_code == 302, response.content
    as_owner()
    state = State.objects.get(name=state_name)

    lga_name = f"LGA {suffix}"
    response = client.post(
        reverse("console_geography"),
        {"action": "add", "level": "lgas", "state_id": state.id, "name": lga_name},
    )
    assert response.status_code == 302, response.content
    as_owner()
    lga = LGA.objects.get(name=lga_name)
    assert lga.state_id == state.id

    ward_name = f"Ward {suffix}"
    response = client.post(
        reverse("console_geography"),
        {"action": "add", "level": "wards", "lga_id": lga.id, "name": ward_name},
    )
    assert response.status_code == 302, response.content
    as_owner()
    ward = Ward.objects.get(name=ward_name)
    assert ward.lga_id == lga.id

    code = f"{suffix[:2].upper()}-01-01-001"
    response = client.post(
        reverse("console_geography"),
        {
            "action": "add",
            "level": "polling_units",
            "ward_id": ward.id,
            "pu_code": code,
            "name": f"Primary School {suffix}",
            "registered_voters": "1250",
        },
    )
    assert response.status_code == 302, response.content
    as_owner()
    pu = PollingUnit.objects.get(pu_code=code)
    assert pu.ward_id == ward.id
    assert pu.registered_voters == 1250


def test_deleting_a_state_with_an_lga_is_refused(client):
    state = State.objects.create(name=f"State {uuid.uuid4().hex[:6]}")
    LGA.objects.create(state=state, name=f"LGA {uuid.uuid4().hex[:6]}")
    client.force_login(make_admin())

    response = client.post(
        reverse("console_geography_delete", args=["states", state.pk])
    )

    assert response.status_code == 200
    body = response.content.decode()
    assert "still has 1 local government area" in body
    assert "Nothing has been deleted" in body

    as_owner()
    assert State.objects.filter(pk=state.pk).exists()


def test_geography_csv_import_creates_units_and_reports_counts(client):
    client.force_login(make_admin())
    suffix = uuid.uuid4().hex[:6]
    code_one = f"{suffix[:2].upper()}-01-01-001"
    code_two = f"{suffix[:2].upper()}-01-01-002"
    content = (
        "state,lga,ward,pu_code,pu_name,registered_voters\n"
        f"Lagos {suffix},Ikeja {suffix},Ward 01,{code_one},Primary School I,1250\n"
        f"Lagos {suffix},Ikeja {suffix},Ward 01,{code_two},Primary School II,900\n"
    ).encode("utf-8")
    upload = SimpleUploadedFile("register.csv", content, content_type="text/csv")

    response = client.post(reverse("console_geography_import"), {"file": upload})

    assert response.status_code == 200, response.content
    body = response.content.decode()
    assert "2 added" in body
    assert "0 updated" in body

    as_owner()
    assert PollingUnit.objects.filter(pu_code__in=[code_one, code_two]).count() == 2
    assert State.objects.filter(name=f"Lagos {suffix}").exists()
    assert Ward.objects.filter(name="Ward 01", lga__name=f"Ikeja {suffix}").exists()


# ---------------------------------------------------------------------------
# Elections and scope
# ---------------------------------------------------------------------------


def test_creating_an_election_stores_its_scope(client):
    state, _, _, _ = make_geography()
    client.force_login(make_admin())
    name = f"Election {uuid.uuid4().hex[:6]}"

    response = client.post(
        reverse("console_election_new"),
        {
            "name": name,
            "election_type": "governorship",
            "election_date": "2027-03-01",
            "public_pu_detail": "verified",
            "scope_level": "state",
            "area_ids": [str(state.id)],
        },
    )

    assert response.status_code == 302, response.content
    as_owner()
    election = Election.objects.get(name=name)
    area = ElectionArea.objects.get(election=election)
    assert area.level == "state"
    assert area.area_id == state.id


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------


def test_creating_a_phone_only_agent_stores_a_normalised_phone(client):
    _, _, _, pu = make_geography()
    client.force_login(make_admin())

    response = client.post(
        reverse("console_user_new"),
        {
            "action": "save",
            "role": "agent",
            "full_name": "Ada Obi",
            "email": "",
            "phone": "0801 234 5678",
            "pu_code": pu.pu_code,
            "password": "a-long-enough-password",
        },
    )

    assert response.status_code == 302, response.content
    as_owner()
    user = User.objects.get(phone="+2348012345678")
    assert user.full_name == "Ada Obi"
    assert user.role == User.Role.AGENT
    assert user.polling_unit_id == pu.id
    assert user.email is None


# ---------------------------------------------------------------------------
# Incidents
# ---------------------------------------------------------------------------


def make_incident(election, unit, *, status="reported", description="A long enough report of what happened."):
    from apps.incidents.models import Incident

    incident = Incident.objects.create(
        election=election,
        polling_unit=unit,
        title="Ballot box snatched",
        category=Incident.Category.BALLOT_SNATCHING,
        severity=Incident.Severity.CRITICAL,
        description=description,
    )
    if status != "reported":
        with connection.cursor() as cursor:
            cursor.execute(
                "update incidents set status = %s where id = %s", [status, incident.pk]
            )
        incident.refresh_from_db()
    return incident


def test_admin_opens_the_incident_list_and_sees_reported_incidents(client):
    _, _, _, pu = make_geography()
    election = Election.objects.create(name="Incident Election", election_date="2027-02-06")
    incident = make_incident(election, pu)
    client.force_login(make_admin())

    response = client.get(reverse("console_incidents"))

    assert response.status_code == 200
    body = response.content.decode()
    assert "Ballot box snatched" in body
    assert incident.title in body
    assert "Awaiting review" in body
    assert "Confirm this happened" in body


def test_admin_confirms_an_incident_through_review_incident(client):
    from apps.incidents.models import Incident

    _, _, _, pu = make_geography()
    election = Election.objects.create(name="Incident Election", election_date="2027-02-06")
    incident = make_incident(election, pu)
    admin = make_admin()
    client.force_login(admin)

    response = client.post(
        reverse("console_incident_review", args=[incident.pk]),
        {
            "action": "confirm",
            "seen_at": incident.updated_at.isoformat(),
            "note": "",
            "next": reverse("console_incidents"),
        },
        follow=True,
    )

    assert response.status_code == 200
    assert "Incident confirmed" in response.content.decode()
    as_owner()
    incident.refresh_from_db()
    assert incident.status == "confirmed"
    assert incident.reviewed_by_id == admin.id
    assert incident.reviewed_at is not None


def test_dismissing_requires_a_reason_and_stores_it(client):
    from apps.incidents.models import Incident

    _, _, _, pu = make_geography()
    election = Election.objects.create(name="Incident Election", election_date="2027-02-06")
    incident = make_incident(election, pu)
    admin = make_admin()
    client.force_login(admin)

    no_reason = client.post(
        reverse("console_incident_review", args=[incident.pk]),
        {
            "action": "dismiss",
            "seen_at": incident.updated_at.isoformat(),
            "note": "",
            "next": reverse("console_incidents"),
        },
        follow=True,
    )
    assert no_reason.status_code == 200
    assert "Give a reason for dismissing this report" in no_reason.content.decode()
    as_owner()
    incident.refresh_from_db()
    assert incident.status == "reported"

    with_reason = client.post(
        reverse("console_incident_review", args=[incident.pk]),
        {
            "action": "dismiss",
            "seen_at": incident.updated_at.isoformat(),
            "note": "The agent misread the time.",
            "next": reverse("console_incidents"),
        },
        follow=True,
    )
    assert with_reason.status_code == 200
    assert "Incident dismissed." in with_reason.content.decode()
    as_owner()
    incident.refresh_from_db()
    assert incident.status == "dismissed"
    assert incident.review_note == "The agent misread the time."


def test_a_stale_review_is_refused_and_the_row_is_unchanged(client):
    from datetime import timedelta

    _, _, _, pu = make_geography()
    election = Election.objects.create(name="Incident Election", election_date="2027-02-06")
    incident = make_incident(election, pu)
    original_updated_at = incident.updated_at
    client.force_login(make_admin())

    response = client.post(
        reverse("console_incident_review", args=[incident.pk]),
        {
            "action": "confirm",
            "seen_at": (original_updated_at - timedelta(seconds=1)).isoformat(),
            "note": "",
            "next": reverse("console_incidents"),
        },
        follow=True,
    )

    assert response.status_code == 200
    assert "changed after you opened it" in response.content.decode()
    as_owner()
    incident.refresh_from_db()
    assert incident.status == "reported"
    assert incident.updated_at == original_updated_at


def test_non_admin_cannot_review_incidents(client):
    from apps.accounts.models import User

    _, _, _, pu = make_geography()
    election = Election.objects.create(name="Incident Election", election_date="2027-02-06")
    incident = make_incident(election, pu)
    officer = User.objects.create_user(
        email=f"officer-{uuid.uuid4().hex[:8]}@example.com",
        password="a-long-enough-password",
        role=User.Role.WARD_OFFICER,
    )
    client.force_login(officer)

    listing = client.get(reverse("console_incidents"))
    assert listing.status_code == 302

    review = client.post(
        reverse("console_incident_review", args=[incident.pk]),
        {"action": "confirm", "seen_at": incident.updated_at.isoformat()},
    )
    assert review.status_code == 302
    as_owner()
    incident.refresh_from_db()
    assert incident.status == "reported"


def test_admin_edit_keeps_the_review_decision_and_changes_factual_fields(client):
    _, _, _, pu = make_geography()
    election = Election.objects.create(name="Incident Election", election_date="2027-02-06")
    incident = make_incident(election, pu, status="confirmed")
    admin = make_admin()
    with connection.cursor() as cursor:
        cursor.execute(
            "update incidents set reviewed_by = %s, reviewed_at = now() where id = %s",
            [admin.id, incident.pk],
        )
    incident.refresh_from_db()
    reviewed_at = incident.reviewed_at

    client.force_login(admin)
    page = client.get(reverse("console_incident_edit", args=[incident.pk]))
    assert page.status_code == 200
    assert "Report as filed" in page.content.decode()

    response = client.post(
        reverse("console_incident_edit", args=[incident.pk]),
        {
            "title": "Ballot box snatched at the gate",
            "category": "violence",
            "severity": "serious",
            "description": "Corrected wording of the same event.",
            "occurred_at": "2027-02-06T10:30",
            "election_id": str(election.id),
            "pu_code": pu.pu_code,
        },
    )

    assert response.status_code == 302, response.content
    as_owner()
    incident.refresh_from_db()
    assert incident.title == "Ballot box snatched at the gate"
    assert incident.category == "violence"
    assert incident.severity == "serious"
    assert incident.description == "Corrected wording of the same event."
    # A plain factual edit leaves the review decision as it was.
    assert incident.status == "confirmed"
    assert incident.reviewed_by_id == admin.id
    assert incident.reviewed_at == reviewed_at


def test_edit_refuses_an_unknown_polling_unit_code(client):
    _, _, _, pu = make_geography()
    election = Election.objects.create(name="Incident Election", election_date="2027-02-06")
    incident = make_incident(election, pu)
    client.force_login(make_admin())

    response = client.post(
        reverse("console_incident_edit", args=[incident.pk]),
        {
            "title": "Still the title",
            "category": "other",
            "severity": "minor",
            "description": "A description that is long enough.",
            "occurred_at": "",
            "election_id": str(election.id),
            "pu_code": "99-99-99-999",
        },
    )

    assert response.status_code == 400
    assert "No polling unit has the code 99-99-99-999" in response.content.decode()
    as_owner()
    incident.refresh_from_db()
    assert incident.title == "Ballot box snatched"
