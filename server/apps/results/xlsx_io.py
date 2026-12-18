"""Reading and writing result workbooks with openpyxl.

Ported from the hand-rolled browser modules:

* ``apps/web/src/lib/xlsx.js``       -> :func:`read_workbook`, :func:`records_from_grid`
* ``apps/web/src/lib/xlsxWrite.js``  -> :func:`write_workbook`, :func:`col_name`,
  :func:`sheet_name_for`, :func:`unique_sheet_names`, :func:`crc32`

The JS code built a ZIP of XML parts by hand because SheetJS 0.18.5 carries
CVE-2023-30533.  On the server openpyxl is the supported library, so the container
and XML work disappear.  The *rules* the JS established are kept:

* a workbook is a list of tabs in the workbook's own order, never the order of the
  ``sheetN.xml`` file names;
* a sheet is a grid of trimmed strings, the same shape a CSV parser produces, so
  the importer validates both file types through one path;
* cells keep the type they were written with: a polling-unit code stays text and a
  figure stays a number;
* a formula written by this module has no cached value.  openpyxl (like the JS
  reader) reads it back as an empty cell, which is correct for the columns the
  importer ignores.

The public functions are:

``read_workbook(path_or_bytes)``
    ``.xlsx``/``.xlsm`` -> ``list[Sheet]``, each ``Sheet(name, rows)`` with
    ``rows`` a list of lists of trimmed strings.  An old binary ``.xls`` raises
    :class:`OldXlsError`; a file that is not a ZIP raises :class:`NotXlsxError`.

``records_from_grid(rows, acronyms=())``
    A raw grid -> :class:`GridRecords(headers, rows)`, with the sheet's own
    headings (``DELIM``, ``NO OF REG. VOTERS``, ...) renamed to the names the
    importer speaks.  Headings are found on row 1 or row 2, whichever is first;
    party acronyms are never renamed.

``write_workbook(rows=..., sheet_name=..., sheets=..., path=...)``
    Write one sheet from ``rows`` or many from ``sheets`` and return the bytes.
    ``Formula("SUM(A2:A4)")`` writes a live formula.  The first row is bold and
    frozen.  Passing ``path`` also saves the workbook there.

``crc32``, ``col_name``, ``sheet_name_for``, ``unique_sheet_names`` are the small
helpers the JS module exported; they are kept public because the ward-sheet
builder and the tests use them.
"""

from __future__ import annotations

import io
import math
import os
import re
import zlib
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Any, Iterable, Sequence

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from openpyxl.utils.datetime import to_excel
from openpyxl.utils.exceptions import InvalidFileException

__all__ = [
    "Formula",
    "GridRecords",
    "NotXlsxError",
    "OldXlsError",
    "Sheet",
    "SpreadsheetError",
    "WorkbookReadError",
    "col_name",
    "crc32",
    "read_workbook",
    "records_from_grid",
    "sheet_name_for",
    "unique_sheet_names",
    "write_workbook",
]


# ---------------------------------------------------------------------------
# Errors
#
# The JS reader used short codes as its messages.  They are kept as the message
# (a caller can show the code) while the class says what kind of failure it is.


class SpreadsheetError(Exception):
    """Base class for workbook failures."""


class OldXlsError(SpreadsheetError):
    """The file is the old OLE2 ``.xls`` format, which is not read."""

    def __init__(self, message: str = "OLD_XLS") -> None:
        super().__init__(message)


class NotXlsxError(SpreadsheetError):
    """The file is not a ZIP container, so it cannot be an ``.xlsx``."""

    def __init__(self, message: str = "NOT_XLSX") -> None:
        super().__init__(message)


class WorkbookReadError(SpreadsheetError):
    """The ZIP opened but is not a workbook openpyxl can read."""


# ---------------------------------------------------------------------------
# Values


@dataclass(frozen=True)
class Formula:
    """A live spreadsheet formula.

    The attribute is named ``f`` to match the JS writer's ``{ f: "SUM(A2:A4)" }``
    shape, so formulas travel through the ward-sheet builder unchanged.
    """

    f: str


@dataclass(frozen=True)
class Sheet:
    """One tab: its name and its grid of trimmed strings."""

    name: str
    rows: list[list[str]] = field(default_factory=list)

    def __iter__(self):
        # Allows ``for name, rows in read_workbook(...)``.
        yield self.name
        yield self.rows


@dataclass(frozen=True)
class GridRecords:
    """The shape :func:`records_from_grid` returns.

    ``headers`` is the alias-normalised heading row; ``rows`` holds one dict per
    non-blank data row, with ``_line`` carrying the spreadsheet's own row number.
    """

    name: str
    headers: list[str] = field(default_factory=list)
    rows: list[dict[str, Any]] = field(default_factory=list)


# ---------------------------------------------------------------------------
# ZIP/CRC helpers


def crc32(data: bytes) -> int:
    """CRC-32/ISO-HDLC, the checksum ZIP uses (the JS module exported this)."""
    return zlib.crc32(bytes(data)) & 0xFFFFFFFF


def col_name(index: int) -> str:
    """Zero-based column index -> Excel letters: 0 -> ``A``, 26 -> ``AA``."""
    letters = ""
    i = index + 1
    while i > 0:
        i, remainder = divmod(i - 1, 26)
        letters = chr(65 + remainder) + letters
    return letters


# ---------------------------------------------------------------------------
# Reading


def _source_bytes(path_or_bytes: Any) -> bytes:
    if isinstance(path_or_bytes, (bytes, bytearray, memoryview)):
        return bytes(path_or_bytes)
    if hasattr(path_or_bytes, "read"):
        return bytes(path_or_bytes.read())
    with open(os.fspath(path_or_bytes), "rb") as handle:
        return handle.read()


def _as_text(value: Any, epoch: datetime) -> str:
    """One openpyxl cell value -> the trimmed string the JS reader produced.

    The JS reader read the raw ``<v>`` from the XML, so an Excel date arrived as a
    serial number.  openpyxl decodes dates into ``datetime`` objects; converting
    them back to the serial keeps that grid shape.  Booleans are lower-case like
    JavaScript's ``String(true)``.
    """
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if math.isnan(value):
            return "NaN"
        if math.isinf(value):
            return "Infinity" if value > 0 else "-Infinity"
        if value.is_integer():
            return str(int(value))
        return str(value)
    if isinstance(value, (datetime, date, time, timedelta)):
        try:
            serial = to_excel(value, epoch=epoch)
        except (TypeError, ValueError):
            return str(value).strip()
        if isinstance(serial, float) and serial.is_integer():
            return str(int(serial))
        return str(serial)
    return str(value).strip()


def _sheet_rows(worksheet: Any, epoch: datetime) -> list[list[str]]:
    max_row = worksheet.max_row or 1
    max_col = worksheet.max_column or 1
    rows: list[list[str]] = []
    for excel_row in worksheet.iter_rows(
        min_row=1, max_row=max_row, min_col=1, max_col=max_col
    ):
        values = [""] * max_col
        for cell in excel_row:
            if cell.value is None:
                continue
            at = (cell.column or 1) - 1
            if at >= len(values):
                values.extend([""] * (at + 1 - len(values)))
            values[at] = _as_text(cell.value, epoch)
        # The JS reader's grid ends at the last referenced cell in a row.  openpyxl
        # always yields the full used width, so trailing blanks are dropped; the
        # leading and interior blanks that keep column positions aligned stay.
        while values and values[-1] == "":
            values.pop()
        rows.append(values)

    # A worksheet with no cells at all is an empty grid, not one empty row.
    if all(not row for row in rows):
        return []
    return rows


def read_workbook(path_or_bytes: Any) -> list[Sheet]:
    """Read an ``.xlsx``/``.xlsm`` into ``list[Sheet]`` in the tab-bar order.

    ``path_or_bytes`` may be a path, bytes, or a binary file object.  Raises
    :class:`OldXlsError` for the old OLE2 ``.xls`` format and
    :class:`NotXlsxError` for anything that is not a ZIP container.
    """
    data = _source_bytes(path_or_bytes)
    if data[:4] == b"\xd0\xcf\x11\xe0":
        raise OldXlsError()
    if data[:4] != b"PK\x03\x04":
        raise NotXlsxError()

    try:
        workbook = load_workbook(io.BytesIO(data), data_only=True)
    except InvalidFileException as exc:
        raise NotXlsxError() from exc
    except Exception as exc:  # a corrupt or incomplete package
        raise WorkbookReadError(str(exc)) from exc

    epoch = getattr(workbook, "epoch", datetime(1899, 12, 30))
    sheets: list[Sheet] = []
    for name in workbook.sheetnames:
        worksheet = workbook[name]
        # A chartsheet has no cell grid; the JS reader would yield an empty grid
        # for the same part.
        rows = _sheet_rows(worksheet, epoch) if hasattr(worksheet, "iter_rows") else []
        sheets.append(Sheet(str(name), rows))
    workbook.close()
    return sheets


# ---------------------------------------------------------------------------
# The sheet's own headings -> the names the importer speaks
#
# Matching is on letters and digits only, so full stops, slashes and runs of
# spaces do not matter: ``no_of_reg._voters`` and ``NO OF REG VOTERS`` both
# reduce to ``noofregvoters``.

ALIAS: dict[str, str] = {
    "delim": "pu_code",
    "pollingunitcode": "pu_code",
    "pu": "pu_name",
    "pollingunit": "pu_name",
    "pollingunitname": "pu_name",
    "noaccreditedvoters": "accredited_voters",
    "noofaccreditedvoters": "accredited_voters",
    "accreditedvoters": "accredited_voters",
    "rejectvoters": "rejected_votes",
    "rejectedvotes": "rejected_votes",
    "registeredvoters": "registered_voters",
    "noregvoters": "registered_voters",
    "noofregvoters": "registered_voters",
    "noofregisteredvoters": "registered_voters",
}


def bare(text: Any) -> str:
    """Heading -> letters and digits only, lower-cased."""
    return re.sub(r"[^a-z0-9]", "", str(text if text is not None else "").lower())


def normalise_heading(text: Any) -> str:
    """Heading -> trimmed, lower-case, whitespace runs as underscores."""
    return re.sub(r"\s+", "_", str(text if text is not None else "").strip().lower())


def _header_row(rows: Sequence[Sequence[Any]]) -> int:
    for i, row in enumerate(rows[:20]):
        for cell in row or []:
            heading = bare(normalise_heading(cell))
            if heading == "pucode" or ALIAS.get(heading) == "pu_code":
                return i
    return -1


def records_from_grid(
    rows: Sequence[Sequence[Any]], acronyms: Iterable[str] = ()
) -> GridRecords:
    """A raw grid -> :class:`GridRecords`, exactly the shape the importer expects.

    The heading row may be row 1 or row 2 (the owner's workbooks use both).  Party
    acronyms are passed in so a party column can never be renamed by the alias
    table: a party whose acronym reduced to ``pu`` would otherwise lose its votes
    without anything looking wrong.
    """
    at = _header_row(rows)
    if at == -1:
        return GridRecords("", [], [])

    parties = {bare(str(acronym).lower()) for acronym in acronyms}
    headers: list[str] = []
    for cell in rows[at] or []:
        normal = normalise_heading(cell)
        reduced = bare(normal)
        headers.append(normal if reduced in parties else ALIAS.get(reduced, normal))

    out: list[dict[str, Any]] = []
    for i in range(at + 1, len(rows)):
        cells = rows[i] or []
        if not any(str(cell).strip() for cell in cells if cell is not None):
            continue
        record: dict[str, Any] = {"_line": i + 1}
        for idx, heading in enumerate(headers):
            if not heading:
                continue
            value = cells[idx] if idx < len(cells) else ""
            record[heading] = "" if value is None else str(value).strip()
        out.append(record)
    return GridRecords("", headers, out)


# ---------------------------------------------------------------------------
# Writing


_INVALID_SHEET_CHARS = re.compile(r"[\[\]:*?/\\]")


def sheet_name_for(name: Any, fallback: str = "Results") -> str:
    """A tab name Excel accepts: at most 31 chars, none of ``[]:*?/\\``."""
    cleaned = _INVALID_SHEET_CHARS.sub(" ", str(name if name is not None else ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()[:31].strip()
    return cleaned or fallback


def unique_sheet_names(names: Iterable[Any]) -> list[str]:
    """Make tab names unique, case-insensitively, with `` (2)`` suffixes.

    Truncation can turn two different names into the same one, and Excel compares
    tab names without regard to case.
    """
    used: set[str] = set()
    out: list[str] = []
    for raw in names:
        base = sheet_name_for(raw)
        name = base
        suffix_number = 2
        while name.lower() in used:
            suffix = f" ({suffix_number})"
            name = base[: 31 - len(suffix)].rstrip() + suffix
            suffix_number += 1
        used.add(name.lower())
        out.append(name)
    return out


def _sheet_parts(sheet: Any) -> tuple[str, Sequence[Sequence[Any]]]:
    if isinstance(sheet, Sheet):
        return sheet.name, sheet.rows
    if isinstance(sheet, dict):
        return str(sheet.get("name", "")), sheet.get("rows") or []
    return str(getattr(sheet, "name", "")), getattr(sheet, "rows", []) or []


def _write_value(cell: Any, value: Any) -> bool:
    """Write one value into an openpyxl cell; return True when a cell was written.

    The JS type rule is the point: numbers are numbers so Excel can sum them,
    everything else is text so it arrives unchanged.  A formula is its own third
    form.  An unsupported object (a list, a date object) is dropped, as the JS
    writer did for objects without an ``f``.
    """
    if value is None or value == "":
        return False
    # Accept ``Formula("...")``, the JS ``{ f: "..." }`` mapping, and any object
    # with an ``f`` attribute, so a call site ported from the JS keeps working.
    if isinstance(value, Formula):
        formula = value.f
    elif isinstance(value, Mapping):
        formula = value.get("f")
    else:
        formula = getattr(value, "f", None)
    if isinstance(formula, str) and formula:
        cell.value = "=" + formula
        return True
    if isinstance(value, Mapping):
        # A mapping without a formula is an object the JS writer would drop.
        return False
    if isinstance(value, bool):
        cell.value = "true" if value else "false"
        cell.data_type = "s"
        return True
    if isinstance(value, int):
        cell.value = value
        return True
    if isinstance(value, float):
        if math.isnan(value):
            cell.value = "NaN"
            cell.data_type = "s"
        elif math.isinf(value):
            cell.value = "Infinity" if value > 0 else "-Infinity"
            cell.data_type = "s"
        else:
            cell.value = value
        return True
    if isinstance(value, str):
        cell.value = value
        # openpyxl treats a leading "=" as a formula.  The JS writer treated *all*
        # strings as text, so a string that looks like a formula must stay text.
        if value.startswith("="):
            cell.data_type = "s"
        return True
    # A date/datetime/list is an object with no formula in the JS writer -> empty.
    return False


def _write_sheet(worksheet: Any, rows: Sequence[Sequence[Any]]) -> None:
    header = bool(rows)
    for row_index, cells in enumerate(rows, start=1):
        if cells is None:
            continue
        for column_index, value in enumerate(cells, start=1):
            cell = worksheet.cell(row=row_index, column=column_index)
            if not _write_value(cell, value):
                continue
            if header and row_index == 1:
                cell.font = Font(bold=True)
    if header:
        worksheet.freeze_panes = "A2"


def write_workbook(
    rows: Sequence[Sequence[Any]] | None = None,
    sheet_name: str = "Results",
    sheets: Sequence[Any] | None = None,
    path: Any | None = None,
) -> bytes:
    """Write a workbook and return its bytes; optionally save it to ``path``.

    ``sheets`` is the multi-tab form, ``[Sheet(...) | {"name": ..., "rows": ...}]``,
    and wins over ``rows`` when both are given.  This mirrors
    ``writeXlsx({ rows, sheetName, sheets })`` from ``xlsxWrite.js``.
    """
    if sheets:
        book = [_sheet_parts(sheet) for sheet in sheets]
    else:
        book = [(sheet_name, list(rows or []))]

    names = unique_sheet_names(name for name, _ in book)

    workbook = Workbook()
    # The default sheet is replaced, so a single-sheet book is not called "Sheet".
    workbook.remove(workbook.active)
    for name, sheet_rows in zip(names, book):
        worksheet = workbook.create_sheet(title=name)
        _write_sheet(worksheet, sheet_rows[1])

    out = io.BytesIO()
    workbook.save(out)
    data = out.getvalue()
    if path is not None:
        with open(os.fspath(path), "wb") as handle:
            handle.write(data)
    return data
