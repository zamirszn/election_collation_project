// Small RFC 4180 CSV reader, so the register join needs no extra dependency.
// Ported from the old apps/web/src/lib/csv.js when the React app was removed.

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
