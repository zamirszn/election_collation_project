import { Link, useNavigate } from 'react-router-dom'
import PartyMark from '../PartyMark'
import { fmt } from '../../lib/areas'
import { num } from '../../lib/resultLevels'

// The results table for a level whose children are areas rather than polling units: a state's local
// governments, an LGA's wards.
//
// It is deliberately the same table as WardResultsGrid — frozen name column, one column per party,
// header and footer pinned, a total row computed from the level's own figures rather than from the
// rows on screen — because the reader is doing the same thing one level up: reading a column down and
// checking it against a footer. The two are separate components only because the rows are different
// shapes: these carry a polling unit count instead of a PU code, a status and an over-voting check.
//
// A row opens its child area from anywhere on it, not just the name. On a tablet there is no hover to
// teach that, so the name is underlined and carries a chevron, which is the same affordance the
// polling unit table uses.
const SN_W = 44
const NAME_W = 220
// Matches WardResultsGrid: wide enough to hold a party's mark and acronym on one line.
const PARTY_W = 76

const TH = 'border-b border-slate-200 bg-slate-50 px-3 py-2 text-left align-bottom font-display text-xs font-bold uppercase tracking-wider text-slate-700'
const NUM = 'border-b border-slate-200 px-3 py-2 text-right tabular-nums'
const FOOT = 'sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3 py-2 text-right tabular-nums'

export default function ChildResultsGrid({ rows, parties, votesByChild, nameKey, childKey, nameLabel, extra, to, totals, caption, showOverVoting = true }) {
  const nav = useNavigate()

  return (
    <div className="max-h-[92vh] overflow-auto rounded-2xl border border-slate-200">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={`${TH} sticky left-0 top-0 z-30`} style={{ width: SN_W, minWidth: SN_W }}>S/N</th>
            <th scope="col" className={`${TH} sticky top-0 z-30 shadow-[1px_0_0_0_#e2e8f0]`}
              style={{ width: NAME_W, minWidth: NAME_W, left: SN_W }}>{nameLabel}</th>
            {/* The area above these rows, where the table spans more than one — an election's local
                governments are spread across states, and "which state is this one in" is the first
                thing a reader asks of a name they do not recognise. */}
            {extra && <th scope="col" className={`${TH} sticky top-0 z-10`}>{extra.label}</th>}
            <th scope="col" className={`${TH} sticky top-0 z-10`}>Polling units</th>
            <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Registered voters</th>
            <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Accredited voters</th>
            {parties.map((p) => (
              <th key={p.id} scope="col" className={`${TH} sticky top-0 z-10 text-right`} style={{ minWidth: PARTY_W }}>
                <span className="flex items-center justify-end gap-1.5">
                  <PartyMark party={p} size={16} />
                  {p.acronym}
                </span>
              </th>
            ))}
            <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Valid votes</th>
            <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Rejected votes</th>
            <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Total votes cast</th>
            {showOverVoting && <th scope="col" className={`${TH} sticky top-0 z-10 text-right`}>Over-voted units</th>}
          </tr>
        </thead>

        <tbody>
          {rows.map((r, i) => {
            const href = to(r)
            const over = num(r.over_voting_pus)
            const partyVotes = votesByChild?.get(r[childKey]) ?? {}
            return (
              <tr key={r[childKey]} onClick={href ? (e) => { if (!e.target.closest('a')) nav(href) } : undefined}
                className={`group ${href ? 'cursor-pointer transition-colors hover:bg-slate-100' : ''}`}>
                <td className="sticky left-0 z-20 border-b border-slate-200 bg-white px-3 py-2 text-slate-500 group-hover:bg-slate-100"
                  style={{ width: SN_W }}>{i + 1}</td>
                <td className="sticky z-20 border-b border-slate-200 bg-white px-3 py-2 shadow-[1px_0_0_0_#e2e8f0] group-hover:bg-slate-100"
                  style={{ width: NAME_W, left: SN_W }}>
                  {href ? (
                    <Link to={href} className="flex items-center gap-1 font-medium underline decoration-slate-300 hover:decoration-slate-500">
                      <span className="min-w-0">{r[nameKey]}</span>
                      <span aria-hidden="true" className="shrink-0 text-slate-400">›</span>
                    </Link>
                  ) : (
                    <span className="font-medium">{r[nameKey]}</span>
                  )}
                </td>
                {extra && (
                  <td className="border-b border-slate-200 px-3 py-2 whitespace-nowrap text-slate-600">
                    {r[extra.key] ?? '—'}
                  </td>
                )}
                <td className="border-b border-slate-200 px-3 py-2 whitespace-nowrap text-slate-600">
                  {fmt(num(r.reported_pus))} of {fmt(num(r.total_pus))}
                </td>
                <td className={NUM}>{fmt(r.registered_voters)}</td>
                <td className={NUM}>{fmt(r.accredited_voters)}</td>
                {parties.map((p) => (
                  <td key={p.id} className={NUM}>{fmt(partyVotes[p.id] ?? 0)}</td>
                ))}
                <td className={NUM}>{fmt(r.valid_votes)}</td>
                <td className={NUM}>{fmt(r.rejected_votes)}</td>
                <td className={NUM}>{fmt(r.total_votes_cast)}</td>
                {showOverVoting && <td className={`border-b border-slate-200 px-3 py-2 text-right tabular-nums ${over ? 'font-semibold text-red-800' : 'text-slate-500'}`}>
                  {over ? fmt(over) : 'none'}
                </td>}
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
            </td>
            {extra && <td className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 px-3" />}
            <td className={`${FOOT} text-left font-normal text-slate-600`}>
              {fmt(num(totals.countedPus))} of {fmt(num(totals.totalPus))}
            </td>
            <td className={FOOT}>{fmt(totals.registered)}</td>
            <td className={FOOT}>{fmt(totals.accredited)}</td>
            {parties.map((p) => (
              <td key={p.id} className={FOOT}>{fmt(totals.partyVotes?.[p.id] ?? 0)}</td>
            ))}
            <td className={FOOT}>{fmt(totals.valid)}</td>
            <td className={FOOT}>{fmt(totals.rejected)}</td>
            <td className={FOOT}>{fmt(totals.cast)}</td>
            {showOverVoting && <td className={`${FOOT} ${num(totals.overVotingPus) ? 'text-red-800' : 'text-slate-500'}`}>
              {num(totals.overVotingPus) ? fmt(totals.overVotingPus) : 'none'}
            </td>}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
