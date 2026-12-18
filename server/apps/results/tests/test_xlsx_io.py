"""Tests for reading and writing workbooks.

Ported from ``apps/web/src/lib/xlsx.test.mjs`` (the reader) and
``apps/web/src/lib/xlsxWrite.test.mjs`` (the writer and the round trip).

The reader is the shared path for every import, so what matters is not that it
reads the files :mod:`apps.results.xlsx_io` writes — that round trip is checked
below — but that it reads the ones Excel and other tools produce.  Those write
things this codebase never does: styled but empty cells written self-closing, and
empty rows written short.  The fixture is built with :mod:`zipfile` rather than by
openpyxl, so it cannot inherit the writer's habits, and it carries a formula cell
whose cached result is what a reader should see.

The container the writer produces is checked from outside the writer: Python's
``zipfile`` validates the CRCs and ``ElementTree`` parses every part, because
Excel is the thing that has to accept it.
"""

from __future__ import annotations

import io
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime

import pytest

from apps.results.import_rows import validate_rows
from apps.results.xlsx_io import (
    Formula,
    NotXlsxError,
    OldXlsError,
    col_name,
    crc32,
    read_workbook,
    records_from_grid,
    sheet_name_for,
    unique_sheet_names,
    write_workbook,
)

M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
NS = {"m": M, "r": R, "ct": CT}


# ---------------------------------------------------------------------------
# A workbook in the shape another program writes it.
#
# Strings are shared (t="s"), the empty cells are self-closing, row 2 is an empty
# row written short, and row 5 holds a formula with its cached value.

SS = [
    "Total",
    "pu_code",
    "pu_name",
    "accredited_voters",
    "rejected_votes",
    "25-10-01-001",
    "Primary School I",
    "450",
    "12",
]

SHEET = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    '<row r="1" ht="15.75" customHeight="1"><c r="A1" s="13"/><c r="B1" s="13"/><c r="C1" s="13" t="s"><v>0</v></c></row>'
    '<row r="2" spans="1:4"/>'
    '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="s"><v>2</v></c><c r="C3" t="s"><v>3</v></c><c r="D3" t="s"><v>4</v></c></row>'
    '<row r="4"><c r="A4" t="s"><v>5</v></c><c r="B4" s="9"/><c r="C4" t="s"><v>7</v></c><c r="D4" t="s"><v>8</v></c></row>'
    '<row r="5"><c r="A5"><f t="shared" ref="A5:A5" si="0">SUM(C3:C4)</f><v>77</v></c><c r="B5"><v>7</v></c></row>'
    "</sheetData></worksheet>"
)

_STYLES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
    '<fills count="2"><fill><patternFill patternType="none"/></fill>'
    '<fill><patternFill patternType="gray125"/></fill></fills>'
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    '<cellXfs count="14">' + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' * 14 + "</cellXfs>"
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    "</styleSheet>"
)

_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'


def _build_foreign_workbook(path):
    shared = "".join(f"<si><t>{value}</t></si>" for value in SS)
    shared_strings = (
        _HEAD + '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        f'count="{len(SS)}" uniqueCount="{len(SS)}">{shared}</sst>'
    )
    parts = {
        "[Content_Types].xml": _HEAD
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        "</Types>",
        "_rels/.rels": _HEAD
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>",
        "xl/workbook.xml": _HEAD
        + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="Ward 01" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": _HEAD
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        "</Relationships>",
        "xl/worksheets/sheet1.xml": SHEET,
        "xl/sharedStrings.xml": shared_strings,
        "xl/styles.xml": _STYLES,
    }
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in parts.items():
            archive.writestr(name, data)


@pytest.fixture
def foreign_workbook(tmp_path):
    path = tmp_path / "foreign.xlsx"
    _build_foreign_workbook(path)
    return path


# ---------------------------------------------------------------------------
# Reading a file another program wrote


def test_reader_finds_the_tab_through_the_workbook_part(foreign_workbook):
    sheets = read_workbook(foreign_workbook)
    assert len(sheets) == 1 and sheets[0].name == "Ward 01"
    assert read_workbook(str(foreign_workbook))[0].name == "Ward 01"
    assert read_workbook(foreign_workbook.read_bytes())[0].name == "Ward 01"


def test_styled_empty_cells_do_not_swallow_the_next_cell(foreign_workbook):
    grid = read_workbook(foreign_workbook)[0].rows
    assert grid[0] == ["", "", "Total"]
    assert grid[1] == []
    assert grid[2] == [
        "pu_code",
        "pu_name",
        "accredited_voters",
        "rejected_votes",
    ]
    assert grid[3] == ["25-10-01-001", "", "450", "12"]
    assert grid[4] == ["77", "7"]


def test_the_rules_see_the_row_the_reader_describes(foreign_workbook):
    grid = read_workbook(foreign_workbook)[0].rows
    records = records_from_grid(grid, [])
    assert ",".join(records.headers) == (
        "pu_code,pu_name,accredited_voters,rejected_votes"
    )

    result = validate_rows(records.headers, records.rows, ["APC", "PDP"])
    # No party columns in this fixture, so it is fatal — but for the right reason,
    # and the row itself has to have come through intact.
    assert "do not recognise" not in (result.fatal or "")
    assert records.rows[0] == {
        "_line": 4,
        "pu_code": "25-10-01-001",
        "pu_name": "",
        "accredited_voters": "450",
        "rejected_votes": "12",
    }


def test_old_xls_and_non_workbooks_are_reported():
    with pytest.raises(OldXlsError) as old:
        read_workbook(b"\xd0\xcf\x11\xe0" + b"\x00" * 16)
    assert str(old.value) == "OLD_XLS"

    with pytest.raises(NotXlsxError) as not_xlsx:
        read_workbook(b"not a spreadsheet")
    assert str(not_xlsx.value) == "NOT_XLSX"


# ---------------------------------------------------------------------------
# crc32


def test_crc32_standard_vector():
    # CRC-32/ISO-HDLC, which is what ZIP uses.
    assert crc32(b"123456789") == 0xCBF43926
    assert crc32(b"") == 0


def test_col_name():
    assert col_name(0) == "A"
    assert col_name(25) == "Z"
    assert col_name(26) == "AA"
    assert col_name(29) == "AD"


# ---------------------------------------------------------------------------
# The container Excel has to accept


HEAD = [
    "state", "lga", "ward", "pu_code", "pu_name", "registered_voters", "status",
    "accredited_voters", "rejected_votes", "submitted_at",
    *[f"P{i + 1}" for i in range(20)],
]
ROW = [
    "Nasarawa", "Karu", "Angwan Rimi", "25-10-01-001", "Primary School I", 1250,
    "verified", 930, 12, "2026-10-15T09:00:00Z", *range(20),
]


def _inspect(data):
    archive = zipfile.ZipFile(io.BytesIO(data))
    names = archive.namelist()
    problems = []
    required = [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/workbook.xml",
        "xl/_rels/workbook.xml.rels",
        "xl/worksheets/sheet1.xml",
        "xl/styles.xml",
    ]
    for part in required:
        if part not in names:
            problems.append(f"missing part {part}")
    for name in names:
        try:
            ET.fromstring(archive.read(name))
        except Exception as exc:  # noqa: BLE001 - report any parse failure
            problems.append(f"malformed xml in {name}: {exc}")

    workbook = ET.fromstring(archive.read("xl/workbook.xml"))
    rels = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    by_id = {element.get("Id"): element.get("Target") for element in rels}
    for sheet in workbook.find("m:sheets", NS):
        target = by_id.get(sheet.get(f"{{{R}}}id"))
        if not target:
            problems.append("sheet r:id does not resolve in workbook.xml.rels")
        else:
            normalised = target.lstrip("/")
            if normalised not in names and f"xl/{normalised}" not in names:
                problems.append(f"sheet target not in package: {target}")

    content_types = ET.fromstring(archive.read("[Content_Types].xml"))
    overrides = {
        element.get("PartName")
        for element in content_types
        if element.tag.endswith("Override")
    }
    for part in ["/xl/workbook.xml", "/xl/worksheets/sheet1.xml", "/xl/styles.xml"]:
        if part not in overrides:
            problems.append(f"no content-type Override for {part}")
    for name in names:
        if name.startswith("xl/worksheets/") and f"/{name}" not in overrides:
            problems.append(f"no content-type Override for {name}")

    return {
        "names": names,
        "problems": problems,
        "crc_ok": archive.testzip() is None,
        "methods": {info.compress_type for info in archive.infolist()},
        "archive": archive,
    }


def _cell_map(sheet_xml):
    root = ET.fromstring(sheet_xml)
    return {cell.get("r"): cell for cell in root.findall(".//m:c", NS)}


def _cell_text(cell):
    if cell.get("t") == "inlineStr":
        return "".join(node.text or "" for node in cell.findall("m:is/m:t", NS))
    value = cell.find("m:v", NS)
    return "" if value is None else (value.text or "")


def test_every_part_excel_requires_is_present_and_well_formed():
    data = write_workbook(rows=[HEAD, ROW])
    info = _inspect(data)

    assert not [p for p in info["problems"] if p.startswith("missing")]
    assert info["crc_ok"] is True
    assert not [p for p in info["problems"] if p.startswith("malformed")]
    assert not [p for p in info["problems"] if "r:id" in p or "target" in p]
    assert not [p for p in info["problems"] if "Override" in p]
    assert not info["problems"], "; ".join(info["problems"])
    assert 8 in info["methods"]


# ---------------------------------------------------------------------------
# The round trip — a downloaded template is an uploadable template


def test_downloaded_workbook_is_an_uploadable_workbook():
    sheets = read_workbook(write_workbook(rows=[HEAD, ROW]))
    assert len(sheets) == 1
    assert sheets[0].name == "Results"

    records = records_from_grid(sheets[0].rows, [])
    assert ",".join(records.headers) == ",".join(heading.lower() for heading in HEAD)
    assert records.headers[29] == "p20"
    assert len(records.rows) == 1
    assert records.rows[0]["p1"] == "0"
    assert records.rows[0]["p20"] == "19"
    assert records.rows[0]["_line"] == 2


def test_values_keep_their_type_through_excel():
    data = write_workbook(rows=[HEAD, ROW])
    archive = zipfile.ZipFile(io.BytesIO(data))
    cells = _cell_map(archive.read("xl/worksheets/sheet1.xml"))

    # Asserted on the cell XML rather than on what the reader made of it, because
    # the reader would accept a figure written as text just as happily — and that
    # is the failure being guarded against.
    assert cells["F2"].get("t") in (None, "n")
    assert _cell_text(cells["F2"]) == "1250"
    assert cells["D2"].get("t") == "inlineStr"
    assert _cell_text(cells["D2"]) == "25-10-01-001"

    sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
    pane = sheet.find(".//m:pane", NS)
    assert pane is not None and pane.get("ySplit") == "1"

    styles = ET.fromstring(archive.read("xl/styles.xml"))
    style_id = int(cells["A1"].get("s"))
    font_id = styles.findall("m:cellXfs/m:xf", NS)[style_id].get("fontId")
    font = styles.findall("m:fonts/m:font", NS)[int(font_id)]
    assert font.find("m:b", NS) is not None

    records = records_from_grid(read_workbook(data)[0].rows, [])
    assert records.rows[0]["pu_code"] == "25-10-01-001"
    assert records.rows[0]["accredited_voters"] == "930"


def test_a_code_that_looks_numeric_is_still_text():
    data = write_workbook(rows=[["pu_code", "phone"], ["25-10-01-001", "08031234567"]])
    records = records_from_grid(read_workbook(data)[0].rows, [])
    assert records.rows[0]["pu_code"] == "25-10-01-001"
    assert records.rows[0]["phone"] == "08031234567"


# ---------------------------------------------------------------------------
# The tab name


def test_tab_names_excel_will_accept():
    assert sheet_name_for("Results") == "Results"
    assert sheet_name_for("Karu/Ward 01:[a]") == "Karu Ward 01 a"
    assert len(sheet_name_for("x" * 80)) == 31
    assert sheet_name_for("") == "Results"
    assert sheet_name_for("///") == "Results"


def test_tab_names_are_made_unique():
    assert unique_sheet_names(["CENTRAL", "CENTRAL", "CENTRAL"]) == [
        "CENTRAL",
        "CENTRAL (2)",
        "CENTRAL (3)",
    ]
    assert all(
        len(name) <= 31 for name in unique_sheet_names(["x" * 40, "x" * 40])
    )
    # Excel compares tab names without regard to case.
    assert unique_sheet_names(["Ward", "ward"]) == ["Ward", "ward (2)"]


# ---------------------------------------------------------------------------
# A workbook of several tabs


def test_a_workbook_of_several_tabs():
    book = [
        {"name": "TARAKIRI", "rows": [["DELIM", "APC"], ["06-02-01-001", 200]]},
        {"name": "OYIAKIRI I", "rows": [["DELIM", "APC"], ["06-02-02-001", 150]]},
        {"name": "OYIAKIRI II", "rows": [["DELIM", "APC"]]},
    ]
    data = write_workbook(sheets=book)
    info = _inspect(data)

    assert all(
        part in info["names"]
        for part in (
            "xl/worksheets/sheet1.xml",
            "xl/worksheets/sheet2.xml",
            "xl/worksheets/sheet3.xml",
        )
    )
    assert not [p for p in info["problems"] if "Override" in p]
    assert not [p for p in info["problems"] if "r:id" in p or "target" in p]
    assert not info["problems"], "; ".join(info["problems"])

    sheets = read_workbook(data)
    assert [sheet.name for sheet in sheets] == [
        "TARAKIRI",
        "OYIAKIRI I",
        "OYIAKIRI II",
    ]
    first = records_from_grid(sheets[0].rows, [])
    assert len(first.rows) == 1 and first.rows[0]["apc"] == "200"
    third = records_from_grid(sheets[2].rows, [])
    assert third.headers == ["pu_code", "apc"] and third.rows == []


# ---------------------------------------------------------------------------
# A formula cell


def test_a_formula_is_written_as_a_formula_and_reads_back_blank():
    # The ward sheet's own arithmetic.  Written with no cached value, because
    # nothing here can calculate one — Excel does it on open, and our reader reads
    # it as the empty cell it is.  The heading row has to carry a polling-unit code
    # column, or the reader treats the sheet as having no headings at all.
    data = write_workbook(
        rows=[
            ["DELIM", "accredited_voters"],
            ["06-02-01-001", Formula("SUM(C2:C2)")],
        ]
    )
    archive = zipfile.ZipFile(io.BytesIO(data))
    root = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
    cell = _cell_map(archive.read("xl/worksheets/sheet1.xml"))["B2"]
    formula = cell.find("m:f", NS)
    assert formula is not None and formula.text == "SUM(C2:C2)"

    records = records_from_grid(read_workbook(data)[0].rows, [])
    assert records.rows[0]["pu_code"] == "06-02-01-001"
    assert records.rows[0]["accredited_voters"] == ""


def test_a_formula_mapping_is_accepted():
    # The JS shape was ``{ f: "SUM(C2:C2)" }``; both spellings write a formula.
    data = write_workbook(
        rows=[["DELIM", "x"], ["06-02-01-001", {"f": "SUM(C2:C2)"}]]
    )
    archive = zipfile.ZipFile(io.BytesIO(data))
    cell = _cell_map(archive.read("xl/worksheets/sheet1.xml"))["B2"]
    formula = cell.find("m:f", NS)
    assert formula is not None and formula.text == "SUM(C2:C2)"


def test_a_string_that_looks_like_a_formula_stays_text():
    data = write_workbook(rows=[["pu_code", "note"], ["06-02-01-001", "=SUM(A2:A2)"]])
    archive = zipfile.ZipFile(io.BytesIO(data))
    cell = _cell_map(archive.read("xl/worksheets/sheet1.xml"))["B2"]
    assert cell.get("t") == "inlineStr"
    assert cell.find("m:f", NS) is None
    records = records_from_grid(read_workbook(data)[0].rows, [])
    assert records.rows[0]["note"] == "=SUM(A2:A2)"


# ---------------------------------------------------------------------------
# numbers, dates and blank values keep the JS grid shape


def test_numbers_and_dates_reach_the_grid_as_strings():
    data = write_workbook(
        rows=[
            ["DELIM", "count", "when"],
            ["06-02-01-001", 12, "blank values are not dates"],
        ]
    )
    grid = read_workbook(data)[0].rows
    assert grid[1] == ["06-02-01-001", "12", "blank values are not dates"]


def test_datetime_values_are_read_as_excel_serials():
    # The JS reader read the raw cached serial out of the XML; keep that shape even
    # though openpyxl decodes a date-formatted cell into a datetime.
    import openpyxl

    workbook = openpyxl.Workbook()
    worksheet = workbook.active
    worksheet.title = "Dates"
    worksheet["A1"] = "when"
    worksheet["A2"] = datetime(2026, 10, 15)
    buffer = io.BytesIO()
    workbook.save(buffer)

    assert read_workbook(buffer.getvalue())[0].rows[1][0] == "46310"
