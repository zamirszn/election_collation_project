// The vocabulary of an incident, in one place — the way lib/status.js holds the vocabulary of a
// result.
//
// Three screens read this and none of them should own it: the console's incident list, a polling
// unit's page in the console, and the agent's report form. A category relabelled in one place and not
// the others is how the same event ends up described two different ways on two adjacent screens.
//
// The values must match the check constraint in supabase/13_incidents.sql. Changing a label here is
// free; changing or adding a *value* is a migration.

// The categories election observers actually use, rather than invented for this app: violence and
// thuggery, intimidation, ballot snatching, vote buying, BVAS failure, late and short materials,
// result manipulation, obstruction of observers, irregular accreditation and interference by
// security agents recur across ICEA's 2023 atrocity documentation, Yiaga Africa's observation reports
// for 2023 and the February 2024 re-runs, and the KDI report on the Ondo governorship. `other` is the
// escape hatch, and the description is where the specifics live.
export const CATEGORIES = [
  { value: 'violence', label: 'Violence or thuggery' },
  { value: 'intimidation', label: 'Voter intimidation or harassment' },
  { value: 'ballot_snatching', label: 'Ballot snatching or destruction of materials' },
  { value: 'vote_buying', label: 'Vote buying' },
  { value: 'bvas_failure', label: 'BVAS malfunction or failure' },
  { value: 'late_materials', label: 'Late arrival of officials or materials' },
  { value: 'material_shortage', label: 'Missing or insufficient materials' },
  { value: 'result_manipulation', label: 'Falsification or alteration of results' },
  { value: 'observer_obstruction', label: 'Obstruction of agents or observers' },
  { value: 'accreditation_irregularity', label: 'Irregular accreditation' },
  { value: 'security_interference', label: 'Security agent interference' },
  { value: 'other', label: 'Other' },
]

export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.value, c.label]))

// Three levels, not five. The reports being summarised distinguish a death from a late ballot box,
// and a list that cannot be read in order of seriousness is not much use while counting is going on —
// but past three the boundary between two of them stops being something two people would agree on
// standing in a school compound.
export const SEVERITIES = [
  { value: 'minor', label: 'Minor', hint: 'Slowed things down. No one was hurt.' },
  { value: 'serious', label: 'Serious', hint: 'Affected the vote or the count at this unit.' },
  { value: 'critical', label: 'Critical', hint: 'Someone was hurt, or the result is not trustworthy.' },
]

export const SEVERITY_LABEL = Object.fromEntries(SEVERITIES.map((s) => [s.value, s.label]))

// Chips, on the same tone vocabulary as lib/status.js.
export const SEVERITY_TONE = {
  minor: 'bg-slate-100 text-slate-700',
  serious: 'bg-amber-50 text-amber-900',
  critical: 'bg-red-50 text-red-800',
}

// The bare glyph in the polling-unit table, where there is no room for a chip: colour only.
export const SEVERITY_TEXT = {
  minor: 'text-slate-400',
  serious: 'text-amber-600',
  critical: 'text-red-600',
}

// Where a report has got to. Same { key, label, tone } shape statusOf returns, so a row can render an
// incident and a result the same way.
export function incidentStatusOf(incident) {
  if (!incident) return { key: 'reported', label: 'Awaiting review', tone: 'bg-blue-50 text-blue-800' }
  if (incident.status === 'confirmed') return { key: 'confirmed', label: 'Confirmed', tone: 'bg-red-50 text-red-800' }
  if (incident.status === 'dismissed') return { key: 'dismissed', label: 'Dismissed', tone: 'bg-slate-100 text-slate-600' }
  return { key: 'reported', label: 'Awaiting review', tone: 'bg-blue-50 text-blue-800' }
}

// The most serious severity among a set of incidents, for the marker in a table of polling units —
// a unit with one critical report and two minor ones should not read as "minor".
const ORDER = { minor: 0, serious: 1, critical: 2 }
export function worstSeverity(incidents) {
  let worst = null
  for (const i of incidents ?? []) {
    if (!worst || (ORDER[i.severity] ?? 1) > (ORDER[worst] ?? 1)) worst = i.severity
  }
  return worst
}
