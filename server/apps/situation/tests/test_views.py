"""The situation room, against the real views and roll-up functions.

The point of this surface is that it shows what the database says: flagged rows
are present and excluded, over-voting is counted rather than netted, and the one
write path goes through ``admin_submit_result``. Mocks would test the page's
intentions instead of those rules.
"""

from __future__ import annotations

import uuid
from datetime import date

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client
from django.urls import reverse

from apps.accounts.models import User
from apps.elections.models import Election, Party
from apps.geography.models import LGA, PollingUnit, State, Ward
from apps.results.models import PartyVote, Result

PASSWORD = "a-long-enough-password"

pytestmark = [
    # Each request commits, as ATOMIC_REQUESTS does in production, so the RLS
    # middleware's SET LOCAL ROLE does not leak into the next request.
    pytest.mark.django_db(transaction=True),
]


def make_world(*, locked=False):
    suffix = uuid.uuid4().hex[:6]
    state = State.objects.create(name=f"State {suffix}")
    lga = LGA.objects.create(state=state, name=f"LGA {suffix}")
    ward = Ward.objects.create(lga=lga, name=f"Ward {suffix}")
    # A real polling unit code is all digits (25-10-01-001); hex letters from
    # the suffix would fail the importer's code check on roughly half of runs.
    digits = int(suffix, 16)
    unit = PollingUnit.objects.create(
        ward=ward,
        pu_code=f"{digits % 100:02d}-{digits // 100 % 100:02d}-01-001",
        name=f"Primary School {suffix}",
        registered_voters=100,
    )
    election = Election.objects.create(
        name=f"Test Election {suffix}",
        election_type="governorship",
        election_date=date(2027, 2, 6),
        is_locked=locked,
    )
    parties = {
        acronym: Party.objects.create(acronym=acronym, name=f"{acronym} Party")
        for acronym in ("APC", "PDP")
    }
    return state, lga, ward, unit, election, parties


def make_result(election, unit, parties, *, status="submitted", accredited=80):
    valid = 70
    rejected = 5
    result = Result.objects.create(
        election=election,
        polling_unit=unit,
        accredited_voters=accredited,
        valid_votes=valid,
        rejected_votes=rejected,
        total_votes_cast=valid + rejected,
    )
    PartyVote.objects.create(result=result, party=parties["APC"], votes=40)
    PartyVote.objects.create(result=result, party=parties["PDP"], votes=30)
    if status != "submitted":
        Result.objects.filter(pk=result.pk).update(status=status)
    result.refresh_from_db()
    return result


def make_admin():
    suffix = uuid.uuid4().hex[:8]
    return User.objects.create_user(
        email=f"admin-{suffix}@example.com",
        password=PASSWORD,
        full_name="Test Administrator",
        role=User.Role.ADMIN,
    )


def signed_in_admin():
    client = Client()
    client.force_login(make_admin())
    return client


def test_non_admin_is_sent_to_their_own_landing_page():
    _, _, _, _, _, _ = make_world()
    agent = User.objects.create_user(
        email=f"agent-{uuid.uuid4().hex[:8]}@example.com",
        password=PASSWORD,
        role=User.Role.AGENT,
    )
    client = Client()
    client.force_login(agent)

    response = client.get(reverse("situation_elections"))

    assert response.status_code == 302
    assert response["Location"] == "/agent/"


def test_admin_can_descend_from_election_to_polling_unit():
    state, lga, ward, unit, election, parties = make_world()
    make_result(election, unit, parties)
    client = signed_in_admin()

    for url in (
        reverse("situation_elections"),
        reverse("situation_election", args=[election.id]),
        reverse("situation_state", args=[election.id, state.id]),
        reverse("situation_lga", args=[election.id, lga.id]),
        reverse("situation_ward", args=[election.id, ward.id]),
        reverse("situation_pu", args=[election.id, ward.id, unit.id]),
    ):
        response = client.get(url)
        assert response.status_code == 200, (url, response.content[:400])

    body = client.get(reverse("situation_ward", args=[election.id, ward.id])).content.decode()
    assert unit.pu_code in body
    assert unit.name in body
    assert "Submitted" in body
    assert "Check for over-voting" in body


def test_ward_grid_marks_over_voting_and_excludes_a_flagged_result():
    state, lga, ward, unit, election, parties = make_world()
    # Cast (75) exceeds accredited (70): a real over-vote, and it stays in totals.
    make_result(election, unit, parties, accredited=70)

    flagged_unit = PollingUnit.objects.create(
        ward=ward,
        pu_code="00-00-00-002",
        name="Flagged School",
        registered_voters=100,
    )
    make_result(election, flagged_unit, parties, status="flagged")

    client = signed_in_admin()
    body = client.get(reverse("situation_ward", args=[election.id, ward.id])).content.decode()

    assert "1 unit over-voted" in body
    assert "5 excess" in body
    # The flagged row is visible, named as excluded, and its figures are not in
    # the counted total: only the first unit's 75 cast votes are counted.
    assert "Flagged — excluded from totals" in body
    assert "1 of 2 counted" in body


def test_admin_save_goes_through_admin_submit_result():
    state, lga, ward, unit, election, parties = make_world()
    client = signed_in_admin()

    response = client.post(
        reverse("situation_pu_save", args=[election.id, ward.id, unit.id]),
        {
            "accredited": "80",
            "rejected": "5",
            f"party_{parties['APC'].id}": "40",
            f"party_{parties['PDP'].id}": "30",
        },
    )

    assert response.status_code == 200
    assert "Figures saved" in response.content.decode()

    result = Result.objects.get(election=election, polling_unit=unit)
    assert result.accredited_voters == 80
    assert result.valid_votes == 70
    assert result.rejected_votes == 5
    assert result.total_votes_cast == 75
    assert result.status == "submitted"

    votes = {
        vote.party.acronym: vote.votes
        for vote in PartyVote.objects.filter(result=result).select_related("party")
    }
    assert votes == {"APC": 40, "PDP": 30}


def test_a_locked_election_refuses_the_save():
    state, lga, ward, unit, election, parties = make_world(locked=True)
    client = signed_in_admin()

    response = client.post(
        reverse("situation_pu_save", args=[election.id, ward.id, unit.id]),
        {
            "accredited": "80",
            "rejected": "5",
            f"party_{parties['APC'].id}": "40",
            f"party_{parties['PDP'].id}": "30",
        },
    )

    assert response.status_code == 400
    assert "Nothing was saved" in response.content.decode()
    assert not Result.objects.filter(election=election, polling_unit=unit).exists()


def test_import_csv_adds_a_result_and_reports_it():
    state, lga, ward, unit, election, parties = make_world()
    client = signed_in_admin()

    upload = SimpleUploadedFile(
        "ward.csv",
        (
            "pu_code,accredited_voters,rejected_votes,APC,PDP\n"
            f"{unit.pu_code},80,5,40,30\n"
        ).encode("utf-8"),
        content_type="text/csv",
    )

    response = client.post(
        reverse("situation_import"),
        {"election": str(election.id), "workbook": upload},
    )

    assert response.status_code == 200
    body = response.content.decode()
    print(body)
    assert "Import finished: 1 added" in body

    result = Result.objects.get(election=election, polling_unit=unit)
    assert result.accredited_voters == 80
    assert result.valid_votes == 70
    assert result.total_votes_cast == 75


def test_import_refuses_an_unknown_column_before_writing():
    state, lga, ward, unit, election, parties = make_world()
    client = signed_in_admin()

    upload = SimpleUploadedFile(
        "ward.csv",
        (
            "pu_code,accredited_voters,rejected_votes,XYZ\n"
            f"{unit.pu_code},80,5,40\n"
        ).encode("utf-8"),
        content_type="text/csv",
    )

    response = client.post(
        reverse("situation_import"),
        {"election": str(election.id), "workbook": upload},
    )

    assert response.status_code == 200
    body = response.content.decode()
    assert "I do not recognise" in body
    # Headings are normalised to lower case, as in the original importer.
    assert "xyz" in body
    assert not Result.objects.filter(election=election, polling_unit=unit).exists()


def test_export_downloads_xlsx_csv_and_a_blank_template():
    state, lga, ward, unit, election, parties = make_world()
    make_result(election, unit, parties)
    client = signed_in_admin()

    page = client.get(reverse("situation_export"))
    assert page.status_code == 200
    assert "Download .xlsx" in page.content.decode()

    xlsx = client.get(reverse("situation_export_xlsx", args=[election.id]))
    assert xlsx.status_code == 200
    assert xlsx["Content-Type"] == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    assert xlsx.content[:2] == b"PK"

    csv = client.get(reverse("situation_export_csv", args=[election.id]))
    assert csv.status_code == 200
    assert csv["Content-Type"].startswith("text/csv")
    assert unit.pu_code.encode() in csv.content

    template = client.get(reverse("situation_template", args=[election.id]))
    assert template.status_code == 200
    assert template.content[:2] == b"PK"


def test_a_missing_election_is_a_plain_404_page():
    make_world()
    client = signed_in_admin()

    response = client.get(reverse("situation_election", args=[999999]))

    assert response.status_code == 404
    assert "could not be found" in response.content.decode()


def test_situation_pages_render_party_and_child_charts():
    state, lga, ward, unit, election, parties = make_world()
    make_result(election, unit, parties)
    client = signed_in_admin()

    for url in (
        reverse("situation_election", args=[election.id]),
        reverse("situation_state", args=[election.id, state.id]),
        reverse("situation_lga", args=[election.id, lga.id]),
        reverse("situation_ward", args=[election.id, ward.id]),
    ):
        body = client.get(url).content.decode()
        assert "js/chart.umd.min.js" in body, url
        assert "js/charts.js" in body, url
        assert 'data-chart-source="party-chart-data"' in body, url
        assert 'id="party-chart-data"' in body, url
        # APC 40, PDP 30: the party colours come from the parties table.
        assert '"labels": ["APC", "PDP"]' in body, url
        assert '"data": [40, 30]' in body, url
        # The existing tables and bar lists stay in place as the fallback.
        assert "s-party-list" in body, url

    ward_body = client.get(
        reverse("situation_ward", args=[election.id, ward.id])
    ).content.decode()
    assert "Polling unit results in this ward" in ward_body
    assert "data-chart-source" not in ward_body.replace(
        'data-chart-source="party-chart-data"', ""
    )


def test_election_with_no_votes_shows_a_chart_note_not_an_empty_canvas():
    state, lga, ward, unit, election, parties = make_world()
    client = signed_in_admin()

    body = client.get(
        reverse("situation_election", args=[election.id])
    ).content.decode()

    assert "No party votes have been recorded here yet" in body
    assert "No votes have been counted in these states yet" in body
    assert "data-chart-source" not in body
