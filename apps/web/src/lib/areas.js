import { supabase } from './supabase'

// Hierarchy used by the public drill-down: All states → State → LGA → Ward → Polling unit.
export const LEVELS = {
  national: { child: 'state', childTable: 'states' },
  state: { table: 'states', totals: 'state_totals', progress: 'state_progress', key: 'state_id', child: 'lga', childTable: 'lgas', childFk: 'state_id' },
  lga: { table: 'lgas', totals: 'lga_totals', progress: 'lga_progress', key: 'lga_id', child: 'ward', childTable: 'wards', childFk: 'lga_id' },
  ward: { table: 'wards', totals: 'ward_totals', progress: 'ward_progress', key: 'ward_id', child: 'pu', childTable: 'polling_units', childFk: 'ward_id' },
}
export const CHILD_LABEL = { state: 'States', lga: 'Local governments', ward: 'Wards', pu: 'Polling units' }

// Sum rows into { party_id: votes } using either all reported votes or verified-only votes.
export function sumByParty(rows, field) {
  const out = {}
  for (const r of rows ?? []) out[r.party_id] = (out[r.party_id] || 0) + Number(r[field] ?? 0)
  return out
}
export const fmt = (n) => Number(n ?? 0).toLocaleString()
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0)
// A date as a person reads it: "6 February 2027", not "2027-02-06". Parsed as local midnight rather
// than UTC, so a date stored as 2027-02-06 does not display as the 5th west of Greenwich.
export const fmtDate = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : 'no date set')
export const titleCase = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : '')

// Which areas an election covers. An election with no scope rows covers everything
// (`scoped: false`), so callers only filter when `scoped` is true.
export async function loadElectionScope(eid) {
  if (!eid) return null
  const [areas, pus] = await Promise.all([
    supabase.from('election_areas').select('level,area_id').eq('election_id', eid),
    supabase.from('election_polling_units').select('polling_unit_id,ward_id,lga_id,state_id').eq('election_id', eid),
  ])
  const rows = pus.data ?? []
  return {
    scoped: (areas.data ?? []).length > 0,
    states: new Set(rows.map((r) => r.state_id)),
    lgas: new Set(rows.map((r) => r.lga_id)),
    wards: new Set(rows.map((r) => r.ward_id)),
    pus: new Set(rows.map((r) => r.polling_unit_id)),
  }
}

// The in-scope ids that apply to the children listed at one drill-down level.
export function scopeForLevel(scope, level) {
  if (!scope?.scoped) return null
  return { national: scope.states, state: scope.lgas, lga: scope.wards, ward: scope.pus }[level] ?? null
}

// An election's stored scope, shaped for the admin ScopePicker — with the area names
// so the chips read back as labels rather than bare ids.
export async function loadScopeForForm(eid) {
  const { data } = await supabase.from('election_areas').select('level,area_id').eq('election_id', eid)
  const rows = (data ?? []).sort((a, b) => a.area_id - b.area_id)
  if (!rows.length) return { mode: 'all', areas: [] }
  const mode = rows[0].level
  const ids = rows.map((r) => r.area_id)
  const labels = {}
  if (mode === 'state') {
    const { data: s } = await supabase.from('states').select('id,name').in('id', ids)
    ;(s ?? []).forEach((r) => { labels[r.id] = r.name })
  } else if (mode === 'lga') {
    const { data: l } = await supabase.from('lgas').select('id,name,states(name)').in('id', ids)
    ;(l ?? []).forEach((r) => { labels[r.id] = `${r.name} · ${r.states?.name}` })
  } else {
    const { data: w } = await supabase.from('wards').select('id,name,lgas(name,states(name))').in('id', ids)
    ;(w ?? []).forEach((r) => { labels[r.id] = `${r.name} · ${r.lgas?.name}, ${r.lgas?.states?.name}` })
  }
  return { mode, areas: rows.map((r) => ({ level: r.level, id: r.area_id, label: labels[r.area_id] ?? `Area ${r.area_id}` })) }
}

// Human summary of a scope for the elections list: "All polling units" or "2 LGAs".
export function scopeSummary(scopeRows) {
  if (!scopeRows?.length) return 'All polling units'
  const nouns = { state: ['state', 'states'], lga: ['LGA', 'LGAs'], ward: ['ward', 'wards'] }
  const counts = {}
  for (const r of scopeRows) counts[r.level] = (counts[r.level] || 0) + 1
  return Object.entries(counts)
    .map(([level, n]) => `${n} ${nouns[level][n === 1 ? 0 : 1]}`)
    .join(' · ')
}
