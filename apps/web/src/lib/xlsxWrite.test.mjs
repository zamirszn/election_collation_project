// Tests for the .xlsx writer, and for the round trip that matters: what the writer produces has to be
// something the reader can open, because a template an admin downloads is a template they upload.
//
// Run: node apps/web/src/lib/xlsxWrite.test.mjs
//
// The container is checked by Python's zipfile rather than by our own reader. A file that only our
// reader can open is not a spreadsheet — Excel is the thing that has to accept it — so the parts
// Excel insists on, the CRCs, and the well-formedness of every XML part are all checked from
// outside this codebase.

import { writeXlsx, crc32, sheetNameFor, uniqueSheetNames } from './xlsxWrite.js'
import { readWorkbook, recordsFromGrid } from './xlsx.js'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let pass = 0, fail = 0
const check = (name, cond, detail) => {
  if (cond) { pass++; console.log(`  ok   ${name}`) }
  else { fail++; console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`) }
}
const group = (t) => console.log(`\n${t}`)

// ---------------------------------------------------------------------------
group('crc32')
{
  // The standard check vector for CRC-32/ISO-HDLC, which is what ZIP uses.
  const v = crc32(new TextEncoder().encode('123456789'))
  check('the standard vector gives 0xCBF43926', v === 0xcbf43926, `got 0x${v.toString(16).toUpperCase()}`)
  check('empty input gives 0', crc32(new Uint8Array(0)) === 0)
}

// ---------------------------------------------------------------------------
// An independent look at the container: Python's zipfile validates the CRCs, and ElementTree parses
// every part. The relationship and content-type assertions are the OOXML requirements a reader that
// merely looks up parts by name (ours does) would never notice were missing.
const PY_CHECK = `
import json, sys, zipfile, xml.etree.ElementTree as ET
p = sys.argv[1]
out = {'problems': [], 'parts': [], 'methods': []}
z = zipfile.ZipFile(p)
out['crc_ok'] = z.testzip() is None
names = z.namelist()
out['parts'] = names
out['methods'] = sorted({i.compress_type for i in z.infolist()})
required = ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml',
            'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']
for r in required:
    if r not in names:
        out['problems'].append('missing part ' + r)
for n in names:
    try:
        ET.fromstring(z.read(n))
    except Exception as e:
        out['problems'].append('malformed xml in %s: %s' % (n, e))
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
ns = {'r': R, 'm': M}
wb = ET.fromstring(z.read('xl/workbook.xml'))
rels = ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
byid = {e.get('Id'): e.get('Target') for e in rels}
for s in wb.find('m:sheets', ns):
    t = byid.get(s.get('{%s}id' % R))
    if not t:
        out['problems'].append('sheet r:id does not resolve in workbook.xml.rels')
    elif 'xl/' + t not in names:
        out['problems'].append('sheet target not in package: ' + t)
ct = ET.fromstring(z.read('[Content_Types].xml'))
ov = {o.get('PartName') for o in ct if o.tag.endswith('Override')}
for part in ['/xl/workbook.xml', '/xl/worksheets/sheet1.xml', '/xl/styles.xml']:
    if part not in ov:
        out['problems'].append('no content-type Override for ' + part)
# Every worksheet in the package needs one too, which is the part of a multi-tab workbook that is
# easiest to get wrong: the first sheet looks right and the rest are invisible to Excel.
for n in names:
    if n.startswith('xl/worksheets/') and ('/' + n) not in ov:
        out['problems'].append('no content-type Override for ' + n)
out['ok'] = not out['problems']
print(json.dumps(out))
`

const inspect = (bytes) => {
  const dir = mkdtempSync(join(tmpdir(), 'xlsxwrite-'))
  const file = join(dir, 'probe.xlsx')
  writeFileSync(file, Buffer.from(bytes))
  return JSON.parse(execFileSync('python3', ['-I', '-c', PY_CHECK, file], { encoding: 'utf8' }))
}

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer())

// The export's own header, including a party column past Z so the column-letter arithmetic is
// exercised, and the value types the RPC actually returns.
const HEAD = ['state', 'lga', 'ward', 'pu_code', 'pu_name', 'registered_voters', 'status',
  'accredited_voters', 'rejected_votes', 'submitted_at', ...Array.from({ length: 20 }, (_, i) => `P${i + 1}`)]
const ROW = ['Nasarawa', 'Karu', 'Angwan Rimi', '25-10-01-001', 'Primary School I', 1250, 'verified',
  930, 12, '2026-10-15T09:00:00Z', ...Array.from({ length: 20 }, (_, i) => i)]

group('the container Excel has to accept')
{
  const info = inspect(await bytesOf(await writeXlsx({ sheetName: 'Results', rows: [HEAD, ROW] })))
  check('every part Excel requires is present', !info.problems.some((p) => p.startsWith('missing')), info.problems.join('; '))
  check('the CRCs are correct', info.crc_ok === true)
  check('every XML part parses', !info.problems.some((p) => p.startsWith('malformed')), info.problems.join('; '))
  check('every sheet r:id resolves to a part in the package', !info.problems.some((p) => p.includes('r:id') || p.includes('target')), info.problems.join('; '))
  check('every part has a content type', !info.problems.some((p) => p.includes('Override')), info.problems.join('; '))
  check('nothing else is wrong with it', info.ok === true, info.problems.join('; '))
  check('it is deflated when that helps', info.methods.includes(8), JSON.stringify(info.methods))
}

group('the round trip — a downloaded template is an uploadable template')
{
  const blob = await writeXlsx({ sheetName: 'Results', rows: [HEAD, ROW] })
  const sheets = await readWorkbook(await blob.arrayBuffer())
  check('the reader opens it', sheets.length === 1, JSON.stringify(sheets.map((s) => s.name)))
  check('the tab is named as asked', sheets[0].name === 'Results', sheets[0].name)

  const { headers, rows } = recordsFromGrid(sheets[0].rows, [])
  // Headings come back lower-cased, and every cell as a string: the reader yields a grid of trimmed
  // strings, which is the shape `parseCsv` produces, so the importer's validation runs on both file
  // types. The types the file carries are what Excel acts on, and are asserted above instead.
  check('the headings come back in order', headers.join() === HEAD.join().toLowerCase(), headers.join())
  check('a column past Z keeps its position', headers[29] === 'p20', headers[29])
  check('the data row comes back whole', rows.length === 1 && rows[0].p1 === '0' && rows[0].p20 === '19', JSON.stringify(rows[0]))
  check('the row number is the spreadsheet row', rows[0]._line === 2, String(rows[0]._line))
}

group('values keep their type through Excel')
{
  // Asserted on the cell XML rather than on what the reader made of it, because the reader would
  // accept a figure written as text just as happily — and that is the failure being guarded against.
  const xml = new TextDecoder().decode(await inflateSheet(await bytesOf(await writeXlsx({ rows: [HEAD, ROW] }))))

  check('a figure is written as a number, so the column can be summed', xml.includes('<c r="F2"><v>1250</v></c>'), xml.match(/<c r="F2".*?<\/c>/)?.[0])
  check('a polling unit code is written as text', /<c r="D2"[^>]*t="inlineStr"[^>]*><is><t[^>]*>25-10-01-001<\/t>/.test(xml), xml.match(/<c r="D2".*?<\/c>/)?.[0])
  check('the heading row is bold and frozen', xml.includes('<pane ySplit="1"') && /<c r="A1" s="1"/.test(xml), xml.slice(0, 400))

  const { rows } = recordsFromGrid((await readWorkbook(await bytesOf(await writeXlsx({ rows: [HEAD, ROW] })))).at(0).rows, [])
  check('the code survives the round trip unchanged', rows[0].pu_code === '25-10-01-001', rows[0].pu_code)
  check('the figure comes back as the digits it was', rows[0].accredited_voters === '930', rows[0].accredited_voters)
}

group('a code that looks numeric is still text')
{
  const blob = await writeXlsx({ rows: [['pu_code', 'phone'], ['25-10-01-001', '08031234567']] })
  const sheets = await readWorkbook(await blob.arrayBuffer())
  const { rows } = recordsFromGrid(sheets[0].rows, [])
  check('the code is unchanged', rows[0].pu_code === '25-10-01-001', rows[0].pu_code)
  check('the phone number keeps its leading zero', rows[0].phone === '08031234567', rows[0].phone)
}

group('the tab name')
{
  check('a plain name is kept', sheetNameFor('Results') === 'Results')
  check('characters Excel refuses are removed', sheetNameFor('Karu/Ward 01:[a]') === 'Karu Ward 01 a', sheetNameFor('Karu/Ward 01:[a]'))
  check('the 31-character limit is enforced', sheetNameFor('x'.repeat(80)).length === 31)
  check('an unusable name falls back', sheetNameFor('') === 'Results' && sheetNameFor('///') === 'Results')
}

group('a workbook of several tabs')
{
  // The owner's shape: one tab per ward. Everything below is the part that is *different* about a
  // multi-tab book — one content-type Override and one relationship per sheet, and the tabs in the
  // order they were asked for.
  const book = [
    { name: 'TARAKIRI', rows: [['DELIM', 'APC'], ['06-02-01-001', 200]] },
    { name: 'OYIAKIRI I', rows: [['DELIM', 'APC'], ['06-02-02-001', 150]] },
    { name: 'OYIAKIRI II', rows: [['DELIM', 'APC']] },
  ]
  const blob = await writeXlsx({ sheets: book })
  const info = inspect(await bytesOf(blob))
  check('every tab is a part in the package', ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml'].every((p) => info.parts.includes(p)), JSON.stringify(info.parts))
  check('every tab has a content type', !info.problems.some((p) => p.includes('Override')), info.problems.join('; '))
  check('every tab r:id resolves', !info.problems.some((p) => p.includes('r:id') || p.includes('target')), info.problems.join('; '))
  check('nothing else is wrong with it', info.ok === true, info.problems.join('; '))

  const sheets = await readWorkbook(await blob.arrayBuffer())
  check('the reader opens all three, in order', sheets.map((s) => s.name).join() === 'TARAKIRI,OYIAKIRI I,OYIAKIRI II', JSON.stringify(sheets.map((s) => s.name)))
  const first = recordsFromGrid(sheets[0].rows, [])
  check('the first tab holds its own rows', first.rows.length === 1 && first.rows[0].apc === '200', JSON.stringify(first.rows))
  const third = recordsFromGrid(sheets[2].rows, [])
  check('a tab with only headings holds no rows', third.headers.join() === 'pu_code,apc' && third.rows.length === 0, JSON.stringify(third))
}

group('tab names Excel will accept')
{
  check('a repeated name is made unique', uniqueSheetNames(['CENTRAL', 'CENTRAL', 'CENTRAL']).join() === 'CENTRAL,CENTRAL (2),CENTRAL (3)', uniqueSheetNames(['CENTRAL', 'CENTRAL', 'CENTRAL']).join())
  check('the limit still holds after the suffix', uniqueSheetNames(['x'.repeat(40), 'x'.repeat(40)]).every((n) => n.length <= 31), JSON.stringify(uniqueSheetNames(['x'.repeat(40), 'x'.repeat(40)])))
  // Excel compares tab names without regard to case, so `WARD` and `ward` are the same name to it.
  check('case does not make two names different', uniqueSheetNames(['Ward', 'ward']).join() === 'Ward,ward (2)', uniqueSheetNames(['Ward', 'ward']).join())
}

group('a formula cell')
{
  // The ward sheet's own arithmetic. Written with no cached value, because nothing here can calculate
  // one — Excel does it on open, and our reader reads it as the empty cell it is. (The heading row has
  // to carry a polling unit code column, or the reader treats the sheet as having no headings at all.)
  const book = { rows: [['DELIM', 'accredited_voters'], ['06-02-01-001', { f: 'SUM(C2:C2)' }]] }
  const xml = new TextDecoder().decode(await inflateSheet(await bytesOf(await writeXlsx(book))))
  check('it is written as a formula, not as text', xml.includes('<c r="B2"><f>SUM(C2:C2)</f></c>'), xml.match(/<c r="B2".*?<\/c>/)?.[0])

  const { rows } = recordsFromGrid((await readWorkbook(await bytesOf(await writeXlsx(book)))).at(0).rows, [])
  check('and it reads back as the blank it is', rows[0].pu_code === '06-02-01-001' && rows[0].accredited_voters === '', JSON.stringify(rows[0]))
}

// Inflate just the worksheet part, to assert on the cell XML itself rather than on what the reader
// made of it — the reader would happily accept a number written as text.
async function inflateSheet(bytes) {
  const parts = new Map()
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i + 46 <= bytes.length; i++) {
    if (dv.getUint32(i, true) !== 0x02014b50) continue
    const method = dv.getUint16(i + 10, true)
    const compSize = dv.getUint32(i + 20, true)
    const nameLen = dv.getUint16(i + 28, true)
    const extraLen = dv.getUint16(i + 30, true)
    const commentLen = dv.getUint16(i + 32, true)
    const localAt = dv.getUint32(i + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(i + 46, i + 46 + nameLen))
    if (name === 'xl/worksheets/sheet1.xml') {
      const dataAt = localAt + 30 + dv.getUint16(localAt + 26, true) + dv.getUint16(localAt + 28, true)
      const raw = bytes.subarray(dataAt, dataAt + compSize)
      if (method === 0) return raw
      const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      return new Uint8Array(await new Response(s).arrayBuffer())
    }
    i += 46 + nameLen + extraLen + commentLen - 1
  }
  return new Uint8Array()
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
