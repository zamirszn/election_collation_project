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

## `fetch-register.mjs` — a state's polling units from INEC

```
node data/fetch-register.mjs BAYELSA --out DIR [--register FILE] [--quiet]
```

Writes one CSV per state in `import_polling_units`'s exact shape —
`state, lga, ward, pu_code, pu_name, registered_voters` — which is then loaded through that RPC.
Also writes a `<state>-codes.txt` listing every code, so a load can be checked afterwards.

**Why a snapshot and not a runtime call.** The source is IREV's JSON API, reached from
`data/fetch-register.mjs`. It is undocumented, its key is scraped from a browser bundle, and it
carries no licence or terms, so the app must never depend on it while serving a page. The script
fetches the hierarchy **once**; the CSV is what gets committed to a load. This is also PRD **R10**,
and it is what open question **Q6** (may register files be committed?) is about — hence the CSV
lands outside the repo by default.

### Which state's hierarchy is read, and why the lookup is by id

Every election for a state carries the same polling-unit list, so the state's most recent
governorship is used — it is the one whose delimitation is current and it covers the whole state.

The state is resolved through **`/states` to a `state_id`, then `/elections?state_id=N`**. It used to
fetch `/elections` and filter it by name, which is wrong: that endpoint returns at most 400 rows,
carries no pagination cursor, and ignores `page`/`per_page`/`limit`. Any state whose elections fall
past the cap is simply absent from the response, so the failure reads as *"no such state — check the
spelling"*, which sends you to check the wrong thing. **Abia** is such a state; Bayelsa happened to
sit inside the first 400, so the bug went unnoticed until Abia was fetched.

### What is loaded

| State | LGAs | Wards | Polling units | Register |
|---|---|---|---|---|
| Bayelsa | 8 | 105 | 2,244 | per unit, from the PVC-collection PDF |
| Abia | 17 | 184 | 4,062 | **none published** |
| Benue | 23 | 276 | 5,102 | **none published** |
| | **48** | **565** | **11,408** | 2,244 of 11,408 |

Abia's and Benue's `registered_voters` is `null` throughout — the API carries no figure and no
per-unit source exists for those two states. That is a data limitation, not a bug to fix, and the
consequences are handled rather than defaulted: turnout is hidden for those units instead of
computed as 0%, the grid's register column says "not available", and an unreported unit still shows
its code and name. The over-accreditation check is null-safe, so **none of the 9,164 units flags** —
verified after loading, and the reason `accredited > registered` must never be written as a bare
comparison.

### The two conversions that would silently corrupt the data

- **Separators.** The API returns `06/05/13/043` with slashes; the schema and the ward workbooks use
  `06-05-13-043` with hyphens. Converted on ingest. The API also offers `pu_code_string`
  (`060513043`), which is a useful cross-check but is *not* the code we store.
- **Names contain commas.** `STATE SCHOOL, OTUOKE` is a real polling unit. Every CSV here is read
  with the app's own `lib/csv.js` rather than a split on `,` — a naive split shears the columns and
  reads the registered-voter figure out of the wrong cell, which shows up as a few dozen units
  loading with no register and a state total that does not reconcile.

### The register is a second source, joined on the code

The IREV API carries **no** registered-voter figure. Bayelsa's come from INEC's own
*Bayelsa 2023 Governorship PU PVC Collection Figures* PDF
(`https://inecnigeria.org/documents/Bayelsa-2023-Governorship-PU-PVC-Collection-Figures.pdf`,
linked from `https://inecnigeria.org/statistics/pvc`), whose `Delimitation` column is the polling
unit code in hyphen form already. Pass it with `--register`.

**Join on the code, never on names.** Both sources are INEC's, and they still disagree: the PDF
splits two polling unit names mid-word across a line wrap. Name drift between two publications is
exactly how a silent mis-join happens.

`--register` refuses to guess. A unit whose row is missing, or whose figure is blank, keeps
`registered_voters = null` — a null register is deliberately *not* a zero, because a zero computes
as 0% turnout and flags the unit as over-accredited. The script prints the total it computed so it
can be checked against the source's published state figure (for Bayelsa: **1,056,862**).

### Known defects in the source itself

Not our bugs, and not correctable here — but they are why the importer reports a review list rather
than trusting a file:

- **`750` appears as the registered-voter figure on 150 polling units** (6.7% of the state, heavily
  clustered in YENAGOA). It survives INEC's own published state total, and
  `registered = collected + uncollected` still holds on every one of those rows, so it originates
  upstream and cannot be corrected from here.
- **Two polling units have zero registered voters** — `06-02-05-010` and `06-07-12-031`. INEC states
  this is the real position; they simply have no register.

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
