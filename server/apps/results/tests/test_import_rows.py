"""Tests for the rules that decide which rows of an uploaded sheet are votes.

Ported from ``apps/web/src/lib/importRows.test.mjs``.

These rules are the ones where being wrong is invisible.  A row admitted as a
result when nobody filled it in becomes a polling unit reporting zero for every
party; a party column the header check fails to recognise has its votes dropped
from a total that is *derived* from those columns rather than compared against
them, so nothing looks wrong afterwards either.  Neither throws.
"""

import pytest

from apps.results.import_rows import (
    PU_CODE,
    REQUIRED,
    ImportValidationError,
    bare,
    first_usable_sheet,
    is_whole,
    parse_import_rows,
    review_rows,
    validate_rows,
    validate_workbook,
)
from apps.results.xlsx_io import GridRecords, Sheet, records_from_grid

PARTIES = ["APC", "PDP", "LP", "NNPP"]
HEAD = ["pu_code", "accredited_voters", "rejected_votes", "apc", "pdp", "lp", "nnpp"]


def row(**overrides):
    return {"_line": 2, **overrides}


GOOD = {
    "pu_code": "25-10-01-001",
    "accredited_voters": "450",
    "rejected_votes": "12",
    "apc": "200",
    "pdp": "150",
    "lp": "80",
    "nnpp": "0",
}


# ---------------------------------------------------------------------------
# the happy path


def test_one_complete_row_is_accepted():
    result = validate_rows(HEAD, [row(**GOOD)], PARTIES)
    assert len(result.good) == 1 and not result.errors, result

    good = result.good[0]
    assert good.accredited_voters == 450 and good.rejected_votes == 12
    assert good.party_votes["APC"] == 200 and good.party_votes["NNPP"] == 0


# ---------------------------------------------------------------------------
# the template itself — every row blank


def test_a_freshly_downloaded_register_imports_nothing():
    # What a freshly downloaded register looks like: a code and geography, nothing
    # filled in.
    rows = [
        row(pu_code="25-10-01-001", accredited_voters="", rejected_votes="",
            apc="", pdp="", lp="", nnpp=""),
        row(pu_code="25-10-01-002", accredited_voters="", rejected_votes="",
            apc="", pdp="", lp="", nnpp=""),
    ]
    result = validate_rows(HEAD, rows, PARTIES)

    assert len(result.good) == 0
    assert result.unfilled == 2 and len(result.errors) == 0


def test_one_zero_makes_a_row_real():
    # Blank means "not counted yet"; 0 means "counted, and this unit recorded
    # nothing".  A single party cell is enough to say it.
    rows = [
        # Started on and abandoned: a party 0 written, the figures not.
        row(pu_code="25-10-01-001", accredited_voters="", rejected_votes="",
            apc="0", pdp="", lp="", nnpp=""),
        # Deliberately completed with zeros — a real, importable result.
        row(pu_code="25-10-01-002", accredited_voters="0", rejected_votes="0",
            apc="", pdp="", lp="", nnpp=""),
    ]
    result = validate_rows(HEAD, rows, PARTIES)

    assert len(result.errors) == 1
    assert result.unfilled == 0
    assert "accredited_voters is empty" in result.errors[0].text
    assert len(result.good) == 1
    assert result.good[0].accredited_voters == 0
    assert result.good[0].party_votes["APC"] == 0


# ---------------------------------------------------------------------------
# the sheet's own totals row


def test_a_total_row_is_skipped_not_imported():
    rows = [
        row(**GOOD),
        row(pu_code="TOTAL", accredited_voters="450", rejected_votes="12",
            apc="200", pdp="150", lp="80", nnpp="0"),
    ]
    result = validate_rows(HEAD, rows, PARTIES)

    assert len(result.good) == 1 and result.totals == 1
    assert len(result.errors) == 0


def test_a_totals_row_is_recognised_by_any_cell():
    # data/workbook-to-csv.mjs found the owner's sheets put the word in a cell of
    # its own, and the first column can hold a stale unit count rather than a code.
    rows = [
        row(**GOOD),
        row(pu_code="4", accredited_voters="", rejected_votes="",
            apc="", pdp="", lp="", nnpp="", ward="GRAND TOTAL"),
    ]
    result = validate_rows(HEAD, rows, PARTIES)

    assert result.totals == 1 and len(result.good) == 1
    assert len(result.errors) == 0


def test_a_mistyped_code_with_figures_is_still_an_error():
    # Skipping a row because it "looks like a total" would drop real votes with
    # nothing said.
    rows = [row(**{**GOOD, "pu_code": "25-10-01-01"})]
    result = validate_rows(HEAD, rows, PARTIES)

    assert len(result.errors) == 1
    assert "not a polling unit code" in result.errors[0].text
    assert result.totals == 0


# ---------------------------------------------------------------------------
# columns


def test_a_missing_rejected_votes_column_is_fatal():
    result = validate_rows(
        ["pu_code", "accredited_voters", "apc"],
        [row(pu_code="25-10-01-001", accredited_voters="10", apc="10")],
        PARTIES,
    )
    assert result.fatal and "rejected_votes" in result.fatal


def test_a_file_with_no_party_columns_is_fatal():
    result = validate_rows(
        [heading for heading in HEAD if heading not in ("apc", "pdp", "lp", "nnpp")],
        [row(pu_code="25-10-01-001", accredited_voters="1", rejected_votes="1")],
        PARTIES,
    )
    assert result.fatal and "no party columns" in result.fatal


def test_an_unrecognised_column_is_fatal_not_ignored():
    # The one that matters most: totals are derived from the columns that ARE read.
    result = validate_rows([*HEAD, "adc"], [row(**{**GOOD, "adc": "99"})], PARTIES)
    assert result.fatal and "do not recognise" in result.fatal
    assert "Parties page" in result.fatal


def test_known_external_columns_are_not_treated_as_parties():
    result = validate_rows(
        [*REQUIRED, "no_of_reg_voters", "valid_votes", "remarks", "apc"],
        [row(pu_code="25-10-01-001", accredited_voters="5",
             rejected_votes="1", apc="4")],
        PARTIES,
    )
    assert not result.fatal
    assert result.party_cols == ["apc"]


def test_punctuation_and_spacing_do_not_change_recognition():
    result = validate_rows(
        [*REQUIRED, "no_of_reg._voters", "total votes cast", "apc"],
        [row(pu_code="25-10-01-001", accredited_voters="5",
             rejected_votes="1", apc="4")],
        PARTIES,
    )
    assert not result.fatal
    assert bare("no_of_reg._voters") == bare("NO OF REG VOTERS")


# ---------------------------------------------------------------------------
# row-level problems


def test_row_level_problems_are_reported_per_row():
    rows = [
        row(**GOOD),
        row(**GOOD),  # duplicate code
        row(**{**GOOD, "pu_code": "25-10-01-002", "accredited_voters": "about 400"}),
        row(**{**GOOD, "pu_code": "25-10-01-003", "rejected_votes": ""}),
        row(**{**GOOD, "pu_code": "25-10-01-004", "apc": "two hundred"}),
    ]
    result = validate_rows(HEAD, rows, PARTIES)

    assert len(result.good) == 1
    assert "appears twice" in result.errors[0].text
    assert 'whole number (found "about 400")' in result.errors[1].text
    assert "rejected_votes is empty" in result.errors[2].text
    assert "APC must be a whole number" in result.errors[3].text
    assert all(error.line == 2 for error in result.errors)


def test_a_row_of_figures_with_no_code_is_an_error():
    result = validate_rows(HEAD, [row(**{**GOOD, "pu_code": ""})], PARTIES)
    assert len(result.errors) == 1
    assert "no polling unit code" in result.errors[0].text


# ---------------------------------------------------------------------------
# sheet picking


def test_first_usable_sheet_skips_a_cover_page():
    title = {"name": "Cover", "headers": ["title", "date"]}
    data = {"name": "Sheet1", "headers": HEAD}
    assert first_usable_sheet([title, data]) == 1
    assert first_usable_sheet([data]) == 0
    assert first_usable_sheet([title]) == 0


# ---------------------------------------------------------------------------
# code format


def test_polling_unit_code_format():
    assert PU_CODE.fullmatch("25-10-01-001")
    assert not PU_CODE.fullmatch("25-10-01-01")
    assert not PU_CODE.fullmatch("TOTAL")
    assert not PU_CODE.fullmatch("5-10-1-1")


# ---------------------------------------------------------------------------
# figures as a spreadsheet writes them


def test_whole_number_rules():
    # The owner's ward sheets store every count as a float — 697.0, 4.0 — because
    # that is what came out of the tool that produced them.
    assert is_whole("600")
    assert is_whole("600.0")
    assert is_whole("600.000")
    assert not is_whole("600.5")
    assert not is_whole("-4")
    assert not is_whole("1,250")
    assert not is_whole("about 400")
    assert not is_whole("")


def test_a_row_written_as_floats_imports():
    result = validate_rows(
        HEAD,
        [row(**{**GOOD, "accredited_voters": "600.0",
                "rejected_votes": "4.0", "apc": "450.0"})],
        PARTIES,
    )
    assert len(result.good) == 1
    good = result.good[0]
    assert good.accredited_voters == 600
    assert good.rejected_votes == 4
    assert good.party_votes["APC"] == 450


# ---------------------------------------------------------------------------
# a heading cell nobody filled in


def test_a_trailing_blank_heading_is_tolerated():
    # The trailing column of a formatted sheet: the owner's ward sheets carry a
    # styled empty column Z, and a CSV header line often ends with a comma.
    result = validate_rows([*HEAD, ""], [row(**{**GOOD, "": ""})], PARTIES)
    assert not result.fatal and len(result.good) == 1
    assert len(result.party_cols) == 4


def test_a_blank_heading_over_figures_is_fatal():
    # A column of figures under a heading somebody deleted is a column whose votes
    # would vanish from a derived total.
    result = validate_rows([*HEAD, ""], [row(**{**GOOD, "": "99"})], PARTIES)
    assert result.fatal and "has no heading" in result.fatal


# ---------------------------------------------------------------------------
# a workbook of ward tabs


def _as_grid(values):
    return [HEAD, [values.get(heading, "") for heading in HEAD]]


def _tab(name, values):
    records = records_from_grid(_as_grid(values), PARTIES)
    return GridRecords(name, records.headers, records.rows)


def test_every_tab_rows_are_imported():
    # The owner's shape: EKEREMOR.xlsx has twelve tabs, and everything a workbook
    # holds is checked and imported together.
    cover = GridRecords("Notes", ["title", "date"], [])
    w1 = _tab("TARAKIRI", GOOD)
    w2 = _tab("OYIAKIRI I", {**GOOD, "pu_code": "25-10-01-002"})

    result = validate_workbook([cover, w1, w2], PARTIES)

    assert len(result.good) == 2
    assert result.skipped == ["Notes"]
    assert not result.fatal
    assert [(tab.name, tab.good) for tab in result.tabs] == [
        ("TARAKIRI", 1),
        ("OYIAKIRI I", 1),
    ]
    assert all(row._line == 2 for row in result.good)


def test_a_bad_results_tab_stops_the_workbook():
    good = _tab("TARAKIRI", GOOD)
    short_records = records_from_grid(
        [["pu_code", "accredited_voters", "apc"], ["25-10-01-002", "5", "5"]],
        PARTIES,
    )
    short = GridRecords(
        "OYIAKIRI I", short_records.headers, short_records.rows
    )
    result = validate_workbook([good, short], PARTIES)

    assert result.fatal
    assert "OYIAKIRI I" in result.fatal
    assert "rejected_votes" in result.fatal


def test_a_workbook_with_no_results_tab_says_so():
    result = validate_workbook([GridRecords("Notes", ["title"], [])], PARTIES)
    assert result.fatal and "is a results sheet" in result.fatal


def test_a_polling_unit_on_two_tabs_is_caught():
    a = _tab("TARAKIRI", GOOD)
    b = _tab("OYIAKIRI I", {**GOOD, "apc": "999"})
    result = validate_workbook([a, b], PARTIES)

    assert len(result.errors) == 1
    assert "TARAKIRI" in result.errors[0].text
    assert result.errors[0].sheet == "OYIAKIRI I"
    assert len(result.good) == 1 and result.good[0].party_votes["APC"] == 200
    assert sum(tab.good for tab in result.tabs) == len(result.good)


def test_a_single_tab_workbook_works_the_same_way():
    one = _tab("Sheet1", GOOD)
    result = validate_workbook([one], PARTIES)
    assert len(result.good) == 1 and not result.fatal

    bad_records = records_from_grid(
        [["pu_code", "apc"], ["25-10-01-001", "5"]], PARTIES
    )
    bad = GridRecords("Sheet1", bad_records.headers, bad_records.rows)
    bad_result = validate_workbook([bad], PARTIES)
    assert not bad_result.fatal.startswith("Tab")


# ---------------------------------------------------------------------------
# the raise-on-fatal entry point


def test_parse_import_rows_raises_for_a_bad_results_tab():
    good = _tab("TARAKIRI", GOOD)
    short = GridRecords(
        "OYIAKIRI I",
        ["pu_code", "accredited_voters", "apc"],
        [{"_line": 2, "pu_code": "25-10-01-002",
          "accredited_voters": "5", "apc": "5"}],
    )
    with pytest.raises(ImportValidationError) as caught:
        parse_import_rows([good, short], PARTIES)
    assert "OYIAKIRI I" in str(caught.value)
    assert "rejected_votes" in str(caught.value)


def test_parse_import_rows_skips_a_cover_tab_and_imports_the_rest():
    cover = Sheet("Notes", [["title"], ["hello"]])
    data = Sheet("TARAKIRI", _as_grid(GOOD))
    result = parse_import_rows([cover, data], PARTIES)

    assert result.skipped == ["Notes"]
    assert len(result.good) == 1 and result.good[0].pu_code == GOOD["pu_code"]


def test_parse_import_rows_raises_on_an_unknown_column():
    with pytest.raises(ImportValidationError) as caught:
        parse_import_rows([Sheet("TARAKIRI", [HEAD + ["adc"], [*[GOOD[h] for h in HEAD], "99"]])], PARTIES)
    assert "do not recognise" in str(caught.value)


# ---------------------------------------------------------------------------
# the data-quality review list (data/workbook-to-csv.mjs ``analyse``)

REVIEW_HEAD = [
    "S/N", "RA", "PU", "DELIM", "NO OF REG. VOTERS",
    "NO. ACCREDITED VOTERS", "APC", "PDP", "VALID VOTERS", "REJECT VOTERS",
    "TOTAL VOTER CAST", "CHECK FOR OVER VOTING",
]


def _review_sheet(name="ODI NORTH I"):
    rows = [
        REVIEW_HEAD,
        # same name as the next row on a different code; repeated 750; bad check
        ["1", "ODI (NORTH) I", "Central", "06-02-01-001", "750", "100",
         "50", "40", "90", "5", "95", "10"],
        # correct check (-5), still the placeholder register
        ["2", "ODI (NORTH) I", "Central", "06-02-01-002", "750", "100",
         "50", "40", "90", "5", "95", "-5"],
        # complete blank result, still the placeholder register
        ["3", "ODI (NORTH) I", "Other", "06-02-01-003", "750", "0",
         "0", "0", "0", "0", "0", "0"],
        # zero register; bad check
        ["4", "ODI (NORTH) I", "Zero", "06-02-01-004", "0", "1",
         "1", "0", "1", "0", "1", "1"],
        # implausibly small register; correct check
        ["5", "ODI (NORTH) I", "Small", "06-02-01-005", "3", "1",
         "1", "0", "1", "0", "1", "0"],
    ]
    return Sheet(name, rows)


def test_review_rows_reports_the_data_quality_list():
    findings = review_rows([_review_sheet()])
    texts = [finding.text for finding in findings]
    joined = "\n".join(texts)

    assert any("share the name \"Central\"" in text for text in texts)
    assert any("750 appears as the registered-voter figure on 3 polling units" in text for text in texts)
    assert any("zero registered voters" in text for text in texts)
    assert any("only 3 registered voters" in text for text in texts)
    assert any("the RA column says" in text and "ODI NORTH I" in text for text in texts)
    assert any("2 row(s) have a CHECK FOR OVER VOTING cell" in text for text in texts), joined
    assert all(finding.sheet == "ODI NORTH I" for finding in findings)


def test_review_rows_skips_a_tab_that_is_not_a_polling_unit_sheet():
    assert review_rows([Sheet("Notes", [["title"], ["hello"]])]) == []


def test_review_rows_reports_a_trailing_space_sheet_name():
    # Keep the RA matching so the only finding being asserted is the name one.
    rows = [
        [("OGBIA ." if cell == "ODI (NORTH) I" else cell) for cell in row]
        for row in _review_sheet().rows
    ]
    sheet = Sheet("OGBIA .", rows)
    assert any("stray punctuation or a trailing space" in f.text for f in review_rows([sheet]))
