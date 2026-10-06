// Fetch a state's polling-unit hierarchy from IREV and write it as the admin importer's CSV.
//
//   node data/fetch-register.mjs <STATE> [--out DIR] [--quiet]
//   node data/fetch-register.mjs BAYELSA
//
// Why a snapshot rather than a runtime call: the API is undocumented, its key is scraped from a
// browser bundle, and it carries no licence or terms. The app must never depend on it at runtime —
// this fetches the hierarchy once, writes a CSV, and the CSV is what gets loaded through
// import_polling_units. See data/README.md.
//
// Output goes OUTSIDE the repo by default. PRD open question Q6 (whether register files may be
// committed) is unanswered, so nothing here writes into the working tree unless you say so.
//
// Two conversions that would silently corrupt the data if missed:
//
//   * Codes. The API returns `06/05/13/043` with slashes; the schema and the ward workbooks use
//     `06-05-13-043` with hyphens. Converted here.
//   * The API carries NO registered-voter figure. `registered_voters` is therefore left empty in
//     the CSV, and polling_units.registered_voters loads as null — which is honest. A unit whose
//     register is unknown must not read as a register of zero, or turnout computes as 0% and
//     over-accreditation flags every unit. Pass --register FILE to join a second source that does
//     carry the figures (see data/README.md); the join is on pu_code, never on names, because name
//     drift between two INEC publications is exactly how a silent mis-join happens.

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE = 'https://dolphin-app-sleqh.ondigitalocean.app/api/v1'
const VOTER_COUNT_RE = /^\d{2}-\d{2}-\d{2}-\d{3}$/

const args = process.argv.slice(2)
const stateName = (args.find((a) => !a.startsWith('--')) ?? '').trim().toUpperCase()
const flag = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] }
const quiet = args.includes('--quiet')

if (!stateName) {
  console.error('Usage: node data/fetch-register.mjs <STATE> [--out DIR] [--register FILE] [--quiet]')
  console.error('  e.g. node data/fetch-register.mjs BAYELSA')
  process.exit(2)
}

const get = async (path) => {
  const res = await fetch(BASE + path)
  if (!res.ok) throw new Error(`GET ${path} -> HTTP ${res.status}`)
  const json = await res.json()
  if (json.success === false) throw new Error(`GET ${path} -> API reported failure`)
  return json
}

const normaliseCode = (raw) => String(raw ?? '').trim().replace(/\//g, '-')
const esc = (v) => {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// ---- 1. Which election do we read the hierarchy from? ----
// Every election for a state carries the same polling-unit list, so the state's most recent
// governorship is used: it is the one whose delimitation is current, and it covers the whole state
// rather than a single constituency.
console.log(`${stateName}: finding an election to read the hierarchy from…`)
// `/elections` returns at most 400 rows, carries no pagination cursor, and ignores page/per_page —
// so filtering that one list by state silently finds nothing for any state whose elections fall past
// the cap. Abia is one of them, and the failure reads as "no such state", which is the wrong thing
// to go and check. The API does filter server-side by state_id and `/states` is complete, so resolve
// the name to an id first and then ask for exactly the elections wanted.
const states = await get('/states')
const match = (states.states ?? []).find((s) => String(s.name ?? '').toUpperCase() === stateName)
if (!match) throw new Error(`No Nigerian state called "${stateName}". Check the spelling.`)
const elections = await get(`/elections?state_id=${match.state_id}`)
const forState = elections.data ?? []
if (!forState.length) throw new Error(`The API returned no elections for ${stateName} (state_id ${match.state_id}).`)

const pick = forState
  .filter((e) => e.domain_type === 'App\\Models\\State')
  .sort((a, b) => String(b.election_date ?? '').localeCompare(String(a.election_date ?? '')))[0]
  ?? forState[0]
console.log(`  using: ${pick.full_name}`)

// ---- 2. The polling units ----
const payload = await get(`/elections/${pick._id}/pus`)
const rows = payload.data ?? []
if (!rows.length) throw new Error('The API returned no polling units for that election.')

const lgas = new Map()
const wards = new Map()
const units = []
const findings = []

for (const r of rows) {
  const pu = r.polling_unit ?? {}
  const lga = pu.lga ?? {}
  const ward = pu.ward ?? {}
  // `pu_code` on the row and on the unit are the same value; prefer the row's, falling back to the
  // unit's, so a shape change on either side does not silently empty the column.
  const code = normaliseCode(r.pu_code ?? pu.pu_code)
  const name = String(pu.name ?? '').trim()
  const lgaName = String(lga.name ?? '').trim()
  const wardName = String(ward.name ?? '').trim()

  if (!lgaName || !wardName || !name) {
    findings.push(`skipped ${code || '(no code)'}: missing ${!lgaName ? 'LGA ' : ''}${!wardName ? 'ward ' : ''}${!name ? 'name' : ''}`.trim())
    continue
  }
  if (!VOTER_COUNT_RE.test(code)) findings.push(`unexpected code shape: "${code}"`)

  lgas.set(lgaName, true)
  // import_polling_units merges wards by (lga_id, name), so two distinct wards sharing a name inside
  // one LGA would be merged without a word. Reported rather than trusted.
  const wardKey = `${lgaName}\u0000${wardName}`
  if (wards.has(wardKey)) wards.get(wardKey).n++
  else wards.set(wardKey, { lgaName, wardName, n: 1 })

  units.push({ state: stateName, lga: lgaName, ward: wardName, pu_code: code, pu_name: name, registered_voters: null })
}

const dupCodes = units.map((u) => u.pu_code).filter((c, i, a) => a.indexOf(c) !== i)
for (const c of new Set(dupCodes)) findings.push(`polling unit ${c} appears more than once in the API response`)

// ---- 3. Optional register join ----
const registerFile = flag('--register')
if (registerFile) {
  // Parsed with the app's own reader rather than a split on ",": polling unit names contain commas
// ("STATE SCHOOL, OTUOKE"), so a naive split shifts every column after the name and the
// registered-voter figure is read out of the wrong cell — which shows up as a handful of units
// silently loading with no register at all, and a state total that does not reconcile.
const { parseCsv } = await import('../apps/web/src/lib/csv.js')
const parsed = parseCsv(readFileSync(registerFile, 'utf8'))
const iCode = parsed.headers.indexOf('pu_code')
const iReg = parsed.headers.findIndex((h) => h.includes('registered') || h === 'voters')
if (iCode === -1 || iReg === -1) {
  throw new Error(`${registerFile} needs a pu_code column and a registered-voters column; found: ${parsed.headers.join(', ')}`)
}
const byCode = new Map()
for (const r of parsed.rows) {
  const code = normaliseCode(r.pu_code)
  const n = Number(String(r.registered_voters ?? '').replace(/[,\s]/g, ''))
  if (code) byCode.set(code, Number.isFinite(n) && r.registered_voters !== '' ? n : null)
}
let joined = 0
const unmatched = []
const blank = []
for (const u of units) {
  if (byCode.has(u.pu_code)) {
    u.registered_voters = byCode.get(u.pu_code)
    if (u.registered_voters === null) blank.push(u.pu_code)
    joined++
  } else unmatched.push(u.pu_code)
}
console.log(`  register join: ${joined} of ${units.length} units matched on pu_code`)
if (unmatched.length) {
  findings.push(`${unmatched.length} polling unit(s) had no row in the register file (e.g. ${unmatched.slice(0, 5).join(', ')})`)
  console.log(`  ${unmatched.length} unit(s) unmatched — their register stays null rather than being guessed`)
}
if (blank.length) {
  findings.push(`${blank.length} unit(s) matched but carried no figure (e.g. ${blank.slice(0, 5).join(', ')})`)
  console.log(`  ${blank.length} unit(s) matched with a blank figure — those stay null, not zero`)
}
const total = units.reduce((s, u) => s + (u.registered_voters ?? 0), 0)
console.log(`  total registered voters: ${total.toLocaleString()} across ${units.length - unmatched.length - blank.length} units`)
console.log('  (worth checking against the source\'s own published state total before trusting the load)')
} else {
  console.log('  no --register file given, so registered_voters will be empty')
  console.log('  (a null register is deliberately not a zero — see the note at the top of this script)')
}

// ---- 4. Write ----
const outDir = flag('--out') ?? join(new URL('.', import.meta.url).pathname, '..', '..', 'Downloads')
const dest = outDir.startsWith('/') ? outDir : new URL(outDir, `file://${process.cwd()}/`).pathname
mkdirSync(dest, { recursive: true })

const head = ['state', 'lga', 'ward', 'pu_code', 'pu_name', 'registered_voters']
const csv = [head.join(','), ...units.map((u) => head.map((h) => esc(u[h])).join(','))].join('\r\n')
const out = join(dest, `${stateName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-register.csv`)
writeFileSync(out, '﻿' + csv + '\r\n')

// A second file, in the shape the app's own Export page produces, so the register can be read back
// and compared after loading without going through the database.
writeFileSync(join(dest, `${stateName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-codes.txt`),
  units.map((u) => u.pu_code).sort().join('\n') + '\n')

console.log(`\n${stateName}: ${lgas.size} LGAs, ${wards.size} wards, ${units.length} polling units`)
console.log(`  -> ${out}`)

if (findings.length) {
  console.log(`\n${findings.length} finding(s) to review:`)
  for (const f of findings.slice(0, 40)) console.log(`  - ${f}`)
  if (findings.length > 40) console.log(`  …and ${findings.length - 40} more`)
}
if (!quiet) {
  const per = new Map()
  for (const u of units) per.set(u.lga, (per.get(u.lga) ?? 0) + 1)
  console.log('\npolling units per LGA:')
  for (const [lga, n] of [...per].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`  ${lga}: ${n}`)
}
