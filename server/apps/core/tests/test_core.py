import uuid
from datetime import date
from pathlib import Path

import pytest
from django.db import connection, transaction
from django.test import Client, override_settings
from django.urls import reverse

from apps.accounts.models import User
from apps.core.home_facts import home_facts_context
from apps.elections.models import Election
from apps.geography.models import LGA, PollingUnit, State, Ward
from apps.results.models import Result, ResultImage

PASSWORD = "a-long-enough-password"


def make_world():
    state = State.objects.create(name="TEST STATE")
    lga = LGA.objects.create(state=state, name="TEST LGA")
    ward = Ward.objects.create(lga=lga, name="TEST WARD")
    unit = PollingUnit.objects.create(
        ward=ward, pu_code="00-00-00-001", name="Test Primary School", registered_voters=100
    )
    election = Election.objects.create(name="Test Election", election_date=date(2027, 2, 6))
    return state, lga, ward, unit, election


def make_result(election, unit, status="submitted"):
    result = Result.objects.create(
        election=election,
        polling_unit=unit,
        accredited_voters=80,
        valid_votes=70,
        rejected_votes=5,
        total_votes_cast=75,
    )
    # The insert guard forces 'submitted'; the owner may then set the status.
    Result.objects.filter(pk=result.pk).update(status=status)
    result.refresh_from_db()
    return result


@pytest.mark.django_db(transaction=True)
def test_home_and_health_are_public():
    client = Client()
    assert client.get(reverse("home")).status_code == 200
    assert client.get(reverse("healthz")).status_code == 200


def test_home_facts_calendar_status_and_countdown():
    facts = home_facts_context(today=date(2026, 12, 20))["home_facts"]
    assert facts["last_reviewed"] == "4 October 2026"

    statuses = {item["date"]: item["status"] for item in facts["timeline"]}
    assert statuses["2026-08-19"] == "Done"
    assert statuses["2027-01-16"] == "Next"
    assert statuses["2027-02-06"] == "Upcoming"

    first, second = facts["next_elections"]
    assert first["days"] == 27
    assert first["relative"] == "27 days to go"
    assert second["relative"] == "48 days to go"

    on_polling_day = home_facts_context(today=date(2027, 1, 16))["home_facts"]
    assert on_polling_day["next_elections"][0]["relative"] == "Today"


@pytest.mark.django_db(transaction=True)
def test_homepage_renders_reference_sections_and_facts():
    response = Client().get(reverse("home"))
    assert response.status_code == 200
    html = response.content.decode()

    for text in [
        "Unofficial tool.",
        "The next general election",
        "Saturday 16 January 2027",
        "Saturday 6 February 2027",
        "How elections work in Nigeria",
        "93,469,008",
        "176,846",
        "How the winner is decided",
        "Form EC8A",
        "Form EC8E",
        "Permanent Voter Card (PVC)",
        "Bimodal Voter Accreditation System",
        "INEC Result Viewing portal",
        "The 2027 election calendar",
        "For reference: the 2023 presidential election",
        "Bola Tinubu",
        "36.61%",
        "Last reviewed: 4 October 2026",
        "Audit trail",
        "Does it work with a poor network?",
        "See what has been counted so far.",
        'id="next-election"',
        'id="elections"',
        'id="how-it-works"',
        'id="faq"',
        "track-count/",
        "/static/img/bvas-device.svg",
        "/static/img/ec8a-sheet.svg",
        "/static/img/ballot-box.svg",
    ]:
        assert text in html


def test_homepage_illustrations_are_present_and_are_svg():
    static_dir = Path(__file__).resolve().parents[3] / "static" / "img"
    for name in ("ec8a-sheet.svg", "bvas-device.svg", "ballot-box.svg"):
        path = static_dir / name
        assert path.is_file(), f"missing illustration {name}"
        content = path.read_text(encoding="utf-8")
        assert content.lstrip().startswith("<svg")
        assert "<title" in content


@pytest.mark.django_db(transaction=True)
def test_login_by_email_and_phone():
    user = User.objects.create_user(
        email="agent@test.example", password=PASSWORD, phone="08012345678", role=User.Role.AGENT
    )
    assert user.phone == "+2348012345678"

    client = Client()
    response = client.post(reverse("login"), {"username": "agent@test.example", "password": PASSWORD})
    assert response.status_code == 302

    client = Client()
    response = client.post(reverse("login"), {"username": "0801 234 5678", "password": PASSWORD})
    assert response.status_code == 302


@pytest.mark.django_db(transaction=True)
def test_role_landing_and_refusal():
    agent = User.objects.create_user(email="a@test.example", password=PASSWORD, role=User.Role.AGENT)
    client = Client()
    client.force_login(agent)

    response = client.get("/agent/")
    assert response.status_code == 200

    response = client.get("/admin/")
    assert response.status_code == 302
    assert response["Location"] == "/agent/"


@pytest.mark.django_db(transaction=True)
def test_rls_narrows_results_per_role():
    state, lga, ward, unit, election = make_world()
    other_ward = Ward.objects.create(lga=lga, name="OTHER WARD")
    other_unit = PollingUnit.objects.create(
        ward=other_ward, pu_code="00-00-00-002", name="Other Unit", registered_voters=50
    )
    make_result(election, unit)
    make_result(election, other_unit)

    agent = User.objects.create_user(
        email="agent@test.example", password=PASSWORD, role=User.Role.AGENT, polling_unit_id=unit.id
    )
    officer = User.objects.create_user(
        email="officer@test.example", password=PASSWORD, role=User.Role.WARD_OFFICER, ward_id=ward.id
    )
    disabled = User.objects.create_user(
        email="disabled@test.example", password=PASSWORD, role=User.Role.AGENT, polling_unit_id=unit.id,
        disabled=True,
    )

    def count_as(user):
        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("set local role authenticated")
                cursor.execute("select set_config('app.uid', %s, true)", [str(user.pk)])
                cursor.execute("select count(*) from results")
                total = cursor.fetchone()[0]
                cursor.execute("reset role")
                return total

    assert count_as(agent) == 1
    assert count_as(officer) == 1
    assert count_as(disabled) == 0


@pytest.mark.django_db(transaction=True)
def test_change_password_refuses_an_anonymous_visitor():
    response = Client().get(reverse("change_password"))
    assert response.status_code == 302
    assert response["Location"].startswith("/login/")


@pytest.mark.django_db(transaction=True)
def test_signed_in_user_changes_own_password_and_stays_signed_in():
    user = User.objects.create_user(
        email="agent@test.example", password=PASSWORD, role=User.Role.AGENT
    )
    client = Client()
    client.force_login(user)

    new_password = "a-brand-new-long-password"
    response = client.post(
        reverse("change_password"),
        {
            "old_password": PASSWORD,
            "new_password1": new_password,
            "new_password2": new_password,
        },
    )
    assert response.status_code == 302
    assert response["Location"] == "/agent/"

    user.refresh_from_db()
    assert user.check_password(new_password)
    assert not user.check_password(PASSWORD)

    # The session carries a password hash, so the next request would be signed
    # out if the view had not refreshed it.
    assert client.get("/agent/").status_code == 200


@pytest.mark.django_db(transaction=True)
def test_change_password_refuses_a_wrong_current_password():
    user = User.objects.create_user(
        email="agent@test.example", password=PASSWORD, role=User.Role.AGENT
    )
    client = Client()
    client.force_login(user)

    response = client.post(
        reverse("change_password"),
        {
            "old_password": "not-the-current-password",
            "new_password1": "a-brand-new-long-password",
            "new_password2": "a-brand-new-long-password",
        },
    )
    assert response.status_code == 200

    user.refresh_from_db()
    assert user.check_password(PASSWORD)
    assert not user.check_password("a-brand-new-long-password")


@pytest.mark.django_db(transaction=True)
def test_change_password_refuses_a_disabled_account():
    user = User.objects.create_user(
        email="disabled@test.example",
        password=PASSWORD,
        role=User.Role.AGENT,
        disabled=True,
    )
    client = Client()
    client.force_login(user)

    response = client.post(
        reverse("change_password"),
        {
            "old_password": PASSWORD,
            "new_password1": "a-brand-new-long-password",
            "new_password2": "a-brand-new-long-password",
        },
    )
    assert response.status_code == 200

    user.refresh_from_db()
    assert user.check_password(PASSWORD)


@pytest.mark.django_db(transaction=True)
def test_private_media_follows_the_result_visibility(tmp_path):
    state, lga, ward, unit, election = make_world()
    other_unit = PollingUnit.objects.create(
        ward=ward, pu_code="00-00-00-003", name="Other Unit", registered_voters=60
    )
    verified = make_result(election, unit, status="verified")
    submitted = make_result(election, other_unit, status="submitted")

    def image_for(result, name):
        relative = f"00-00-00-001/{result.id}/{name}.jpg"
        ResultImage.objects.create(result=result, storage_path=relative, sha256=name)
        target = Path(tmp_path) / "result-sheets" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"\xff\xd8\xff\xe0test")
        return relative

    verified_path = image_for(verified, "verified")
    submitted_path = image_for(submitted, "submitted")

    with override_settings(MEDIA_ROOT=tmp_path):
        anonymous = Client()
        assert anonymous.get(f"/files/result-sheets/{verified_path}").status_code == 200
        assert anonymous.get(f"/files/result-sheets/{submitted_path}").status_code == 404

        agent = User.objects.create_user(
            email="agent@test.example", password=PASSWORD, role=User.Role.AGENT,
            polling_unit_id=other_unit.id,
        )
        signed_in = Client()
        signed_in.force_login(agent)
        assert signed_in.get(f"/files/result-sheets/{submitted_path}").status_code == 200

        assert anonymous.get("/files/result-sheets/../../manage.py").status_code == 404
