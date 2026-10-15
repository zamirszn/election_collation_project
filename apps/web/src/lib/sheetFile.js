// The one place that knows this app deals in two file formats.
//
// A spreadsheet is the format people actually want here. A polling unit code is a code, not a date,
// and a CSV loses that the moment Excel opens it: `25-10-01-001` becomes a date, a phone number loses
// its leading zero, and a ward named "1/2" becomes a fraction. So `.xlsx` is what the buttons offer,
// and CSV is kept alongside it for the cases where it is still the right answer — pasting into
// another system, a script, a phone that has no spreadsheet app.
//
// Reading is deliberately format-blind: both paths end at the same `[{ name, headers, rows }]` shape
// (or plain `rows` for CSV), so every importer's validation runs on either file without knowing which
// it was handed. Uploads accept both; nothing asks the admin to pick.

import { parseCsv, toCsv, saveBlob, downloadCsv } from './csv'
import { readWorkbook, recordsFromGrid } from './xlsx'
import { writeXlsx, sheetNameFor } from './xlsxWrite'

export { sheetNameFor }

// .xlsm is the same container with macros, and opens here; .xls is not, and is refused with a message
// that says so rather than a parse failure.
export const SHEET_ACCEPT = '.xlsx,.xlsm,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

// Why an upload could not be read, in words an admin can act on.
export const FILE_ERROR = {
  OLD_XLS: 'That is an old-style .xls file. Open it in Excel and use "Save As" to save it as .xlsx, then upload that.',
  NOT_XLSX: 'That file is not a spreadsheet. Upload the .xlsx you downloaded, or a .csv.',
  NO_SHEETS: 'That workbook has no sheets in it that could be read.',
  NO_INFLATE: 'This browser cannot open a spreadsheet. Try a newer browser, or upload the .csv instead.',
}

// A picked file -> `[{ name, headers, rows }]`, one entry per tab, whichever format it is.
//
// The format is decided by the file's own first bytes rather than by its name or the picker's filter:
// a .csv exported by a system that calls it .xls, or a workbook renamed .csv, is then read as what it
// actually is. An OpenDocument or OLE file is caught before it reaches either reader.
export async function readSheetFile(file, acronyms = []) {
  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength))
  // d0 cf 11 e0 — an OLE compound document. Compared as bytes, because the magic is written that way
  // round and reading it as a little-endian integer gets it backwards (see lib/xlsx.js:18-22).
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error('OLD_XLS')
  // PK — a ZIP, which is what an .xlsx is.
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const sheets = await readWorkbook(buf)
    if (!sheets.length) throw new Error('NO_SHEETS')
    return sheets.map((s) => ({ name: s.name, ...recordsFromGrid(s.rows, acronyms) }))
  }
  return [{ name: file.name, ...parseCsv(await file.text()) }]
}

// Rows out. `rows` is an array of arrays with the heading row first — the shape every download in
// this app already builds — so the same rows go to either format and a call site never reshapes.
//
// `sheets` is the multi-tab form, `[{ name, rows }]`, and is what the results template uses: the
// owner's workbook is a tab per ward. A call site that has the tabs passes both, because the two
// formats genuinely differ — a CSV is one flat table and cannot hold tabs, so the flat `rows` is what
// the small "or CSV" link writes. Passing `sheets` alone would leave that link with nothing to write.
//
// Spreadsheet is the default: `format` is only ever 'csv' when somebody followed the small link.
export async function downloadSheet({ filename, rows = [], sheets, sheetName, format = 'xlsx' }) {
  // The stem is shared, so the two formats of one export sit next to each other as `results-x.xlsx`
  // and `results-x.csv` rather than as two unrelated names.
  const stem = String(filename).replace(/\.(csv|xlsx|xlsm)$/i, '')
  if (format === 'csv') {
    downloadCsv(`${stem}.csv`, toCsv(rows))
    return
  }
  saveBlob(`${stem}.xlsx`, await writeXlsx(sheets?.length
    ? { sheets }
    : { rows, sheetName: sheetName ? sheetNameFor(sheetName) : sheetNameFor(stem) }))
}
