"""Row level security: the same queries as every role.

These tests are deliberately written against the tables and views, not the
HTTP pages. A view that leaks a row to the wrong role is invisible to a page
test that only checks the happy path, and a policy is only as good as the
query that runs under it. Each role gets the exact visibility the policies
promise: anon sees verified results only, an agent sees their own unit plus
anything public, officers add their scope, admin sees everything, and a
disabled account falls back to anon.

The caller is switched with ``SET LOCAL ROLE`` exactly as the middleware does
in a request, so the test uses the same path the application uses.
"""

import pytest
from django.db import DatabaseError, connection, transaction

from apps.accounts.models import User
from apps.elections.models import Election
from apps.geography.models import LGA, PollingUnit, State, Ward
from apps.incidents.models import Incident
from apps.results.models import Result

PASSWORD = "a-long-enough-password"


def make_world():
    """Two LGAs: the first has two wards (one polling unit each), the second
    one. An agent sits on the first unit, an officer on the first ward and
    another on the first LGA, so every scope rule has a row inside it and one
    outside it."""
    state = State.objects.create(name="RLS STATE")
    lga_one = LGA.objects.create(state=state, name="RLS LGA ONE")
    lga_two = LGA.objects.create(state=state, name="RLS LGA TWO")
    ward_one = Ward.objects.create(lga=lga_one, name="RLS WARD ONE")
    ward_two = Ward.objects.create(lga=lga_one, name="RLS WARD TWO")
    ward_three = Ward.objects.create(lga=lga_two, name="RLS WARD THREE")
    unit_one = PollingUnit.objects.create(
        ward=ward_one, pu_code="00-00-00-101", name="Unit One", registered_voters=100
    )
    unit_two = PollingUnit.objects.create(
        ward=ward_two, pu_code="00-00-00-102", name="Unit Two", registered_voters=100
    )
    unit_three = PollingUnit.objects.create(
        ward=ward_three, pu_code="00-00-00-103", name="Unit Three", registered_voters=100
    )
    election = Election.objects.create(name="RLS Election")
    return {
        "state": state,
        "lga_one": lga_one,
        "lga_two": lga_two,
        "ward_one": ward_one,
        "ward_two": ward_two,
        "ward_three": ward_three,
        "unit_one": unit_one,
        "unit_two": unit_two,
        "unit_three": unit_three,
        "election": election,
    }


def make_result(election, unit, status):
    result = Result.objects.create(
        election=election,
        polling_unit=unit,
        accredited_voters=10,
        valid_votes=8,
        rejected_votes=1,
        total_votes_cast=9,
    )
    # The insert guard stores every new row as `submitted`; the owner may then
    # move it the way a review would, because no role is set outside a request.
    Result.objects.filter(pk=result.pk).update(status=status)
    result.refresh_from_db()
    return result


def make_users(world):
    return {
        "agent": User.objects.create_user(
            email="agent@rls.example",
            password=PASSWORD,
            role=User.Role.AGENT,
            polling_unit_id=world["unit_one"].id,
        ),
        "ward_officer": User.objects.create_user(
            email="ward@rls.example",
            password=PASSWORD,
            role=User.Role.WARD_OFFICER,
            ward_id=world["ward_one"].id,
        ),
        "lga_officer": User.objects.create_user(
            email="lga@rls.example",
            password=PASSWORD,
            role=User.Role.LGA_OFFICER,
            lga_id=world["lga_one"].id,
        ),
        "admin": User.objects.create_user(
            email="admin@rls.example",
            password=PASSWORD,
            role=User.Role.ADMIN,
        ),
        "disabled": User.objects.create_user(
            email="disabled@rls.example",
            password=PASSWORD,
            role=User.Role.AGENT,
            polling_unit_id=world["unit_one"].id,
            disabled=True,
        ),
    }


def query_as(user, sql, params=()):
    """Run one query as ``anon`` or as ``authenticated`` with ``app.uid`` set.

    ``SET LOCAL`` is transaction-scoped, so it cannot leak into the next test
    or the next query when this block exits.
    """
    role = "anon" if user is None else "authenticated"
    uid = "" if user is None else str(user.pk)
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute(f"set local role {role}")
            cursor.execute("select set_config('app.uid', %s, true)", [uid])
            cursor.execute(sql, params)
            return cursor.fetchall()


def result_ids_as(user):
    return {row[0] for row in query_as(user, "select id from results")}


@pytest.mark.django_db(transaction=True)
def test_result_rows_are_visible_only_within_role_scope():
    world = make_world()
    submitted_one = make_result(world["election"], world["unit_one"], "submitted")
    submitted_two = make_result(world["election"], world["unit_two"], "submitted")
    verified_three = make_result(world["election"], world["unit_three"], "verified")
    users = make_users(world)

    # Public: verified only. Submitted rows are not public at all.
    assert result_ids_as(None) == {verified_three.pk}
    # A disabled account has no role, so it falls back to exactly what anon
    # sees -- the public rows, and nothing else.
    assert result_ids_as(users["disabled"]) == {verified_three.pk}
    # Agent: their own unit (any status) plus the public verified row.
    assert result_ids_as(users["agent"]) == {submitted_one.pk, verified_three.pk}
    # Ward officer: every result in the ward, plus the public verified row.
    assert result_ids_as(users["ward_officer"]) == {submitted_one.pk, verified_three.pk}
    # LGA officer: both units in the LGA, plus the public verified row.
    assert result_ids_as(users["lga_officer"]) == {
        submitted_one.pk,
        submitted_two.pk,
        verified_three.pk,
    }
    assert result_ids_as(users["admin"]) == {
        submitted_one.pk,
        submitted_two.pk,
        verified_three.pk,
    }


@pytest.mark.django_db(transaction=True)
def test_security_invoker_views_narrow_to_the_caller():
    world = make_world()
    make_result(world["election"], world["unit_one"], "submitted")
    make_result(world["election"], world["unit_two"], "submitted")
    make_result(world["election"], world["unit_three"], "verified")
    users = make_users(world)
    election_id = world["election"].id

    # The figures views are security_invoker, so the agent sees their own
    # report plus the public verified one, but not the submitted row in the
    # other ward. A definer view would have shown all three.
    rows = query_as(
        users["agent"],
        "select reported_pus from election_figures where election_id = %s",
        [election_id],
    )
    assert rows == [(2,)]

    rows = query_as(
        users["lga_officer"],
        "select reported_pus from election_figures where election_id = %s",
        [election_id],
    )
    assert rows == [(3,)]

    rows = query_as(
        users["admin"],
        "select reported_pus from election_figures where election_id = %s",
        [election_id],
    )
    assert rows == [(3,)]

    # The internal figures views are granted to authenticated only; anon must
    # not be able to read flagged rows through one, which is the whole reason
    # the public_* views exist as plain views beside them.
    with pytest.raises(DatabaseError, match="permission denied"):
        query_as(None, "select * from election_figures")


@pytest.mark.django_db(transaction=True)
def test_incidents_are_never_public():
    world = make_world()
    first = Incident.objects.create(
        election=world["election"],
        polling_unit=world["unit_one"],
        title="Unit one incident",
    )
    second = Incident.objects.create(
        election=world["election"],
        polling_unit=world["unit_two"],
        title="Unit two incident",
    )
    third = Incident.objects.create(
        election=world["election"],
        polling_unit=world["unit_three"],
        title="Unit three incident",
    )
    users = make_users(world)

    # There is no anon grant at all: an incident is an unreviewed claim, not a
    # published result.
    with pytest.raises(DatabaseError, match="permission denied"):
        query_as(None, "select id from incidents")

    def incident_ids_as(user):
        return {row[0] for row in query_as(user, "select id from incidents")}

    assert incident_ids_as(users["agent"]) == {first.pk}
    assert incident_ids_as(users["ward_officer"]) == {first.pk}
    assert incident_ids_as(users["lga_officer"]) == {first.pk, second.pk}
    assert incident_ids_as(users["admin"]) == {first.pk, second.pk, third.pk}
    # As with results, a disabled account resolves to no role and sees none.
    assert incident_ids_as(users["disabled"]) == set()


@pytest.mark.django_db(transaction=True)
def test_app_users_does_not_expose_the_password_hash():
    world = make_world()
    users = make_users(world)

    # A signed-in caller can read the profile columns of their own row...
    rows = query_as(users["agent"], "select id, role from app_users")
    assert rows == [(users["agent"].pk, User.Role.AGENT)]
    # ...but not the hash, which is not in the column grant.
    with pytest.raises(DatabaseError, match="permission denied"):
        query_as(users["agent"], "select password from app_users")
    # An anonymous caller has no grant on the table at all.
    with pytest.raises(DatabaseError, match="permission denied"):
        query_as(None, "select count(*) from app_users")


@pytest.mark.django_db(transaction=True)
def test_audit_log_is_admin_only():
    user = User.objects.create_user(
        email="agent@rls.example", password=PASSWORD, role=User.Role.AGENT
    )
    admin = User.objects.create_user(
        email="admin@rls.example", password=PASSWORD, role=User.Role.ADMIN
    )

    # Creating the admin row wrote an audit row through the definer trigger.
    assert query_as(admin, "select count(*) from audit_log")[0][0] >= 1
    # A signed-in non-admin has the grant but the policy admits no rows.
    assert query_as(user, "select count(*) from audit_log")[0][0] == 0
    # Anon has no grant.
    with pytest.raises(DatabaseError, match="permission denied"):
        query_as(None, "select count(*) from audit_log")
