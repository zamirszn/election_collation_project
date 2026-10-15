// A minimal .xlsx writer for the browser — the mirror of `lib/xlsx.js`, and the reason it exists.
//
// The downloads in this app used to be CSV, which was fine until the person on the other end opened
// one. A CSV of polling unit codes is a spreadsheet only in name: Excel turns `25-10-01-001` into a
// date, drops the leading zero from a phone number, and reads a ward name of "1/2" as a fraction. A
// real workbook carries every value's type with it, so the file arrives as the numbers and codes it
// was exported as.
//
// Same reasoning as the reader about libraries: the only SheetJS build on npm is 0.18.5, which
// carries CVE-2023-30533, so this writes the format directly. An .xlsx is a ZIP of XML parts, and
// this emits the seven Excel needs for a one-sheet book and nothing else. The owner's workbook has a
// tab per ward, so it also writes many — one content-type Override and one relationship per sheet,
// which is the only thing that changes.
//
// Two details the reader depends on, because it is what will read these files back:
//   * `Id` before `Target`, and `name` before `r:id` — its regexes match in that order.
//   * inline strings (`t="inlineStr"`), so no sharedStrings part is needed at all. The reader
//     already handles them (`xlsx.js:99`), which means the writer and the reader check each other.
//
// Strings are written as strings and numbers as numbers, with no guessing. That matters in one
// direction: a polling unit code is a string and stays one. It matters in the other too — the export
// builds its rows from the RPC's raw values (`Export.jsx:34`), so `accredited_voters` is already a
// number and Excel can sum the column without anyone re-typing it.

// ---------------------------------------------------------------------------
// CRC-32, as the ZIP format requires for every entry.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// ---------------------------------------------------------------------------
// The ZIP container.

// A fixed timestamp rather than the clock, so the same rows produce byte-identical files. Nothing
// reads it — not Excel, not the reader above — and a reproducible file is one a test can compare.
const DOS_TIME = 0x0000
const DOS_DATE = 0x0021 // 1980-01-01

async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    return null
  }
}

// Local headers, then the central directory, then the end record. No data descriptors: every size is
// known before the entry is written, which is the whole reason the offsets can be computed in one
// pass. An entry falls back to stored (method 0) when deflating did not make it smaller, or when the
// browser has no CompressionStream — a bigger file beats a file that cannot be built.
async function zip(entries) {
  const chunks = []
  const central = []
  let offset = 0

  for (const { name, data } of entries) {
    const nameBytes = new TextEncoder().encode(name)
    const crc = crc32(data)
    const deflated = await deflateRaw(data)
    const useDeflate = deflated && deflated.length < data.length
    const payload = useDeflate ? deflated : data
    const method = useDeflate ? 8 : 0

    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true) // local file header
    lv.setUint16(4, 20, true) // version needed
    lv.setUint16(6, 0, true) // flags
    lv.setUint16(8, method, true)
    lv.setUint16(10, DOS_TIME, true)
    lv.setUint16(12, DOS_DATE, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, payload.length, true) // compressed
    lv.setUint32(22, data.length, true) // uncompressed
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true) // extra
    local.set(nameBytes, 30)

    chunks.push(local, payload)
    central.push({ nameBytes, crc, method, comp: payload.length, uncomp: data.length, offset })
    offset += local.length + payload.length
  }

  const cdStart = offset
  let cdSize = 0
  for (const e of central) {
    const h = new Uint8Array(46 + e.nameBytes.length)
    const v = new DataView(h.buffer)
    v.setUint32(0, 0x02014b50, true) // central directory header
    v.setUint16(4, 20, true) // version made by
    v.setUint16(6, 20, true) // version needed
    v.setUint16(8, 0, true) // flags
    v.setUint16(10, e.method, true)
    v.setUint16(12, DOS_TIME, true)
    v.setUint16(14, DOS_DATE, true)
    v.setUint32(16, e.crc, true)
    v.setUint32(20, e.comp, true)
    v.setUint32(24, e.uncomp, true)
    v.setUint16(28, e.nameBytes.length, true)
    v.setUint16(30, 0, true) // extra
    v.setUint16(32, 0, true) // comment
    v.setUint16(34, 0, true) // disk number
    v.setUint16(36, 0, true) // internal attrs
    v.setUint32(38, 0, true) // external attrs
    v.setUint32(42, e.offset, true)
    h.set(e.nameBytes, 46)
    chunks.push(h)
    cdSize += h.length
  }

  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true) // end of central directory
  ev.setUint16(4, 0, true) // this disk
  ev.setUint16(6, 0, true) // disk with the directory
  ev.setUint16(8, central.length, true)
  ev.setUint16(10, central.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, cdStart, true)
  ev.setUint16(20, 0, true) // comment
  chunks.push(eocd)

  const total = chunks.reduce((n, c) => n + c.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}

// ---------------------------------------------------------------------------
// The XML parts.

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

// The characters XML 1.0 forbids outright, which a description copied out of another system can
// carry. Stripped rather than escaped, because there is no escape for them.
const ILLEGAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g

const esc = (s) => String(s).replace(ILLEGAL, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// A1, B1, ... Z1, AA1 — the export carries a column per party and there are more than 26 of those.
// Exported because the ward sheet in lib/wardSheet.js builds its formulas out of the same letters.
export function colName(i) {
  let s = ''
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s
  return s
}

// One value -> one cell. The type rule is the point of the file: a number is written as a number so
// Excel can sum it, and everything else is written as text so it arrives unchanged. Nothing is
// inferred from the characters, so a code that looks numeric stays a code.
//
// A third form exists for the owner's ward sheets, which carry the columns they work out themselves:
// `{ f: 'SUM(G2:U2)' }` writes a formula. It is written with no cached `<v>`, because nothing here can
// calculate one — Excel, LibreOffice and Google Sheets all compute on open, and our own reader reads a
// formula with no cached value as an empty cell (`xlsx.js:111-112`), which is right for a column the
// importer does not read. That is also why a template can go out with these columns filled and still
// come back the same file.
function cell(ref, v, style) {
  const s = style ? ` s="${style}"` : ''
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'object') {
    return typeof v.f === 'string' && v.f ? `<c r="${ref}"${s}><f>${esc(v.f)}</f></c>` : ''
  }
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`
  const text = String(v)
  // Excel trims leading and trailing spaces in a cell unless it is told not to.
  const keep = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : ''
  return `<c r="${ref}"${s} t="inlineStr"><is><t${keep}>${esc(text)}</t></is></c>`
}

// The sheet's XML. A row with nothing in it is left out entirely — the reader numbers rows from the
// `r` attribute rather than from position (`xlsx.js:109`), so a gap costs nothing and writing it
// would add thousands of empty elements to a register export.
function sheetXml(rows, header) {
  const out = []
  rows.forEach((cells, i) => {
    const n = i + 1
    const style = header && i === 0 ? 1 : 0
    const body = (cells ?? []).map((v, c) => cell(`${colName(c)}${n}`, v, style)).join('')
    if (body) out.push(`<row r="${n}">${body}</row>`)
  })

  // The headings stay on screen. A register download is thousands of rows, and scrolling to row 400
  // to remember which column is which is the first thing anyone does with one of these.
  const views = header
    ? '<sheetViews><sheetView workbookViewId="0">'
      + '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
      + '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/>'
      + '</sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'

  return `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + views
    + '<sheetFormatPr defaultRowHeight="15"/>'
    + `<sheetData>${out.join('')}</sheetData>`
    + '</worksheet>'
}

// Bold heading, and a plain cell for everything else. Two fills are required even though neither is
// used: Excel treats the first two entries as the "none" and "gray125" it expects to find.
const STYLES = `${XML_HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
  + '<fonts count="2">'
  + '<font><sz val="11"/><name val="Calibri"/></font>'
  + '<font><b/><sz val="11"/><name val="Calibri"/></font>'
  + '</fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill>'
  + '<fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="2">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '</cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + '</styleSheet>'

// The parts below are built from the number of sheets rather than written out for one, because the
// owner's workbook is not one sheet: EKEREMOR.xlsx has a tab per ward, and a template that has to be
// filled in a ward at a time is the same shape.

const CONTENT_TYPES = (n) => `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
  + '<Default Extension="xml" ContentType="application/xml"/>'
  + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
  + Array.from({ length: n }, (_, i) =>
    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
  + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
  + '</Types>'

const ROOT_RELS = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
  + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
  + '</Relationships>'

const workbookXml = (names) => `${XML_HEAD}`
  + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
  + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
  + `<sheets>${names.map((name, i) => `<sheet name="${esc(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>`
  + '</workbook>'

// Targets are relative to xl/, which is what the reader joins them against (`xlsx.js:139`). The styles
// part takes the relationship id after the last worksheet, so it never collides with one.
const WORKBOOK_RELS = (n) => `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
  + Array.from({ length: n }, (_, i) =>
    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
  + `<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
  + '</Relationships>'

// A tab name Excel will accept: 31 characters at most, and none of `[ ] : * ? / \`. Used rather than
// validated, because the name reaching this is usually an election's or a ward's.
export function sheetNameFor(name, fallback = 'Results') {
  const cleaned = String(name ?? '').replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31).trim()
  return cleaned || fallback
}

// Excel refuses a workbook with two tabs of the same name, and truncation makes collisions out of
// names that started out different — two wards either side of a 31-character prefix would otherwise
// produce a file Excel will not open, which is a failure the admin cannot see coming or fix. So the
// second `CENTRAL` becomes `CENTRAL (2)`, trimmed back to the limit with the suffix intact.
export function uniqueSheetNames(names) {
  const used = new Set()
  const out = []
  for (const raw of names) {
    const base = sheetNameFor(raw)
    let name = base
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`
      name = base.slice(0, 31 - suffix.length).trimEnd() + suffix
    }
    used.add(name.toLowerCase())
    out.push(name)
  }
  return out
}

// ---------------------------------------------------------------------------

// `rows` is an array of arrays, the same shape every download in this app already builds for `toCsv`,
// so a call site hands the same rows to either format. The first row is the heading row.
//
// `sheets` is the multi-tab form — `[{ name, rows }]` — and is what carries the owner's shape: one tab
// per ward. A call site passes one or the other; `sheets` wins when both are given.
export async function writeXlsx({ rows = [], sheetName = 'Results', sheets } = {}) {
  const book = sheets?.length ? sheets : [{ name: sheetName, rows }]
  const names = uniqueSheetNames(book.map((s) => s.name))
  const parts = [
    ['[Content_Types].xml', CONTENT_TYPES(book.length)],
    ['_rels/.rels', ROOT_RELS],
    ['xl/workbook.xml', workbookXml(names)],
    ['xl/_rels/workbook.xml.rels', WORKBOOK_RELS(book.length)],
    ...book.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows ?? [], (s.rows ?? []).length > 0)]),
    ['xl/styles.xml', STYLES],
  ]
  const bytes = await zip(parts.map(([name, xml]) => ({ name, data: new TextEncoder().encode(xml) })))
  return new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}
