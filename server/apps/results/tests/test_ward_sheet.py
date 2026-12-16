"""Tests for the owner's ward sheet: the shape this app hands out as a template
and reads back as an import, and the round trip between the two.

Ported from ``apps/web/src/lib/wardSheet.test.mjs``.

The shape is taken from ``EKEREMOR.xlsx``, the LGA workbook the owner sent on
2026-10-15 — one tab per ward, headings on one row, a row per polling unit, a
totals row at the bottom.  What is worth testing is not that the columns are
spelled a particular way but that a sheet built here survives being written,
re-read and validated: the headings have to be recognised by the alias table in
:mod:`apps.results.xlsx_io`, not merely to look right, and a formula pointing at
the wrong column would produce a plausible number rather than an error.

The blank template is tested as a case in its own right.  It is the file an admin
downloads and uploads back, sometimes without filling anything in, and it must
import nothing while reporting nothing wrong.
"""

from apps.results.import_rows import validate_rows, validate_workbook
from apps.results.ward_sheet import (
    HEAD_LEFT,
    HEAD_RIGHT,
    SUMMARY_LABEL,
    ward_headings,
    ward_sheet,
    ward_sheet_workbook,
    ward_sheets,
)
from apps.results.xlsx_io import GridRecords, read_workbook, records_from_grid, write_workbook

ACRONYMS = ["ADC", "APC", "LP", "PDP"]


def unit(number, ward="TARAKIRI", lga="Akwanga"):
    return {
        "pu_code": f"06-02-01-{number:03d}",
        "pu_name": f"Unit {number}",
        "ward": ward,
        "lga": lga,
        "state": "Nasarawa",
        "registered_voters": 500 + number,
    }


UNITS = [unit(number) for number in (1, 2, 3)]


def _read_back(sheets):
    """Everything the importer sees: written, read, normalised, validated."""
    data = write_workbook(sheets=sheets)
    read = read_workbook(data)
    out = []
    for sheet in read:
        records = records_from_grid(sheet.rows, ACRONYMS)
        out.append(GridRecords(sheet.name, records.headers, records.rows))
    return out


# ---------------------------------------------------------------------------
# the headings


def test_the_headings():
    head = ward_headings(["ADC", "APC"])
    assert head == [*HEAD_LEFT, "ADC", "APC", *HEAD_RIGHT]
    assert head[:6] == [
        "S/N",
        "RA",
        "PU",
        "DELIM",
        "NO OF REG. VOTERS",
        "NO. ACCREDITED VOTERS",
    ]
    # DELIM is the code column and PU the name.
    assert head[3] == "DELIM" and head[2] == "PU"


# ---------------------------------------------------------------------------
# one ward -> one tab


def test_one_ward_one_tab():
    sheet = ward_sheet("TARAKIRI", UNITS, ACRONYMS)
    rows = sheet["rows"]

    assert sheet["name"] == "TARAKIRI"
    assert rows[0] == ward_headings(ACRONYMS)
    assert len(rows) == len(UNITS) + 2  # one per unit, plus the totals row
    assert rows[1][3] == "06-02-01-001"
    assert rows[3][1] == "TARAKIRI"  # the ward repeated on every row
    assert rows[1][4] == 501

    # Column letters, with four parties: G..J are the votes, K VALID VOTERS,
    # L REJECT VOTERS, M TOTAL VOTER CAST, N CHECK FOR OVER VOTING, F the
    # accredited figure.
    assert rows[1][10].f == "SUM(G2:J2)"
    assert rows[1][12].f == "K2+L2"
    assert rows[1][13].f == "M2-F2"

    totals = rows[-1]
    assert totals[3] == SUMMARY_LABEL
    assert totals[5].f == "SUM(F2:F4)"
    assert totals[6].f == "SUM(G2:G4)"
    # The figures the officer writes are left blank, never zeroed.
    assert rows[1][5] == "" and rows[1][6] == "" and rows[1][11] == ""

    empty = ward_sheet("TARAKIRI", [], ACRONYMS)
    assert len(empty["rows"]) == 1


# ---------------------------------------------------------------------------
# a downloaded template, uploaded back untouched


def test_a_downloaded_template_uploaded_back_untouched():
    sheets = _read_back([ward_sheet("TARAKIRI", UNITS, ACRONYMS)])
    assert not validate_rows(sheets[0].headers, sheets[0].rows, ACRONYMS).fatal

    result = validate_rows(sheets[0].headers, sheets[0].rows, ACRONYMS)
    assert result.unfilled == 3
    assert len(result.good) == 0
    assert len(result.errors) == 0
    assert result.totals == 1
    assert result.party_cols == ["adc", "apc", "lp", "pdp"]


# ---------------------------------------------------------------------------
# the same template after the officer fills it in


def test_the_same_template_after_the_officer_fills_it_in():
    # What Excel leaves behind: the figures typed in, and the sheet's own three
    # columns still formulas (our reader reads those as blank, which is why they
    # can be there at all).
    sheet = ward_sheet("TARAKIRI", UNITS, ACRONYMS)
    rows = [list(row) for row in sheet["rows"]]
    rows[1][5] = 600
    rows[1][6] = 200
    rows[1][7] = 150
    rows[1][8] = 80
    rows[1][9] = 0
    rows[1][11] = 12
    rows[2][5] = 0
    rows[2][6] = 0
    rows[2][7] = 0
    rows[2][8] = 0
    rows[2][9] = 0
    rows[2][11] = 0

    read = _read_back([{"name": "TARAKIRI", "rows": rows}])
    result = validate_rows(read[0].headers, read[0].rows, ACRONYMS)

    assert len(result.good) == 2, result.errors
    assert result.good[0].accredited_voters == 600
    assert result.good[0].rejected_votes == 12
    assert result.good[0].party_votes["APC"] == 150
    assert result.good[0].party_votes["PDP"] == 0
    assert result.good[1].accredited_voters == 0
    assert result.good[1].party_votes["ADC"] == 0
    assert result.unfilled == 1
    assert result.totals == 1


# ---------------------------------------------------------------------------
# a whole workbook, which is what an LGA actually is


def test_a_whole_workbook():
    units = [
        *[unit(int(u["pu_code"][-3:]), "TARAKIRI") for u in UNITS],
        {**unit(1, "OYIAKIRI I"), "pu_code": "06-02-02-001"},
        {**unit(2, "OYIAKIRI I"), "pu_code": "06-02-02-002"},
    ]
    sheets = ward_sheets(units, ACRONYMS)

    assert [sheet["name"] for sheet in sheets] == ["TARAKIRI", "OYIAKIRI I"]
    assert len(sheets[0]["rows"]) == 5 and len(sheets[1]["rows"]) == 4
    assert sheets[1]["rows"][1][1] == "OYIAKIRI I"

    # The same ward name in two LGAs is the case that has to stay two tabs, and
    # the case a caller disambiguates with the LGA in the tab name.
    split = ward_sheets(
        [
            unit(1, "CENTRAL", "Akwanga"),
            {**unit(2, "CENTRAL", "Karu"), "pu_code": "06-03-01-001"},
        ],
        ACRONYMS,
        tab_name=lambda u: f'{u["ward"]} ({u["lga"]})',
    )
    assert len(split) == 2 and split[0]["name"] == "CENTRAL (Akwanga)"

    read = _read_back(sheets)
    result = validate_workbook(read, ACRONYMS)
    assert not result.fatal
    assert [tab.name for tab in result.tabs] == ["TARAKIRI", "OYIAKIRI I"]
    assert result.unfilled == 5 and len(result.good) == 0
    assert result.party_cols == ["adc", "apc", "lp", "pdp"]


def test_ward_sheet_workbook_returns_a_readable_workbook():
    data = ward_sheet_workbook(UNITS, ACRONYMS)
    sheets = read_workbook(data)
    assert [sheet.name for sheet in sheets] == ["TARAKIRI"]
    assert sheets[0].rows[0][0] == "S/N"
