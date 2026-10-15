// Tests for the rules that decide which rows of an uploaded sheet are votes.
//
// Run: node apps/web/src/lib/importRows.test.mjs
//
// These rules are the ones where being wrong is invisible. A row admitted as a result when nobody
// filled it in becomes a polling unit reporting zero for every party; a party column the header check
// fails to recognise has its votes dropped from a total that is *derived* from those columns rather
// than compared against them, so nothing looks wrong afterwards either. Neither throws.

import { REQUIRED, validate, validateWorkbook, firstUsableSheet, bare, PU_CODE, isWhole } from './importRows.js'
import { recordsFromGrid } from './xlsx.js'

let pass = 0, fail = 0
const check = (name, cond, detail) => {
  if (cond) { pass++; console.log(`  ok   ${name}`) }
  else { fail++; console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`) }
}
const group = (t) => console.log(`\n${t}`)

const PARTIES = ['APC', 'PDP', 'LP', 'NNPP']
const HEAD = ['pu_code', 'accredited_voters', 'rejected_votes', 'apc', 'pdp', 'lp', 'nnpp']
const row = (o) => ({ _line: 2, ...o })
const GOOD = { pu_code: '25-10-01-001', accredited_voters: '450', rejected_votes: '12', apc: '200', pdp: '150', lp: '80', nnpp: '0' }

// ---------------------------------------------------------------------------
group('the happy path')
{
  const r = validate(HEAD, [row(GOOD)], PARTIES)
  check('one complete row is accepted', r.good?.length === 1 && !r.errors.length, JSON.stringify(r))
  check('it carries the figures as numbers', r.good[0].accredited_voters === 450 && r.good[0].rejected_votes === 12, JSON.stringify(r.good[0]))
  check('party votes are keyed by upper-case acronym', r.good[0].party_votes.APC === 200 && r.good[0].party_votes.NNPP === 0, JSON.stringify(r.good[0].party_votes))
}

// ---------------------------------------------------------------------------
group('the template itself — every row blank')
{
  // What a freshly downloaded register looks like: a code and geography, nothing filled in.
  const rows = [
    row({ pu_code: '25-10-01-001', accredited_voters: '', rejected_votes: '', apc: '', pdp: '', lp: '', nnpp: '' }),
    row({ pu_code: '25-10-01-002', accredited_voters: '', rejected_votes: '', apc: '', pdp: '', lp: '', nnpp: '' }),
  ]
  const r = validate(HEAD, rows, PARTIES)
  check('nothing is imported', r.good?.length === 0, JSON.stringify(r.good))
  check('both are counted as unfilled rather than errored', r.unfilled === 2 && r.errors.length === 0, `unfilled=${r.unfilled} errors=${JSON.stringify(r.errors)}`)
}

group('one 0 makes a row real')
{
  // The distinction the whole rule turns on: blank means "not counted yet", 0 means "counted, and
  // this unit recorded nothing". A single party cell is enough to say it.
  const rows = [
    // Started on and abandoned: a party 0 written, the figures not. This must be an error rather than
    // quietly imported as a unit where nobody voted.
    row({ pu_code: '25-10-01-001', accredited_voters: '', rejected_votes: '', apc: '0', pdp: '', lp: '', nnpp: '' }),
    // Deliberately completed with zeros — a real, importable result.
    row({ pu_code: '25-10-01-002', accredited_voters: '0', rejected_votes: '0', apc: '', pdp: '', lp: '', nnpp: '' }),
  ]
  const r = validate(HEAD, rows, PARTIES)
  check('a lone party 0 turns a blank row into an error to fix', r.errors.length === 1, JSON.stringify(r.errors))
  check('and it is no longer counted as unfilled', r.unfilled === 0, `unfilled=${r.unfilled}`)
  check('the complaint names the missing accredited figure', /accredited_voters is empty/.test(r.errors[0].text), r.errors[0].text)
  check('a row of explicit zeros imports as a real zero result', r.good.length === 1 && r.good[0].accredited_voters === 0 && r.good[0].party_votes.APC === 0, JSON.stringify(r.good))
}

// ---------------------------------------------------------------------------
group("the sheet's own totals row")
{
  const rows = [
    row({ ...GOOD }),
    row({ pu_code: 'TOTAL', accredited_voters: '450', rejected_votes: '12', apc: '200', pdp: '150', lp: '80', nnpp: '0' }),
  ]
  const r = validate(HEAD, rows, PARTIES)
  check('a TOTAL row is skipped, not imported', r.good.length === 1 && r.totals === 1, `good=${r.good.length} totals=${r.totals}`)
  check('and it is not reported as an error', r.errors.length === 0, JSON.stringify(r.errors))
}
{
  // data/workbook-to-csv.mjs found the owner's sheets put the word in a cell of its own, and the
  // first column of the total row can hold a stale unit count rather than a code.
  const rows = [
    row({ ...GOOD }),
    row({ pu_code: '4', accredited_voters: '', rejected_votes: '', apc: '', pdp: '', lp: '', nnpp: '', ward: 'GRAND TOTAL' }),
  ]
  const r = validate(HEAD, rows, PARTIES)
  check('a totals row is recognised by any cell, not just the first', r.totals === 1 && r.good.length === 1, `totals=${r.totals} good=${r.good.length}`)
  check('so it does not become a mystery "not a code" error', r.errors.length === 0, JSON.stringify(r.errors))
}
{
  // The guard: a row with figures whose code is simply mistyped must stay an error. Skipping it
  // because it "looks like a total" would drop real votes with nothing said.
  const rows = [row({ ...GOOD, pu_code: '25-10-01-01' })]
  const r = validate(HEAD, rows, PARTIES)
  check('a mistyped code with figures is still an error', r.errors.length === 1 && /not a polling unit code/.test(r.errors[0].text), JSON.stringify(r.errors))
  check('and it is not mistaken for a totals row', r.totals === 0, `totals=${r.totals}`)
}

// ---------------------------------------------------------------------------
group('columns')
{
  const r = validate(['pu_code', 'accredited_voters', 'apc'], [row({ pu_code: '25-10-01-001', accredited_voters: '10', apc: '10' })], PARTIES)
  check('a missing rejected_votes column is fatal', !!r.fatal && /rejected_votes/.test(r.fatal), r.fatal)
}
{
  const r = validate(HEAD.filter((h) => h !== 'apc' && h !== 'pdp' && h !== 'lp' && h !== 'nnpp'),
    [row({ pu_code: '25-10-01-001', accredited_voters: '1', rejected_votes: '1' })], PARTIES)
  check('a file with no party columns at all is fatal', !!r.fatal && /no party columns/.test(r.fatal), r.fatal)
}
{
  // The one that matters most: an unrecognised column must stop the import rather than be dropped,
  // because the totals are derived from the columns that ARE read.
  const r = validate([...HEAD, 'adc'], [row({ ...GOOD, adc: '99' })], PARTIES)
  check('an unrecognised column is fatal, not ignored', !!r.fatal && /do not recognise/.test(r.fatal), r.fatal)
  check('and the message says what to do about it', /Parties page/.test(r.fatal), r.fatal)
}
{
  // The owner's sheets carry the sheet's own headings, which the alias table in lib/xlsx.js has
  // already renamed by the time validate sees them — but a hand-made CSV may spell them out.
  const r = validate([...REQUIRED, 'no_of_reg_voters', 'valid_votes', 'remarks', 'apc'],
    [row({ pu_code: '25-10-01-001', accredited_voters: '5', rejected_votes: '1', apc: '4' })], PARTIES)
  check('known-external columns are not treated as parties', !r.fatal, r.fatal)
  check('and the one real party is still found', r.partyCols?.join() === 'apc', JSON.stringify(r.partyCols))
}
{
  // Punctuation must not decide whether a column is recognised: the same heading arrives as
  // `no_of_reg._voters` from Excel and `no_of_reg_voters` from workbook-to-csv.mjs.
  const r = validate([...REQUIRED, 'no_of_reg._voters', 'total votes cast', 'apc'],
    [row({ pu_code: '25-10-01-001', accredited_voters: '5', rejected_votes: '1', apc: '4' })], PARTIES)
  check('punctuation and spacing do not change recognition', !r.fatal, r.fatal)
  check('bare() reduces both spellings to the same thing', bare('no_of_reg._voters') === bare('NO OF REG VOTERS'), `${bare('no_of_reg._voters')} vs ${bare('NO OF REG VOTERS')}`)
}

// ---------------------------------------------------------------------------
group('row-level problems')
{
  const rows = [
    row({ ...GOOD }),
    row({ ...GOOD }),                                             // duplicate code
    row({ ...GOOD, pu_code: '25-10-01-002', accredited_voters: 'about 400' }),
    row({ ...GOOD, pu_code: '25-10-01-003', rejected_votes: '' }),
    row({ ...GOOD, pu_code: '25-10-01-004', apc: 'two hundred' }),
  ]
  const r = validate(HEAD, rows, PARTIES)
  check('only the sound row is imported', r.good.length === 1, `good=${r.good.length}`)
  check('a repeated code is caught', /appears twice/.test(r.errors[0].text), r.errors[0].text)
  check('a non-numeric figure is caught and quoted back', /whole number \(found "about 400"\)/.test(r.errors[1].text), r.errors[1].text)
  check('an empty figure is caught', /rejected_votes is empty/.test(r.errors[2].text), r.errors[2].text)
  check('a non-numeric party figure names the party', /APC must be a whole number/.test(r.errors[3].text), r.errors[3].text)
  check('every error carries the sheet row it came from', r.errors.every((e) => e.line === 2), JSON.stringify(r.errors.map((e) => e.line)))
}
{
  const r = validate(HEAD, [row({ ...GOOD, pu_code: '' })], PARTIES)
  check('a row of figures with no code at all is an error', r.errors.length === 1 && /no polling unit code/.test(r.errors[0].text), JSON.stringify(r.errors))
}

// ---------------------------------------------------------------------------
group('sheet picking')
{
  const title = { name: 'Cover', headers: ['title', 'date'] }
  const data = { name: 'Sheet1', headers: HEAD }
  check('the first usable tab is chosen over a cover page', firstUsableSheet([title, data]) === 1)
  check('a workbook with one data tab picks it', firstUsableSheet([data]) === 0)
  check('a workbook with no usable tab falls back to the first', firstUsableSheet([title]) === 0)
}

group('code format')
{
  check('a real code passes', PU_CODE.test('25-10-01-001'))
  check('a short code fails', !PU_CODE.test('25-10-01-01'))
  check('words fail', !PU_CODE.test('TOTAL'))
  check('an unpadded code fails', !PU_CODE.test('5-10-1-1'))
}

// ---------------------------------------------------------------------------
group('figures as a spreadsheet writes them')
{
  // The owner's ward sheets store every count as a float — `697.0`, `4.0` — because that is what came
  // out of the tool that produced them. Those are whole numbers and must import; a real fraction must
  // not, because there are no half votes.
  check('600 is whole', isWhole('600'))
  check('600.0 is whole too — that is how a spreadsheet writes 600', isWhole('600.0'))
  check('600.000 as well', isWhole('600.000'))
  check('600.5 is not', !isWhole('600.5'))
  check('a negative is not', !isWhole('-4'))
  check('a thousands separator is not a figure', !isWhole('1,250'))
  check('words are not', !isWhole('about 400'))
  check('an empty string is not', !isWhole(''))

  const r = validate(HEAD, [row({ ...GOOD, accredited_voters: '600.0', rejected_votes: '4.0', apc: '450.0' })], PARTIES)
  check('a row written as floats imports', r.good?.length === 1, JSON.stringify(r.errors))
  check('and the figures become numbers', r.good[0].accredited_voters === 600 && r.good[0].rejected_votes === 4 && r.good[0].party_votes.APC === 450, JSON.stringify(r.good[0]))
}

group('a heading cell nobody filled in')
{
  // The trailing column of a formatted sheet: the owner's ward sheets carry a styled empty column Z,
  // and a CSV header line often ends with a comma. Neither is a column of data.
  const r = validate([...HEAD, ''], [row({ ...GOOD, '': '' })], PARTIES)
  check('a trailing blank heading is tolerated', !r.fatal && r.good?.length === 1, r.fatal ?? JSON.stringify(r.errors))
  check('and it is not mistaken for a party', r.partyCols?.length === 4, JSON.stringify(r.partyCols))

  // But a column of figures under a heading somebody deleted is a column whose votes would vanish
  // from a derived total. That still stops the import.
  const r2 = validate([...HEAD, ''], [row({ ...GOOD, '': '99' })], PARTIES)
  check('a blank heading over figures is fatal', !!r2.fatal && /has no heading/.test(r2.fatal), r2.fatal)
}

// ---------------------------------------------------------------------------
group('a workbook of ward tabs')
{
  // The owner's shape: EKEREMOR.xlsx has twelve, and importing them one tab at a time is twelve times
  // the work of importing the file that was handed over. Everything a workbook holds is checked and
  // imported together — but a tab that is not a results sheet at all is not a mistake.
  const asGrid = (rows) => [HEAD, ...rows.map((o) => HEAD.map((h) => o[h] ?? ''))]
  const tab = (name, rows) => ({ name, ...recordsFromGrid(asGrid(rows), PARTIES) })
  const cover = { name: 'Notes', headers: ['title', 'date'], rows: [] }
  const w1 = tab('TARAKIRI', [GOOD])
  const w2 = tab('OYIAKIRI I', [{ ...GOOD, pu_code: '25-10-01-002' }])

  const v = validateWorkbook([cover, w1, w2], PARTIES)
  check('every tab’s rows are imported', v.good.length === 2, JSON.stringify(v.good.map((r) => r.pu_code)))
  check('a tab that is not a results sheet is skipped, not complained about', v.skipped.join() === 'Notes', JSON.stringify(v.skipped))
  check('and nothing is fatal', !v.fatal, v.fatal)
  check('the tabs are reported one line each', v.tabs.map((t) => `${t.name}:${t.good}`).join() === 'TARAKIRI:1,OYIAKIRI I:1', JSON.stringify(v.tabs))
  check('the row numbers are the spreadsheet’s own', v.good.every((r) => r._line === 2), JSON.stringify(v.good.map((r) => r._line)))
}
{
  // A tab that IS a results sheet and cannot be imported stops the whole file. The alternative is
  // importing eleven wards and leaving the twelfth out with nothing said.
  const good = { name: 'TARAKIRI', ...recordsFromGrid([HEAD, HEAD.map((h) => GOOD[h] ?? '')], PARTIES) }
  const short = { name: 'OYIAKIRI I', ...recordsFromGrid([['pu_code', 'accredited_voters', 'apc'], ['25-10-01-002', '5', '5']], PARTIES) }
  const v = validateWorkbook([good, short], PARTIES)
  check('a bad tab stops the workbook', !!v.fatal, JSON.stringify(v))
  check('and the message names the tab', /OYIAKIRI I/.test(v.fatal), v.fatal)
  check('with the reason it gave on its own', /rejected_votes/.test(v.fatal), v.fatal)
}
{
  const v = validateWorkbook([{ name: 'Notes', headers: ['title'], rows: [] }], PARTIES)
  check('a workbook with no results tab at all says so', !!v.fatal && /is a results sheet/.test(v.fatal), v.fatal)
}
{
  // The same polling unit on two tabs. `validate` catches a code twice within one tab; across a tab
  // boundary it would otherwise be imported twice, the second quietly overwriting the first.
  const asGrid = (o) => [HEAD, HEAD.map((h) => o[h] ?? '')]
  const a = { name: 'TARAKIRI', ...recordsFromGrid(asGrid(GOOD), PARTIES) }
  const b = { name: 'OYIAKIRI I', ...recordsFromGrid(asGrid({ ...GOOD, apc: '999' }), PARTIES) }
  const v = validateWorkbook([a, b], PARTIES)
  check('a polling unit on two tabs is caught', v.errors.length === 1 && /TARAKIRI/.test(v.errors[0].text), JSON.stringify(v.errors))
  check('and the error names the tab it came from', v.errors[0].sheet === 'OYIAKIRI I', v.errors[0].sheet)
  check('only the first one is imported', v.good.length === 1 && v.good[0].party_votes.APC === 200, JSON.stringify(v.good))
  check('the per-tab figures agree with the total', v.tabs.reduce((n, t) => n + t.good, 0) === v.good.length, JSON.stringify(v.tabs))
}
{
  // One tab is the common case — a CSV, or a hand-made sheet — and the messages should read as they
  // did before there were tabs at all.
  const one = { name: 'Sheet1', ...recordsFromGrid([HEAD, HEAD.map((h) => GOOD[h] ?? '')], PARTIES) }
  const v = validateWorkbook([one], PARTIES)
  check('a single-tab workbook works the same way', v.good.length === 1 && !v.fatal, JSON.stringify(v.good))
  const bad = { name: 'Sheet1', ...recordsFromGrid([['pu_code', 'apc'], ['25-10-01-001', '5']], PARTIES) }
  check('and its fatal message is not prefixed with a tab name', !/^Tab/.test(validateWorkbook([bad], PARTIES).fatal), validateWorkbook([bad], PARTIES).fatal)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
