"""The polling-unit agent's write paths.

These tests use a real PostgreSQL database: the whole point of the app is that
figures go through ``submit_result`` and that RLS decides who may write. A
mock would test this module's intentions rather than the database's rules.
"""

from __future__ import annotations

import hashlib
import uuid
from io import BytesIO
from types import SimpleNamespace

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import override_settings
from PIL import Image

from apps.accounts.models import User
from apps.elections.models import Election, ElectionArea, Party
from apps.geography.models import LGA, PollingUnit, State, Ward
from apps.incidents.models import Incident
from apps.results.models import Result, ResultImage

pytestmark = [pytest.mark.django_db, pytest.mark.urls("apps.agent.tests.urls")]


def as_owner():
    """Undo the request's ``SET LOCAL ROLE authenticated`` before asserting.

    The RLS middleware changes the role for the request's transaction; in a
    test that same transaction outlives the request, so reads through the ORM
    would otherwise be filtered by the agent's own policy.
    """
    with connection.cursor() as cursor:
        cursor.execute("reset role")


def make_world(*, locked: bool = False):
    suffix = uuid.uuid4().hex[:8]
    state = State.objects.create(name=f"State {suffix}")
    lga = LGA.objects.create(state=state, name=f"LGA {suffix}")
    ward = Ward.objects.create(lga=lga, name=f"Ward {suffix}")
    pu = PollingUnit.objects.create(
        ward=ward, pu_code=f"{suffix[:2].upper()}-01-01-001", name="Test Primary School",
        registered_voters=500,
    )
    election = Election.objects.create(name=f"Election {suffix}", is_locked=locked)
    party_a = Party.objects.create(acronym=f"A{suffix[:3].upper()}", name="Alpha Party")
    party_b = Party.objects.create(acronym=f"B{suffix[:3].upper()}", name="Beta Party")
    agent = User.objects.create_user(
        email=f"agent-{suffix}@example.com",
        role=User.Role.AGENT,
        polling_unit_id=pu.id,
    )
    return SimpleNamespace(
        state=state, lga=lga, ward=ward, pu=pu, election=election,
        party_a=party_a, party_b=party_b, agent=agent, suffix=suffix,
    )


def result_payload(world, *, accredited=100, rejected=30, votes=None):
    votes = votes or {world.party_a.id: 50, world.party_b.id: 30}
    payload = {
        "election_id": str(world.election.id),
        "accredited": str(accredited),
        "rejected": str(rejected),
    }
    for party_id, count in votes.items():
        payload[f"party_{party_id}"] = str(count)
    return payload


def post_json(client, url, data):
    return client.post(url, data, HTTP_X_REQUESTED_WITH="XMLHttpRequest")


def jpeg_bytes(width=2000, height=1000):
    buffer = BytesIO()
    Image.new("RGB", (width, height), (180, 40, 40)).save(buffer, format="JPEG")
    return buffer.getvalue()


# ---------------------------------------------------------------------------
# Results
# ---------------------------------------------------------------------------

def test_agent_can_submit_and_over_voting_is_stored(client):
    world = make_world()
    client.force_login(world.agent)

    # 50 + 30 party votes = 80 valid; 80 + 30 rejected = 110 cast. The unit's
    # 100 accredited voters leave an over-vote of 10. Over-voting must be
    # recorded, not refused. The extra polling_unit_id is ignored: the function
    # resolves the unit from the signed-in agent, so a form cannot name another.
    payload = result_payload(world)
    payload["polling_unit_id"] = "99999"
    response = post_json(client, "/agent/submit/", payload)

    assert response.status_code == 200, response.content
    body = response.json()
    assert body["ok"] is True
    assert body["resultId"]

    as_owner()
    result = Result.objects.get(
        election_id=world.election.id, polling_unit_id=world.pu.id
    )
    assert result.accredited_voters == 100
    assert result.valid_votes == 80
    assert result.rejected_votes == 30
    assert result.total_votes_cast == 110
    assert result.over_voting == 10
    assert result.status == "submitted"
    assert result.submitted_by_id == world.agent.id
    assert result.party_votes.count() == 2


def test_agent_cannot_submit_to_a_locked_election(client):
    world = make_world(locked=True)
    client.force_login(world.agent)

    response = post_json(client, "/agent/submit/", result_payload(world))

    assert response.status_code == 400, response.content
    body = response.json()
    assert body["ok"] is False
    assert body["permanent"] is True
    assert "locked" in body["error"].lower()

    as_owner()
    assert not Result.objects.filter(election_id=world.election.id).exists()


def test_agent_cannot_submit_for_a_unit_the_election_does_not_cover(client):
    world = make_world()

    # A second unit in a different ward, and an election scoped to the first
    # ward. The second agent's submit_result resolves their own unit and finds
    # it outside the election's scope.
    other_ward = Ward.objects.create(lga=world.lga, name=f"Other Ward {world.suffix}")
    other_pu = PollingUnit.objects.create(
        ward=other_ward, pu_code=f"{world.suffix[:2].upper()}-02-01-001",
        name="Other Primary School",
    )
    other_agent = User.objects.create_user(
        email=f"other-{world.suffix}@example.com",
        role=User.Role.AGENT,
        polling_unit_id=other_pu.id,
    )
    ElectionArea.objects.create(
        election=world.election, level=ElectionArea.Level.WARD, area_id=world.ward.id
    )
    client.force_login(other_agent)

    response = post_json(client, "/agent/submit/", result_payload(world))

    assert response.status_code == 400, response.content
    body = response.json()
    assert body["ok"] is False
    assert body["permanent"] is True
    assert "cover" in body["error"].lower()

    as_owner()
    assert not Result.objects.filter(polling_unit_id=other_pu.id).exists()


def test_uploading_a_photo_stores_a_file_and_a_hashed_row(client, tmp_path):
    world = make_world()
    client.force_login(world.agent)

    upload = SimpleUploadedFile("sheet.jpg", jpeg_bytes(), content_type="image/jpeg")
    payload = result_payload(world)
    payload["photos"] = upload

    with override_settings(MEDIA_ROOT=str(tmp_path)):
        response = post_json(client, "/agent/submit/", payload)

    assert response.status_code == 200, response.content
    body = response.json()
    assert body["ok"] is True
    assert body["photosSaved"] == 1
    assert body["photosFailed"] == 0

    as_owner()
    image_row = ResultImage.objects.get(result_id=body["resultId"])
    stored = tmp_path / "result-sheets" / image_row.storage_path
    assert stored.is_file()

    stored_bytes = stored.read_bytes()
    assert hashlib.sha256(stored_bytes).hexdigest() == image_row.sha256
    assert len(image_row.sha256) == 64

    # The phone photo was 2000 px wide; the stored copy is downscaled.
    with Image.open(stored) as stored_image:
        assert max(stored_image.size) <= 1600


def test_a_photo_that_cannot_be_read_does_not_undo_the_figures(client, tmp_path):
    world = make_world()
    client.force_login(world.agent)

    upload = SimpleUploadedFile(
        "not-a-photo.txt", b"this is not an image", content_type="text/plain"
    )
    payload = result_payload(world)
    payload["photos"] = upload

    with override_settings(MEDIA_ROOT=str(tmp_path)):
        response = post_json(client, "/agent/submit/", payload)

    assert response.status_code == 200, response.content
    body = response.json()
    assert body["ok"] is True
    assert body["photosSaved"] == 0
    assert body["photosFailed"] == 1

    as_owner()
    result = Result.objects.get(
        election_id=world.election.id, polling_unit_id=world.pu.id
    )
    assert result.total_votes_cast == 110
    assert result.images.count() == 0


# ---------------------------------------------------------------------------
# Incidents
# ---------------------------------------------------------------------------

def test_incident_with_a_client_ref_is_idempotent(client):
    world = make_world()
    client.force_login(world.agent)
    client_ref = str(uuid.uuid4())

    payload = {
        "election_id": str(world.election.id),
        "client_ref": client_ref,
        "title": "Ballot box snatched at the gate",
        "category": "ballot_snatching",
        "severity": "critical",
        "description": "Two men took the box before counting started.",
    }

    first = post_json(client, "/agent/incident/", payload)
    # A real deployment gets a fresh transaction (and therefore the owner role)
    # for every request. The test's outer transaction keeps the request's
    # SET LOCAL ROLE, so hand the connection back to the owner before the
    # retry; otherwise AuthenticationMiddleware cannot read app_users.
    as_owner()
    second = post_json(client, "/agent/incident/", payload)

    assert first.status_code == 200, first.content
    assert second.status_code == 200, second.content
    assert first.json()["ok"] is True
    assert second.json()["ok"] is True
    assert first.json()["incidentId"] == second.json()["incidentId"]

    as_owner()
    incidents = Incident.objects.filter(client_ref=client_ref)
    assert incidents.count() == 1
    incident = incidents.get()
    assert incident.polling_unit_id == world.pu.id
    assert incident.reported_by_id == world.agent.id
    assert incident.title == "Ballot box snatched at the gate"
    assert incident.category == "ballot_snatching"
    assert incident.severity == "critical"
    assert incident.status == "reported"


def test_incident_is_allowed_while_the_election_is_locked(client):
    world = make_world(locked=True)
    client.force_login(world.agent)

    response = post_json(client, "/agent/incident/", {
        "election_id": str(world.election.id),
        "client_ref": str(uuid.uuid4()),
        "title": "BVAS would not start",
        "category": "bvas_failure",
    })

    assert response.status_code == 200, response.content
    assert response.json()["ok"] is True

    as_owner()
    assert Incident.objects.filter(election_id=world.election.id).count() == 1
