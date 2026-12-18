"""Exports and the collation template, built from the SQL functions.

`export_results` includes every status and says which one, so nothing is hidden
or mixed in silently. `election_result_template` is the election's own
register: one row per polling unit it covers, already carrying its code and
geography. Both functions refuse a caller who is not an admin, which is the
authorisation; this module only shapes the result.
"""

from __future__ import annotations

import json

from apps.core.db import rows
from apps.elections.models import Party

from .ward_sheet import ward_sheet_workbook
from .xlsx_io import write_workbook


def template_rows(election_id: int):
    return rows("select * from election_result_template(%s)", [election_id])


def export_rows(election_id: int, include_missing: bool = False):
    return rows("select * from export_results(%s, %s)", [election_id, bool(include_missing)])


def acronyms():
    return list(Party.objects.order_by("acronym").values_list("acronym", flat=True))


def template_workbook(election_id: int, party_acronyms=None, path=None):
    """The workbook an officer fills in: one tab per ward, live formulas."""
    units = [
        {
            "state": row["state"],
            "lga": row["lga"],
            "ward": row["ward"],
            "pu_code": row["pu_code"],
            "pu_name": row["pu_name"],
            "registered_voters": row["registered_voters"],
        }
        for row in template_rows(election_id)
    ]
    return ward_sheet_workbook(units, party_acronyms or acronyms(), path=path)


def export_workbook(election_id: int, party_acronyms=None, include_missing: bool = False, path=None):
    """Every unit with its status and figures, one flat sheet."""
    parties = list(party_acronyms or acronyms())
    headings = [
        "State", "LGA", "Ward", "DELIM", "PU", "NO OF REG. VOTERS",
        "STATUS", "NOTE",
        "NO. ACCREDITED VOTERS", *parties,
        "VALID VOTERS", "REJECT VOTERS", "TOTAL VOTER CAST", "CHECK FOR OVER VOTING",
    ]
    sheet_rows = [headings]
    for row in export_rows(election_id, include_missing):
        votes = row.get("party_votes") or {}
        # psycopg returns jsonb as text unless a decoder is registered.
        if isinstance(votes, str):
            votes = json.loads(votes or "{}")
        check = None
        if row.get("total_votes_cast") is not None and row.get("accredited_voters") is not None:
            check = row["total_votes_cast"] - row["accredited_voters"]
        sheet_rows.append(
            [
                row["state"], row["lga"], row["ward"], row["pu_code"], row["pu_name"],
                row.get("registered_voters"),
                row["status"], row.get("flag_reason") or "",
                row.get("accredited_voters") if row.get("accredited_voters") is not None else "",
                *[votes.get(acronym, "") for acronym in parties],
                row.get("valid_votes") if row.get("valid_votes") is not None else "",
                row.get("rejected_votes") if row.get("rejected_votes") is not None else "",
                row.get("total_votes_cast") if row.get("total_votes_cast") is not None else "",
                check if check is not None else "",
            ]
        )
    return write_workbook(rows=sheet_rows, sheet_name="Results", path=path)
