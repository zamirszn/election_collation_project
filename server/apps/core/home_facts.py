"""Static facts shown on the homepage.

Ported from the old web homepage's ``electionFacts.js`` so the content stays in
one reviewable place. Nothing here queries the database; the live track count
remains in ``apps.core.views._track_context``.

Last reviewed: 4 October 2026.
Dates follow INEC's revised timetable of 26 February 2026, issued after the
Electoral Act 2026 replaced the 2022 Act.
Counts (polling units, wards, LGAs, register) are INEC's published figures for
the 2023 general election. The certified 2027 register is not out yet, so do
not replace the 2023 numbers with estimates.
"""

from __future__ import annotations

from datetime import date

LAST_REVIEWED = "4 October 2026"

NEXT_ELECTIONS = [
    {
        "key": "national",
        "label": "Presidential and National Assembly elections",
        "date": "2027-01-16",
        "long": "Saturday 16 January 2027",
    },
    {
        "key": "state",
        "label": "Governorship and State Houses of Assembly elections",
        "date": "2027-02-06",
        "long": "Saturday 6 February 2027",
    },
]

NATIONAL_NUMBERS = [
    {
        "value": "36 + FCT",
        "label": "States and the Federal Capital Territory",
        "note": "Thirty-six states plus Abuja.",
    },
    {
        "value": "774",
        "label": "Local government areas",
        "note": "Each has its own LGA collation centre.",
    },
    {
        "value": "8,809",
        "label": "Wards (INEC calls them registration areas)",
        "note": "Ward collation is the first step above the polling unit.",
    },
    {
        "value": "176,846",
        "label": "Polling units",
        "note": "Raised from 119,973 after INEC converted voting points in 2021.",
    },
    {
        "value": "93,469,008",
        "label": "Registered voters in the 2023 register",
        "note": "A new certified register will be published before the 2027 elections.",
    },
]

OFFICES = [
    {
        "office": "President",
        "contest": "1 national contest",
        "decided": (
            "The most votes, plus at least 25% of the votes in at least "
            "two-thirds of the 36 states and the FCT."
        ),
        "term": "Four years, two terms at most",
    },
    {
        "office": "Senate",
        "contest": "109 seats: 3 for each state, 1 for the FCT",
        "decided": "The most votes in the senatorial district.",
        "term": "Four years",
    },
    {
        "office": "House of Representatives",
        "contest": "360 seats, one per federal constituency",
        "decided": "The most votes in the federal constituency.",
        "term": "Four years",
    },
    {
        "office": "Governor",
        "contest": (
            "36 states. 28 vote with the general election, 8 hold their own "
            "off-cycle polls"
        ),
        "decided": (
            "The most votes, plus at least 25% of the votes in at least "
            "two-thirds of the LGAs in the state."
        ),
        "term": "Four years, two terms at most",
    },
    {
        "office": "State House of Assembly",
        "contest": "One seat per state constituency",
        "decided": "The most votes in the state constituency.",
        "term": "Four years",
    },
]

OFF_CYCLE_STATES = "Anambra, Bayelsa, Edo, Ekiti, Imo, Kogi, Ondo and Osun"

# Oldest first. ``date`` is the day it happens or happened.
TIMELINE = [
    {
        "date": "2026-02-18",
        "title": "Electoral Act 2026 signed",
        "detail": (
            "President Tinubu signed the new Act, which replaced the Electoral "
            "Act 2022 and changed several statutory timelines."
        ),
    },
    {
        "date": "2026-02-26",
        "title": "INEC issues a revised timetable",
        "detail": (
            "Presidential polls moved from 20 February to 16 January 2027. "
            "Governorship polls moved from 6 March to 6 February 2027."
        ),
    },
    {
        "date": "2026-06-20",
        "title": "Ekiti governorship election",
        "detail": (
            "An off-cycle poll across 2,445 polling units, with 1,059,360 "
            "registered voters."
        ),
    },
    {
        "date": "2026-08-15",
        "title": "Osun governorship election",
        "detail": "Moved by one week from 8 August. Also off-cycle.",
    },
    {
        "date": "2026-08-19",
        "title": "Presidential and National Assembly campaigns open",
        "detail": "Campaigns must end 24 hours before polling day.",
    },
    {
        "date": "2027-01-16",
        "title": "Presidential and National Assembly elections",
        "detail": (
            "Voting, counting and collation for the President, the Senate and "
            "the House of Representatives."
        ),
    },
    {
        "date": "2027-02-06",
        "title": "Governorship and State Houses of Assembly elections",
        "detail": (
            "The 28 states that vote with the general election choose their "
            "governors and assemblies."
        ),
    },
]

# Form chain from the polling unit to the national declaration.
COLLATION_CHAIN = [
    {
        "level": "Polling unit",
        "form": "EC8A",
        "who": "Presiding Officer",
        "what": (
            "Counts the ballots in public, writes the figures on the sheet, "
            "and party agents sign it. The sheet is also uploaded to INEC’s "
            "result viewing portal (IReV)."
        ),
    },
    {
        "level": "Ward",
        "form": "EC8B",
        "who": "Ward Collation Officer",
        "what": "Adds up the polling unit sheets of the ward.",
    },
    {
        "level": "Local government",
        "form": "EC8C",
        "who": "LGA Collation Officer",
        "what": "Adds up the ward results of the LGA.",
    },
    {
        "level": "State",
        "form": "EC8D",
        "who": "State Collation Officer",
        "what": "Adds up the LGA results of the state.",
    },
    {
        "level": "National",
        "form": "EC8E",
        "who": "Returning Officer",
        "what": "For the presidential election, the national result is declared on this form.",
    },
]

TECHNOLOGY = [
    {
        "name": "Permanent Voter Card (PVC)",
        "detail": (
            "The card that proves registration. The Electoral Act 2026 requires "
            "INEC to offer a replacement PVC to a voter whose card is lost, "
            "damaged or defaced."
        ),
    },
    {
        "name": "BVAS (Bimodal Voter Accreditation System)",
        "detail": (
            "A handheld device that checks the voter's fingerprint or face "
            "against the register before they are allowed to vote."
        ),
    },
    {
        "name": "IReV (INEC Result Viewing portal)",
        "detail": (
            "After the count, the result sheet is scanned and uploaded so "
            "anyone can compare it with what is announced at each collation "
            "level."
        ),
    },
]

# Presidential election of 25 February 2023, as declared by INEC on 1 March 2023.
RESULTS_2023 = {
    "registered": 93469008,
    "rows": [
        {"candidate": "Bola Tinubu", "party": "APC", "votes": 8794726, "share": "36.61%"},
        {"candidate": "Atiku Abubakar", "party": "PDP", "votes": 6984520, "share": "29.07%"},
        {"candidate": "Peter Obi", "party": "LP", "votes": 6101533, "share": "25.40%"},
        {"candidate": "Rabiu Kwankwaso", "party": "NNPP", "votes": 1496687, "share": "6.23%"},
    ],
}


def days_until(iso_date: str, today: date | None = None) -> int:
    """Whole days from ``today`` to a YYYY-MM-DD date; negative once passed."""
    target = date.fromisoformat(iso_date)
    return (target - (today or date.today())).days


def _relative_days(days: int) -> str:
    if days > 1:
        return f"{days:,} days to go"
    if days == 1:
        return "Tomorrow"
    if days == 0:
        return "Today"
    return f"Held {abs(days):,} days ago"


def home_facts_context(today: date | None = None) -> dict:
    """Context for the homepage's static reference sections.

    The calendar status (Done / Next / Upcoming) is worked out on the server so
    the page needs no JavaScript and the markers move on their own as dates
    pass. ``today`` is injectable for tests.
    """
    today = today or date.today()

    next_elections = []
    for election in NEXT_ELECTIONS:
        days = days_until(election["date"], today)
        next_elections.append(
            {**election, "days": days, "relative": _relative_days(days)}
        )

    timeline = []
    next_marked = False
    for item in TIMELINE:
        days = days_until(item["date"], today)
        if days < 0:
            status = "Done"
        elif not next_marked:
            status = "Next"
            next_marked = True
        else:
            status = "Upcoming"
        timeline.append({**item, "status": status})

    return {
        "home_facts": {
            "last_reviewed": LAST_REVIEWED,
            "next_elections": next_elections,
            "national_numbers": NATIONAL_NUMBERS,
            "offices": OFFICES,
            "off_cycle_states": OFF_CYCLE_STATES,
            "collation_chain": COLLATION_CHAIN,
            "technology": TECHNOLOGY,
            "timeline": timeline,
            "results_2023": RESULTS_2023,
        }
    }
