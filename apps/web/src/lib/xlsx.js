// A minimal .xlsx reader for the browser — enough to pull the cell grid out of a results workbook.
//
// Why not a library: the only SheetJS build on npm is 0.18.5, which carries CVE-2023-30533
// (prototype pollution), and the fixed releases are published off npm and cannot be installed from
// the registry. `data/xlsx.mjs` reached the same conclusion in Node and reads the format directly;
// this is that reader, so the two can be compared side by side and neither has to be trusted.
//
// The one thing the browser forces is the inflation: `zlib.inflateRawSync` becomes
// `DecompressionStream('deflate-raw')`, which is why every function here is async. Nothing else about
// the format changes — an .xlsx is a ZIP of XML parts, and only three of them matter.
//
// Sheets arrive as a grid of trimmed strings, the same shape `parseCsv` produces after
// `recordsFromGrid`, so the importer's validation is written once and cannot drift between the two
// file types.

const SIG_CENTRAL = 0x02014b50
const SIG_LOCAL = 0x04034b50
// The old binary .xls: an OLE compound document, not a ZIP, and not read here. Compared as bytes
// rather than as a little-endian integer, because the magic is written `d0 cf 11 e0` and reading it
// as a number gets it the wrong way round — which is a mistake that silently turns "old .xls" into
// "not a spreadsheet at all" and sends the admin looking for the wrong problem.
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0]

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('NO_INFLATE')
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

// Returns a Map of entry name -> Uint8Array, inflated as it goes.
async function unzip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  const entries = new Map()
  for (let i = 0; i + 46 <= u8.length; i++) {
    if (dv.getUint32(i, true) !== SIG_CENTRAL) continue
    const method = dv.getUint16(i + 10, true)
    const compSize = dv.getUint32(i + 20, true)
    const nameLen = dv.getUint16(i + 28, true)
    const extraLen = dv.getUint16(i + 30, true)
    const commentLen = dv.getUint16(i + 32, true)
    const localAt = dv.getUint32(i + 42, true)
    const name = new TextDecoder().decode(u8.subarray(i + 46, i + 46 + nameLen))
    const advance = 46 + nameLen + extraLen + commentLen

    if (dv.getUint32(localAt, true) !== SIG_LOCAL) { i += advance - 1; continue }
    // The local header's own name/extra lengths can differ from the central directory's, so they have
    // to be read from the local header rather than reused.
    const lNameLen = dv.getUint16(localAt + 26, true)
    const lExtraLen = dv.getUint16(localAt + 28, true)
    const dataAt = localAt + 30 + lNameLen + lExtraLen
    const raw = u8.subarray(dataAt, dataAt + compSize)
    entries.set(name, method === 0 ? raw : await inflateRaw(raw))
    i += advance - 1
  }
  return entries
}

const decode = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, '&')

// <si> entries hold either one <t> or a run of <r><t>, so every <t> inside is concatenated.
function sharedStrings(xml) {
  const out = []
  for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    let s = ''
    for (const t of m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) s += decode(t[1])
    out.push(s)
  }
  return out
}

const colIndex = (ref) => {
  let n = 0
  for (const ch of ref) {
    const c = ch.charCodeAt(0)
    if (c < 65 || c > 90) break
    n = n * 26 + (c - 64)
  }
  return n - 1
}

function sheetRows(xml, strings) {
  const rows = []
  // A styled but empty cell is written as `<c r="A24" s="13"/>`, and a formatted sheet is full of
  // them: the owner's ward sheets carry 25,783. Reading one as an opening tag made the pattern
  // swallow every cell after it up to the next `</c>` — so `D24`'s value was filed under `A24` and
  // the rest of the row shifted a column left, which is how a TOTAL row lost the word "Total" and
  // became a row of figures with no code. Both self-closing forms are matched as what they are:
  // empty. (An empty `<row .../>` is the same story, and Excel writes those for blank rows too.)
  for (const rm of xml.matchAll(/<row[^>]*?r="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row = []
    for (const cm of rm[2]?.matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g) ?? []) {
      const attrs = cm[1]
      const body = cm[2] ?? ''
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)
      if (!ref) continue
      const at = colIndex(ref[1])
      const type = /t="([^"]+)"/.exec(attrs)?.[1]
      let v = ''
      if (type === 'inlineStr') {
        for (const t of body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) v += decode(t[1])
      } else {
        // A formula cell carries its cached result in `<v>` beside the `<f>`, so this reads the value
        // Excel last calculated — which is the number the sheet shows.
        const vm = /<v>([\s\S]*?)<\/v>/.exec(body)
        if (vm) v = type === 's' ? (strings[Number(vm[1])] ?? '') : decode(vm[1])
      }
      while (row.length < at) row.push('')
      // A merged cell leaves a gap; filling keeps column positions aligned with the header.
      row[at] = String(v).trim()
    }
    rows[Number(rm[1]) - 1] = row
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = []
  return rows
}

// Returns [{ name, rows }] in the workbook's own tab order.
export async function readWorkbook(buffer) {
  const u8 = new Uint8Array(buffer)
  if (OLE_MAGIC.every((b, i) => u8[i] === b)) throw new Error('OLD_XLS')
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  if (dv.getUint32(0, true) !== SIG_LOCAL) throw new Error('NOT_XLSX')

  const parts = await unzip(u8)
  const get = (n) => { const b = parts.get(n); return b ? new TextDecoder().decode(b) : null }

  const strings = sharedStrings(get('xl/sharedStrings.xml') ?? '')

  // Sheet order comes from the workbook part, not from the file names: sheet1.xml is not reliably
  // the first tab in the tab bar, and the workbooks here have several.
  const wb = get('xl/workbook.xml') ?? ''
  const rels = get('xl/_rels/workbook.xml.rels') ?? ''
  const relTarget = new Map(
    [...rels.matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2]]))

  const sheets = []
  for (const m of wb.matchAll(/<sheet[^>]*name="([^"]*)"[^>]*r:id="([^"]+)"/g)) {
    const target = relTarget.get(m[2]) ?? ''
    if (!target) continue
    // Targets are relative to xl/, and some writers emit a leading slash.
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
    const xml = get(path)
    if (xml) sheets.push({ name: decode(m[1]), rows: sheetRows(xml, strings) })
  }
  return sheets
}

// ============ The sheet's own headings -> the names the importer speaks ============
//
// The owner's workbooks carry the sheet's headings: DELIM, PU, NO. ACCREDITED VOTERS. Normalising to
// lower case and underscores leaves `delim` and `no._accredited_voters`, which the importer does not
// recognise — data/workbook-to-csv.mjs used to do this renaming, and the importer demanded the
// result of it. Now that a workbook can be dropped in directly, the renaming happens here.
//
// Matching is on letters and digits only, so full stops, slashes and runs of spaces do not matter:
// `no._accredited_voters` and `no of accredited voters` both reduce to `noaccreditedvoters`.
const ALIAS = new Map(Object.entries({
  delim: 'pu_code',
  pollingunitcode: 'pu_code',
  pu: 'pu_name',
  pollingunit: 'pu_name',
  pollingunitname: 'pu_name',
  noaccreditedvoters: 'accredited_voters',
  noofaccreditedvoters: 'accredited_voters',
  accreditedvoters: 'accredited_voters',
  rejectvoters: 'rejected_votes',
  rejectedvotes: 'rejected_votes',
  registeredvoters: 'registered_voters',
  noregvoters: 'registered_voters',
  noofregvoters: 'registered_voters',
  noofregisteredvoters: 'registered_voters',
}))

const bare = (h) => h.replace(/[^a-z0-9]/g, '')
const normalise = (h) => String(h ?? '').trim().toLowerCase().replace(/\s+/g, '_')
// Which row of the sheet holds the headings. Row 1 in some of the workbooks and row 2 in others
// (PRD R8), so it is found rather than assumed: the first row carrying a polling-unit-code column,
// under whichever of its names that column happens to have.
//
// "Whichever name" is asked of ALIAS rather than spelled out here, because the two drift: the table
// maps `pollingunitcode`, and a check that only knew `pucode` and `delim` discarded the entire grid
// for a sheet headed "Polling Unit Code" — reporting every required column missing, on a file that
// had all of them. `pucode` is the canonical name and is not a key in ALIAS, so it is named too.
function headerRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const bare_cells = (rows[i] ?? []).map((c) => bare(normalise(c)))
    if (bare_cells.some((b) => b === 'pucode' || ALIAS.get(b) === 'pu_code')) return i
  }
  return -1
}

// A grid of cells -> { headers, rows }, exactly the shape parseCsv returns, so the importer's
// validation runs on both file types without knowing which one it is looking at. `_line` is the
// spreadsheet's own row number, so an error message can name a row the admin can find.
//
// `acronyms` is the list of parties this database knows. It is passed in for one reason: a party
// column must never be renamed by the alias table above. A party whose acronym happened to reduce to
// `pu` or `registeredvoters` would otherwise be quietly renamed to a column the importer ignores —
// and its votes would vanish from every total without anything looking wrong. The list makes that
// collision impossible rather than unlikely.
export function recordsFromGrid(rows, acronyms = []) {
  const at = headerRow(rows)
  if (at === -1) return { headers: [], rows: [] }

  const parties = new Set(acronyms.map((a) => bare(String(a).toLowerCase())))
  const headers = (rows[at] ?? []).map((h) => {
    const n = normalise(h)
    const b = bare(n)
    if (parties.has(b)) return n
    return ALIAS.get(b) ?? n
  })

  const out = []
  for (let i = at + 1; i < rows.length; i++) {
    const cells = rows[i] ?? []
    // A wholly blank line is not a row of data, and an .xlsx is full of them: writers pad the used
    // range to the last cell ever touched, so a single stray edit in row 5000 leaves thousands of
    // empty row elements behind it.
    if (!cells.some((c) => String(c ?? '').trim() !== '')) continue
    const o = { _line: i + 1 }
    headers.forEach((h, idx) => { if (h) o[h] = String(cells[idx] ?? '').trim() })
    out.push(o)
  }
  return { headers, rows: out }
}
