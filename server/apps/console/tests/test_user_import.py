"""Importing agents from a spreadsheet: upload, review and confirm.

The import is two steps: the uploaded file is validated and shown on a review
page, and only the confirmed rows are created. These tests exercise both steps
against the real database, in the same style as ``test_views.py``.
"""

from __future__ import annotations

import html
import json
import re
import uuid

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.urls import reverse

from apps.accounts.models import User
from apps.geography.models import LGA, PollingUnit, State, Ward
from apps.results.xlsx_io import write_workbook

pytestmark = [
    pytest.mark.django_db(transaction=True),
    pytest.mark.urls("apps.console.tests.urls"),
]


def as_owner():
    """Undo the request's ``SET LOCAL ROLE authenticated`` before asserting."""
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


def upload_csv(client, content):
    upload = SimpleUploadedFile(
        "agents.csv", content.encode("utf-8"), content_type="text/csv"
    )
    return client.post(
        reverse("console_user_import"), {"action": "check", "file": upload}
    )


def extract_payload(response):
    body = response.content.decode()
    match = re.search(r'name="payload"\s+value="([^"]*)"', body)
    assert match, body[:1000]
    return json.loads(html.unescape(match.group(1)))


# ---------------------------------------------------------------------------
# Access and the form
# ---------------------------------------------------------------------------


def test_admin_can_open_the_import_page_and_download_the_template(client):
    client.force_login(make_admin())

    page = client.get(reverse("console_user_import"))
    assert page.status_code == 200
    body = page.content.decode()
    assert "Import agents" in body
    assert "full_name" in body
    assert "pu_code" in body
    assert "password" in body
    assert reverse("console_user_import_template") in body

    template = client.get(reverse("console_user_import_template"))
    assert template.status_code == 200
    assert template["Content-Type"].startswith("text/csv")
    csv_body = template.content.decode()
    assert csv_body.startswith("full_name,pu_code,password,email,phone\r\n")
    assert "Ada Obi" in csv_body


def test_non_admin_is_redirected_away_from_agent_import(client):
    agent = User.objects.create_user(
        email=f"agent-{uuid.uuid4().hex[:8]}@example.com",
        password="a-long-enough-password",
        role=User.Role.AGENT,
    )
    client.force_login(agent)

    page = client.get(reverse("console_user_import"))
    assert page.status_code == 302
    assert page["Location"] == "/agent/"

    template = client.get(reverse("console_user_import_template"))
    assert template.status_code == 302
    assert template["Location"] == "/agent/"

    upload = SimpleUploadedFile(
        "agents.csv",
        b"full_name,pu_code,password\nAda Obi,25-10-01-001,a-long-enough-password\n",
        content_type="text/csv",
    )
    post = client.post(
        reverse("console_user_import"), {"action": "check", "file": upload}
    )
    assert post.status_code == 302
    assert post["Location"] == "/agent/"


def test_upload_without_required_columns_is_refused(client):
    client.force_login(make_admin())
    upload = SimpleUploadedFile(
        "agents.csv",
        b"full_name,pu_code,phone\nAda Obi,25-10-01-001,08012345678\n",
        content_type="text/csv",
    )

    response = client.post(
        reverse("console_user_import"), {"action": "check", "file": upload}
    )

    assert response.status_code == 400
    assert "missing password" in response.content.decode()


# ---------------------------------------------------------------------------
# Upload validation
# ---------------------------------------------------------------------------


def test_csv_upload_validates_rows_and_reports_problems(client):
    _, _, _, pu = make_geography()
    client.force_login(make_admin())
    content = (
        "full_name,pu_code,password,email,phone\n"
        f"Ada Obi,{pu.pu_code},a-long-enough-password,,0801 234 5678\n"
        "Bola Bad,99-99-99-999,a-long-enough-password,bola@example.com,\n"
        f"Chidi Short,{pu.pu_code},short,chidi@example.com,\n"
        f"Ada Again,{pu.pu_code},a-long-enough-password,,08012345678\n"
        f",{pu.pu_code},a-long-enough-password,,12345\n"
        f"No Contact,{pu.pu_code},a-long-enough-password,,\n"
    )

    response = upload_csv(client, content)

    assert response.status_code == 200, response.content
    body = html.unescape(response.content.decode())
    assert "Ada Obi" in body
    assert "Create 1 agent" in body
    assert "Line 3" in body and 'unknown polling unit "99-99-99-999"' in body
    assert "Line 4" in body and "password under 8 characters" in body
    assert "Line 5" in body and "appears twice in this file" in body
    assert "Line 6" in body and "name is empty" in body and "phone looks invalid" in body
    assert "Line 7" in body and "needs an email or a phone" in body

    payload = extract_payload(response)
    assert len(payload) == 1
    assert payload[0]["full_name"] == "Ada Obi"
    assert payload[0]["phone"] == "+2348012345678"
    assert payload[0]["email"] is None
    as_owner()
    assert not User.objects.filter(role=User.Role.AGENT).exists()


def test_xlsx_upload_validates_rows_and_reports_problems(client):
    _, _, _, pu = make_geography()
    client.force_login(make_admin())
    workbook = write_workbook(
        sheet_name="Agents",
        rows=[
            ["full_name", "pu_code", "password", "email", "phone"],
            ["Ada Obi", pu.pu_code, "a-long-enough-password", "ada@example.com", ""],
            ["Bola Bad", "99-99-99-999", "short", "not-an-email", ""],
        ],
    )
    upload = SimpleUploadedFile(
        "agents.xlsx",
        workbook,
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )

    response = client.post(
        reverse("console_user_import"), {"action": "check", "file": upload}
    )

    assert response.status_code == 200, response.content
    body = response.content.decode()
    assert "Ada Obi" in body
    assert "Create 1 agent" in body
    assert "Line 3" in body
    assert "unknown polling unit" in body
    assert "email looks invalid" in body
    assert "password under 8 characters" in body


# ---------------------------------------------------------------------------
# Confirm
# ---------------------------------------------------------------------------


def test_confirm_creates_a_phone_only_agent_with_normalised_phone(client):
    _, _, _, pu = make_geography()
    client.force_login(make_admin())
    content = (
        "full_name,pu_code,password,email,phone\n"
        f"Ada Obi,{pu.pu_code},a-long-enough-password,,0801 234 5678\n"
    )
    review = upload_csv(client, content)
    payload = extract_payload(review)

    response = client.post(
        reverse("console_user_import"),
        {"action": "create", "payload": json.dumps(payload)},
    )

    assert response.status_code == 200, response.content
    body = response.content.decode()
    assert "agent created" in body
    assert "could not be created" not in body

    as_owner()
    user = User.objects.get(phone="+2348012345678")
    assert user.full_name == "Ada Obi"
    assert user.role == User.Role.AGENT
    assert user.polling_unit_id == pu.id
    assert user.email is None
    assert user.check_password("a-long-enough-password")


def test_duplicate_existing_contact_is_refused(client):
    _, _, _, pu = make_geography()
    User.objects.create_user(
        email="ada@example.com",
        password="a-long-enough-password",
        full_name="Ada Existing",
        role=User.Role.AGENT,
        phone="+2348012345678",
    )
    client.force_login(make_admin())
    content = (
        "full_name,pu_code,password,email,phone\n"
        f"New Email,{pu.pu_code},a-long-enough-password,ada@example.com,\n"
        f"New Phone,{pu.pu_code},a-long-enough-password,,08012345678\n"
    )

    response = upload_csv(client, content)

    assert response.status_code == 200, response.content
    body = response.content.decode()
    assert "Line 2" in body and "already uses that email address" in body
    assert "Line 3" in body and "already uses that phone number" in body
    assert 'name="action" value="create"' not in body
    assert "Nothing has been created" in body
    as_owner()
    assert User.objects.filter(role=User.Role.AGENT).count() == 1


def test_confirm_skips_a_contact_that_now_exists_and_reports_it(client):
    _, _, _, pu = make_geography()
    client.force_login(make_admin())
    content = (
        "full_name,pu_code,password,email,phone\n"
        f"Ada Obi,{pu.pu_code},a-long-enough-password,ada@example.com,08012345678\n"
    )
    review = upload_csv(client, content)
    payload = extract_payload(review)

    # The contact is taken between the review and the confirmation.
    as_owner()
    User.objects.create_user(
        email="ada@example.com",
        password="a-long-enough-password",
        full_name="Ada Existing",
        role=User.Role.AGENT,
    )
    response = client.post(
        reverse("console_user_import"),
        {"action": "create", "payload": json.dumps(payload)},
    )

    assert response.status_code == 200, response.content
    body = response.content.decode()
    assert "could not be created" in body
    assert "already uses that email address" in body
    as_owner()
    assert User.objects.filter(role=User.Role.AGENT).count() == 1
