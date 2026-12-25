import datetime as dt

import pytest
from django.db import connection
from django.urls import reverse

from apps.elections.models import Election, ElectionArea, Party
from apps.geography.models import LGA, PollingUnit, State, Ward
from apps.incidents.models import Incident
from apps.results.models import PartyVote, Result

pytestmark = pytest.mark.urls("apps.public.tests.urls")


def _set_result_status(result, status, flag_type=None, flag_reason=None):
    """The insert guard always stores a fresh result as ``submitted``; promote
    it here the way an officer's review would. Outside a request there is no
    role, so the update guard leaves the status we set alone."""
    with connection.cursor() as cursor:
        cursor.execute(
            "update results set status = %s, flag_type = %s, flag_reason = %s "
            "where id = %s",
            [status, flag_type, flag_reason, result.pk],
        )


def _confirm(incident):
    with connection.cursor() as cursor:
        cursor.execute(
            "update incidents set status = 'confirmed' where id = %s",
            [incident.pk],
        )


@pytest.fixture
def seeded(db):
    state = State.objects.create(name="Nasarawa")
    other_state = State.objects.create(name="Plateau")

    lga = LGA.objects.create(state=state, name="Keffi")
    other_lga = LGA.objects.create(state=other_state, name="Jos North")

    ward = Ward.objects.create(lga=lga, name="Keffi Central")
    other_ward = Ward.objects.create(lga=other_lga, name="Jos Central")

    pu = PollingUnit.objects.create(
        ward=ward,
        pu_code="NS/KE/001",
        name="Central Primary School",
        registered_voters=1000,
    )
    pu_null = PollingUnit.objects.create(
        ward=ward,
        pu_code="NS/KE/002",
        name="Town Hall",
        registered_voters=None,
    )
    pu_flagged = PollingUnit.objects.create(
        ward=ward,
        pu_code="NS/KE/003",
        name="Market Square",
        registered_voters=800,
    )
    pu_submitted = PollingUnit.objects.create(
        ward=ward,
        pu_code="NS/KE/004",
        name="Grammar School",
        registered_voters=1200,
    )
    out_of_scope_pu = PollingUnit.objects.create(
        ward=other_ward,
        pu_code="PL/JN/001",
        name="Out of Scope School",
        registered_voters=500,
    )

    election = Election.objects.create(
        name="2027 Presidential",
        election_type="presidential",
        election_date=dt.date(2027, 2, 6),
        public_pu_detail=Election.PublicUnitDetail.ALL,
    )
    # A by-election covering Nasarawa only; Plateau is deliberately outside it.
    ElectionArea.objects.create(
        election=election,
        level=ElectionArea.Level.STATE,
        area_id=state.id,
    )

    party_a = Party.objects.create(acronym="AAA", name="Alpha Party", color="#123456")
    party_b = Party.objects.create(acronym="BBB", name="Beta Party", color="#654321")

    verified = Result.objects.create(
        election=election,
        polling_unit=pu,
        accredited_voters=600,
        valid_votes=500,
        rejected_votes=20,
        total_votes_cast=520,
    )
    _set_result_status(verified, "verified")
    PartyVote.objects.create(result=verified, party=party_a, votes=300)
    PartyVote.objects.create(result=verified, party=party_b, votes=200)

    verified_null_register = Result.objects.create(
        election=election,
        polling_unit=pu_null,
        accredited_voters=100,
        valid_votes=90,
        rejected_votes=10,
        total_votes_cast=100,
    )
    _set_result_status(verified_null_register, "verified")
    PartyVote.objects.create(result=verified_null_register, party=party_a, votes=90)

    submitted = Result.objects.create(
        election=election,
        polling_unit=pu_submitted,
        accredited_voters=300,
        valid_votes=250,
        rejected_votes=50,
        total_votes_cast=300,
    )
    PartyVote.objects.create(result=submitted, party=party_a, votes=250)

    flagged = Result.objects.create(
        election=election,
        polling_unit=pu_flagged,
        accredited_voters=500,
        valid_votes=9999,
        rejected_votes=1,
        total_votes_cast=10000,
    )
    _set_result_status(flagged, "flagged", "issue", "Figures under review")
    PartyVote.objects.create(result=flagged, party=party_a, votes=9999)

    confirmed = Incident.objects.create(
        election=election,
        polling_unit=pu,
        category=Incident.Category.LATE_MATERIALS,
        severity=Incident.Severity.SERIOUS,
        description="Ballot boxes arrived after noon.",
        occurred_at=dt.datetime(2027, 2, 6, 12, 30, tzinfo=dt.timezone.utc),
    )
    _confirm(confirmed)
    Incident.objects.create(
        election=election,
        polling_unit=pu,
        category=Incident.Category.VOTE_BUYING,
        severity=Incident.Severity.MINOR,
        description="Unconfirmed rumour that should stay private.",
    )

    return {
        "state": state,
        "other_state": other_state,
        "lga": lga,
        "other_lga": other_lga,
        "ward": ward,
        "other_ward": other_ward,
        "pu": pu,
        "pu_null": pu_null,
        "pu_flagged": pu_flagged,
        "pu_submitted": pu_submitted,
        "out_of_scope_pu": out_of_scope_pu,
        "election": election,
        "party_a": party_a,
        "party_b": party_b,
    }


def _content(response):
    return response.content.decode()


def test_every_public_route_returns_200_for_a_logged_out_reader(client, seeded):
    eid = seeded["election"].id
    urls = [
        reverse("public_results"),
        reverse("public_election", args=[eid]),
        reverse("public_election", args=[eid]) + "?m=reported",
        reverse("public_election_figures_block", args=[eid]),
        reverse("public_election_figures_block", args=[eid]) + "?m=reported",
        reverse("public_state", args=[seeded["state"].id]) + f"?e={eid}",
        reverse("public_state_figures_block", args=[seeded["state"].id]) + f"?e={eid}",
        reverse("public_lga", args=[seeded["lga"].id]) + f"?e={eid}",
        reverse("public_lga_figures_block", args=[seeded["lga"].id]) + f"?e={eid}&m=reported",
        reverse("public_ward", args=[seeded["ward"].id]) + f"?e={eid}",
        reverse("public_ward_figures_block", args=[seeded["ward"].id]) + f"?e={eid}",
        reverse("public_pu", args=[seeded["pu"].id]) + f"?e={eid}",
        reverse("public_pu", args=[seeded["pu_null"].id]) + f"?e={eid}",
        reverse("public_incidents") + f"?e={eid}",
    ]
    for url in urls:
        response = client.get(url)
        assert response.status_code == 200, url


@pytest.mark.django_db
def test_live_aliases_redirect_to_the_public_pages_and_keep_the_query(client):
    for alias, target, query in (
        ("live_results", "public_results", "?e=7"),
        ("live_incidents", "public_incidents", "?e=7&status=confirmed"),
    ):
        # Both the bare and the trailing-slash form are documented, so both
        # must land on the canonical page with the query intact.
        for suffix in ("", "/"):
            response = client.get(reverse(alias) + suffix + query)
            assert response.status_code == 302
            assert response["Location"] == reverse(target) + query


def test_election_defaults_to_verified_and_m_reported_includes_submitted(client, seeded):
    eid = seeded["election"].id
    url = reverse("public_election", args=[eid])

    verified = _content(client.get(url))
    assert ">390<" in verified  # AAA: 300 + 90 verified votes
    assert ">640<" not in verified

    reported = _content(client.get(url + "?m=reported"))
    assert ">640<" in reported  # AAA: 390 verified + 250 submitted
    assert ">390<" not in reported


def test_election_with_no_published_rows_says_so(client, seeded):
    empty = Election.objects.create(
        name="2027 Governorship",
        election_type="governorship",
        election_date=dt.date(2027, 3, 6),
    )
    # No scope rows means every polling unit is in scope, so the page has LGA
    # rows but no results for this election. It must say so rather than show a
    # silent table of zeros.
    response = client.get(reverse("public_election", args=[empty.id]))
    content = _content(response)
    assert response.status_code == 200
    assert "No results have been published for this election yet" in content


def test_null_register_is_shown_as_not_available(client, seeded):
    url = reverse("public_pu", args=[seeded["pu_null"].id])
    content = _content(client.get(url + f"?e={seeded['election'].id}"))
    assert "not available" in content
    assert "Turnout" not in content


def test_flagged_result_is_never_shown_on_public_pages(client, seeded):
    eid = seeded["election"].id
    for url in (
        reverse("public_election", args=[eid]) + "?m=reported",
        reverse("public_ward", args=[seeded["ward"].id]) + f"?e={eid}&m=reported",
    ):
        content = _content(client.get(url))
        assert "9,999" not in content, url
        assert "Market Square" not in content, url

    flagged_pu = _content(
        client.get(reverse("public_pu", args=[seeded["pu_flagged"].id]) + f"?e={eid}")
    )
    assert "Awaiting result" in flagged_pu
    assert "9,999" not in flagged_pu


def test_out_of_scope_area_shows_an_empty_state(client, seeded):
    url = reverse("public_state", args=[seeded["other_state"].id])
    response = client.get(url + f"?e={seeded['election'].id}")
    content = _content(response)
    assert response.status_code == 200
    assert "Plateau" in content
    assert "has no polling units in this election" in content


def test_incidents_page_shows_only_confirmed_reports(client, seeded):
    content = _content(
        client.get(reverse("public_incidents") + f"?e={seeded['election'].id}")
    )
    assert "Ballot boxes arrived after noon." in content
    assert "Unconfirmed rumour that should stay private." not in content
    assert "Late arrival of officials or materials" in content


def test_area_pages_show_votes_by_party_for_the_selected_mode(client, seeded):
    eid = seeded["election"].id
    url = reverse("public_ward", args=[seeded["ward"].id]) + f"?e={eid}"

    verified = _content(client.get(url))
    assert "Votes by party" in verified
    # Verified-only: AAA has 300 + 90 in this ward; the submitted 250 is hidden.
    assert ">390<" in verified
    assert ">640<" not in verified

    reported = _content(client.get(url + "&m=reported"))
    assert ">640<" in reported
    assert ">390<" not in reported

    # The fragment served to HTMX carries the same party totals.
    fragment = client.get(
        reverse("public_ward_figures_block", args=[seeded["ward"].id]) + f"?e={eid}"
    )
    assert "Votes by party" in fragment.content.decode()


def test_election_page_renders_party_and_lga_charts(client, seeded):
    eid = seeded["election"].id
    content = _content(client.get(reverse("public_election", args=[eid])))
    assert "js/chart.umd.min.js" in content
    assert "js/charts.js" in content
    assert "css/charts.css" in content
    assert 'data-chart-source="party-chart-data"' in content
    assert 'id="party-chart-data"' in content
    # Seeded verified party votes: AAA 390, BBB 200.
    assert '"labels": ["AAA", "BBB"]' in content
    assert '"data": [390, 200]' in content
    # Only Keffi has votes in this election, so the LGA comparison is a plain
    # note rather than a one-bar chart.
    assert "Only one local government has votes recorded so far" in content
    assert 'data-chart-source="child-chart-data"' not in content


def test_ward_page_renders_a_child_chart_when_two_units_have_votes(client, seeded):
    eid = seeded["election"].id
    content = _content(
        client.get(reverse("public_ward", args=[seeded["ward"].id]) + f"?e={eid}")
    )
    assert 'data-chart-source="party-chart-data"' in content
    assert 'data-chart-source="child-chart-data"' in content
    assert 'id="child-chart-data"' in content
    assert '"Central Primary School"' in content
    assert '"Town Hall"' in content


def test_figures_fragment_carries_chart_for_htmx_swap(client, seeded):
    eid = seeded["election"].id
    for url in (
        reverse("public_election_figures_block", args=[eid]),
        reverse("public_ward_figures_block", args=[seeded["ward"].id]) + f"?e={eid}",
    ):
        body = client.get(url).content.decode()
        assert 'data-chart-source="party-chart-data"' in body, url
        assert 'id="party-chart-data"' in body, url


def test_single_party_place_shows_a_note_instead_of_an_empty_canvas(client, seeded):
    # pu_null has only AAA votes, so a bar chart would have one bar.
    url = reverse("public_pu", args=[seeded["pu_null"].id]) + f"?e={seeded['election'].id}"
    content = _content(client.get(url))
    assert "Only one party has published votes here" in content
    assert "data-chart-source" not in content


def test_election_with_no_published_votes_skips_the_child_chart(client, seeded):
    empty = Election.objects.create(
        name="2027 Governorship",
        election_type="governorship",
        election_date=dt.date(2027, 3, 6),
    )
    content = _content(client.get(reverse("public_election", args=[empty.id])))
    assert "No votes have been cast in these local governments yet" in content
    assert "data-chart-source" not in content
