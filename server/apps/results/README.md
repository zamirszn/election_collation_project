# apps/results — spreadsheet parsing

Parsing-only port of the hand-rolled spreadsheet code in the React app. No models,
views or URLs: this package reads a results workbook, writes the templates and
downloads, and turns rows into validated import data.

The JS used a hand-built ZIP/XML reader and writer because SheetJS 0.18.5 carries
CVE-2023-30533. On the server the container work is openpyxl's; the rules and the
file shapes are the same.

## Modules

### `xlsx_io.py`

From `apps/web/src/lib/xlsx.js`:

| Python | JS | What it does |
|---|---|---|
| `read_workbook(path_or_bytes)` | `readWorkbook(buffer)` | Every tab, in tab-bar order, as `Sheet(name, rows)` grids of trimmed strings. An old `.xls` raises `OldXlsError`; a non-ZIP raises `NotXlsxError`. |
| `records_from_grid(rows, acronyms=())` | `recordsFromGrid(rows, acronyms)` | Finds the heading row on row 1 or 2, maps the sheet's headings (`DELIM`, `NO OF REG. VOTERS`, …) through the alias table, skips blank rows, and carries the spreadsheet row number as `_line`. |
| `bare`, `normalise_heading`, `ALIAS` | same | Heading matching ignores punctuation, spacing and case. Party acronyms passed in are never renamed. |

From `apps/web/src/lib/xlsxWrite.js`:

| Python | JS | What it does |
|---|---|---|
| `write_workbook(rows=…, sheet_name=…, sheets=…, path=…)` | `writeXlsx({ rows, sheetName, sheets })` | One sheet or many; returns the workbook bytes and optionally saves to `path`. Strings stay text, numbers stay numbers, `Formula` writes a live formula, row 1 is bold and frozen. |
| `Formula(f)` | `{ f: "SUM(A2:A4)" }` | A formula cell with no cached value, so the reader reads it back as blank (as the JS reader did). |
| `col_name(i)` | `colName(i)` | 0 -> `A`, 26 -> `AA`. |
| `sheet_name_for`, `unique_sheet_names` | same | Excel-legal tab names (31 characters, no `[]:*?/\`), made unique case-insensitively. |
| `crc32` | `crc32` | Kept for parity; openpyxl/ZIP does the real work now. |

### `import_rows.py`

From `apps/web/src/lib/importRows.js`:

| Python | JS | What it does |
|---|---|---|
| `validate_rows(headers, rows, acronyms)` | `validate` | One tab: required columns, unknown columns, party columns, duplicate codes, whole-number figures, totals rows, unfilled template rows. Returns fatal/review data rather than raising. |
| `validate_workbook(records, acronyms)` | `validateWorkbook` | Every tab as one file; skips tabs that are not results sheets; a bad results tab is fatal; duplicate polling units across tabs are caught; one summary line per tab. |
| `parse_import_rows(sheets, acronyms)` | — | The raise-on-fatal entry point. Normalises raw sheets, skips cover/note tabs, and raises `ImportValidationError` when a results tab cannot be imported or a column is unknown. |
| `first_usable_sheet(sheets)` | `firstUsableSheet` | The first tab that is actually a results sheet, else index 0. |
| `is_whole`, `bare`, `PU_CODE`, `SUMMARY_ROW`, `REQUIRED`, `FIGURE_COLS`, `IGNORED` | same | The row rules, unchanged. |

From `data/workbook-to-csv.mjs` (`analyse`):

| Python | What it does |
|---|---|
| `review_rows(sheets)` | The data-quality review list (PRD R14): a repeated placeholder register figure, zero and implausibly small registers, a polling-unit name repeated across two codes, an `RA` column disagreeing with the sheet name, and check formulas that do not match total-cast minus accredited. Returns `ReviewFinding(sheet, text)`; findings never stop an import. |

### `ward_sheet.py`

From `apps/web/src/lib/wardSheet.js`:

| Python | JS | What it does |
|---|---|---|
| `ward_headings(acronyms)` | `wardHeadings` | `S/N, RA, PU, DELIM, NO OF REG. VOTERS, NO. ACCREDITED VOTERS`, the party columns, then `VALID VOTERS, REJECT VOTERS, TOTAL VOTER CAST, CHECK FOR OVER VOTING`. |
| `ward_sheet(name, units, acronyms)` | `wardSheet` | One ward -> `{"name", "rows"}` with one row per polling unit, live formulas for valid/total/check, and a `TOTAL` row. |
| `ward_sheets(units, acronyms, tab_name=None)` | `wardSheets` | One tab per state/LGA/ward path, first-seen order, unique tab names when written. |
| `ward_sheet_workbook(units, acronyms, tab_name=None, path=None)` | — | The same sheets written out; returns the workbook bytes. |

## Tests

`tests/` ports the four JS suites (`importRows.test.mjs`, `xlsx.test.mjs`,
`xlsxWrite.test.mjs`, `wardSheet.test.mjs`) plus the review-list checks. They are
pure functions — no database, no Django settings.

```
cd server
pytest apps/results/tests
```

Requires `openpyxl` and `pytest` (both in `requirements.txt` /
`requirements-dev.txt`).
