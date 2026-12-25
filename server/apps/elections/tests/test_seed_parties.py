from io import StringIO

import pytest
from django.core.management import call_command

from apps.elections.management.commands.seed_parties import PARTIES
from apps.elections.models import Party


def run_seed(*args):
    out = StringIO()
    call_command("seed_parties", *args, stdout=out)
    return out.getvalue()


@pytest.mark.django_db
def test_first_run_creates_all_22_parties():
    assert len(PARTIES) == 22

    output = run_seed()

    assert Party.objects.count() == 22
    expected = {acronym: (name, color) for acronym, name, color in PARTIES}
    for party in Party.objects.all():
        assert party.acronym in expected
        assert (party.name, party.color) == expected[party.acronym]
    assert "22 parties (22 added, 0 updated)" in output

    # Spot-check a few entries against db/seed.sql.
    assert Party.objects.get(acronym="APC").name == "All Progressives Congress"
    assert Party.objects.get(acronym="APC").color == "#53A035"
    assert Party.objects.get(acronym="LP").name == "Labour Party"
    assert Party.objects.get(acronym="YP").color == "#546E7A"


@pytest.mark.django_db
def test_second_run_is_idempotent():
    run_seed()
    output = run_seed()

    assert Party.objects.count() == 22
    assert Party.objects.filter(acronym="APC").count() == 1
    assert "22 parties (0 added, 22 updated)" in output


@pytest.mark.django_db
def test_custom_party_is_untouched():
    custom = Party.objects.create(acronym="ZZZ", name="Custom Party", color="#000000")

    run_seed()
    run_seed()

    custom.refresh_from_db()
    assert custom.name == "Custom Party"
    assert custom.color == "#000000"
    assert Party.objects.count() == 23


@pytest.mark.django_db
def test_existing_logo_url_survives_rerun():
    Party.objects.create(
        acronym="APC",
        name="Old Name",
        color="#111111",
        logo_url="https://cdn.example/apc.png",
    )

    run_seed()

    apc = Party.objects.get(acronym="APC")
    assert apc.logo_url == "https://cdn.example/apc.png"
    assert apc.name == "All Progressives Congress"
    assert apc.color == "#53A035"
    assert Party.objects.count() == 22


@pytest.mark.django_db
def test_dry_run_writes_nothing():
    output = run_seed("--dry-run")

    assert Party.objects.count() == 0
    assert "22 parties (22 would be added, 0 would be updated" in output
