"""The owner's ward sheet: one tab per ward, officer-facing headings, live
formulas, and a totals row.

Ported from ``apps/web/src/lib/wardSheet.js``.  The shape comes from
``EKEREMOR.xlsx``, the LGA workbook the owner sent (2026-10-15)::

    S/N │ RA │ PU │ DELIM │ NO OF REG. VOTERS │ NO. ACCREDITED VOTERS │ <party columns> │
    VALID VOTERS │ REJECT VOTERS │ TOTAL VOTER CAST │ CHECK FOR OVER VOTING

``DELIM`` is the polling-unit code and ``PU`` is its name, which is the reverse of
how the rest of the codebase spells them.  The reader's alias table in
:mod:`apps.results.xlsx_io` maps them back, so nothing here is a second copy of the
importer's rules.

Public functions:

``ward_headings(acronyms)``
    The full heading row.

``ward_sheet(name, units, acronyms)``
    One ward -> ``{"name": ..., "rows": ...}``, ready for
    :func:`~apps.results.xlsx_io.write_workbook`.

``ward_sheets(units, acronyms, tab_name=None)``
    All wards -> a list of sheets, grouped by state/LGA/ward and in first-seen
    order.

``ward_sheet_workbook(units, acronyms, tab_name=None, path=None)``
    All wards written to a multi-tab workbook; returns the bytes.

The figures the officer fills in are left blank rather than zeroed: a 0 in every
row of a half-finished sheet would import as a real result saying nobody voted.
The three calculated columns are written as :class:`~apps.results.xlsx_io.Formula`
objects, so the sheet's own arithmetic keeps working as the officer types.
"""

from __future__ import annotations

from typing import Any, Callable, Iterable, Mapping, Sequence

from .xlsx_io import Formula, col_name, write_workbook

__all__ = [
    "HEAD_LEFT",
    "HEAD_RIGHT",
    "SUMMARY_LABEL",
    "ward_headings",
    "ward_sheet",
    "ward_sheet_workbook",
    "ward_sheets",
]

# The columns either side of the parties.  Party columns sit between them, one per
# acronym, in the order the database lists the parties (alphabetically, as the
# owner's sheets do).
HEAD_LEFT = [
    "S/N",
    "RA",
    "PU",
    "DELIM",
    "NO OF REG. VOTERS",
    "NO. ACCREDITED VOTERS",
]
HEAD_RIGHT = [
    "VALID VOTERS",
    "REJECT VOTERS",
    "TOTAL VOTER CAST",
    "CHECK FOR OVER VOTING",
]

# Where the totals row says so.  The importer looks at the whole row, but the
# owner's sheets put it under DELIM.
SUMMARY_LABEL = "TOTAL"


def ward_headings(acronyms: Sequence[str]) -> list[str]:
    """The officer's heading row, with one column per party in between."""
    return [*HEAD_LEFT, *acronyms, *HEAD_RIGHT]


def _field(unit: Any, key: str, default: Any = None) -> Any:
    if isinstance(unit, Mapping):
        return unit.get(key, default)
    return getattr(unit, key, default)


# The row and column arithmetic, in one place: a formula pointing at the wrong
# column produces a plausible number rather than an error.
def _row_of(index: int) -> int:
    return index + 2  # row 1 is the headings


def _party_col(index: int) -> int:
    return 6 + index


def _valid_col(count: int) -> int:
    return 6 + count


def _reject_col(count: int) -> int:
    return 7 + count


def _total_col(count: int) -> int:
    return 8 + count


def _check_col(count: int) -> int:
    return 9 + count


def ward_sheet(
    name: str, units: Sequence[Any], acronyms: Sequence[str]
) -> dict[str, Any]:
    """One ward -> one tab, the shape :func:`write_workbook` takes in ``sheets``."""
    count = len(acronyms)
    head = ward_headings(acronyms)
    rows: list[list[Any]] = [head]
    last = _row_of(len(units) - 1)  # the last polling unit's row

    for index, unit in enumerate(units):
        row = _row_of(index)
        first_party = _party_col(0)
        last_party = _party_col(count - 1)
        ward = _field(unit, "ward")
        registered = _field(unit, "registered_voters")
        rows.append(
            [
                index + 1,  # S/N
                ward if ward is not None else name,  # RA — the registration area
                _field(unit, "pu_name"),  # PU
                _field(unit, "pu_code"),  # DELIM — the code
                registered if registered is not None else "",
                "",  # NO. ACCREDITED VOTERS — the officer writes this
                *["" for _ in acronyms],  # the votes
                Formula(f"SUM({col_name(first_party)}{row}:{col_name(last_party)}{row})")
                if count
                else "",
                "",  # REJECT VOTERS — written by the officer
                Formula(f"{col_name(_valid_col(count))}{row}+{col_name(_reject_col(count))}{row}"),
                Formula(f"{col_name(_total_col(count))}{row}-{col_name(5)}{row}"),
            ]
        )

    # The totals row the owner's sheets carry.  It is skipped on import — the
    # database works the arithmetic out itself — but it is what makes the sheet
    # readable in the field.
    if units:
        span = lambda column: f"SUM({col_name(column)}2:{col_name(column)}{last})"  # noqa: E731
        rows.append(
            [
                "",
                "",
                "",
                SUMMARY_LABEL,
                Formula(span(4)),
                Formula(span(5)),
                *[Formula(span(_party_col(i))) for i in range(count)],
                Formula(span(_valid_col(count))),
                Formula(span(_reject_col(count))),
                Formula(span(_total_col(count))),
                Formula(span(_check_col(count))),
            ]
        )

    return {"name": name, "rows": rows}


def ward_sheets(
    units: Iterable[Any],
    acronyms: Sequence[str],
    tab_name: Callable[[Any], str] | None = None,
) -> list[dict[str, Any]]:
    """All wards -> one sheet each, grouped by the whole state/LGA/ward path.

    Grouping by the whole path keeps the same ward name in two LGAs on two tabs.
    First-seen order is kept, which is the register's state/LGA/ward/code order.
    """
    if tab_name is None:
        tab_name = lambda unit: _field(unit, "ward")  # noqa: E731

    groups: dict[tuple[Any, Any, Any], dict[str, Any]] = {}
    for unit in units:
        key = (
            _field(unit, "state"),
            _field(unit, "lga"),
            _field(unit, "ward"),
        )
        if key not in groups:
            groups[key] = {"name": tab_name(unit), "units": []}
        groups[key]["units"].append(unit)

    return [
        ward_sheet(name=group["name"], units=group["units"], acronyms=acronyms)
        for group in groups.values()
    ]


def ward_sheet_workbook(
    units: Iterable[Any],
    acronyms: Sequence[str],
    tab_name: Callable[[Any], str] | None = None,
    path: Any | None = None,
) -> bytes:
    """Build every ward's tab and write the workbook; return its bytes."""
    sheets = ward_sheets(units, acronyms, tab_name=tab_name)
    return write_workbook(sheets=sheets, path=path)
