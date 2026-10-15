// Tests for the owner's ward sheet: the shape this app hands out as a template and reads back as an
// import, and the round trip between the two.
//
// Run: node apps/web/src/lib/wardSheet.test.mjs
//
// The shape is taken from EKEREMOR.xlsx, the LGA workbook the owner sent on 2026-10-15 — one tab per
// ward, headings on one row, a row per polling unit, a totals row at the bottom. What is worth testing
// is not that the columns are spelled a particular way but that a sheet built here survives being
// written, re-read and validated: the headings have to be recognised by the alias table in
// lib/xlsx.js, not merely to look right, and a formula pointing at the wrong column would produce a
// plausible number rather than an error.
//
// The blank template is tested as a case in its own right. It is the file an admin downloads and
// uploads back, sometimes without filling anything in, and it must import nothing while reporting
// nothing wrong.

import { wardSheet, wardSheets, wardHeadings, HEAD_LEFT, HEAD_RIGHT, SUMMARY_LABEL } from './wardSheet.js'
import { writeXlsx } from './xlsxWrite.js'
import { readWorkbook, recordsFromGrid } from './xlsx.js'
import { validate, validateWorkbook } from './importRows.js'

let pass = 0, fail = 0
const check = (name, cond, detail) => {
  if (cond) { pass++; console.log(`  ok   ${name}`) }
  else { fail++; console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`) }
}
const group = (t) => console.log(`\n${t}`)

const ACRONYMS = ['ADC', 'APC', 'LP', 'PDP']
const unit = (n, ward = 'TARAKIRI', lga = 'Akwanga') => ({
  pu_code: `06-02-01-${String(n).padStart(3, '0')}`,
  pu_name: `Unit ${n}`,
  ward, lga, state: 'Nasarawa', registered_voters: 500 + n,
})
const UNITS = [1, 2, 3].map((n) => unit(n))

// Everything the importer sees, which is what a template has to survive: written, read, normalised
// through the alias table, validated.
async function readBack(sheets) {
  const blob = await writeXlsx({ sheets })
  const read = await readWorkbook(await blob.arrayBuffer())
  return read.map((s) => ({ name: s.name, ...recordsFromGrid(s.rows, ACRONYMS) }))
}

// ---------------------------------------------------------------------------
group('the headings')
{
  const head = wardHeadings(['ADC', 'APC'])
  check('the party columns sit between the register and the sheet’s own arithmetic',
    head.join('|') === [...HEAD_LEFT, 'ADC', 'APC', ...HEAD_RIGHT].join('|'), head.join('|'))
  check('the register columns come first', head.slice(0, 6).join() === 'S/N,RA,PU,DELIM,NO OF REG. VOTERS,NO. ACCREDITED VOTERS', head.slice(0, 6).join())
  check('DELIM is the code column and PU the name', head[3] === 'DELIM' && head[2] === 'PU', `${head[2]}/${head[3]}`)
}

group('one ward -> one tab')
{
  const sheet = wardSheet({ name: 'TARAKIRI', units: UNITS, acronyms: ACRONYMS })
  const rows = sheet.rows

  check('it is named for the ward', sheet.name === 'TARAKIRI', sheet.name)
  check('the headings are row 1', rows[0].join('|') === wardHeadings(ACRONYMS).join('|'), rows[0].join('|'))
  check('one row per polling unit, plus the totals row', rows.length === UNITS.length + 2, String(rows.length))
  check('the code lands in the DELIM column', rows[1][3] === '06-02-01-001', JSON.stringify(rows[1]))
  check('the ward is repeated on every row, as the sheets do', rows[3][1] === 'TARAKIRI', JSON.stringify(rows[3]))
  check('the register is carried over', rows[1][4] === 501, String(rows[1][4]))

  // Column letters, with four parties: G..J are the votes, K VALID VOTERS, L REJECT VOTERS,
  // M TOTAL VOTER CAST, N CHECK FOR OVER VOTING, F NO. ACCREDITED VOTERS.
  check('VALID VOTERS sums the party columns of that row', rows[1][10]?.f === 'SUM(G2:J2)', JSON.stringify(rows[1][10]))
  check('TOTAL VOTER CAST adds the rejected votes in', rows[1][12]?.f === 'K2+L2', JSON.stringify(rows[1][12]))
  check('the over-voting check is against the accredited figure', rows[1][13]?.f === 'M2-F2', JSON.stringify(rows[1][13]))

  const totals = rows.at(-1)
  check('the totals row is labelled', totals[3] === SUMMARY_LABEL, JSON.stringify(totals))
  check('it sums each column down the block', totals[5]?.f === 'SUM(F2:F4)', JSON.stringify(totals[5]))
  check('including the party columns', totals[6]?.f === 'SUM(G2:G4)', JSON.stringify(totals[6]))
  check('the figures the officer writes are left blank', rows[1][5] === '' && rows[1][6] === '' && rows[1][11] === '', JSON.stringify(rows[1]))

  const empty = wardSheet({ name: 'TARAKIRI', units: [], acronyms: ACRONYMS })
  check('a ward with no polling units gets no totals row', empty.rows.length === 1, JSON.stringify(empty.rows))
}

// ---------------------------------------------------------------------------
group('a downloaded template, uploaded back untouched')
{
  const sheets = await readBack([wardSheet({ name: 'TARAKIRI', units: UNITS, acronyms: ACRONYMS })])
  check('every heading is recognised, so nothing is an unknown column', !validate(sheets[0].headers, sheets[0].rows, ACRONYMS).fatal,
    validate(sheets[0].headers, sheets[0].rows, ACRONYMS).fatal)

  const v = validate(sheets[0].headers, sheets[0].rows, ACRONYMS)
  check('the three polling units are recognised as rows of the register', v.unfilled === 3, `unfilled=${v.unfilled}`)
  check('and none of them is imported as a result', v.good.length === 0, JSON.stringify(v.good))
  check('with nothing reported wrong', v.errors.length === 0, JSON.stringify(v.errors))
  check('the totals row is skipped rather than imported', v.totals === 1, `totals=${v.totals}`)
  check('the party columns are found', v.partyCols.join() === 'adc,apc,lp,pdp', JSON.stringify(v.partyCols))
}

group('the same template after the officer fills it in')
{
  // What Excel leaves behind: the figures typed in, and the sheet's own three columns still formulas
  // (our reader reads those as blank, which is why they can be there at all).
  const sheet = wardSheet({ name: 'TARAKIRI', units: UNITS, acronyms: ACRONYMS })
  const rows = sheet.rows.map((r) => [...r])
  rows[1][5] = 600; rows[1][6] = 200; rows[1][7] = 150; rows[1][8] = 80; rows[1][9] = 0; rows[1][11] = 12
  rows[2][5] = 0; rows[2][6] = 0; rows[2][7] = 0; rows[2][8] = 0; rows[2][9] = 0; rows[2][11] = 0

  const read = await readBack([{ name: 'TARAKIRI', rows }])
  const v = validate(read[0].headers, read[0].rows, ACRONYMS)
  check('the filled rows import', v.good.length === 2, JSON.stringify(v.errors))
  check('with the figures as numbers', v.good[0].accredited_voters === 600 && v.good[0].rejected_votes === 12, JSON.stringify(v.good[0]))
  check('and the votes keyed by acronym', v.good[0].party_votes.APC === 150 && v.good[0].party_votes.PDP === 0, JSON.stringify(v.good[0].party_votes))
  check('a row of explicit zeros is a real zero result', v.good[1].accredited_voters === 0 && v.good[1].party_votes.ADC === 0, JSON.stringify(v.good[1]))
  check('the untouched row is still counted as unfilled', v.unfilled === 1, `unfilled=${v.unfilled}`)
  check('the totals row is still skipped', v.totals === 1, `totals=${v.totals}`)
}

// ---------------------------------------------------------------------------
group('a whole workbook, which is what an LGA actually is')
{
  const units = [
    ...UNITS.map((u) => unit(u.pu_code.slice(-3) * 1, 'TARAKIRI')),
    { ...unit(1, 'OYIAKIRI I'), pu_code: '06-02-02-001' },
    { ...unit(2, 'OYIAKIRI I'), pu_code: '06-02-02-002' },
  ]
  const sheets = wardSheets({ units, acronyms: ACRONYMS })
  check('one tab per ward', sheets.map((s) => s.name).join() === 'TARAKIRI,OYIAKIRI I', JSON.stringify(sheets.map((s) => s.name)))
  check('each tab holds only its own ward', sheets[0].rows.length === 5 && sheets[1].rows.length === 4, JSON.stringify(sheets.map((s) => s.rows.length)))
  check('the ward is on the right tab', sheets[1].rows[1][1] === 'OYIAKIRI I', JSON.stringify(sheets[1].rows[1]))

  // The same ward name in two LGAs is the case that has to stay two tabs, and the case a caller
  // disambiguates with the LGA in the tab name.
  const split = wardSheets({
    units: [unit(1, 'CENTRAL', 'Akwanga'), { ...unit(2, 'CENTRAL', 'Karu'), pu_code: '06-03-01-001' }],
    acronyms: ACRONYMS,
    tabName: (u) => `${u.ward} (${u.lga})`,
  })
  check('a ward name in two LGAs stays two tabs', split.length === 2 && split[0].name === 'CENTRAL (Akwanga)', JSON.stringify(split.map((s) => s.name)))

  const read = await readBack(sheets)
  const v = validateWorkbook(read, ACRONYMS)
  check('the workbook validates as one file', !v.fatal, v.fatal)
  check('with one line per tab', v.tabs.map((t) => t.name).join() === 'TARAKIRI,OYIAKIRI I', JSON.stringify(v.tabs))
  check('every polling unit is counted once', v.unfilled === 5 && v.good.length === 0, `unfilled=${v.unfilled} good=${v.good.length}`)
  check('the party columns are listed once, not once per tab', v.partyCols.join() === 'adc,apc,lp,pdp', JSON.stringify(v.partyCols))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
