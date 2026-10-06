// Turn a ward workbook (.xlsx) into the admin importer's CSV.
//
//   node data/workbook-to-csv.mjs <workbook.xlsx> [--out DIR] [--sheet NAME] [--quiet]
//
// The three workbooks this was built against are EKEREMOR, KOLOKUMA OPOKUMA and OGBIA. They differ
// in ways that have to be handled rather than assumed:
//
//   * the header is on row 1 in OGBIA and row 2 in the other two (PRD R8),
//   * the TOTAL row is not recognisable by column A being blank — in EKEREMOR column A holds a
//     stale unit count (it says 4 on a sheet with 21 polling units). It is recognised here by
//     having no DELIM code, because every real row has one,
//   * one sheet is named "OGBIA ." with a trailing space and period.
//
// Only the columns the importer uses are emitted. VALID VOTERS, TOTAL VOTER CAST and CHECK FOR OVER
// VOTING are deliberately dropped: the first two are arithmetic the database recomputes and
// constrains, and the third is a formula whose two defects are reported below rather than trusted.
//
// Everything is written OUTSIDE the repo unless you point --out inside it, so no register data ends
// up committed. See data/README.md.

import { writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { basename, join, extname } from 'node:path'
import { readWorkbook } from './xlsx.mjs'

const NON_PARTY = new Set([
  's/n', 'sn', 'ra', 'pu', 'delim', 'polling unit', 'polling unit code',
  'no of reg. voters', 'no. reg voters', 'registered voters', 'no of registered voters',
  'no. accredited voters', 'no accredited voters', 'accredited voters',
  'valid voters', 'valid votes', 'reject voters', 'rejected votes',
  'total voter cast', 'total votes cast', 'check for over voting', 'over voting', 'remarks',
])
const CLEAN = (h) => String(h).trim().toLowerCase().replace(/\s+/g, ' ')
const PU_CODE = /^\d{2}-\d{2}-\d{2}-\d{3}$/
const isPU = (v) => PU_CODE.test(String(v ?? '').trim())

const cell = (row, i) => String(row?.[i] ?? '').trim()
const num = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : null)

function analyse(sheetName, rows, keepEmpty) {
  const findings = []
  const headerAt = rows.findIndex((r) => r.some((c) => CLEAN(c) === 'delim'))
  if (headerAt === -1) return { skip: `no DELIM column — not a polling unit sheet` }

  const header = rows[headerAt].map(CLEAN)
  const at = (name) => header.indexOf(name)
  const iDelim = at('delim')
  const iPU = header.findIndex((h) => h === 'pu' || h === 'polling unit')
  const iRA = at('ra')
  const iReg = header.findIndex((h) => h.includes('reg') && h.includes('voter'))
  const iAcc = header.findIndex((h) => h.includes('accredited'))
  const iRej = header.findIndex((h) => h.includes('reject'))
  const iChk = header.findIndex((h) => h.includes('over voting'))

  // A party column is any column that is not one of the sheet's own bookkeeping columns. Classifying
  // by exclusion rather than by a fixed list means a workbook with more parties than another needs
  // no code change — and a party column can never be silently dropped, which is the failure that
  // would quietly shift votes into the wrong place.
  const partyCols = []
  header.forEach((h, i) => { if (h && !NON_PARTY.has(h)) partyCols.push({ i, acronym: String(rows[headerAt][i]).trim().toUpperCase() }) })

  if (header.find((h) => h === 'no of reg. voters') === -1 && iReg === -1) findings.push('no registered-voters column')
  if (iDelim === -1) findings.push('no DELIM column')
  if (iAcc === -1) findings.push('no accredited-voters column')
  if (iRej === -1) findings.push('no rejected-votes column')
  if (!partyCols.length) findings.push('no party columns')

  const data = []
  let totalRow = null
  const seenCode = new Set()
  const seenName = new Map()
  const regCounts = new Map()
  let badCheck = 0
  let empty = 0
  // Totals are accumulated over every polling-unit row, including the unfilled ones dropped below:
  // the register is printed on a blank template row just as it is on a completed one, so comparing
  // the sheet's TOTAL against only the filled rows would invent a discrepancy.
  let allRows = 0
  let regTotal = 0

  for (let i = headerAt + 1; i < rows.length; i++) {
    const r = rows[i]
    const code = cell(r, iDelim)
    if (!isPU(code)) {
      // The TOTAL row: numbers but no polling unit code. Recorded so the sheet's own arithmetic can
      // be compared against the rows, rather than being dropped without comment.
      if (r && r.some((c) => c !== '') && num(cell(r, iReg)) !== null) totalRow = r
      continue
    }
    if (seenCode.has(code)) findings.push(`polling unit ${code} appears twice`)
    seenCode.add(code)
    allRows++

    const name = cell(r, iPU)
    if (name) {
      // Uniqueness is on the code, so a repeated name is harmless — but it usually means a
      // copy-paste in the sheet, so it is worth showing.
      if (seenName.has(name) && seenName.get(name) !== code) findings.push(`two polling units share the name "${name}" (${seenName.get(name)} and ${code})`)
      seenName.set(name, code)
    }

    const reg = num(cell(r, iReg))
    if (reg === null) findings.push(`${code}: registered voters is not a number ("${cell(r, iReg)}")`)
    else {
      regTotal += reg
      // A value that repeats across many units is the tell for a placeholder left in a template.
      regCounts.set(reg, (regCounts.get(reg) ?? 0) + 1)
      if (reg === 0) findings.push(`${code}: zero registered voters`)
      else if (reg < 25) findings.push(`${code}: only ${reg} registered voters`)
    }

    const acc = num(cell(r, iAcc))
    const rej = num(cell(r, iRej))
    if (acc === null) findings.push(`${code}: accredited voters is not a number ("${cell(r, iAcc)}")`)
    if (rej === null) findings.push(`${code}: rejected votes is not a number ("${cell(r, iRej)}")`)

    // A CHECK column that is not a formula result of cast-minus-accredited is a broken cell. Only
    // flagged when the sheet actually carries figures — on a blank template every cell is 0.
    if (iChk !== -1 && acc !== null && rej !== null && acc + rej > 0) {
      const cast = num(cell(r, header.findIndex((h) => h.includes('total voter cast') || h.includes('total votes cast'))))
      const chk = cell(r, iChk)
      if (cast !== null && chk !== '' && num(chk) !== null && num(chk) !== cast - acc) badCheck++
    }

    const ra = cell(r, iRA)
    const parties = partyCols.map((p) => ({ acronym: p.acronym, votes: num(cell(r, p.i)) ?? 0 }))

    // A row with no figure anywhere is an unfilled template row, not a polling unit where nobody
    // voted. Importing those would create a result per polling unit, and a result row is what makes
    // a unit count as *reported* — so a blank workbook would report an entire ward as counted and
    // every progress figure in the app would be a lie. These rows are dropped and counted instead.
    // --keep-empty is there for the genuine all-zero result, which is indistinguishable from an
    // unfilled one and so has to be asserted rather than inferred.
    if (!keepEmpty && (acc ?? 0) === 0 && (rej ?? 0) === 0 && parties.every((p) => !p.votes)) { empty++; continue }

    data.push({ code, name, ra, reg, acc, rej, parties })
  }

  if (iRA !== -1) {
    const ras = [...new Set(data.map((d) => d.ra).filter(Boolean))]
    // The RA column names the registration area, which is the sheet. They disagree in several of the
    // real sheets, which matters because it means the sheet is filed under the wrong ward.
    if (ras.length && !ras.some((r) => CLEAN(r) === CLEAN(sheetName))) {
      findings.push(`the RA column says "${ras.join(' / ')}" but the sheet is named "${sheetName}"`)
    }
  }
  if (/[.\s]$/.test(sheetName)) findings.push(`the sheet name "${sheetName}" has stray punctuation or a trailing space`)

  for (const [reg, n] of regCounts) if (n >= 3) findings.push(`${reg} appears as the registered-voter figure on ${n} polling units — a placeholder?`)
  if (badCheck) findings.push(`${badCheck} row(s) have a CHECK FOR OVER VOTING cell that does not match total-cast minus accredited`)

  let totalMismatch = null
  if (totalRow && iReg !== -1) {
    const stated = num(cell(totalRow, iReg))
    if (stated !== null && stated !== regTotal) totalMismatch = `the TOTAL row says ${stated} registered voters but the ${allRows} rows add up to ${regTotal}`
    // The first cell of the TOTAL row is described rather than interpreted: it is a stale constant
    // in these workbooks (26 on most sheets, 4 on one with 21 units), so calling it a count would
    // be reading meaning into a cell that has none.
    const first = cell(totalRow, 0)
    if (num(first) !== null && num(first) !== allRows) {
      totalMismatch = (totalMismatch ? totalMismatch + '; ' : '') + `its first cell says "${first}" where the sheet has ${allRows} polling units`
    }
  }

  return { header, headerAt, partyCols, data, findings, totalRow, totalMismatch, empty, allRows }
}

const esc = (v) => {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const slug = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sheet'

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--'))
const flag = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] }
const has = (name) => args.includes(name)
if (!file) {
  console.error('Usage: node data/workbook-to-csv.mjs <workbook.xlsx> [--out DIR] [--sheet NAME] [--quiet]')
  process.exit(2)
}

// No --out means "next to the workbook", which is outside the repo for the usual case of a file in
// ~/Downloads. The point is that nothing lands in the working tree by default.
const outDir = flag('--out') ?? join(new URL('.', import.meta.url).pathname, '..', '..', 'Downloads') // eslint-disable-line
const only = flag('--sheet')
const keepEmpty = has('--keep-empty')
const quiet = has('--quiet')

const workbook = basename(file, extname(file))
const dest = outDir.startsWith('/') ? outDir : new URL(outDir, `file://${process.cwd()}/`).pathname
mkdirSync(dest, { recursive: true })

let sheets = readWorkbook(file)
if (only) sheets = sheets.filter((s) => s.name.trim().toLowerCase() === only.trim().toLowerCase())
if (!sheets.length) { console.error(only ? `No sheet named "${only}" in ${file}` : `No sheets in ${file}`); process.exit(1) }

console.log(`${workbook}: ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}`)
const allFindings = []
const allParties = new Set()
let written = 0, rowsOut = 0, skipped = 0

for (const sheet of sheets) {
  const a = analyse(sheet.name, sheet.rows, keepEmpty)
  if (a.skip) { skipped++; console.log(`\n  ${sheet.name}\n    skipped: ${a.skip}`); continue }

  const partyHeads = a.partyCols.map((p) => p.acronym)
  partyHeads.forEach((p) => allParties.add(p))
  const head = ['pu_code', 'accredited_voters', 'rejected_votes', ...partyHeads]
  const lines = [head.join(',')]
  for (const d of a.data) lines.push([d.code, d.acc ?? 0, d.rej ?? 0, ...d.parties.map((p) => p.votes)].join(','))

  const out = join(dest, `${slug(workbook)}-${slug(sheet.name)}.csv`)
  writeFileSync(out, '﻿' + lines.join('\r\n') + '\r\n')
  written++; rowsOut += a.data.length

  if (!quiet) {
    console.log(`\n  ${sheet.name}`)
    console.log(`    header on row ${a.headerAt + 1} · ${a.data.length} polling units · ${partyHeads.length} party columns`)
    console.log(`    -> ${out}`)
    if (a.empty) console.log(`    ${a.empty} row(s) had no figures at all and were left out — they are unfilled template rows, and importing them would mark those polling units as reported`)
    if (a.totalMismatch) console.log(`    TOTAL row: ${a.totalMismatch}`)
    for (const f of a.findings) console.log(`    ! ${f}`)
  }
  allFindings.push(...a.findings.map((f) => `${sheet.name}: ${f}`))
}

console.log(`\n${written} CSV file(s) written to ${dest}${skipped ? `, ${skipped} sheet(s) skipped` : ''}. ${rowsOut} polling unit rows.`)
console.log(`\nParty columns found across the workbook: ${[...allParties].sort().join(', ')}`)
console.log('Every one of those must exist as a party in the app before the file will import — add any')
console.log('that are missing on the admin Parties page. The importer refuses unknown columns on purpose:')
console.log('an unrecognised party column would otherwise drop its votes without anything looking wrong.')
if (allFindings.length) {
  console.log(`\n${allFindings.length} data-quality finding(s) to review — none of these stop the import:`)
  for (const f of allFindings.slice(0, 40)) console.log(`  - ${f}`)
  if (allFindings.length > 40) console.log(`  …and ${allFindings.length - 40} more`)
}
