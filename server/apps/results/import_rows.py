"""The rules that decide which rows of an uploaded sheet are votes, plus the
data-quality review list shown before an import.

Ported from:

* ``apps/web/src/lib/importRows.js``  -> :func:`validate_rows`,
  :func:`validate_workbook`, :func:`first_usable_sheet`, :func:`is_whole`,
  :data:`REQUIRED`, :data:`FIGURE_COLS`, :data:`PU_CODE`, :data:`SUMMARY_ROW`,
  :data:`IGNORED`
* ``data/workbook-to-csv.mjs`` (``analyse``) -> :func:`review_rows`, the review
  list required by PRD R14

Public functions:

``parse_import_rows(sheets, acronyms)``
    The raise-on-fatal entry point for a whole workbook.  It normalises each tab's
    grid, skips tabs that are not results sheets (a cover page, a note), and
    raises :class:`ImportValidationError` when a tab *is* a results sheet but
    cannot be imported.  That is deliberate: importing ten wards while silently
    leaving two out is the failure this prevents.  Unknown party/reference
    columns raise here too.

``validate_rows(headers, rows, acronyms)``
    One tab, returning a :class:`ValidationResult` (``fatal`` or ``good`` /
    ``errors`` / ``party_cols`` / ``unfilled`` / ``totals``).  This is the Python
    form of the JS ``validate`` and is kept public so callers that already have
    headers can use it directly.

``validate_workbook(records, acronyms)``
    The Python form of the JS ``validateWorkbook``: every tab checked as one
    file, with a line per tab and cross-tab duplicate polling units caught.

``review_rows(sheets)``
    The data-quality review list: a repeated placeholder register figure, zero
    registers, implausibly small registers, a polling-unit name repeated across
    two codes, an ``RA`` column that disagrees with the sheet name, and check
    formulas that do not match total-cast minus accredited.  Findings do not stop
    an import; they are what the admin reads first.

Nothing here touches Django or the database.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Iterable, Sequence

from .xlsx_io import GridRecords, records_from_grid

__all__ = [
    "FIGURE_COLS",
    "IGNORED",
    "ImportRow",
    "ImportValidationError",
    "PU_CODE",
    "REQUIRED",
    "ReviewFinding",
    "RowError",
    "SUMMARY_ROW",
    "TabSummary",
    "ValidationResult",
    "WorkbookValidation",
    "bare",
    "first_usable_sheet",
    "is_whole",
    "parse_import_rows",
    "review_rows",
    "validate_rows",
    "validate_workbook",
]


# A row cannot be imported without these.
REQUIRED = ["pu_code", "accredited_voters", "rejected_votes"]

# The columns a person actually writes in: the two figures, and one per party.
# ``pu_code`` is not among them because every row of the template already has one.
FIGURE_COLS = ["accredited_voters", "rejected_votes"]

# Every real polling unit code: SS-LL-WW-PPP, e.g. 25-10-01-001.
PU_CODE = re.compile(r"^\d{2}-\d{2}-\d{2}-\d{3}$")

# A sheet's own totals row.
SUMMARY_ROW = re.compile(
    r"^(sub\s*-?\s*total|grand\s+total|total|sum)$", re.IGNORECASE
)


def bare(heading: Any) -> str:
    """Heading -> letters and digits only, lower-cased (punctuation-blind)."""
    return re.sub(r"[^a-z0-9]", "", str(heading if heading is not None else "").lower())


def is_whole(value: Any) -> bool:
    """A whole number as a spreadsheet writes it.

    ``600.0`` is accepted alongside ``600`` because that is what a whole number
    looks like when it comes out of a spreadsheet; ``600.5`` is not, because there
    are no half votes.
    """
    return re.fullmatch(r"\d+(?:\.0+)?", str(value)) is not None


# Columns a converted sheet may legitimately carry that the importer does not
# use.  Anything else has to be a party, and is checked as one.
IGNORED = {
    bare(heading)
    for heading in (
        "s/n",
        "sn",
        "ra",
        "pu",
        "pu_name",
        "polling_unit",
        "polling_unit_code",
        "delim",
        "ward",
        "lga",
        "state",
        "polling_unit_name",
        "registered_voters",
        "no_of_reg_voters",
        "no_reg_voters",
        "no_of_registered_voters",
        "no_accredited_voters",
        "no_of_accredited_voters",
        "valid_votes",
        "valid_voters",
        "reject_voters",
        "rejected_votes",
        "total_votes_cast",
        "total_voter_cast",
        "check_for_over_voting",
        "over_voting",
        "remarks",
    )
}


# ---------------------------------------------------------------------------
# Results


class ImportValidationError(Exception):
    """A workbook (or results tab) cannot be imported; the message is the reason."""


@dataclass
class ImportRow:
    """One importable result row."""

    _line: int | None
    pu_code: str
    accredited_voters: int
    rejected_votes: int
    party_votes: dict[str, int] = field(default_factory=dict)


@dataclass
class RowError:
    """A row that must be fixed; ``sheet`` is set when the row came from a tab."""

    line: int | None
    text: str
    sheet: str | None = None


@dataclass
class TabSummary:
    """One line of the per-tab report."""

    name: str
    good: int = 0
    errors: int = 0
    unfilled: int = 0
    totals: int = 0


@dataclass
class ValidationResult:
    """The result of checking one tab.

    ``fatal`` is set only when nothing about the tab can be imported.  Otherwise
    ``good`` holds the accepted rows, ``errors`` the row-level problems,
    ``party_cols`` the party columns found, and ``unfilled``/``totals`` the rows
    deliberately skipped.
    """

    fatal: str | None = None
    good: list[ImportRow] = field(default_factory=list)
    errors: list[RowError] = field(default_factory=list)
    party_cols: list[str] = field(default_factory=list)
    unfilled: int = 0
    totals: int = 0


@dataclass
class WorkbookValidation:
    """The result of checking a whole workbook."""

    fatal: str | None = None
    good: list[ImportRow] = field(default_factory=list)
    errors: list[RowError] = field(default_factory=list)
    party_cols: list[str] = field(default_factory=list)
    unfilled: int = 0
    totals: int = 0
    tabs: list[TabSummary] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ReviewFinding:
    """One entry in the data-quality review list, tagged with its tab."""

    sheet: str
    text: str

    def __str__(self) -> str:  # what a template can print directly
        return f"{self.sheet}: {self.text}"


# ---------------------------------------------------------------------------
# One tab


def _text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _whole_number(value: Any) -> int:
    """``"600.0"`` -> ``600`` (the JS ``Number(...)`` after ``isWhole``)."""
    return int(float(str(value)))


def validate_rows(
    headers: Sequence[str],
    rows: Sequence[dict[str, Any]],
    acronyms: Sequence[str],
) -> ValidationResult:
    """Check one tab's rows; the Python form of the JS ``validate``.

    The whole tab is checked before anything is accepted, so a mistake costs a
    re-pick rather than a half-imported ward.
    """
    headers = list(headers)
    missing = [heading for heading in REQUIRED if heading not in headers]
    if missing:
        return ValidationResult(
            fatal=(
                f"Missing column{'' if len(missing) == 1 else 's'}: "
                f"{', '.join(missing)}. The file needs {', '.join(REQUIRED)}, "
                "plus one column per party."
            )
        )

    known = {acronym.lower() for acronym in acronyms}
    party_cols = [heading for heading in headers if heading in known]

    # A blank heading over a column of figures is a heading somebody deleted;
    # calling that "not a party" would drop its votes in silence.
    if any(not heading for heading in headers) and any(
        _text(row.get("", "")) != "" for row in rows
    ):
        return ValidationResult(
            fatal=(
                "A column of figures has no heading. Give it a name — a party "
                "column takes the party’s acronym — or empty the column, because "
                "a column I cannot name is a column I cannot count."
            )
        )

    # A column that is neither a party nor a known-external one is an error, not
    # a warning: the valid-vote figure is derived from these columns, so a
    # silently dropped party column would understate every total.
    unknown = [
        heading
        for heading in headers
        if heading
        and heading not in known
        and bare(heading) not in IGNORED
        and heading not in REQUIRED
    ]
    if unknown:
        plural = "s" if len(unknown) > 1 else ""
        return ValidationResult(
            fatal=(
                f"This file has column{plural} I do not recognise: "
                f"{', '.join(unknown)}. If they are parties, add them on the "
                "Parties page first — otherwise their votes would be silently "
                f"dropped. Known parties: {', '.join(acronyms)}."
            )
        )

    if not party_cols:
        return ValidationResult(
            fatal=(
                "This file has no party columns. It needs one column per party, "
                f"named by acronym ({', '.join(acronyms)})."
            )
        )

    seen: set[str] = set()
    good: list[ImportRow] = []
    errors: list[RowError] = []
    # Counted rather than complained about: an unfilled row is the normal state of
    # a half-done sheet.
    unfilled = 0
    totals = 0
    figure_cols = [*FIGURE_COLS, *party_cols]

    for row in rows:
        code = _text(row.get("pu_code", ""))
        has_figures = any(_text(row.get(col, "")) != "" for col in figure_cols)

        # The sheet's own totals row: it says so in a cell and carries no code.
        if not PU_CODE.fullmatch(code) and any(
            isinstance(value, str) and SUMMARY_ROW.fullmatch(value.strip())
            for value in row.values()
        ):
            totals += 1
            continue

        # A row of the template nobody has filled in yet.  Typing even one 0 is
        # what turns it back into a row.
        if PU_CODE.fullmatch(code) and not has_figures:
            unfilled += 1
            continue

        problems: list[str] = []
        if not code:
            problems.append("no polling unit code")
        elif not PU_CODE.fullmatch(code):
            problems.append(
                f'"{code}" is not a polling unit code — the form is 25-10-01-001'
            )
        elif code in seen:
            problems.append(f"{code} appears twice in this file")

        for heading in FIGURE_COLS:
            value = _text(row.get(heading, ""))
            if value == "":
                problems.append(f"{heading} is empty")
            elif not is_whole(value):
                problems.append(
                    f'{heading} must be a whole number (found "{value}")'
                )

        party_votes: dict[str, int] = {}
        for heading in party_cols:
            value = _text(row.get(heading, ""))
            # Blank counts as zero: a sheet that leaves a party's cell empty means
            # no votes for it.
            if value == "":
                party_votes[heading.upper()] = 0
                continue
            if not is_whole(value):
                problems.append(
                    f'{heading.upper()} must be a whole number (found "{value}")'
                )
            else:
                party_votes[heading.upper()] = _whole_number(value)

        if problems:
            errors.append(
                RowError(line=row.get("_line"), text="; ".join(problems))
            )
        else:
            seen.add(code)
            good.append(
                ImportRow(
                    _line=row.get("_line"),
                    pu_code=code,
                    accredited_voters=_whole_number(row.get("accredited_voters")),
                    rejected_votes=_whole_number(row.get("rejected_votes")),
                    party_votes=party_votes,
                )
            )

    return ValidationResult(
        good=good,
        errors=errors,
        party_cols=party_cols,
        unfilled=unfilled,
        totals=totals,
    )


# ---------------------------------------------------------------------------
# A whole workbook


def _as_records(sheet: Any, acronyms: Sequence[str]) -> GridRecords:
    """Accept a ``GridRecords``, a Sheet/dict with headers, or a raw grid."""
    if isinstance(sheet, GridRecords):
        return sheet
    if isinstance(sheet, dict):
        name = str(sheet.get("name", ""))
        if "headers" in sheet:
            return GridRecords(
                name,
                list(sheet.get("headers") or []),
                list(sheet.get("rows") or []),
            )
        records = records_from_grid(sheet.get("rows") or [], acronyms)
        return GridRecords(name, records.headers, records.rows)

    name = str(getattr(sheet, "name", ""))
    if hasattr(sheet, "headers"):
        return GridRecords(
            name,
            list(getattr(sheet, "headers") or []),
            list(getattr(sheet, "rows") or []),
        )
    records = records_from_grid(getattr(sheet, "rows", []) or [], acronyms)
    return GridRecords(name, records.headers, records.rows)


def _records_list(sheets: Any, acronyms: Sequence[str]) -> list[GridRecords]:
    # A single sheet passed by mistake is treated as a one-tab workbook.
    if isinstance(sheets, GridRecords) or isinstance(sheets, dict):
        sheets = [sheets]
    elif hasattr(sheets, "rows") and not isinstance(sheets, (list, tuple)):
        sheets = [sheets]
    return [_as_records(sheet, acronyms) for sheet in sheets]


def validate_workbook(
    records: Sequence[Any], acronyms: Sequence[str]
) -> WorkbookValidation:
    """Check every tab as one file; the Python form of ``validateWorkbook``.

    A tab that is not a results sheet at all is skipped rather than complained
    about.  A tab that *is* one and cannot be imported makes the whole workbook
    fatal, because the alternative is importing ten wards and silently leaving
    two out.
    """
    normalised = [_as_records(record, acronyms) for record in records]

    checked: list[tuple[GridRecords, ValidationResult]] = []
    skipped: list[str] = []
    for record in normalised:
        if "pu_code" not in record.headers:
            skipped.append(record.name)
            continue
        checked.append((record, validate_rows(record.headers, record.rows, acronyms)))

    if not checked:
        count = len(normalised)
        plural = "" if count == 1 else "s"
        return WorkbookValidation(
            fatal=(
                f"None of this workbook's {count} tab{plural} is a results sheet. "
                f"Each tab needs a row of headings carrying "
                f"{', '.join(REQUIRED)}, plus one column per party."
            ),
            skipped=skipped,
        )

    bad = next((item for item in checked if item[1].fatal), None)
    if bad is not None:
        fatal = bad[1].fatal or ""
        if len(checked) > 1:
            fatal = f"Tab “{bad[0].name}”: {fatal}"
        return WorkbookValidation(fatal=fatal, skipped=skipped)

    good: list[ImportRow] = []
    errors: list[RowError] = []
    party_cols: list[str] = []
    seen: dict[str, str] = {}
    tabs: list[TabSummary] = []
    unfilled = 0
    totals = 0

    for record, check in checked:
        tab = TabSummary(
            name=record.name,
            good=0,
            errors=len(check.errors),
            unfilled=check.unfilled,
            totals=check.totals,
        )
        tabs.append(tab)
        unfilled += check.unfilled
        totals += check.totals
        for column in check.party_cols:
            if column not in party_cols:
                party_cols.append(column)

        for row in check.good:
            at = seen.get(row.pu_code)
            if at is not None:
                errors.append(
                    RowError(
                        line=row._line,
                        text=(
                            f"{row.pu_code} is on the “{at}” tab as well. A polling "
                            "unit can only appear once in a workbook."
                        ),
                        sheet=record.name,
                    )
                )
                continue
            seen[row.pu_code] = record.name
            tab.good += 1
            good.append(row)

        for error in check.errors:
            errors.append(
                RowError(line=error.line, text=error.text, sheet=record.name)
            )

    return WorkbookValidation(
        good=good,
        errors=errors,
        party_cols=party_cols,
        unfilled=unfilled,
        totals=totals,
        tabs=tabs,
        skipped=skipped,
    )


def parse_import_rows(sheets: Any, acronyms: Sequence[str]) -> WorkbookValidation:
    """Normalise every tab and raise when the workbook cannot be imported.

    ``sheets`` may be the output of :func:`~apps.results.xlsx_io.read_workbook`
    (or any iterable of ``{name, rows}`` / ``GridRecords``).  Cover and note tabs
    are skipped; an unrecognised column or an unimportable results tab raises
    :class:`ImportValidationError`.
    """
    result = validate_workbook(_records_list(sheets, acronyms), acronyms)
    if result.fatal:
        raise ImportValidationError(result.fatal)
    return result


def first_usable_sheet(sheets: Sequence[Any]) -> int:
    """Index of the first tab that is actually a results sheet, else ``0``."""
    for index, sheet in enumerate(sheets):
        headers = (
            sheet.headers
            if hasattr(sheet, "headers")
            else sheet.get("headers", [])
        )
        if all(heading in headers for heading in REQUIRED):
            return index
    return 0


# ---------------------------------------------------------------------------
# The data-quality review list
#
# From ``data/workbook-to-csv.mjs``.  These findings do not stop an import; they
# are what the admin reads first, because every one of them has been observed in
# the owner's real workbooks.

_NON_PARTY = {
    "s/n",
    "sn",
    "ra",
    "pu",
    "delim",
    "polling unit",
    "polling unit code",
    "no of reg. voters",
    "no. reg voters",
    "registered voters",
    "no of registered voters",
    "no. accredited voters",
    "no accredited voters",
    "accredited voters",
    "valid voters",
    "valid votes",
    "reject voters",
    "rejected votes",
    "total voter cast",
    "total votes cast",
    "check for over voting",
    "over voting",
    "remarks",
}


def _clean_heading(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value if value is not None else "").strip().lower())


def _cell(row: Sequence[Any] | None, index: int) -> str:
    if row is None or index < 0 or index >= len(row):
        return ""
    return _text(row[index])


def _integer(value: Any) -> int | None:
    """The review's integer reader: digits only, as the JS ``num`` did."""
    text = _text(value)
    return int(text) if re.fullmatch(r"\d+", text) else None


@dataclass
class _SheetReview:
    findings: list[str] = field(default_factory=list)
    total_mismatch: str | None = None
    party_cols: list[str] = field(default_factory=list)
    header_at: int = -1


def _analyse_sheet(sheet_name: str, rows: Sequence[Sequence[Any]]) -> _SheetReview | None:
    """One sheet's findings; ``None`` when it is not a polling-unit sheet."""
    clean_rows = [[_clean_heading(cell) for cell in (row or [])] for row in rows]
    header_at = next(
        (i for i, row in enumerate(clean_rows) if "delim" in row), -1
    )
    if header_at == -1:
        return None

    header = clean_rows[header_at]
    findings: list[str] = []

    def at(name: str) -> int:
        try:
            return header.index(name)
        except ValueError:
            return -1

    i_delim = at("delim")
    i_pu = next(
        (i for i, heading in enumerate(header) if heading in ("pu", "polling unit")),
        -1,
    )
    i_ra = at("ra")
    i_reg = next(
        (i for i, heading in enumerate(header) if "reg" in heading and "voter" in heading),
        -1,
    )
    i_acc = next(
        (i for i, heading in enumerate(header) if "accredited" in heading), -1
    )
    i_rej = next(
        (i for i, heading in enumerate(header) if "reject" in heading), -1
    )
    i_chk = next(
        (i for i, heading in enumerate(header) if "over voting" in heading), -1
    )

    # A party column is any column that is not one of the sheet's own
    # bookkeeping columns, so a workbook with more parties needs no code change.
    party_cols = [
        (i, str(rows[header_at][i]).strip().upper())
        for i, heading in enumerate(header)
        if heading and heading not in _NON_PARTY
    ]

    if "no of reg. voters" not in header and i_reg == -1:
        findings.append("no registered-voters column")
    if i_delim == -1:
        findings.append("no DELIM column")
    if i_acc == -1:
        findings.append("no accredited-voters column")
    if i_rej == -1:
        findings.append("no rejected-votes column")
    if not party_cols:
        findings.append("no party columns")

    data: list[dict[str, Any]] = []
    total_row: Sequence[Any] | None = None
    seen_code: set[str] = set()
    seen_name: dict[str, str] = {}
    register_counts: dict[int, int] = {}
    bad_checks = 0
    all_rows = 0
    register_total = 0
    i_cast = next(
        (
            i
            for i, heading in enumerate(header)
            if "total voter cast" in heading or "total votes cast" in heading
        ),
        -1,
    )

    for i in range(header_at + 1, len(rows)):
        row = rows[i]
        code = _cell(row, i_delim)
        if not PU_CODE.fullmatch(code):
            # The TOTAL row: numbers but no polling-unit code.  Recorded so the
            # sheet's own arithmetic can be compared with the rows.
            if row and any(_text(cell) != "" for cell in row) and _integer(
                _cell(row, i_reg)
            ) is not None:
                total_row = row
            continue
        if code in seen_code:
            findings.append(f"polling unit {code} appears twice")
        seen_code.add(code)
        all_rows += 1

        name = _cell(row, i_pu)
        if name:
            if name in seen_name and seen_name[name] != code:
                findings.append(
                    f'two polling units share the name "{name}" '
                    f"({seen_name[name]} and {code})"
                )
            seen_name[name] = code

        reg = _integer(_cell(row, i_reg))
        if reg is None:
            findings.append(
                f'{code}: registered voters is not a number ("{_cell(row, i_reg)}")'
            )
        else:
            register_total += reg
            register_counts[reg] = register_counts.get(reg, 0) + 1
            if reg == 0:
                findings.append(f"{code}: zero registered voters")
            elif reg < 25:
                findings.append(f"{code}: only {reg} registered voters")

        acc = _integer(_cell(row, i_acc))
        rej = _integer(_cell(row, i_rej))
        if acc is None:
            findings.append(
                f'{code}: accredited voters is not a number ("{_cell(row, i_acc)}")'
            )
        if rej is None:
            findings.append(
                f'{code}: rejected votes is not a number ("{_cell(row, i_rej)}")'
            )

        # Only flagged when the sheet carries figures: on a blank template every
        # cell is 0 and the check has nothing to compare.
        if i_chk != -1 and acc is not None and rej is not None and acc + rej > 0:
            cast = _integer(_cell(row, i_cast))
            check = _cell(row, i_chk)
            if (
                cast is not None
                and check != ""
                and _integer(check) is not None
                and _integer(check) != cast - acc
            ):
                bad_checks += 1

        ra = _cell(row, i_ra)
        parties = [(acronym, _integer(_cell(row, index)) or 0) for index, acronym in party_cols]

        # A row with no figure anywhere is an unfilled template row, not a unit
        # where nobody voted.  Importing it would mark the unit as reported.
        if (
            (acc or 0) == 0
            and (rej or 0) == 0
            and all(not votes for _, votes in parties)
        ):
            continue

        data.append(
            {
                "code": code,
                "name": name,
                "ra": ra,
                "reg": reg,
                "acc": acc,
                "rej": rej,
                "parties": parties,
            }
        )

    if i_ra != -1:
        registration_areas = sorted(
            {item["ra"] for item in data if item["ra"]}
        )
        if registration_areas and not any(
            _clean_heading(area) == _clean_heading(sheet_name)
            for area in registration_areas
        ):
            findings.append(
                f'the RA column says "{" / ".join(registration_areas)}" '
                f'but the sheet is named "{sheet_name}"'
            )

    if re.search(r"[.\s]$", sheet_name):
        findings.append(
            f'the sheet name "{sheet_name}" has stray punctuation or a trailing space'
        )

    for reg, count in register_counts.items():
        if count >= 3:
            findings.append(
                f"{reg} appears as the registered-voter figure on {count} polling "
                "units — a placeholder?"
            )
    if bad_checks:
        findings.append(
            f"{bad_checks} row(s) have a CHECK FOR OVER VOTING cell that does not "
            "match total-cast minus accredited"
        )

    total_mismatch: str | None = None
    if total_row is not None and i_reg != -1:
        stated = _integer(_cell(total_row, i_reg))
        if stated is not None and stated != register_total:
            total_mismatch = (
                f"the TOTAL row says {stated} registered voters but the "
                f"{all_rows} rows add up to {register_total}"
            )
        first = _cell(total_row, 0)
        if _integer(first) is not None and _integer(first) != all_rows:
            extra = (
                f'its first cell says "{first}" where the sheet has '
                f"{all_rows} polling units"
            )
            total_mismatch = (
                f"{total_mismatch}; {extra}" if total_mismatch else extra
            )

    return _SheetReview(
        findings=findings,
        total_mismatch=total_mismatch,
        party_cols=[acronym for _, acronym in party_cols],
        header_at=header_at,
    )


def review_rows(sheets: Any) -> list[ReviewFinding]:
    """The data-quality review list for one workbook (or one sheet).

    ``sheets`` accepts the raw forms :func:`~apps.results.xlsx_io.read_workbook`
    returns: a :class:`~apps.results.xlsx_io.Sheet`, a ``{name, rows}`` mapping,
    or an iterable of either.  Tabs with no ``DELIM`` column (a cover page, a
    note) are not polling-unit sheets and produce no findings, exactly as the
    conversion script skipped them.  The findings never stop an import.
    """
    if isinstance(sheets, dict) or hasattr(sheets, "rows"):
        if not isinstance(sheets, (list, tuple)):
            sheets = [sheets]

    out: list[ReviewFinding] = []
    for sheet in sheets:
        if isinstance(sheet, dict):
            name = str(sheet.get("name", ""))
            rows = sheet.get("rows") or []
        else:
            name = str(getattr(sheet, "name", ""))
            rows = getattr(sheet, "rows", []) or []
        analysis = _analyse_sheet(name, rows)
        if analysis is None:
            continue
        out.extend(ReviewFinding(name, finding) for finding in analysis.findings)
        if analysis.total_mismatch:
            out.append(ReviewFinding(name, f"TOTAL row: {analysis.total_mismatch}"))
    return out
