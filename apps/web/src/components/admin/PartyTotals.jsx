import PartyMark from '../PartyMark'
import { fmt, pct } from '../../lib/areas'
import { num } from '../../lib/resultLevels'

// "Votes by party" — the party result for one area, as a plain table.
//
// It is one component because it is one answer: the election, each local government, each ward and
// each polling unit all end with the same question, and a reader who has learnt to find the total
// line on one of those pages should not have to learn it again on the next. Charts used to sit here
// (see components/PartyResults.jsx, still in the repo) and were removed across the situation room —
// the exact figures are what these pages are for, and a bar cannot be read to the vote.
//
// Parties on zero are left out. Twenty-two rows of nought bury the two or three that decided the
// count, and a party that did not stand here is not information about this area.
export default function PartyTotals({ parties, votes, valid, rejected, cast }) {
  const polled = (parties ?? [])
    .map((p) => ({ party: p, votes: num(votes?.[p.id]) }))
    .filter((r) => r.votes > 0)
    .sort((a, b) => b.votes - a.votes)

  return (
    <>
      <h2 className="mb-3 mt-10 text-lg font-semibold">Votes by party</h2>
      {polled.length === 0 ? (
        <p className="text-slate-600">No votes have been counted yet.</p>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200">
          <table className="w-full text-sm">
            <caption className="sr-only">Total votes for each party, and the totals they make up</caption>
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-display text-xs font-bold uppercase tracking-wider text-slate-700">
                <th scope="col" className="px-3 py-2 text-left">Party</th>
                <th scope="col" className="px-3 py-2 text-right">Votes</th>
                <th scope="col" className="px-3 py-2 text-right">Share</th>
              </tr>
            </thead>
            <tbody>
              {polled.map(({ party, votes: v }) => (
                <tr key={party.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-2">
                      <PartyMark party={party} size={20} />
                      <span className="font-medium">{party.acronym}</span>
                      <span className="text-slate-500">{party.name}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt(v)}</td>
                  {/* Share of valid votes, not of everything cast: a rejected ballot is not a vote
                      for anybody, and dividing by it would understate every party on the page. */}
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{pct(v, valid)}%</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-semibold">
              <tr className="border-t-2 border-slate-300 bg-slate-100">
                <td className="px-3 py-2">Total valid votes</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmt(valid)}</td>
                <td className="px-3 py-2" />
              </tr>
              <tr className="bg-slate-100">
                <td className="px-3 py-2">Rejected ballots</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmt(rejected)}</td>
                <td className="px-3 py-2" />
              </tr>
              <tr className="bg-slate-100">
                <td className="px-3 py-2">Total votes cast</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmt(cast)}</td>
                <td className="px-3 py-2" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  )
}
