// Facts shown on the homepage. Keep them here so they are easy to check and update.
// Last reviewed: 4 October 2026.
// Dates follow INEC's revised timetable of 26 February 2026, issued after the Electoral Act 2026 replaced the 2022 Act.
//
// This file used to carry the reference material behind the /elections page as well: the national counts
// (states, LGAs, wards, polling units, register), the offices voted for and how each is decided, the
// off-cycle states, the EC8A-to-EC8E collation chain and the 2023 presidential return. That page was
// removed, and those exports went with it. They are in git history if a reference page is ever wanted
// back; do not re-add them here speculatively, because nothing renders them.

export const NEXT_ELECTIONS = [
  { key: 'national', label: 'Presidential and National Assembly elections', date: '2027-01-16', long: 'Saturday 16 January 2027' },
  { key: 'state', label: 'Governorship and State Houses of Assembly elections', date: '2027-02-06', long: 'Saturday 6 February 2027' },
]

// Whole days from today (local time) to a YYYY-MM-DD date. Negative once the date has passed.
export function daysUntil(isoDate, now = new Date()) {
  const target = new Date(`${isoDate}T00:00:00`)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((target - today) / 86400000)
}
