// One place for how a polling unit's status is named and coloured.
export function statusOf(result) {
  if (!result) return { key: 'none', label: 'Not started', tone: 'bg-slate-100 text-slate-700' }
  if (result.status === 'verified') return { key: 'verified', label: 'Verified', tone: 'bg-ng-soft text-ng-dark' }
  if (result.status === 'flagged')
    return result.flag_type === 'issue'
      ? { key: 'flagged', label: 'Flagged', tone: 'bg-red-50 text-red-800' }
      : { key: 'flagged', label: 'Correction requested', tone: 'bg-amber-50 text-amber-900' }
  return { key: 'submitted', label: 'Submitted', tone: 'bg-blue-50 text-blue-800' }
}
