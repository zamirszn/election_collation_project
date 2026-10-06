# data/

Import tooling. Nothing here runs in the browser or the app — these are command-line scripts an
admin runs by hand, so that spreadsheet parsing stays out of the web bundle and out of the agent's
WebView (PRD §6.3 R7–R10).

## `xlsx.mjs` — a minimal `.xlsx` reader

Reads the cell grid out of a workbook. Not a general-purpose library: no writing, no formulas, no
encryption, no streaming — just the three XML parts a `.xlsx` needs to yield its rows.

Hand-rolled deliberately. The only SheetJS build on npm is 0.18.5, which carries
**CVE-2023-30533** (prototype pollution), and the fixed releases are published off-registry and
cannot be installed. It also matches the house idiom — `apps/web/src/lib/csv.js` exists for exactly
the same reason.

## `workbook-to-csv.mjs` — ward sheet → importer CSV

```
node data/workbook-to-csv.mjs <workbook.xlsx> [--out DIR] [--sheet NAME] [--keep-empty] [--quiet]
```

Writes one CSV per sheet, in the shape the admin importer expects:
`pu_code, accredited_voters, rejected_votes`, then one column per party named by acronym.

**It writes outside the repo by default** — to a `Downloads` directory beside the working tree — so
no register data lands in a commit. PRD open question **Q6** (whether register files may be
committed) is still unanswered; until it is, nothing here writes into the working tree unless you
point `--out` at it.

### What it has to cope with

The three workbooks this was built against — EKEREMOR, KOLOKUMA OPOKUMA and OGBIA — disagree with
each other, so none of this can be assumed:

| | |
|---|---|
| Header row | row **1** in OGBIA, row **2** in the other two |
| TOTAL row | **not** the row with a blank column A. In EKEREMOR column A holds a stale unit count (it says `4` on a sheet with 21 polling units). It is recognised instead by having **no DELIM code**, because every real row has one |
| Sheet names | one is `OGBIA .` — trailing space and a full stop |
| Party columns | classified by **exclusion** — any column that is not one of the sheet's own bookkeeping columns is a party. A workbook with more parties than another needs no code change, and a party column can never be silently dropped |

`VALID VOTERS`, `TOTAL VOTER CAST` and `CHECK FOR OVER VOTING` are deliberately **not** emitted. The
first two are arithmetic the database recomputes and constrains; the third is a formula whose defects
are reported instead of trusted.

### Blank templates

All three supplied workbooks are **unfilled templates**: the register and the polling-unit list are
there, but accredited voters and every party cell are empty. A row with no figure anywhere is
therefore left out, and counted — importing those rows would create a result for every polling unit,
and a result row is what makes a unit count as *reported*, so a blank workbook would report an
entire ward as counted and every progress figure in the app would be a lie. `--keep-empty` is there
for the genuinely all-zero result, which is indistinguishable from an unfilled row and so has to be
asserted rather than inferred.

### Data-quality findings

The script prints findings rather than rejecting the file — none of them stop an import, but all of
them have been observed in the real sheets:

- `750` used as a placeholder registered-voter figure on 3–6 polling units per sheet
- polling units with zero registered voters, and units with 1, 2, 3 or 4
- an `RA` column that disagrees with the sheet name (`ODI (NORTH) I` on a sheet named `ODI NORTH I`)
- a sheet named `OGBIA .`
- the stale first cell of the TOTAL row
- `CHECK FOR OVER VOTING` cells that do not match total-cast minus accredited

The script also lists the party acronyms it found. **Every one of those must already exist as a party
in the app**, because the importer refuses an unrecognised column on purpose — a silently dropped
party column would move votes out of the total with nothing looking wrong.
