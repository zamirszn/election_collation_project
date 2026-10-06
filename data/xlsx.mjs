// A minimal .xlsx reader — enough to pull the cell grid out of the ward workbooks, and no more.
//
// Why not a library: the only SheetJS build on npm is 0.18.5, which carries CVE-2023-30533
// (prototype pollution). The fixed releases are published off npm and cannot be installed from the
// registry. Rather than add a known-vulnerable dependency to read three files the owner already
// has on disk, this reads the format directly. It also matches the house idiom — lib/csv.js exists
// for the same reason.
//
// .xlsx is a ZIP of XML parts. Reading needs only three of them, so this parses the ZIP central
// directory and inflates those parts; there is no writing, no encryption and no streaming here.

import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

const SIG_CENTRAL = 0x02014b50
const SIG_LOCAL = 0x04034b50

// Returns a Map of entry name -> Buffer, inflated on demand.
function unzip(buf) {
  const entries = new Map()
  for (let i = 0; i + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(i) !== SIG_CENTRAL) continue
    const method = buf.readUInt16LE(i + 10)
    const compSize = buf.readUInt32LE(i + 20)
    const nameLen = buf.readUInt16LE(i + 28)
    const extraLen = buf.readUInt16LE(i + 30)
    const commentLen = buf.readUInt16LE(i + 32)
    const localAt = buf.readUInt32LE(i + 42)
    const name = buf.toString('utf8', i + 46, i + 46 + nameLen)

    if (buf.readUInt32LE(localAt) !== SIG_LOCAL) { i += 45 + nameLen + extraLen + commentLen; continue }
    // The local header's own name/extra lengths can differ from the central directory's, so they
    // have to be read from the local header rather than reused.
    const lNameLen = buf.readUInt16LE(localAt + 26)
    const lExtraLen = buf.readUInt16LE(localAt + 28)
    const dataAt = localAt + 30 + lNameLen + lExtraLen
    const raw = buf.subarray(dataAt, dataAt + compSize)
    entries.set(name, method === 0 ? raw : inflateRawSync(raw))
    i += 45 + nameLen + extraLen + commentLen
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
  for (const rm of xml.matchAll(/<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = []
    for (const cm of rm[2].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cm[1]
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)
      if (!ref) continue
      const at = colIndex(ref[1])
      const type = /t="([^"]+)"/.exec(attrs)?.[1]
      let v = ''
      if (type === 'inlineStr') {
        for (const t of cm[2].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) v += decode(t[1])
      } else {
        const vm = /<v>([\s\S]*?)<\/v>/.exec(cm[2])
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

export function readWorkbook(path) {
  const parts = unzip(readFileSync(path))
  const get = (n) => { const b = parts.get(n); return b ? b.toString('utf8') : null }

  const strings = sharedStrings(get('xl/sharedStrings.xml') ?? '')

  // Sheet order comes from the workbook part, not from the file names: sheet1.xml is not reliably
  // the first tab in the tab bar, and the workbooks here have several.
  const wb = get('xl/workbook.xml') ?? ''
  const rels = get('xl/_rels/workbook.xml.rels') ?? ''
  const relTarget = new Map(
    [...rels.matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2]]))

  const sheets = []
  for (const m of wb.matchAll(/<sheet[^>]*name="([^"]*)"[^>]*r:id="([^"]+)"/g)) {
    let target = relTarget.get(m[2]) ?? ''
    if (!target) continue
    // Targets are relative to xl/, and some writers emit a leading slash.
    const name = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
    const xml = get(name)
    if (xml) sheets.push({ name: decode(m[1]), rows: sheetRows(xml, strings) })
  }
  return sheets
}
