// The owner's ward sheet — the one shape of workbook this app both hands out and reads back.
//
// Every collation officer in the field is filling in a sheet that looks like this, so the template has
// to look like it too. It comes from EKEREMOR.xlsx, the LGA workbook the owner sent (2026-10-15): one
// tab per ward, the headings below on row 2 there and row 1 here, one row per polling unit, and a
// totals row at the bottom.
//
//   S/N │ RA │ PU │ DELIM │ NO OF REG. VOTERS │ NO. ACCREDITED VOTERS │ <party columns> │
//   VALID VOTERS │ REJECT VOTERS │ TOTAL VOTER CAST │ CHECK FOR OVER VOTING
//
// Three of those columns are the sheet's own arithmetic rather than anything anybody writes, and they
// are written as formulas so the sheet keeps working the way the owner's does — the officer still gets
// the over-voting check on the row they are filling in. The importer ignores them (`importRows.js`
// IGNORED) because the database recomputes the same arithmetic from the party columns, and `DELIM` is
// the polling unit code while `PU` is its name, which is the reverse of how the rest of this codebase
// spells them.
//
// Nothing here is a second copy of the importer's rules: the headings are spelled as the officer's
// sheets spell them and the reader's alias table (`xlsx.js:164-179`) is what maps them back. If a
// heading below stops being recognised, the import says so.

// Spelled with the extension, unlike the other lib-to-lib imports in this app: this file is imported
// by a Node test as well as by Vite, and Node does not guess one. Vite resolves both.
import { colName } from './xlsxWrite.js'

// The columns either side of the parties. The party columns sit between them, one per acronym, in the
// order the database lists the parties — which is alphabetical, and is how the owner's sheets order
// them too (A, AA, ADC, ADP, APM, APGA, APC, ...).
export const HEAD_LEFT = ['S/N', 'RA', 'PU', 'DELIM', 'NO OF REG. VOTERS', 'NO. ACCREDITED VOTERS']
export const HEAD_RIGHT = ['VALID VOTERS', 'REJECT VOTERS', 'TOTAL VOTER CAST', 'CHECK FOR OVER VOTING']

// Where the totals row says so. Any cell of it would do — the importer looks at the whole row — but
// the owner's sheets put it under DELIM, and it is the column a reader's eye is on anyway.
export const SUMMARY_LABEL = 'TOTAL'

export const wardHeadings = (acronyms) => [...HEAD_LEFT, ...acronyms, ...HEAD_RIGHT]

// The row and column arithmetic, in one place, because a formula that points at the wrong column is
// the kind of mistake that produces a plausible number: `VALID VOTERS` summing one party short would
// still look like a total.
const rowOf = (i) => i + 2 // row 1 is the headings
const partyCol = (i) => 6 + i
const validCol = (n) => 6 + n
const rejectCol = (n) => 7 + n
const totalCol = (n) => 8 + n
const checkCol = (n) => 9 + n

// One ward -> one tab: `{ name, rows }`, ready for `writeXlsx({ sheets: [...] })`. `units` is the
// rows `election_result_template` returns, already in the order the register is read.
//
// The figures the officer fills in are left blank rather than zeroed — a 0 in every row of a
// half-finished sheet would import as a real result saying nobody voted (see `importRows.js:104-108`).
export function wardSheet({ name, units, acronyms }) {
  const n = acronyms.length
  const head = wardHeadings(acronyms)
  const rows = [head]
  const last = rowOf(units.length - 1) // the last polling unit's row

  units.forEach((u, i) => {
    const r = rowOf(i)
    const first = partyCol(0)
    const lastParty = partyCol(n - 1)
    rows.push([
      i + 1, // S/N
      u.ward ?? name, // RA — the registration area, which is what a ward is called on these sheets
      u.pu_name, // PU
      u.pu_code, // DELIM — the code, despite the positional name
      u.registered_voters ?? '', // NO OF REG. VOTERS
      '', // NO. ACCREDITED VOTERS — the officer writes this
      ...acronyms.map(() => ''), // the votes
      n ? { f: `SUM(${colName(first)}${r}:${colName(lastParty)}${r})` } : '',
      '', // REJECT VOTERS — written by the officer
      { f: `${colName(validCol(n))}${r}+${colName(rejectCol(n))}${r}` },
      { f: `${colName(totalCol(n))}${r}-${colName(5)}${r}` },
    ])
  })

  // The totals row the owner's sheets carry. It is skipped on import — the database works the same
  // arithmetic out itself — but it is what makes the sheet readable in the field, and leaving it out
  // would make our template the one sheet in the LGA that does not add up.
  if (units.length) {
    const span = (c) => `SUM(${colName(c)}2:${colName(c)}${last})`
    rows.push([
      '', '', '', SUMMARY_LABEL,
      { f: span(4) }, { f: span(5) },
      ...acronyms.map((_, i) => ({ f: span(partyCol(i)) })),
      { f: span(validCol(n)) }, { f: span(rejectCol(n)) },
      { f: span(totalCol(n)) }, { f: span(checkCol(n)) },
    ])
  }

  return { name, rows }
}

// The tabs for a whole workbook, one per ward, with the names made unique for Excel. A ward name is
// not unique on its own — every LGA has a `CENTRAL` — so a caller that has several should label them
// with the LGA when the bare name is ambiguous, and this only has to settle the rest.
//
// Grouped by the whole path rather than by the ward name, because the same ward name really does occur
// in two LGAs of one state and merging them would put two wards' polling units on one tab. First-seen
// order is kept: the register arrives sorted by state, LGA, ward and code, so the tabs come out in the
// order the sheets are handed round.
export function wardSheets({ units, acronyms, tabName = (u) => u.ward }) {
  const groups = new Map()
  for (const u of units) {
    const key = `${u.state}\u0000${u.lga}\u0000${u.ward}`
    if (!groups.has(key)) groups.set(key, { name: tabName(u), units: [] })
    groups.get(key).units.push(u)
  }
  return [...groups.values()].map((g) => wardSheet({ name: g.name, units: g.units, acronyms }))
}
