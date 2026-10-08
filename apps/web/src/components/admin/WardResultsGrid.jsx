import { Link, useNavigate } from 'react-router-dom'
import PartyMark from '../PartyMark'
import { statusOf } from '../../lib/status'
import { SEVERITY_LABEL, SEVERITY_TEXT } from '../../lib/incidents'
import { fmt } from '../../lib/areas'

// The results grid: one row per polling unit, columns in the order the result sheet has them.
//
// It renders one ward by default, and a whole election when the caller asks for it — the election
// page passes `totals` and `wardColumn`, because a whole election is thousands of rows and cannot be
// held in the browser to be summed or to have its ward named per row. See the two props below.
//
// The polling unit's code and status have a column each rather than being stacked under its name.
// Three lines in one cell made every row as tall as the longest label in it, and put the code — the
// thing a row is actually identified by when it is checked against a sheet — in small grey type under
// the name instead of in a column that can be read down.
//
// Two things here are deliberate and easy to get wrong later:
//
//   * Totals cover `submitted` and `verified` only, so this reconciles with the public dashboard and
//     with the *_figures views. Officer-flagged rows are excluded from the totals — their votes are
//     not in the footer, and the row itself is tinted and carries a "Flagged" badge in the Status
//     column, which is the only place that is now said.
//   * The over-voting column is never summed into the footer. The sheet's own TOTAL row nets the
//     signed check, so one over-voted unit among under-voted ones cancels out and vanishes. The
//     footer reports how many units are over-voted instead, which cannot cancel.
//
// An explanatory block used to sit under the table — how the total row counts reported units, that
// the over-voting cell is a count of units and not a sum, and how many units were over-voted, over-
// accredited or flagged with the votes each held. It was removed as clutter, so nothing on the page
// states those rules in words any more: over-voted and over-accredited cells are red and their rows
// are tinted, a flagged row's Status says so, and the footer's last cell counts the over-voted units.
// If that is ever not enough, the sentences are in this file's history rather than in the codebase.
//
// Props beyond the ward case, both optional and both no-ops when omitted:
//   * `totals` — a footer computed by the database instead of from `rows`, in the exact shape
//     `wardTotals()` returns plus `partyVotes` (acronym -> votes). Required as soon as `rows` is one
//     page of many, or the footer would silently describe the page rather than the election.
//   * `wardColumn` — adds the ward each unit belongs to, for a grid that spans more than one.
//   * `unitPath` — where a row opens. A row opens its polling unit from anywhere on it, not just the
//     name, because a 22-column table is mostly empty cells and aiming at a name inside it is
//     needless work. The name is a real link as well, so the keyboard, the middle-click and "open in
//     a new tab" all still work; the row handler steps aside when the click landed on that link.
//     Build it from the admin route, never `/pu/:id` — a click here is an administrator working, and
//     the public page both leaves the console and hides flagged and unverified results.
const SN_W = 44
const PU_W = 184
const CODE_W = 96
// Wide enough for the party's mark and its acronym on one line. Without a floor the browser sizes
// each column to its widest cell, and a party polling three figures would get a header too narrow to
// hold its own logo.
const PARTY_W = 76

const isCounted = (r) => r.status === 'submitted' || r.status === 'verified'

const cellText = (v) => (v == null ? '—' : fmt(v))

const TH = 'border-b border-slate-200 bg-slate-50 px-3 py-2 text-left align-bottom font-display text-xs font-bold uppercase tracking-wider text-slate-700'

// Rows are tinted by what is wrong with them, and the frozen cells inherit the tint so the colour
// does not stop at the left edge of the scroll.
function tint(row) {
  if (row.status === 'flagged') return 'bg-amber-50'
  if (row.over_voting > 0 || row.over_accredited) return 'bg-red-50'
  return 'bg-white'
}

function Badge({ row }) {
  const s = row.status === 'not_reported'
    ? { label: 'Not reported', tone: 'bg-slate-100 text-slate-600' }
    : statusOf(row)
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${s.tone}`}>{s.label}</span>
}

// Sums for the footer, computed once and used by both the grid and the CSV, so an exported file
// cannot disagree with what was on screen.
export function wardTotals(rows) {
  const counted = rows.filter(isCounted)
  const sum = (field, list = counted) => list.reduce((s, r) => s + Number(r[field] ?? 0), 0)
  return {
    registered: sum('registered_voters', rows),
    accredited: sum('accredited_voters'),
    valid: sum('valid_votes'),
    rejected: sum('rejected_votes'),
    cast: sum('total_votes_cast'),
    overVotingPus: counted.filter((r) => Number(r.over_voting) > 0).length,
    overVotingVotes: counted.reduce((s, r) => s + Math.max(0, Number(r.over_voting ?? 0)), 0),
    overAccreditedPus: counted.filter((r) => r.over_accredited).length,
    flaggedPus: rows.filter((r) => r.status === 'flagged').length,
    flaggedVotes: sum('total_votes_cast', rows.filter((r) => r.status === 'flagged')),
    countedPus: counted.length,
    totalPus: rows.length,
  }
}

// The same column order as the grid, for the CSV button.
export function wardCsvRows(rows, parties) {
  const head = ['S/N', 'PU code', 'PU name', 'Registered voters', 'Accredited voters', 'Status',
    ...parties.map((p) => p.acronym), 'Valid votes', 'Rejected votes', 'Total votes cast', 'Check for over voting']
  const body = rows.map((r, i) => [
    i + 1, r.pu_code, r.pu_name, r.registered_voters, r.accredited_voters, r.status,
    ...parties.map((p) => r.party_votes?.[p.acronym] ?? ''),
    r.valid_votes, r.rejected_votes, r.total_votes_cast, r.over_voting,
  ])
  const t = wardTotals(rows)
  const foot = ['', '', 'TOTAL', t.registered, t.accredited, `${t.countedPus} of ${t.totalPus} counted`,
    ...parties.map((p) => rows.filter(isCounted).reduce((s, r) => s + Number(r.party_votes?.[p.acronym] ?? 0), 0)),
    t.valid, t.rejected, t.cast,
    // Not a sum — the count of over-voting units, plus the excess they carry.
    `${t.overVotingPus} over-voted unit${t.overVotingPus === 1 ? '' : 's'}`
      + (t.overVotingPus ? `, ${t.overVotingVotes} votes above accredited in total` : '')]
  return [head, ...body, foot]
}

export default function WardResultsGrid({ rows, visible, offset = 0, parties, totals, wardColumn = false, caption, unitPath, incidentCounts }) {
  const nav = useNavigate()
  // `rows` is everything the filter matched and is what the totals are computed from; `visible` is
  // the page actually rendered. Paging therefore never changes the total row — a page two of three
  // still reports the whole ward. When the caller passes `totals`, they are already the whole
  // election's and neither of those is true of `rows`, which is one page.
  const shown = visible ?? rows
  const incidentPus = incidentCounts ? rows.filter((r) => incidentCounts[r.polling_unit_id]).length : 0
  const t = totals ?? wardTotals(rows)
  const partyTotals = parties.map((p) => (totals?.partyVotes
    ? Number(totals.partyVotes[p.acronym] ?? 0)
    : rows.filter(isCounted).reduce((s, r) => s + Number(r.party_votes?.[p.acronym] ?? 0), 0)))

  return (
    <div>
      <div className="max-h-[92vh] overflow-auto rounded-2xl border border-slate-200">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">
            {caption ?? 'Results for every polling unit in this ward, one row each, with a total row'}
          </caption>
          <thead>
            <tr>
              <th scope="col" className={`${TH} sticky left-0 top-0 z-30`} style={{ width: SN_W, minWidth: SN_W }}>S/N</th>
              <th scope="col" className={`${TH} sticky top-0 z-30 shadow-[1px_0_0_0_#e2e8f0]`}
                style={{ width: PU_W, minWidth: PU_W, left: SN_W }}>Polling unit</th>
              <th scope="col" className={`${TH} sticky top-0 z-10`}
                style={{ width: CODE_W, minWidth: CODE_W }}>Code</th>
              <th scope="col" className={`${TH} sticky top-0 z-10`}>Status</th>
              {wardColumn && <th scope="col" className={`${TH} sticky top-0 z-10`}>Ward</th>}
              <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Registered voters</th>
              <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Accredited voters</th>
              {parties.map((p) => (
                <th key={p.id} scope="col" className={`${TH} sticky top-0 z-10 text-right`} style={{ minWidth: PARTY_W }}>
                  {/* The party's own mark, not a colour swatch: a logo is recognised at a glance and a
                      dot is not, and every party on the register has one. PartyMark falls back to the
                      acronym on the party's colour where a logo is missing. */}
                  <span className="flex items-center justify-end gap-1.5">
                    <PartyMark party={p} size={16} />
                    {p.acronym}
                  </span>
                </th>
              ))}
              <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Valid votes</th>
              <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Rejected votes</th>
              <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Total votes cast</th>
              <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Check for over voting</th>
            </tr>
          </thead>

          <tbody>
            {shown.map((r, i) => {
              const bg = tint(r)
              const href = unitPath?.(r)
              const reported = r.status !== 'not_reported'
              const over = Number(r.over_voting ?? 0)
              const excess = r.over_accredited && r.registered_voters != null
                ? r.accredited_voters - r.registered_voters : 0
              // Figures that were excluded from the totals are shown, but greyed: they are real and
              // an officer may clear them, so hiding them would be worse than marking them.
              const numClass = r.status === 'flagged' ? 'text-slate-500' : ''
              return (
                <tr key={r.polling_unit_id} className={`group ${bg} ${href ? 'cursor-pointer transition-colors hover:bg-slate-100' : ''}`}
                  onClick={href ? (e) => { if (!e.target.closest('a')) nav(href) } : undefined}>
                  <td className={`sticky left-0 z-20 border-b border-slate-200 px-3 py-2 text-slate-500 group-hover:bg-slate-100 ${bg}`}
                    style={{ width: SN_W }}>{offset + i + 1}</td>
                  <td className={`sticky z-20 border-b border-slate-200 px-3 py-2 shadow-[1px_0_0_0_#e2e8f0] group-hover:bg-slate-100 ${bg}`}
                    style={{ width: PU_W, left: SN_W }}>
                    {href ? (
                      <Link to={href} className="flex items-center gap-1 font-medium underline decoration-slate-300 hover:decoration-slate-500">
                        <span className="min-w-0">{r.pu_name}</span>
                        {/* Incidents, if the caller says this unit had any. Colour carries the worst
                            severity, the glyph carries the presence, the number says how many. Nothing
                            of what was alleged is copied into a table of a hundred rows.
                            `incidentCounts` is passed explicitly and never inferred, because this
                            component is also rendered on the public side (see the prop note above):
                            whether a public row could carry this must not depend on which columns a
                            loader happened to select. */}
                        {incidentCounts?.[r.polling_unit_id] && (
                          <span className={`shrink-0 text-xs font-semibold ${SEVERITY_TEXT[incidentCounts[r.polling_unit_id].worst]}`}>
                            <span aria-hidden="true">⚠</span>
                            <span className="sr-only">
                              {SEVERITY_LABEL[incidentCounts[r.polling_unit_id].worst]} incident reported:
                            </span>
                            {' '}{incidentCounts[r.polling_unit_id].count}
                          </span>
                        )}
                        {/* A chevron that is always there, not a hover-only one: there is no hover on a
                            tablet in a situation room. */}
                        <span aria-hidden="true" className="shrink-0 text-slate-400">›</span>
                      </Link>
                    ) : (
                      <span className="font-medium">{r.pu_name}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap border-b border-slate-200 px-3 py-2 font-mono text-xs text-slate-600">
                    {r.pu_code}
                  </td>
                  <td className="whitespace-nowrap border-b border-slate-200 px-3 py-2"><Badge row={r} /></td>
                  {wardColumn && (
                    <td className={`border-b border-slate-200 px-3 py-2 whitespace-nowrap ${numClass}`}>{r.ward_name ?? '—'}</td>
                  )}
                  <td className={`border-b border-slate-200 px-3 py-2 text-right tabular-nums ${numClass}`}>
                    {cellText(r.registered_voters)}
                  </td>
                  <td className={`border-b border-slate-200 px-3 py-2 text-right tabular-nums ${excess > 0 ? 'bg-red-100 font-semibold text-red-800' : numClass}`}
                    aria-label={excess > 0 ? `Over-accredited by ${excess} above the register of ${r.registered_voters}` : undefined}>
                    {reported ? cellText(r.accredited_voters) : '—'}
                  </td>
                  {parties.map((p) => (
                    <td key={p.id} className={`border-b border-slate-200 px-3 py-2 text-right tabular-nums ${numClass}`}>
                      {reported ? cellText(r.party_votes?.[p.acronym] ?? 0) : '—'}
                    </td>
                  ))}
                  <td className={`border-b border-slate-200 px-3 py-2 text-right tabular-nums ${numClass}`}>
                    {reported ? cellText(r.valid_votes) : '—'}
                  </td>
                  <td className={`border-b border-slate-200 px-3 py-2 text-right tabular-nums ${numClass}`}>
                    {reported ? cellText(r.rejected_votes) : '—'}
                  </td>
                  <td className={`border-b border-slate-200 px-3 py-2 text-right tabular-nums ${numClass}`}>
                    {reported ? cellText(r.total_votes_cast) : '—'}
                  </td>
                  {/* The sheet's CHECK FOR OVER VOTING column, signed, as the sheet has it. */}
                  <td className={`border-b border-slate-200 px-3 py-2 text-right tabular-nums ${over > 0 ? 'bg-red-100 font-semibold text-red-800' : 'text-slate-500'}`}
                    aria-label={over > 0 ? `Over-voted by ${over} above accredited voters` : undefined}>
                    {reported ? (over > 0 ? `+${fmt(over)}` : fmt(over)) : '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>

          <tfoot>
            <tr className="bg-slate-100 font-semibold">
              <td className="sticky bottom-0 left-0 z-30 border-t-2 border-slate-300 bg-slate-100 px-3" />
              <td className="sticky bottom-0 z-30 border-t-2 border-slate-300 bg-slate-100 px-3 py-2 shadow-[1px_0_0_0_#e2e8f0]"
                style={{ left: SN_W }}>
                TOTAL
                <span className="block text-xs font-normal text-slate-600">
                  {t.countedPus} of {t.totalPus} counted
                </span>
                {/* A count of units with a report, not a sum of anything above — the marker column has
                    no totals row of its own, and an incident is not a quantity of votes. */}
                {incidentPus > 0 && (
                  <span className="block text-xs font-normal text-slate-600">
                    {fmt(incidentPus)} with incident{incidentPus === 1 ? '' : 's'}
                  </span>
                )}
              </td>
              {/* One empty cell per column added above, or the totals would sit under the wrong
                  headings — silently, since nothing in a table checks that a footer lines up. */}
              <td className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3" />
              <td className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3" />
              {wardColumn && <td className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3" />}
              <td className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3 py-2 text-right tabular-nums">{fmt(t.registered)}</td>
              <td className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3 py-2 text-right tabular-nums">{fmt(t.accredited)}</td>
              {partyTotals.map((v, i) => (
                <td key={parties[i].id} className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3 py-2 text-right tabular-nums">{fmt(v)}</td>
              ))}
              <td className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3 py-2 text-right tabular-nums">{fmt(t.valid)}</td>
              <td className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3 py-2 text-right tabular-nums">{fmt(t.rejected)}</td>
              <td className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3 py-2 text-right tabular-nums">{fmt(t.cast)}</td>
              {/* A count of units, not a sum of the column above. Summing it would let one
                  over-voted unit cancel against a dozen under-voted ones and disappear. */}
              <td className={`sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3 py-2 text-right ${t.overVotingPus ? 'text-red-800' : 'text-slate-500'}`}>
                {t.overVotingPus ? `${fmt(t.overVotingPus)} unit${t.overVotingPus === 1 ? '' : 's'}` : 'none'}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}
