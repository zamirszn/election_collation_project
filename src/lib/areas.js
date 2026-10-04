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
