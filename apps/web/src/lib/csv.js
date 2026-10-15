// Small RFC 4180 CSV reader/writer, so imports and exports need no extra dependency.

// Returns { headers, rows } where each row is an object keyed by normalised header
// (lower-case, spaces -> underscores) plus _line (the line number in the file, header = 1).
export function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '')
  const records = []
  let field = '', rec = [], inQuotes = false, i = 0, line = 1, recLine = 1
  const pushField = () => { rec.push(field); field = '' }
  const pushRecord = () => {
    pushField()
    if (rec.some((c) => c.trim() !== '')) records.push({ cells: rec, line: recLine })
    rec = []
  }
  while (i < src.length) {
    const c = src[i]
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ } else inQuotes = false
      } else { if (c === '\n') line++; field += c }
    } else if (c === '"' && field === '') inQuotes = true
    else if (c === ',') pushField()
    else if (c === '\r') { /* handled with \n */ }
    else if (c === '\n') { pushRecord(); line++; recLine = line }
    else field += c
    i++
  }
  if (field !== '' || rec.length) pushRecord()

  if (!records.length) return { headers: [], rows: [] }
  const headers = records[0].cells.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'))
  const rows = records.slice(1).map(({ cells, line }) => {
    const o = { _line: line }
    headers.forEach((h, idx) => { o[h] = (cells[idx] ?? '').trim() })
    return o
  })
  return { headers, rows }
}

// Spreadsheet programs run text that starts with = + - @ as a formula. Text coming from users
// (names, flag reasons) is prefixed with ' so an exported file can never execute anything.
const safeCell = (v) => {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  let s = String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows) {
  return rows.map((r) => r.map(safeCell).join(',')).join('\r\n')
}

// Hand a finished file to the browser. Generic rather than CSV-specific because the workbook writer
// in lib/xlsxWrite.js hands over a Blob by exactly the same sequence, and there should be one place
// that knows how a download is triggered.
export function saveBlob(filename, blob) {
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// BOM first so Excel reads accented characters correctly.
export function downloadCsv(filename, csvText) {
  saveBlob(filename, new Blob(['\uFEFF', csvText], { type: 'text/csv;charset=utf-8' }))
}
