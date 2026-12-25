"""Public, no-login result pages.

Every query in this module reads either a ``public_*`` view or the reference
tables the public is allowed to see (elections, parties, states, lgas, wards,
polling_units). The console figure views that carry flagged rows and
over-voting counts are deliberately never touched here.
"""

from __future__ import annotations

from urllib.parse import urlencode

from django.http import Http404
from django.shortcuts import render
from django.urls import reverse
from django.views.decorators.http import require_GET

from apps.core.db import one, rows

MODE_VERIFIED = "verified"
MODE_REPORTED = "reported"

# One block per drill-down level. The table and column names are fixed strings
# from this dictionary, never user input.
AREA_LEVELS = {
    "state": {
        "own_view": "public_state_figures",
        "own_key": "state_id",
        "child_view": "public_lga_figures",
        "child_filter": "state_id",
        "child_key": "lga_id",
        "child_name": "lga_name",
        "child_order": "lga_name, lga_id",
        "child_level": "lga",
        "child_label": "Local governments",
        "child_url": "public_lga",
        "place_noun": "state",
        "empty_children": (
            "No local governments in this state have polling units in this election."
        ),
    },
    "lga": {
        "own_view": "public_lga_figures",
        "own_key": "lga_id",
        "child_view": "public_ward_figures",
        "child_filter": "lga_id",
        "child_key": "ward_id",
        "child_name": "ward_name",
        "child_order": "ward_name, ward_id",
        "child_level": "ward",
        "child_label": "Wards",
        "child_url": "public_ward",
        "place_noun": "local government",
        "empty_children": (
            "No wards in this local government have polling units in this election."
        ),
    },
    "ward": {
        "own_view": "public_ward_figures",
        "own_key": "ward_id",
        "child_view": "public_pu_figures",
        "child_filter": "ward_id",
        "child_key": "polling_unit_id",
        "child_name": "pu_name",
        "child_order": "pu_code, polling_unit_id",
        "child_level": "pu",
        "child_label": "Polling units",
        "child_url": "public_pu",
        "place_noun": "ward",
        "empty_children": (
            "No results have been published for polling units in this ward yet."
        ),
    },
}


def _positive_int(value):
    """Return a positive int, or None for anything that is not one."""
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def _mode(request):
    """Verified is the default; ``?m=reported`` asks for every reported figure."""
    return MODE_REPORTED if request.GET.get("m") == MODE_REPORTED else MODE_VERIFIED


def _query(eid=None, mode=MODE_VERIFIED):
    params = []
    if eid is not None:
        params.append(("e", eid))
    if mode == MODE_REPORTED:
        params.append(("m", MODE_REPORTED))
    return f"?{urlencode(params)}" if params else ""


def _elections():
    return rows(
        """
        select id, name, election_type, election_date
        from elections
        order by election_date desc nulls last, id desc
        """
    )


def _resolve_election(request, elections):
    """Use ``?e=<id>`` when it names a real election, else the newest one."""
    wanted = _positive_int(request.GET.get("e"))
    if wanted is not None:
        for election in elections:
            if election["id"] == wanted:
                return wanted
    return elections[0]["id"] if elections else None


def _election(eid):
    if eid is None:
        return None
    return one(
        """
        select id, name, election_type, election_date
        from elections
        where id = %s
        """,
        [eid],
    )


def _turnout(cast, registered, pus_with_register):
    if cast is None or not registered or not pus_with_register:
        return None
    return round(cast * 100.0 / registered, 1)


def _apply_mode(figure, mode):
    """Add the reported-or-verified figures the page has asked for.

    The public aggregate views carry both twins, so the switch moves every
    figure rather than only the party votes.
    """
    verified = mode == MODE_VERIFIED
    figure["shown_accredited_voters"] = (
        figure["verified_accredited_voters"] if verified else figure["accredited_voters"]
    )
    figure["shown_valid_votes"] = (
        figure["verified_valid_votes"] if verified else figure["valid_votes"]
    )
    figure["shown_rejected_votes"] = (
        figure["verified_rejected_votes"] if verified else figure["rejected_votes"]
    )
    figure["shown_total_votes_cast"] = (
        figure["verified_total_votes_cast"]
        if verified
        else figure["total_votes_cast"]
    )
    figure["shown_pus"] = figure["verified_pus"] if verified else figure["reported_pus"]
    # A zero register is not the same as "no register published". The views
    # expose the count of units with a register so the pages can say so.
    figure["registered_available"] = bool(figure.get("pus_with_register"))
    figure["turnout"] = _turnout(
        figure["shown_total_votes_cast"],
        figure.get("registered_voters"),
        figure.get("pus_with_register"),
    )
    figure["show_turnout"] = figure["turnout"] is not None
    return figure


def _party_totals_for_election(eid, mode):
    data = rows(
        """
        select p.id, p.acronym, p.name, p.color,
               coalesce(t.votes, 0)::bigint as votes,
               coalesce(t.verified_votes, 0)::bigint as verified_votes
        from parties p
        left join election_totals t
               on t.party_id = p.id and t.election_id = %s
        order by p.acronym
        """,
        [eid],
    )
    return _shape_party_totals(data, mode)


# The roll-up view and its area key for each drill-down level. The names are
# fixed strings from this dictionary, never user input.
_AREA_TOTALS = {
    "state": ("state_totals", "state_id"),
    "lga": ("lga_totals", "lga_id"),
    "ward": ("ward_totals", "ward_id"),
}


def _party_totals_for_area(level, pk, eid, mode):
    """Votes by party for one state, LGA or ward in one election."""
    view, key = _AREA_TOTALS[level]
    data = rows(
        f"""
        select p.id, p.acronym, p.name, p.color,
               coalesce(t.votes, 0)::bigint as votes,
               coalesce(t.verified_votes, 0)::bigint as verified_votes
        from parties p
        left join {view} t
               on t.party_id = p.id and t.election_id = %s and t.{key} = %s
        order by p.acronym
        """,
        [eid, pk],
    )
    return _shape_party_totals(data, mode)


def _shape_party_totals(data, mode):
    total = 0
    for party in data:
        party["shown_votes"] = (
            party["verified_votes"] if mode == MODE_VERIFIED else party["votes"]
        )
        total += party["shown_votes"]
    for party in data:
        party["share"] = (
            round(party["shown_votes"] * 100.0 / total, 1) if total else None
        )
    return [party for party in data if party["shown_votes"] > 0], total


# ---------------------------------------------------------------------------
# Chart data
#
# The tables stay the source of truth and the no-JS fallback; these helpers
# only build the plain JSON that ``static/js/charts.js`` passes to the vendored
# Chart.js (4.4.7). A chart is only described when there is something to
# compare: zero data or a single party/child becomes a plain note, so the
# templates never emit an empty canvas.
# ---------------------------------------------------------------------------


def _fmt_count(value) -> str:
    return f"{int(value or 0):,}"


def _party_chart(parties) -> dict:
    rows = []
    for party in parties or []:
        votes = int(party.get("shown_votes") or party.get("votes") or 0)
        if votes > 0:
            rows.append((party, votes))
    if not rows:
        return {
            "kind": "note",
            "note": "No party votes have been published here yet, so there is "
            "nothing to chart.",
        }
    rows.sort(key=lambda item: (-item[1], str(item[0].get("acronym") or "")))
    if len(rows) == 1:
        party, votes = rows[0]
        return {
            "kind": "note",
            "note": f"Only one party has published votes here: "
            f"{party['acronym']} with {_fmt_count(votes)} votes.",
        }

    labels = [str(party["acronym"]) for party, _ in rows]
    values = [votes for _, votes in rows]
    colors = [party.get("color") or "#64748b" for party, _ in rows]
    summary = "; ".join(
        f"{party['acronym']} {_fmt_count(votes)}" for party, votes in rows[:6]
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
            "datasets": [
                {"label": "Votes", "data": values, "colors": colors}
            ],
            "index_axis": "y",
            "stacked": False,
            "unit": "votes",
        },
    }


def _child_votes_chart(
    rows, name_key, value_key, child_label, child_noun, meta_fn
):
    """Votes cast per child area, highest first, top 12.

    Returns ``None`` when there are no child rows at all; a plain note when
    rows exist but none has a positive figure or only one does.
    """
    if not rows:
        return None
    items = []
    for row in rows:
        value = int(row.get(value_key) or 0)
        if value > 0:
            items.append((value, row))
    if not items:
        return {
            "kind": "note",
            "note": f"No votes have been cast in these {child_label.lower()} "
            "yet, so there is nothing to chart.",
        }
    items.sort(
        key=lambda item: (-item[0], str(item[1].get(name_key) or ""))
    )
    if len(items) == 1:
        value, row = items[0]
        return {
            "kind": "note",
            "note": f"Only one {child_noun} has votes recorded so far: "
            f"{row.get(name_key)} ({_fmt_count(value)} votes cast).",
        }

    total = len(items)
    shown = items[:12]
    labels = [str(row.get(name_key) or "") for _, row in shown]
    values = [value for value, _ in shown]
    meta = [meta_fn(row) for _, row in shown]
    notes = []
    if total > len(shown):
        notes.append(
            f"Showing the top {len(shown)} of {total} {child_label.lower()} "
            "by votes cast."
        )
    leader = "; ".join(
        f"{row.get(name_key)} {_fmt_count(value)}" for value, row in shown[:5]
    )
    plural = child_label.lower()
    return {
        "kind": "chart",
        "script_id": "child-chart-data",
        "title": f"Votes cast by {child_noun}",
        "aria_label": f"Bar chart of votes cast by {child_noun}, highest "
        f"first: {leader}. {plural.capitalize()} with no votes cast are not "
        "shown.",
        "height": min(560, max(240, len(shown) * 32 + 90)),
        "note": " ".join(notes),
        "data": {
            "labels": labels,
            "datasets": [
                {"label": "Votes cast", "data": values, "color": "#0f6b43"}
            ],
            "meta": meta,
            "index_axis": "y",
            "stacked": False,
            "unit": "votes",
        },
    }


def _area_child_chart(children, config, level) -> dict | None:
    if not children:
        return None
    child_level = config["child_level"]
    value_key = (
        "total_votes_cast" if child_level == "pu" else "shown_total_votes_cast"
    )
    if child_level == "pu":
        def meta_fn(row):
            return f"PU code {row.get('pu_code') or '—'}"
    else:
        def meta_fn(row):
            return (
                f"{_fmt_count(row.get('reported_pus'))} of "
                f"{_fmt_count(row.get('total_pus'))} polling units reported"
            )
    return _child_votes_chart(
        children,
        "display_name",
        value_key,
        config["child_label"],
        {"lga": "local government", "ward": "ward", "pu": "polling unit"}[
            child_level
        ],
        meta_fn,
    )


def _election_child_chart(lgas) -> dict | None:
    def meta_fn(row):
        return (
            f"{_fmt_count(row.get('reported_pus'))} of "
            f"{_fmt_count(row.get('total_pus'))} polling units reported"
        )

    return _child_votes_chart(
        lgas,
        "lga_name",
        "shown_total_votes_cast",
        "Local governments",
        "local government",
        meta_fn,
    )


@require_GET
def results_index(request):
    figures = rows(
        """
        select election_id, name, election_type, election_date,
               total_pus, reported_pus, verified_pus
        from public_election_figures
        order by election_date desc nulls last, name
        """
    )
    totals = {
        row["election_id"]: row
        for row in rows(
            """
            select election_id,
                   coalesce(sum(votes), 0)::bigint as votes,
                   coalesce(sum(verified_votes), 0)::bigint as verified_votes
            from election_totals
            group by election_id
            """
        )
    }
    for figure in figures:
        figure.update(totals.get(figure["election_id"], {"votes": 0, "verified_votes": 0}))

    return render(
        request,
        "public/results_list.html",
        {"section": "results", "elections": figures},
    )


@require_GET
def election_results(request, eid):
    election = one(
        "select * from public_election_figures where election_id = %s",
        [eid],
    )
    if election is None:
        raise Http404("Election not found")

    mode = _mode(request)
    _apply_mode(election, mode)

    lgas = rows(
        """
        select *
        from public_lga_figures
        where election_id = %s
        order by state_name, lga_name, lga_id
        """,
        [eid],
    )
    for lga in lgas:
        _apply_mode(lga, mode)

    parties, party_total = _party_totals_for_election(eid, mode)
    has_reports = any(lga["reported_pus"] > 0 for lga in lgas)

    return render(
        request,
        "public/election.html",
        {
            "section": "results",
            "eid": eid,
            "election": election,
            "mode": mode,
            "mode_verified_url": reverse("public_election", args=[eid]),
            "mode_reported_url": (
                reverse("public_election", args=[eid]) + "?m=reported"
            ),
            "lgas": lgas,
            "has_reports": has_reports,
            "parties": parties,
            "party_total": party_total,
            "party_chart": _party_chart(parties),
            "child_chart": _election_child_chart(lgas),
        },
    )


@require_GET
def election_figures_block(request, eid):
    election = one(
        "select * from public_election_figures where election_id = %s",
        [eid],
    )
    if election is None:
        raise Http404("Election not found")

    mode = _mode(request)
    _apply_mode(election, mode)
    parties, party_total = _party_totals_for_election(eid, mode)

    return render(
        request,
        "public/partials/_election_figures.html",
        {
            "election": election,
            "mode": mode,
            "parties": parties,
            "party_total": party_total,
            "party_chart": _party_chart(parties),
        },
    )


def _place(level, pk):
    if level == "state":
        return one("select id, name from states where id = %s", [pk])
    if level == "lga":
        return one(
            """
            select l.id, l.name, s.id as state_id, s.name as state_name
            from lgas l
            join states s on s.id = l.state_id
            where l.id = %s
            """,
            [pk],
        )
    return one(
        """
        select w.id, w.name,
               l.id as lga_id, l.name as lga_name,
               s.id as state_id, s.name as state_name
        from wards w
        join lgas l on l.id = w.lga_id
        join states s on s.id = l.state_id
        where w.id = %s
        """,
        [pk],
    )


def _crumbs(level, place, eid, mode):
    query = _query(eid, mode)
    crumbs = [
        {"label": "All results", "url": f"{reverse('public_results')}{query}"},
    ]
    if level in ("lga", "ward"):
        crumbs.append(
            {
                "label": place["state_name"],
                "url": f"{reverse('public_state', args=[place['state_id']])}{query}",
            }
        )
    if level == "ward":
        crumbs.append(
            {
                "label": place["lga_name"],
                "url": f"{reverse('public_lga', args=[place['lga_id']])}{query}",
            }
        )
    crumbs.append({"label": place["name"]})
    return crumbs


def _area(request, level, pk):
    config = AREA_LEVELS[level]
    place = _place(level, pk)
    if place is None:
        raise Http404("Area not found")

    elections = _elections()
    eid = _resolve_election(request, elections)
    election = _election(eid)
    mode = _mode(request)
    query = _query(eid, mode)

    figures = None
    children = []
    parties: list = []
    party_total = 0
    if eid is not None:
        figures = one(
            f"select * from {config['own_view']} "
            f"where election_id = %s and {config['own_key']} = %s",
            [eid, pk],
        )
        if figures is not None:
            _apply_mode(figures, mode)

        parties, party_total = _party_totals_for_area(level, pk, eid, mode)

        children = rows(
            f"select * from {config['child_view']} "
            f"where election_id = %s and {config['child_filter']} = %s "
            f"order by {config['child_order']}",
            [eid, pk],
        )
        for child in children:
            child["display_name"] = child[config["child_name"]]
            child["link_url"] = (
                reverse(config["child_url"], args=[child[config["child_key"]]]) + query
            )
            if config["child_level"] != "pu":
                _apply_mode(child, mode)

    base = reverse(f"public_{level}", args=[pk])
    return render(
        request,
        "public/area.html",
        {
            "section": "results",
            "level": level,
            "pk": pk,
            "place": place,
            "place_noun": config["place_noun"],
            "elections": elections,
            "eid": eid,
            "election": election,
            "mode": mode,
            "area_qs": query,
            "mode_verified_url": base + _query(eid, MODE_VERIFIED),
            "mode_reported_url": base + _query(eid, MODE_REPORTED),
            "figures": figures,
            "figures_block_name": f"public_{level}_figures_block",
            "parties": parties,
            "party_total": party_total,
            "party_chart": _party_chart(parties),
            "child_chart": (
                _area_child_chart(children, config, level) if eid is not None else None
            ),
            "children": children,
            "child_label": config["child_label"],
            "child_level": config["child_level"],
            "empty_children": config["empty_children"],
            "has_child_reports": any(
                child.get("reported_pus", 0) > 0 for child in children
            ),
            "crumbs": _crumbs(level, place, eid, mode),
        },
    )


@require_GET
def state_results(request, pk):
    return _area(request, "state", pk)


@require_GET
def lga_results(request, pk):
    return _area(request, "lga", pk)


@require_GET
def ward_results(request, pk):
    return _area(request, "ward", pk)


@require_GET
def state_figures_block(request, pk):
    return _area_figures_block(request, "state", pk)


@require_GET
def lga_figures_block(request, pk):
    return _area_figures_block(request, "lga", pk)


@require_GET
def ward_figures_block(request, pk):
    return _area_figures_block(request, "ward", pk)


def _area_figures_block(request, level, pk):
    config = AREA_LEVELS[level]
    place = _place(level, pk)
    if place is None:
        raise Http404("Area not found")

    eid = _resolve_election(request, _elections())
    mode = _mode(request)
    figures = None
    parties: list = []
    party_total = 0
    if eid is not None:
        figures = one(
            f"select * from {config['own_view']} "
            f"where election_id = %s and {config['own_key']} = %s",
            [eid, pk],
        )
        if figures is not None:
            _apply_mode(figures, mode)
        parties, party_total = _party_totals_for_area(level, pk, eid, mode)

    return render(
        request,
        "public/partials/_area_figures.html",
        {
            "place": place,
            "place_noun": config["place_noun"],
            "level": level,
            "mode": mode,
            "figures": figures,
            "parties": parties,
            "party_total": party_total,
            "party_chart": _party_chart(parties),
        },
    )


@require_GET
def pu_detail(request, pk):
    unit = one(
        """
        select pu.id, pu.pu_code, pu.name, pu.registered_voters,
               w.id as ward_id, w.name as ward_name,
               l.id as lga_id, l.name as lga_name,
               s.id as state_id, s.name as state_name
        from polling_units pu
        join wards w on w.id = pu.ward_id
        join lgas l on l.id = w.lga_id
        join states s on s.id = l.state_id
        where pu.id = %s
        """,
        [pk],
    )
    if unit is None:
        raise Http404("Polling unit not found")

    elections = _elections()
    eid = _resolve_election(request, elections)
    election = _election(eid)
    mode = _mode(request)
    query = _query(eid, mode)

    figures = None
    parties = []
    party_total = 0
    status_label = "Awaiting result"
    status_note = "No election is available yet."
    turnout = None

    if eid is not None:
        figures = one(
            """
            select *
            from public_pu_figures
            where election_id = %s and polling_unit_id = %s
            """,
            [eid, pk],
        )
        reported = one(
            """
            select verified
            from pu_status
            where election_id = %s and polling_unit_id = %s
            """,
            [eid, pk],
        )

        if figures is not None:
            status_label = "Published result"
            if reported and reported["verified"]:
                status_note = "This result has been verified and is published."
            else:
                status_note = "This result is published. It has not been verified yet."

            party_rows = rows(
                """
                select p.id, p.acronym, p.name, p.color,
                       coalesce(pv.votes, 0)::bigint as votes
                from parties p
                left join public_pu_party_votes pv
                       on pv.party_id = p.id
                      and pv.election_id = %s
                      and pv.polling_unit_id = %s
                order by p.acronym
                """,
                [eid, pk],
            )
            party_total = sum(row["votes"] for row in party_rows)
            for party in party_rows:
                party["share"] = (
                    round(party["votes"] * 100.0 / party_total, 1)
                    if party_total
                    else None
                )
            parties = [party for party in party_rows if party["votes"] > 0]

            registered = unit["registered_voters"]
            if registered is not None and registered > 0:
                turnout = round(
                    figures["total_votes_cast"] * 100.0 / registered, 1
                )
        elif reported is not None:
            status_label = "Reported result"
            status_note = (
                "A result has been reported for this polling unit but is not yet "
                "published under this election's public visibility setting."
            )
        else:
            status_label = "Awaiting result"
            status_note = "No result has been reported for this polling unit yet."

    crumbs = [
        {"label": "All results", "url": f"{reverse('public_results')}{query}"},
        {
            "label": unit["state_name"],
            "url": f"{reverse('public_state', args=[unit['state_id']])}{query}",
        },
        {
            "label": unit["lga_name"],
            "url": f"{reverse('public_lga', args=[unit['lga_id']])}{query}",
        },
        {
            "label": unit["ward_name"],
            "url": f"{reverse('public_ward', args=[unit['ward_id']])}{query}",
        },
    ]

    return render(
        request,
        "public/pu.html",
        {
            "section": "results",
            "unit": unit,
            "elections": elections,
            "eid": eid,
            "election": election,
            "mode": mode,
            "pu_qs": query,
            "crumbs": crumbs,
            "figures": figures,
            "parties": parties,
            "party_total": party_total,
            "party_chart": _party_chart(parties),
            "registered_available": unit["registered_voters"] is not None,
            "turnout": turnout,
            "show_turnout": turnout is not None,
            "status_label": status_label,
            "status_note": status_note,
        },
    )


@require_GET
def incidents(request):
    elections = _elections()
    eid = _resolve_election(request, elections)
    election = _election(eid)

    feed = []
    if eid is not None:
        feed = rows(
            """
            select id, election_id, polling_unit_id, category, severity,
                   description, occurred_at, pu_code, pu_name,
                   ward_id, ward_name, lga_id, lga_name, state_id, state_name
            from public_confirmed_incidents
            where election_id = %s
            order by occurred_at desc nulls last, id desc
            """,
            [eid],
        )

    return render(
        request,
        "public/incidents.html",
        {
            "section": "incidents",
            "elections": elections,
            "eid": eid,
            "election": election,
            "incidents": feed,
        },
    )
