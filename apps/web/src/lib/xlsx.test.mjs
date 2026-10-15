// Tests for reading workbooks this app did not write.
//
// Run: node apps/web/src/lib/xlsx.test.mjs
//
// The reader is the shared path for every import, so what matters is not that it reads the files
// lib/xlsxWrite.js produces — that round trip is checked in xlsxWrite.test.mjs — but that it reads
// the ones Excel and other tools produce. Those write things this codebase never does, and two of
// them used to corrupt a row in silence:
//
//   * `<c r="A24" s="13"/>`, a styled but empty cell. Read as an opening tag it swallowed every cell
//     after it up to the next `</c>`, so the following cell's value appeared under this cell's
//     reference and the rest of the row shifted a column left. The owner's ward sheets carry 25,783
//     of these, and it is why a TOTAL row lost the word "Total" and became a row of figures.
//   * `<row r="2" spans="1:4"/>`, an empty row written short. Same mechanism, and it ate the header.
//
// The fixture is built by Python's zipfile rather than by our own writer, so it cannot inherit the
// writer's habits. It also carries a formula cell, whose cached result is what a reader should see.

import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readWorkbook, recordsFromGrid } from './xlsx.js'
import { validate } from './importRows.js'

let pass = 0, fail = 0
const check = (name, cond, detail) => {
  if (cond) { pass++; console.log(`  ok   ${name}`) }
  else { fail++; console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`) }
}
const group = (t) => console.log(`\n${t}`)

// A workbook in the shape another program writes it. Strings are shared (t="s"), the empty cells are
// self-closing, row 2 is an empty row written short, and row 5 holds a formula with its cached value.
const SS = ['Total', 'pu_code', 'pu_name', 'accredited_voters', 'rejected_votes',
  '25-10-01-001', 'Primary School I', '450', '12']
const SHEET = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
  + '<row r="1" ht="15.75" customHeight="1"><c r="A1" s="13"/><c r="B1" s="13"/><c r="C1" s="13" t="s"><v>0</v></c></row>'
  + '<row r="2" spans="1:4"/>'
  + '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="s"><v>2</v></c><c r="C3" t="s"><v>3</v></c><c r="D3" t="s"><v>4</v></c></row>'
  + '<row r="4"><c r="A4" t="s"><v>5</v></c><c r="B4" s="9"/><c r="C4" t="s"><v>7</v></c><c r="D4" t="s"><v>8</v></c></row>'
  + '<row r="5"><c r="A5"><f t="shared" ref="A5:A5" si="0">SUM(C3:C4)</f><v>77</v></c><c r="B5"><v>7</v></c></row>'
  + '</sheetData></worksheet>'

const PY_BUILD = `
import sys, zipfile
out, sheet, strings = sys.argv[1], sys.argv[2], sys.argv[3:]
si = ''.join('<si><t>%s</t></si>' % s for s in strings)
ss = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="%d" uniqueCount="%d">%s</sst>'
      % (len(strings), len(strings), si))
parts = {
 '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
 '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
 'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Ward 01" sheetId="1" r:id="rId1"/></sheets></workbook>',
 'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
 'xl/worksheets/sheet1.xml': sheet,
 'xl/sharedStrings.xml': ss,
}
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for name, data in parts.items():
        z.writestr(name, data)
print('built')
`

const bytes = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'xlsxread-'))
  const file = join(dir, 'foreign.xlsx')
  execFileSync('python3', ['-I', '-c', PY_BUILD, file, SHEET, ...SS], { encoding: 'utf8' })
  return file
})()

const sheets = await readWorkbook((await import('node:fs')).readFileSync(bytes))
const grid = sheets[0].rows

group('a file another program wrote')
{
  check('its tab is found through the workbook part', sheets.length === 1 && sheets[0].name === 'Ward 01', JSON.stringify(sheets.map((s) => s.name)))
  check('a styled empty cell does not swallow the one after it', JSON.stringify(grid[0]) === '["","","Total"]', JSON.stringify(grid[0]))
  check('an empty row written short stays empty', Array.isArray(grid[1]) && grid[1].length === 0, JSON.stringify(grid[1]))
  check('so the heading row is still found', JSON.stringify(grid[2]) === '["pu_code","pu_name","accredited_voters","rejected_votes"]', JSON.stringify(grid[2]))
  check('a styled empty cell mid-row keeps its column', JSON.stringify(grid[3]) === '["25-10-01-001","","450","12"]', JSON.stringify(grid[3]))
  check('a formula reads as the value Excel last calculated', JSON.stringify(grid[4]) === '["77","7"]', JSON.stringify(grid[4]))
}

group('and the rules see the row it describes, not a shifted one')
{
  const { headers, rows } = recordsFromGrid(grid, [])
  check('the headings map through the alias table', headers.join() === 'pu_code,pu_name,accredited_voters,rejected_votes', headers.join())
  const v = validate(headers, rows, ['APC', 'PDP'])
  // No party columns in this fixture, so it is fatal — but fatal for the right reason, and the row
  // itself has to have come through intact: the accredited figure 450 under the right code.
  check('the blank column is not reported as an unknown column', !/do not recognise/.test(v.fatal ?? ''), v.fatal)
  const first = JSON.stringify(rows[0])
  check('the row survived: code and figure together',
    first === JSON.stringify({ _line: 4, pu_code: '25-10-01-001', pu_name: '', accredited_voters: '450', rejected_votes: '12' }), first)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
