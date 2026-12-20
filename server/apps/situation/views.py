"""The admin situation room.

The descent is the public one with the honesty turned up: election, state, LGA,
ward and polling unit all read the console figure views (``*_figures``), which
carry unverified and officer-flagged rows and count over-voting per unit rather
than netting it. Every page is admin-only; row-level security is the row
boundary, and these views are ``security_invoker`` so a non-admin cannot read
flagged rows through them even if a route is guessed.

Two rules are visible on almost every screen and are easy to undo later:

* over-voting and over-accreditation are counts of affected polling units plus
  their excess votes -- never a signed net;
* a flagged result is shown, marked as excluded, and left out of every total.

Nothing here writes figures except the one admin result form, which goes through
``admin_submit_result``. Photos are stored afterwards and a photo failure is
reported separately from the figures.
"""

from __future__ import annotations

import csv
import io
import json
import logging
import re
from functools import wraps

from django.db import DatabaseError, connection, transaction
from django.http import HttpResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.views.decorators.http import require_GET, require_POST

from apps.agent.images import PhotoError, prepare_jpeg, storage_path, write_photo
from apps.core.db import one, rows, scalar
from apps.core.roles import role_required
from apps.results import export_service
from apps.results.import_rows import ImportValidationError, parse_import_rows, review_rows
from apps.results.import_service import ImportFailed, import_ward_results
from apps.results.ward_sheet import ward_headings
from apps.results.xlsx_io import (
    NotXlsxError,
    OldXlsError,
    Sheet,
    SpreadsheetError,
    WorkbookReadError,
    read_workbook,
    write_workbook,
)

logger = logging.getLogger(__name__)

COUNTED = ("submitted", "verified")

STATUS_LABELS = {
    "submitted": "Submitted",
    "verified": "Verified",
    "flagged": "Flagged — excluded from totals",
    "not_reported": "Awaiting result",
}

# The two levels that have another level of geography beneath them.  The ward is
# handled by the grid and the polling unit by its own page; the election is its
# own config below because it has no parent.
LEVEL_CONFIG = {
    "state": {
        "own_view": "state_figures",
        "own_key": "state_id",
        "own_totals": "state_totals",
        "name_key": "state_name",
        "child_view": "lga_figures",
        "child_filter": "state_id",
        "child_key": "lga_id",
        "child_name": "lga_name",
        "child_order": "lga_name, lga_id",
        "child_label": "Local governments",
        "child_noun": "local government",
        "child_url": "situation_lga",
        "child_totals": "lga_totals",
        "noun": "state",
    },
    "lga": {
        "own_view": "lga_figures",
        "own_key": "lga_id",
        "own_totals": "lga_totals",
        "name_key": "lga_name",
        "child_view": "ward_figures",
        "child_filter": "lga_id",
        "child_key": "ward_id",
        "child_name": "ward_name",
        "child_order": "ward_name, ward_id",
        "child_label": "Wards",
        "child_noun": "ward",
        "child_url": "situation_ward",
        "child_totals": "ward_totals",
        "noun": "local government",
    },
}

_HEX_COLOR = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
_PALETTE = (
    "#0f6b43",
    "#1d4ed8",
    "#b45309",
    "#7e22ce",
    "#be123c",
    "#0369a1",
    "#4d7c0f",
    "#a16207",
)


# ---------------------------------------------------------------------------
# Presentation helpers
#
# Everything a template needs is prepared here. It keeps the templates free of
# arithmetic and of custom template tags, which would need this app in
# INSTALLED_APPS to be discovered -- it is added by the wiring lines reported
# with this app, not by this module.
# ---------------------------------------------------------------------------


def _database_errors(view):
    """Turn a database fault into one plain sentence instead of a 500."""

    @wraps(view)
    def wrapper(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except DatabaseError:
            logger.exception("situation room database error")
            return render(
                request,
                "situation/error.html",
                {
                    "message": "We could not load this page just now. Please try again.",
                    "back_url": reverse("situation_elections"),
                    "back_label": "Back to all elections",
                },
                status=503,
            )

    return wrapper


def _fmt(value) -> str:
    if value is None:
        return "—"
    return f"{int(value):,}"


def _pct(part, whole):
    if whole in (None, 0):
        return None
    return round(float(part) * 100 / float(whole), 1)


def _pct_display(part, whole) -> str:
    value = _pct(part, whole)
    return "—" if value is None else f"{value:g}%"


def _rate(part, whole) -> str:
    if not whole:
        return "not available"
    return f"{float(part) * 100 / float(whole):.1f}%"


def _plural(count, singular: str, plural: str | None = None) -> str:
    return singular if int(count) == 1 else (plural or singular + "s")


def _color(party) -> str:
    value = str(party.get("color") or "").strip()
    if _HEX_COLOR.match(value):
        return value
    acronym = str(party.get("acronym") or "")
    return _PALETTE[sum(ord(char) for char in acronym) % len(_PALETTE)]


def _parties():
    return rows("select id, acronym, name, color, logo_url from parties order by acronym")


def _summary(figures) -> dict:
    total = int(figures.get("total_pus") or 0)
    reported = int(figures.get("reported_pus") or 0)
    verified = int(figures.get("verified_pus") or 0)
    registered = int(figures.get("registered_voters") or 0)
    accredited = int(figures.get("accredited_voters") or 0)
    valid = int(figures.get("valid_votes") or 0)
    rejected = int(figures.get("rejected_votes") or 0)
    cast = int(figures.get("total_votes_cast") or 0)
    over_pus = int(figures.get("over_voting_pus") or 0)
    over_votes = int(figures.get("over_voting_votes") or 0)
    over_accredited = int(figures.get("over_accredited_pus") or 0)
    flagged_pus = int(figures.get("flagged_pus") or 0)
    flagged_votes = int(figures.get("flagged_votes") or 0)
    has_register = registered > 0

    return {
        "total_pus": total,
        "reported_pus": reported,
        "verified_pus": verified,
        "registered_voters": registered,
        "accredited_voters": accredited,
        "valid_votes": valid,
        "rejected_votes": rejected,
        "total_votes_cast": cast,
        "over_voting_pus": over_pus,
        "over_voting_votes": over_votes,
        "over_accredited_pus": over_accredited,
        "flagged_pus": flagged_pus,
        "flagged_votes": flagged_votes,
        "has_register": has_register,
        "has_reports": reported > 0,
        "progress_pct": _pct(reported, total) or 0,
        "verified_pct": _pct(verified, total) or 0,
        "reported_display": f"{_fmt(reported)} of {_fmt(total)}",
        "verified_display": f"{_fmt(verified)} of {_fmt(total)}",
        "registered_display": _fmt(registered) if has_register else "not available",
        "accredited_display": _fmt(accredited),
        "valid_display": _fmt(valid),
        "rejected_display": _fmt(rejected),
        "cast_display": _fmt(cast),
        "turnout_display": _rate(cast, registered) if has_register else "not available",
        "accreditation_display": (
            _rate(accredited, registered) if has_register else "not available"
        ),
        "over_voting_pus_display": _fmt(over_pus),
        "over_voting_votes_display": _fmt(over_votes),
        "over_accredited_pus_display": _fmt(over_accredited),
        "flagged_pus_display": _fmt(flagged_pus),
        "flagged_votes_display": _fmt(flagged_votes),
    }


def _sentences(figures) -> dict:
    summary = _summary(figures)
    over_pus = summary["over_voting_pus"]
    over_votes = summary["over_voting_votes"]
    over_accredited = summary["over_accredited_pus"]
    flagged_pus = summary["flagged_pus"]
    flagged_votes = summary["flagged_votes"]

    if over_pus:
        over_sentence = (
            f"{_fmt(over_pus)} {_plural(over_pus, 'polling unit')} recorded more votes "
            f"than accredited voters, with {_fmt(over_votes)} excess "
            f"{_plural(over_votes, 'vote')} in total. This is a count of affected "
            "units, never a net figure."
        )
    else:
        over_sentence = (
            "No polling unit has recorded more votes than accredited voters."
        )

    if over_accredited:
        over_accredited_sentence = (
            f"{_fmt(over_accredited)} {_plural(over_accredited, 'polling unit')} "
            "recorded more accredited voters than its published register holds."
        )
    else:
        over_accredited_sentence = (
            "No polling unit has recorded more accredited voters than its register."
        )

    if flagged_pus:
        flagged_sentence = (
            f"{_fmt(flagged_pus)} flagged {_plural(flagged_pus, 'result')}, holding "
            f"{_fmt(flagged_votes)} cast {_plural(flagged_votes, 'vote')}, "
            f"{'is' if flagged_pus == 1 else 'are'} excluded from every total on this page."
        )
    else:
        flagged_sentence = "No result is flagged, so nothing is excluded from these totals."

    return {
        "over_voting": over_sentence,
        "over_accredited": over_accredited_sentence,
        "flagged": flagged_sentence,
    }


def _party_totals(view: str, election_id: int, key: str | None = None, value=None):
    where = "t.election_id = %s"
    params: list = [election_id]
    if key:
        where += f" and t.{key} = %s"
        params.append(value)
    return rows(
        f"""
        select pa.id, pa.acronym, pa.name, pa.color, pa.logo_url,
               t.votes, t.verified_votes
        from {view} t
        join parties pa on pa.id = t.party_id
        where {where}
        order by pa.acronym
        """,
        params,
    )


def _child_party_map(view: str, key: str, election_id: int) -> dict:
    found = rows(
        f"""
        select t.{key} as child_id, pa.acronym, t.votes
        from {view} t
        join parties pa on pa.id = t.party_id
        where t.election_id = %s
        """,
        [election_id],
    )
    out: dict = {}
    for row in found:
        out.setdefault(row["child_id"], {})[row["acronym"]] = int(row["votes"] or 0)
    return out


def _party_rows(totals, parties, valid_votes) -> list[dict]:
    by_acronym = {item["acronym"]: item for item in totals}
    items: list[dict] = []
    for party in parties:
        found = by_acronym.get(party["acronym"])
        votes = int(found["votes"] or 0) if found else 0
        verified = int(found["verified_votes"] or 0) if found else 0
        if not votes and not verified:
            continue
        items.append(
            {
                "acronym": party["acronym"],
                "name": party["name"],
                "color": _color(party),
                "votes": votes,
                "verified_votes": verified,
            }
        )

    items.sort(key=lambda item: (-item["votes"], item["acronym"]))
    largest = max((item["votes"] for item in items), default=0)
    for item in items:
        item["bar_pct"] = round(item["votes"] * 100 / largest, 1) if largest else 0
        item["verified_bar_pct"] = (
            round(item["verified_votes"] * 100 / largest, 1) if largest else 0
        )
        item["votes_display"] = _fmt(item["votes"])
        item["verified_display"] = _fmt(item["verified_votes"])
        item["share_display"] = _pct_display(item["votes"], valid_votes)
    return items


def _child_rows(children, child_key, name_key, url_name, election_id, parties, party_map):
    out: list[dict] = []
    for child in children:
        child_id = child[child_key]
        totals = party_map.get(child_id, {})
        total_party_votes = sum(totals.values())
        valid = int(child.get("valid_votes") or 0)
        denominator = total_party_votes or valid
        bars: list[dict] = []
        positive: list[tuple[int, str]] = []
        for party in parties:
            votes = int(totals.get(party["acronym"], 0) or 0)
            if votes > 0:
                positive.append((votes, party["acronym"]))
                if denominator:
                    bars.append(
                        {
                            "acronym": party["acronym"],
                            "color": _color(party),
                            "width": round(votes * 100 / denominator, 2),
                            "votes": votes,
                            "votes_display": _fmt(votes),
                        }
                    )

        positive.sort(reverse=True)
        if positive:
            top = positive[0][0]
            leaders = [acronym for votes, acronym in positive if votes == top]
            rest = [votes for votes, acronym in positive if votes < top]
            second = max(rest) if rest else 0
            margin = top - second
            leading_display = " / ".join(leaders)
            margin_display = _fmt(margin) if len(leaders) == 1 else "tied"
            leading_votes_display = _fmt(top)
            leading_share_display = _pct_display(top, denominator)
        else:
            leading_display = "No votes counted yet"
            margin_display = "—"
            leading_votes_display = "—"
            leading_share_display = "—"

        reported = int(child.get("reported_pus") or 0)
        total = int(child.get("total_pus") or 0)
        verified = int(child.get("verified_pus") or 0)
        registered = int(child.get("registered_voters") or 0)
        over_pus = int(child.get("over_voting_pus") or 0)
        over_votes = int(child.get("over_voting_votes") or 0)
        over_accredited = int(child.get("over_accredited_pus") or 0)
        flagged_pus = int(child.get("flagged_pus") or 0)
        flagged_votes = int(child.get("flagged_votes") or 0)

        out.append(
            {
                "id": child_id,
                "name": child[name_key],
                "url": reverse(url_name, args=[election_id, child_id]),
                "reported_pus": reported,
                "total_pus": total,
                "verified_pus": verified,
                "registered_display": _fmt(registered) if registered > 0 else "not available",
                "accredited_display": _fmt(child.get("accredited_voters")),
                "valid_display": _fmt(child.get("valid_votes")),
                "rejected_display": _fmt(child.get("rejected_votes")),
                "cast_display": _fmt(child.get("total_votes_cast")),
                "turnout_display": (
                    _rate(child.get("total_votes_cast") or 0, registered)
                    if registered > 0
                    else "not available"
                ),
                "progress_display": f"{_fmt(reported)} of {_fmt(total)}",
                "progress_pct": _pct(reported, total) or 0,
                "verified_pct": _pct(verified, total) or 0,
                "over_voting_pus": over_pus,
                "over_voting_display": (
                    f"{_fmt(over_pus)} {_plural(over_pus, 'unit')}" if over_pus else "none"
                ),
                "over_voting_votes_display": _fmt(over_votes) if over_pus else "—",
                "over_accredited_pus": over_accredited,
                "over_accredited_display": (
                    _fmt(over_accredited) if over_accredited else "none"
                ),
                "flagged_pus": flagged_pus,
                "flagged_votes": flagged_votes,
                "flagged_display": (
                    f"{_fmt(flagged_pus)} ({_fmt(flagged_votes)} votes)"
                    if flagged_pus
                    else "none"
                ),
                "has_reports": reported > 0,
                "bars": bars,
                "leading_display": leading_display,
                "leading_votes_display": leading_votes_display,
                "leading_share_display": leading_share_display,
                "margin_display": margin_display,
                "counted_display": f"{_fmt(reported)} of {_fmt(total)}",
                "counted_pct": _pct(reported, total) or 0,
                "started": reported > 0,
            }
        )
    return out


def _comparison_legend(child_rows) -> list[dict]:
    legend: list[dict] = []
    seen: set[str] = set()
    for row in child_rows:
        for bar in row["bars"]:
            if bar["acronym"] not in seen:
                seen.add(bar["acronym"])
                legend.append({"acronym": bar["acronym"], "color": bar["color"]})
    return legend


# ---------------------------------------------------------------------------
# Chart data
#
# The templates render the existing bar lists and child tables as the
# accessible fallback; these helpers only prepare the plain JSON that
# ``static/js/charts.js`` hands to the vendored Chart.js (4.4.7). A chart is
# never emitted for zero or single-entry data: the returned "note" is rendered
# as plain text instead, so no empty canvas is ever placed on the page.
# ---------------------------------------------------------------------------


def _chart_note(note: str) -> dict:
    return {"kind": "note", "note": note}


def _party_chart(party_rows) -> dict:
    rows = [row for row in party_rows if int(row.get("votes") or 0) > 0]
    if not rows:
        return _chart_note(
            "No party votes have been recorded here yet, so there is nothing to chart."
        )
    if len(rows) == 1:
        row = rows[0]
        return _chart_note(
            f"Only one party has recorded votes here: {row['acronym']} with "
            f"{row['votes_display']} votes."
        )

    labels = [row["acronym"] for row in rows]
    values = [int(row["votes"]) for row in rows]
    colors = [row["color"] for row in rows]
    summary = "; ".join(
        f"{row['acronym']} {row['votes_display']}" for row in rows[:6]
    )
    if len(rows) > 6:
        summary += f"; and {len(rows) - 6} more"
    return {
        "kind": "chart",
        "script_id": "party-chart-data",
        "title": "",
        "aria_label": f"Bar chart of party votes: {summary}.",
        "height": min(560, max(220, len(rows) * 30 + 70)),
        "note": "",
        "data": {
            "labels": labels,
            "datasets": [{"label": "Votes", "data": values, "colors": colors}],
            "index_axis": "y",
            "stacked": False,
            "unit": "votes",
        },
    }


def _child_chart(child_rows, child_label: str, child_noun: str) -> dict:
    """Stacked party votes per child (state, LGA or ward), top 12 by votes."""
    totals = []
    for child in child_rows or []:
        bars = child.get("bars") or []
        total_votes = sum(int(bar.get("votes") or 0) for bar in bars)
        totals.append((total_votes, child, bars))
    started = [item for item in totals if item[0] > 0]
    if not started:
        return _chart_note(
            f"No votes have been counted in these {child_label.lower()} yet, so "
            "there is nothing to chart."
        )
    if len(started) == 1:
        return _chart_note(
            f"Only one {child_noun} has votes counted so far: {started[0][1]['name']}."
        )

    started.sort(key=lambda item: (-item[0], str(item[1]["name"])))
    total_children = len(started)
    shown = started[:12]

    party_totals: dict[str, int] = {}
    party_color: dict[str, str] = {}
    for _, _, bars in started:
        for bar in bars:
            acronym = bar["acronym"]
            party_totals[acronym] = party_totals.get(acronym, 0) + int(
                bar.get("votes") or 0
            )
            party_color.setdefault(acronym, bar["color"])
    ordered = sorted(party_totals.items(), key=lambda item: (-item[1], item[0]))
    if len(ordered) > 8:
        # More than eight series is past the readable ceiling: keep the top
        # seven parties and fold the tail into one neutral "Other" segment.
        top = ordered[:7]
        rest = ordered[7:]
    else:
        top = ordered
        rest = []
    rest_acronyms = {acronym for acronym, _ in rest}

    labels = [child["name"] for _, child, _ in shown]
    datasets = []
    for acronym, _ in top:
        datasets.append(
            {
                "label": acronym,
                "data": [
                    sum(
                        int(bar.get("votes") or 0)
                        for bar in bars
                        if bar["acronym"] == acronym
                    )
                    for _, _, bars in shown
                ],
                "color": party_color[acronym],
            }
        )
    if rest_acronyms:
        datasets.append(
            {
                "label": "Other",
                "data": [
                    sum(
                        int(bar.get("votes") or 0)
                        for bar in bars
                        if bar["acronym"] in rest_acronyms
                    )
                    for _, _, bars in shown
                ],
                "color": "#94a3b8",
            }
        )

    notes = []
    if total_children > len(shown):
        notes.append(
            f"Showing the top {len(shown)} of {total_children} "
            f"{child_label.lower()} by votes counted."
        )
    if rest:
        notes.append(f"Other combines {len(rest)} parties with fewer votes.")
    leader = "; ".join(
        f"{child['name']} {sum(int(bar.get('votes') or 0) for bar in bars):,}"
        for _, child, bars in shown[:5]
    )
    return {
        "kind": "chart",
        "script_id": "child-chart-data",
        "title": f"Votes by party in each {child_noun}",
        "aria_label": (
            f"Stacked bar chart of party votes in each {child_noun}, most votes "
            f"first: {leader}."
        ),
        "height": min(600, max(260, len(shown) * 34 + 100)),
        "note": " ".join(notes),
        "data": {
            "labels": labels,
            "datasets": datasets,
            "index_axis": "y",
            "stacked": True,
            "unit": "votes",
        },
    }


def _crumbs(level, election_id, election, figures) -> list[dict]:
    crumbs = [
        {"label": "All elections", "url": reverse("situation_elections")},
        {
            "label": election["name"],
            "url": None
            if level == "election"
            else reverse("situation_election", args=[election_id]),
        },
    ]

    if level == "state":
        crumbs.append({"label": figures["state_name"], "url": None})
    elif level in ("lga", "ward", "pu"):
        crumbs.append(
            {
                "label": figures["state_name"],
                "url": reverse("situation_state", args=[election_id, figures["state_id"]]),
            }
        )
        if level == "lga":
            crumbs.append({"label": figures["lga_name"], "url": None})
        else:
            crumbs.append(
                {
                    "label": figures["lga_name"],
                    "url": reverse("situation_lga", args=[election_id, figures["lga_id"]]),
                }
            )
        if level == "ward":
            crumbs.append({"label": figures["ward_name"], "url": None})
        elif level == "pu":
            crumbs.append(
                {
                    "label": figures["ward_name"],
                    "url": reverse(
                        "situation_ward", args=[election_id, figures["ward_id"]]
                    ),
                }
            )
            crumbs.append({"label": figures["pu_name"], "url": None})
    return crumbs


def _not_found(request, message: str):
    return render(
        request,
        "situation/error.html",
        {
            "message": message,
            "back_url": reverse("situation_elections"),
            "back_label": "Back to all elections",
        },
        status=404,
    )


def _json_object(value) -> dict:
    if isinstance(value, dict):
        return value
    if not value:
        return {}
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _check_display(over) -> str:
    if over is None:
        return "—"
    number = int(over)
    return f"+{_fmt(number)}" if number > 0 else _fmt(number)


def _over_voting_summary(pus: int, votes: int) -> str:
    if not pus:
        return "none"
    return (
        f"{_fmt(pus)} {_plural(pus, 'unit')} over-voted, "
        f"{_fmt(votes)} excess {_plural(votes, 'vote')}"
    )


# ---------------------------------------------------------------------------
# Election list and election page
# ---------------------------------------------------------------------------


@require_GET
@role_required("admin")
@_database_errors
def situation_elections(request):
    parties = _parties()
    figures = rows(
        "select * from election_figures order by election_date asc nulls last, name"
    )
    totals = rows(
        """
        select t.election_id, pa.acronym, pa.name, pa.color, t.votes, t.verified_votes
        from election_totals t
        join parties pa on pa.id = t.party_id
        order by pa.acronym
        """
    )
    grouped: dict = {}
    for row in totals:
        grouped.setdefault(row["election_id"], []).append(row)

    cards = []
    for figure in figures:
        party_rows = _party_rows(
            grouped.get(figure["election_id"], []),
            parties,
            int(figure.get("valid_votes") or 0),
        )
        cards.append(
            {
                "figures": figure,
                "summary": _summary(figure),
                "sentences": _sentences(figure),
                "url": reverse("situation_election", args=[figure["election_id"]]),
                "party_rows": party_rows[:6],
                "more_parties": max(0, len(party_rows) - 6),
                "type_label": (figure.get("election_type") or "Election").capitalize(),
            }
        )

    return render(request, "situation/elections.html", {"cards": cards})


@require_GET
@role_required("admin")
@_database_errors
def situation_election(request, eid: int):
    figures = one("select * from election_figures where election_id = %s", [eid])
    if figures is None:
        return _not_found(request, "That election could not be found.")
    election = {
        "id": figures["election_id"],
        "name": figures["name"],
        "election_type": figures.get("election_type"),
        "election_date": figures.get("election_date"),
        "is_locked": figures.get("is_locked"),
    }
    parties = _parties()
    party_rows = _party_rows(
        _party_totals("election_totals", eid),
        parties,
        int(figures.get("valid_votes") or 0),
    )
    children = rows(
        "select * from state_figures where election_id = %s "
        "order by state_name, state_id",
        [eid],
    )
    child_rows = _child_rows(
        children,
        "state_id",
        "state_name",
        "situation_state",
        eid,
        parties,
        _child_party_map("state_totals", "state_id", eid),
    )
    comparison = None
    if len(child_rows) > 1:
        comparison = {"rows": child_rows, "legend": _comparison_legend(child_rows)}

    return render(
        request,
        "situation/election.html",
        {
            "election": election,
            "figures": figures,
            "summary": _summary(figures),
            "sentences": _sentences(figures),
            "party_rows": party_rows,
            "party_chart": _party_chart(party_rows),
            "child_chart": _child_chart(child_rows, "States", "state"),
            "children": child_rows,
            "child_label": "States",
            "child_noun": "state",
            "comparison": comparison,
            "crumbs": _crumbs("election", eid, election, figures),
        },
    )


# ---------------------------------------------------------------------------
# State and LGA pages
# ---------------------------------------------------------------------------


def _area_page(request, level: str, eid: int, area_id: int):
    config = LEVEL_CONFIG[level]
    election = one(
        "select id, name, election_type, election_date, is_locked from elections "
        "where id = %s",
        [eid],
    )
    if election is None:
        return _not_found(request, "That election could not be found.")

    figures = one(
        f"select * from {config['own_view']} "
        f"where election_id = %s and {config['own_key']} = %s",
        [eid, area_id],
    )
    if figures is None:
        return _not_found(
            request, f"That {config['noun']} is not part of this election."
        )

    children = rows(
        f"select * from {config['child_view']} "
        f"where election_id = %s and {config['child_filter']} = %s "
        f"order by {config['child_order']}",
        [eid, area_id],
    )
    parties = _parties()
    party_rows = _party_rows(
        _party_totals(config["own_totals"], eid, config["own_key"], area_id),
        parties,
        int(figures.get("valid_votes") or 0),
    )
    child_rows = _child_rows(
        children,
        config["child_key"],
        config["child_name"],
        config["child_url"],
        eid,
        parties,
        _child_party_map(config["child_totals"], config["child_key"], eid),
    )
    comparison = None
    if len(child_rows) > 1:
        comparison = {"rows": child_rows, "legend": _comparison_legend(child_rows)}

    return render(
        request,
        "situation/area.html",
        {
            "election": election,
            "figures": figures,
            "title": figures[config["name_key"]],
            "summary": _summary(figures),
            "sentences": _sentences(figures),
            "party_rows": party_rows,
            "party_chart": _party_chart(party_rows),
            "child_chart": _child_chart(
                child_rows, config["child_label"], config["child_noun"]
            ),
            "children": child_rows,
            "child_label": config["child_label"],
            "child_noun": config["child_noun"],
            "comparison": comparison,
            "crumbs": _crumbs(level, eid, election, figures),
        },
    )


@require_GET
@role_required("admin")
@_database_errors
def situation_state(request, eid: int, state_id: int):
    return _area_page(request, "state", eid, state_id)


@require_GET
@role_required("admin")
@_database_errors
def situation_lga(request, eid: int, lga_id: int):
    return _area_page(request, "lga", eid, lga_id)


# ---------------------------------------------------------------------------
# Ward grid
# ---------------------------------------------------------------------------


def _ward_grid(raw_rows, parties, eid: int, ward_id: int) -> dict:
    body: list[dict] = []
    totals = {
        "registered": 0,
        "has_register": False,
        "accredited": 0,
        "valid": 0,
        "rejected": 0,
        "cast": 0,
        "over_voting_pus": 0,
        "over_voting_votes": 0,
        "over_accredited_pus": 0,
        "counted_pus": 0,
        "total_pus": len(raw_rows),
    }
    party_totals = {party["acronym"]: 0 for party in parties}

    for index, row in enumerate(raw_rows):
        status = row.get("status") or "not_reported"
        reported = status in ("submitted", "verified", "flagged")
        counted = status in COUNTED
        votes = _json_object(row.get("party_votes"))
        registered = row.get("registered_voters")
        over = row.get("over_voting")
        over_value = int(over) if over is not None else None

        if registered is not None:
            totals["registered"] += int(registered)
            totals["has_register"] = True

        if counted:
            totals["counted_pus"] += 1
            totals["accredited"] += int(row.get("accredited_voters") or 0)
            totals["valid"] += int(row.get("valid_votes") or 0)
            totals["rejected"] += int(row.get("rejected_votes") or 0)
            totals["cast"] += int(row.get("total_votes_cast") or 0)
            for party in parties:
                party_totals[party["acronym"]] += int(
                    votes.get(party["acronym"], 0) or 0
                )
            if over_value is not None and over_value > 0:
                totals["over_voting_pus"] += 1
                totals["over_voting_votes"] += over_value
            if row.get("over_accredited"):
                totals["over_accredited_pus"] += 1

        over_accredited = bool(row.get("over_accredited")) and registered is not None
        registered_value = int(registered) if registered is not None else 0
        accredited_value = int(row.get("accredited_voters") or 0)

        body.append(
            {
                "sn": index + 1,
                "pu_code": row.get("pu_code") or "",
                "pu_name": row.get("pu_name") or "",
                "url": reverse(
                    "situation_pu",
                    args=[eid, ward_id, row["polling_unit_id"]],
                ),
                "status": status,
                "status_label": STATUS_LABELS.get(status, status),
                "reported": reported,
                "awaiting": status == "not_reported",
                "flagged": status == "flagged",
                "flag_reason": row.get("flag_reason") or "",
                "registered_display": (
                    "not available" if registered is None else _fmt(registered_value)
                ),
                "accredited_display": (
                    _fmt(accredited_value) if reported else "—"
                ),
                "party_cells": [
                    {
                        "acronym": party["acronym"],
                        "display": (
                            _fmt(votes.get(party["acronym"], 0))
                            if reported
                            else "—"
                        ),
                    }
                    for party in parties
                ],
                "valid_display": _fmt(row.get("valid_votes")) if reported else "—",
                "rejected_display": (
                    _fmt(row.get("rejected_votes")) if reported else "—"
                ),
                "cast_display": (
                    _fmt(row.get("total_votes_cast")) if reported else "—"
                ),
                "check_display": _check_display(over) if reported else "—",
                "check_positive": reported
                and over_value is not None
                and over_value > 0,
                "over_accredited": over_accredited,
                "over_accredited_excess": (
                    accredited_value - registered_value if over_accredited else 0
                ),
            }
        )

    totals_row = {
        "registered_display": (
            _fmt(totals["registered"]) if totals["has_register"] else "not available"
        ),
        "accredited_display": _fmt(totals["accredited"]),
        "party_displays": [
            {
                "acronym": party["acronym"],
                "display": _fmt(party_totals[party["acronym"]]),
            }
            for party in parties
        ],
        "valid_display": _fmt(totals["valid"]),
        "rejected_display": _fmt(totals["rejected"]),
        "cast_display": _fmt(totals["cast"]),
        "check_display": _over_voting_summary(
            totals["over_voting_pus"], totals["over_voting_votes"]
        ),
        "counted_display": (
            f"{_fmt(totals['counted_pus'])} of {_fmt(totals['total_pus'])} counted"
        ),
        "over_voting_pus": totals["over_voting_pus"],
    }
    return {"rows": body, "totals": totals_row}


def _ward_chart_rows(raw_rows, parties) -> list[dict]:
    """The ward's polling units shaped for ``_child_chart``.

    Only counted (submitted/verified) rows are included, so a flagged result is
    left out of the chart exactly as it is left out of the totals.
    """
    out: list[dict] = []
    for row in raw_rows:
        status = row.get("status") or "not_reported"
        if status not in COUNTED:
            continue
        votes = _json_object(row.get("party_votes"))
        bars: list[dict] = []
        for party in parties:
            count = int(votes.get(party["acronym"], 0) or 0)
            if count > 0:
                bars.append(
                    {
                        "acronym": party["acronym"],
                        "color": _color(party),
                        "votes": count,
                    }
                )
        out.append(
            {
                "id": row["polling_unit_id"],
                "name": row.get("pu_name") or row.get("pu_code") or "Polling unit",
                "bars": bars,
            }
        )
    return out


@require_GET
@role_required("admin")
@_database_errors
def situation_ward(request, eid: int, ward_id: int):
    election = one(
        "select id, name, election_type, election_date, is_locked from elections "
        "where id = %s",
        [eid],
    )
    if election is None:
        return _not_found(request, "That election could not be found.")

    figures = one(
        "select * from ward_figures where election_id = %s and ward_id = %s",
        [eid, ward_id],
    )
    if figures is None:
        return _not_found(request, "That ward is not part of this election.")

    parties = _parties()
    raw_rows = rows("select * from ward_results(%s, %s)", [eid, ward_id])
    grid = _ward_grid(raw_rows, parties, eid, ward_id)
    party_rows = _party_rows(
        _party_totals("ward_totals", eid, "ward_id", ward_id),
        parties,
        int(figures.get("valid_votes") or 0),
    )

    return render(
        request,
        "situation/ward.html",
        {
            "election": election,
            "figures": figures,
            "title": figures["ward_name"],
            "summary": _summary(figures),
            "sentences": _sentences(figures),
            "grid": grid,
            "party_headers": [party["acronym"] for party in parties],
            "party_rows": party_rows,
            "party_chart": _party_chart(party_rows),
            "child_chart": _child_chart(
                _ward_chart_rows(raw_rows, parties), "Polling units", "polling unit"
            ),
            "crumbs": _crumbs("ward", eid, election, figures),
        },
    )


# ---------------------------------------------------------------------------
# Polling unit and the admin result form
# ---------------------------------------------------------------------------


def _pu_context(eid: int, ward_id: int, pu_id: int):
    election = one(
        "select id, name, election_type, election_date, is_locked from elections "
        "where id = %s",
        [eid],
    )
    figures = one(
        "select * from pu_figures "
        "where election_id = %s and ward_id = %s and polling_unit_id = %s",
        [eid, ward_id, pu_id],
    )
    if election is None or figures is None:
        return None

    parties = _parties()
    votes: dict[str, int] = {}
    images: list[dict] = []
    if figures.get("result_id"):
        for row in rows(
            "select party_id, votes from party_votes where result_id = %s",
            [figures["result_id"]],
        ):
            votes[str(row["party_id"])] = int(row["votes"] or 0)
        for image in rows(
            "select id, storage_path from result_images where result_id = %s "
            "order by uploaded_at, id",
            [figures["result_id"]],
        ):
            image["url"] = reverse(
                "private_media",
                args=["result-sheets", image["storage_path"]],
            )
            images.append(image)

    status = figures.get("status") or "not_reported"
    reported = status != "not_reported"
    registered = figures.get("registered_voters")
    over = figures.get("over_voting")
    over_value = int(over) if over is not None else None
    registered_value = int(registered) if registered is not None else 0
    cast = int(figures.get("total_votes_cast") or 0)
    accredited = int(figures.get("accredited_voters") or 0)

    summary = {
        "reported": reported,
        "status": status,
        "status_label": STATUS_LABELS.get(status, status),
        "registered_display": (
            "not available" if registered is None else _fmt(registered_value)
        ),
        "accredited_display": _fmt(accredited) if reported else "—",
        "valid_display": _fmt(figures.get("valid_votes")) if reported else "—",
        "rejected_display": _fmt(figures.get("rejected_votes")) if reported else "—",
        "cast_display": _fmt(figures.get("total_votes_cast")) if reported else "—",
        "check_display": _check_display(over) if reported else "—",
        "check_positive": reported and over_value is not None and over_value > 0,
        "over_accredited": bool(figures.get("over_accredited"))
        and registered is not None,
        "turnout_display": (
            _rate(cast, registered_value)
            if reported and registered_value
            else ("not available" if reported else "—")
        ),
        "accreditation_display": (
            _rate(accredited, registered_value)
            if reported and registered_value
            else ("not available" if reported else "—")
        ),
    }

    party_rows = _party_rows(
        [
            {
                "acronym": party["acronym"],
                "votes": votes.get(str(party["id"]), 0),
                "verified_votes": (
                    votes.get(str(party["id"]), 0) if status == "verified" else 0
                ),
            }
            for party in parties
        ],
        parties,
        int(figures.get("valid_votes") or 0),
    )
    party_form = [
        {
            "id": party["id"],
            "acronym": party["acronym"],
            "name": party["name"],
            "color": _color(party),
            "votes": votes.get(str(party["id"]), 0),
        }
        for party in parties
    ]

    return {
        "election": election,
        "figures": figures,
        "pu": figures,
        "title": figures["pu_name"],
        "summary": summary,
        "party_rows": party_rows,
        "party_chart": _party_chart(party_rows),
        "party_form": party_form,
        "images": images,
        "flag_reason": figures.get("flag_reason") or "",
        "flag_type": figures.get("flag_type") or "",
        "crumbs": _crumbs("pu", eid, election, figures),
    }


@require_GET
@role_required("admin")
@_database_errors
def situation_pu(request, eid: int, ward_id: int, pu_id: int):
    context = _pu_context(eid, ward_id, pu_id)
    if context is None:
        return _not_found(
            request, "That polling unit is not part of this election."
        )
    return render(request, "situation/pu.html", context)


def _parse_int(raw, label: str):
    text = "" if raw is None else str(raw).strip()
    if not text:
        return None, f"{label} is required."
    try:
        value = int(text)
    except (TypeError, ValueError):
        return None, f"{label} must be a whole number."
    if value < 0:
        return None, f"{label} cannot be negative."
    return value, None


def _parse_party_votes(form, parties):
    votes: dict[str, int] = {}
    for party in parties:
        text = (form.get(f"party_{party['id']}") or "").strip()
        if not text:
            votes[str(party["id"])] = 0
            continue
        try:
            value = int(text)
        except (TypeError, ValueError):
            return None, f"{party['acronym']} votes must be a whole number."
        if value < 0:
            return None, f"{party['acronym']} votes cannot be negative."
        votes[str(party["id"])] = value
    return votes, None


def _database_sentence(exc: DatabaseError) -> str:
    primary = getattr(getattr(exc, "diag", None), "message_primary", None)
    if not primary:
        cause = getattr(exc, "__cause__", None)
        primary = getattr(getattr(cause, "diag", None), "message_primary", None)
    return primary or "That could not be saved. Please try again."


def _store_photos(request, pu_code: str, result_id) -> tuple[list, int]:
    stored: list[tuple[str, str]] = []
    failed = 0
    for upload in request.FILES.getlist("photos"):
        try:
            data, sha256 = prepare_jpeg(upload)
            relative_path = storage_path(pu_code, result_id, sha256)
            write_photo("result-sheets", relative_path, data)
            stored.append((relative_path, sha256))
        except (PhotoError, OSError, ValueError):
            logger.exception("situation room photo could not be stored")
            failed += 1
    return stored, failed


def _record_result_images(result_id, stored) -> tuple[int, int]:
    saved = 0
    failed = 0
    for relative_path, sha256 in stored:
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(
                        """
                        insert into result_images (result_id, storage_path, sha256)
                        values (%s, %s, %s)
                        on conflict (storage_path) do nothing
                        """,
                        [result_id, relative_path, sha256],
                    )
            saved += 1
        except DatabaseError:
            logger.exception("situation result image row could not be written")
            failed += 1
    return saved, failed


@require_POST
@role_required("admin")
@_database_errors
def situation_pu_save(request, eid: int, ward_id: int, pu_id: int):
    context = _pu_context(eid, ward_id, pu_id)
    if context is None:
        return _not_found(
            request, "That polling unit is not part of this election."
        )

    accredited, error = _parse_int(
        request.POST.get("accredited"), "Accredited voters"
    )
    if error:
        context["refusal"] = f"Nothing was saved. {error}"
        return render(request, "situation/pu.html", context, status=400)

    rejected, error = _parse_int(request.POST.get("rejected"), "Rejected votes")
    if error:
        context["refusal"] = f"Nothing was saved. {error}"
        return render(request, "situation/pu.html", context, status=400)

    parties = _parties()
    votes, error = _parse_party_votes(request.POST, parties)
    if error:
        context["refusal"] = f"Nothing was saved. {error}"
        return render(request, "situation/pu.html", context, status=400)

    # Valid votes are the party boxes added up, never a separately typed figure
    # that could disagree with them.
    valid = sum(votes.values())

    try:
        # A savepoint, so a refusal leaves the request's outer transaction usable
        # and the photo step below can still be skipped cleanly.
        with transaction.atomic():
            result_id = scalar(
                "select admin_submit_result(%s, %s, %s, %s, %s, %s::jsonb)",
                [eid, pu_id, accredited, valid, rejected, json.dumps(votes)],
            )
    except DatabaseError as exc:
        message = _database_sentence(exc)
        fresh = _pu_context(eid, ward_id, pu_id)
        if fresh is not None:
            context = fresh
        context["refusal"] = f"Nothing was saved. {message}"
        return render(request, "situation/pu.html", context, status=400)

    if not result_id:
        fresh = _pu_context(eid, ward_id, pu_id)
        if fresh is not None:
            context = fresh
        context["refusal"] = (
            "Nothing was saved. Please try again."
        )
        return render(request, "situation/pu.html", context, status=503)

    stored, photo_failed = _store_photos(request, context["pu"]["pu_code"], result_id)
    saved, insert_failed = _record_result_images(result_id, stored)
    unavailable = photo_failed + insert_failed

    fresh = _pu_context(eid, ward_id, pu_id)
    if fresh is not None:
        context = fresh
    context["outcome"] = (
        f"Figures saved for {context['pu']['pu_code']}: {_fmt(valid)} valid votes "
        f"and {_fmt(rejected)} rejected."
    )
    if saved or unavailable:
        if unavailable:
            context["outcome"] += (
                f" {_fmt(saved)} {_plural(saved, 'photo')} stored; "
                f"{_fmt(unavailable)} {_plural(unavailable, 'photo')} could not be "
                "read or saved. The figures above were saved first and are unchanged."
            )
        else:
            context["outcome"] += (
                f" {_fmt(saved)} {_plural(saved, 'photo')} stored."
            )
    return render(request, "situation/pu.html", context)


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------


def _elections():
    return rows(
        "select id, name, election_type, election_date, is_locked from elections "
        "order by election_date desc nulls last, name"
    )


def _read_upload(upload) -> list:
    name = (upload.name or "").lower()
    raw = upload.read()
    if name.endswith(".csv"):
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("latin-1")
        reader = csv.reader(io.StringIO(text, newline=""))
        grid = [list(row) for row in reader]
        return [Sheet(name=upload.name or "CSV", rows=grid)]
    return read_workbook(raw)


def _spreadsheet_failure(exc: SpreadsheetError) -> str:
    if isinstance(exc, OldXlsError):
        return (
            "That is an old .xls workbook, which is not read. Save it as .xlsx "
            "in Excel and upload it again."
        )
    if isinstance(exc, NotXlsxError):
        return (
            "That file is not a spreadsheet. Upload an .xlsx, .xlsm or .csv file."
        )
    if isinstance(exc, WorkbookReadError):
        return (
            "That workbook could not be read. Save it again from Excel and upload it."
        )
    return "That file could not be read. Upload an .xlsx, .xlsm or .csv file."


@role_required("admin")
@_database_errors
def situation_import(request):
    # The page is a form, so it answers GET and POST.
    elections = _elections()
    context = {"elections": elections, "section": "import"}

    if request.method != "POST":
        # Coming from an election card: preselect the election it belongs to.
        try:
            context["chosen"] = int(request.GET.get("election") or 0)
        except (TypeError, ValueError):
            context["chosen"] = 0
        return render(request, "situation/import.html", context)

    election = None
    try:
        wanted = int(request.POST.get("election") or 0)
    except (TypeError, ValueError):
        wanted = 0
    election = next((item for item in elections if item["id"] == wanted), None)
    if election is None:
        context["refusal"] = "Choose an election."
        return render(request, "situation/import.html", context)
    context["election"] = election

    upload = request.FILES.get("workbook")
    if upload is None:
        context["refusal"] = "Choose a spreadsheet to upload."
        return render(request, "situation/import.html", context)
    context["filename"] = upload.name

    try:
        sheets = _read_upload(upload)
    except SpreadsheetError as exc:
        context["refusal"] = _spreadsheet_failure(exc)
        return render(request, "situation/import.html", context)
    except Exception:  # a corrupt upload, not a rule the importer can state
        logger.exception("situation import could not read the upload")
        context["refusal"] = (
            "That file could not be read. Upload an .xlsx, .xlsm or .csv file."
        )
        return render(request, "situation/import.html", context)

    acronyms = [party["acronym"] for party in _parties()]
    context["review"] = review_rows(sheets)
    try:
        validation = parse_import_rows(sheets, acronyms)
    except ImportValidationError as exc:
        context["refusal"] = str(exc)
        context["nothing_imported"] = True
        return render(request, "situation/import.html", context)

    context.update(
        {
            "tabs": validation.tabs,
            "skipped": validation.skipped,
            "party_cols": validation.party_cols,
            "unfilled": validation.unfilled,
            "totals": validation.totals,
            "errors": validation.errors,
            "ready": len(validation.good),
        }
    )

    if validation.errors:
        context["refusal"] = (
            "Nothing was imported. Fix these rows and upload the file again."
        )
        context["nothing_imported"] = True
        return render(request, "situation/import.html", context)

    if not validation.good:
        context["refusal"] = (
            "There are no filled-in polling units to import in this file."
        )
        context["nothing_imported"] = True
        return render(request, "situation/import.html", context)

    force = bool(request.POST.get("force"))
    context["force"] = force
    try:
        with transaction.atomic():
            report = import_ward_results(wanted, validation.good, force)
    except ImportFailed as exc:
        context["refusal"] = str(exc)
        context["nothing_imported"] = True
        return render(request, "situation/import.html", context)

    if isinstance(report, str):
        report = json.loads(report)
    report = report or {}
    added = int(report.get("added") or 0)
    updated = int(report.get("updated") or 0)
    requeued = int(report.get("requeued") or 0)
    context["report"] = {
        "added": added,
        "updated": updated,
        "requeued": requeued,
        "added_display": _fmt(added),
        "updated_display": _fmt(updated),
        "requeued_display": _fmt(requeued),
    }
    context["outcome"] = (
        f"Import finished: {_fmt(added)} added, {_fmt(updated)} updated."
    )
    if requeued:
        context["outcome"] += (
            f" {_fmt(requeued)} had already been verified or flagged and their "
            "figures changed, so they were sent back to be checked again."
        )
    return render(request, "situation/import.html", context)


# ---------------------------------------------------------------------------
# Export and template downloads
# ---------------------------------------------------------------------------


def _safe_slug(name: str) -> str:
    value = re.sub(r"[^A-Za-z0-9._ -]+", "-", name or "").strip(" .-")
    return value or "election"


def _include_missing(request) -> bool:
    return str(request.GET.get("include_missing", "")).lower() in {
        "1",
        "true",
        "on",
        "yes",
    }


def _download(data: bytes, filename: str, content_type: str) -> HttpResponse:
    response = HttpResponse(data, content_type=content_type)
    response["Content-Disposition"] = f'attachment; filename="{filename}"'
    response["X-Content-Type-Options"] = "nosniff"
    return response


XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@require_GET
@role_required("admin")
@_database_errors
def situation_export(request):
    elections = _elections()
    try:
        chosen = int(request.GET.get("election") or 0)
    except (TypeError, ValueError):
        chosen = 0
    if not chosen and elections:
        chosen = elections[0]["id"]
    missing = _include_missing(request)
    wanted_format = request.GET.get("format")

    if wanted_format in ("xlsx", "csv") and chosen:
        url = reverse(f"situation_export_{wanted_format}", args=[chosen])
        if missing:
            url += "?include_missing=1"
        return redirect(url)

    return render(
        request,
        "situation/export.html",
        {
            "elections": elections,
            "chosen": chosen,
            "include_missing": missing,
            "section": "export",
        },
    )


def _election_for_download(eid: int):
    return one(
        "select id, name, election_type, election_date, is_locked from elections "
        "where id = %s",
        [eid],
    )


@require_GET
@role_required("admin")
@_database_errors
def situation_template(request, eid: int):
    election = _election_for_download(eid)
    if election is None:
        return _not_found(request, "That election could not be found.")

    acronyms = [party["acronym"] for party in _parties()]
    if export_service.template_rows(eid):
        data = export_service.template_workbook(eid, acronyms)
    else:
        # An election with no polling units still gets a usable, if empty, sheet
        # rather than a server error.
        data = write_workbook(
            rows=[ward_headings(acronyms)], sheet_name="Template"
        )
    return _download(data, "Election - template.xlsx", XLSX_MIME)


@require_GET
@role_required("admin")
@_database_errors
def situation_export_xlsx(request, eid: int):
    election = _election_for_download(eid)
    if election is None:
        return _not_found(request, "That election could not be found.")
    acronyms = [party["acronym"] for party in _parties()]
    data = export_service.export_workbook(
        eid, acronyms, include_missing=_include_missing(request)
    )
    return _download(
        data,
        f"Results - {_safe_slug(election['name'])}.xlsx",
        XLSX_MIME,
    )


@require_GET
@role_required("admin")
@_database_errors
def situation_export_csv(request, eid: int):
    election = _election_for_download(eid)
    if election is None:
        return _not_found(request, "That election could not be found.")

    acronyms = [party["acronym"] for party in _parties()]
    headings = [
        "State",
        "LGA",
        "Ward",
        "DELIM",
        "PU",
        "NO OF REG. VOTERS",
        "STATUS",
        "NOTE",
        "NO. ACCREDITED VOTERS",
        *acronyms,
        "VALID VOTERS",
        "REJECT VOTERS",
        "TOTAL VOTER CAST",
        "CHECK FOR OVER VOTING",
    ]
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(headings)
    for row in export_service.export_rows(eid, _include_missing(request)):
        votes = row.get("party_votes") or {}
        if isinstance(votes, str):
            votes = json.loads(votes or "{}")
        check = None
        if (
            row.get("total_votes_cast") is not None
            and row.get("accredited_voters") is not None
        ):
            check = row["total_votes_cast"] - row["accredited_voters"]
        writer.writerow(
            [
                row["state"],
                row["lga"],
                row["ward"],
                row["pu_code"],
                row["pu_name"],
                row.get("registered_voters"),
                row["status"],
                row.get("flag_reason") or "",
                row.get("accredited_voters")
                if row.get("accredited_voters") is not None
                else "",
                *[votes.get(acronym, "") for acronym in acronyms],
                row.get("valid_votes") if row.get("valid_votes") is not None else "",
                row.get("rejected_votes")
                if row.get("rejected_votes") is not None
                else "",
                row.get("total_votes_cast")
                if row.get("total_votes_cast") is not None
                else "",
                check if check is not None else "",
            ]
        )
    data = buffer.getvalue().encode("utf-8-sig")
    return _download(
        data,
        f"Results - {_safe_slug(election['name'])}.csv",
        "text/csv; charset=utf-8",
    )
