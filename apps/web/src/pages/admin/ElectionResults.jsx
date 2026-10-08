import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import AdminPage from './AdminPage'
import ChildResultsGrid from '../../components/admin/ChildResultsGrid'
import DrilldownCrumbs from '../../components/admin/DrilldownCrumbs'
import PartyMark from '../../components/PartyMark'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { fmt, fmtDate, pct, titleCase } from '../../lib/areas'
import { groupByChild, num, partyTotals } from '../../lib/resultLevels'

// One election, opened: its local governments, and what each party has polled.
//
// The descent below this is LGA → ward → polling unit. It deliberately skips the state level: an
// election here covers named areas, so its local governments are already the shortest list that
// answers "where is this being counted", and inserting a state screen above them means a click that
// every reader makes and only some of them need. A state's own roll-up still exists — it is the
// breadcrumb on any polling unit's page — it is just not the way in.
//
// Every figure on this page comes from the election's own roll-up views. Nothing is summed from the
// rows on screen: the footer is `election_figures` and `election_totals`, so it cannot describe
// anything less than the whole election.
async function load(eid) {
  const [el, fig, lgas, lgaPartyRows, parties, partyRows] = await Promise.all([
    supabase.from('elections').select('id,name,election_type,election_date,is_locked').eq('id', eid).maybeSingle(),
    supabase.from('election_figures').select('*').eq('election_id', eid).maybeSingle(),
    supabase.from('lga_figures').select('*').eq('election_id', eid).order('state_name').order('lga_name'),
    supabase.from('lga_totals').select('*').eq('election_id', eid),
    supabase.from('parties').select('*').order('acronym'),
    supabase.from('election_totals').select('party_id,votes').eq('election_id', eid),
  ])
  const failed = [el, fig, lgas, lgaPartyRows, parties, partyRows].find((r) => r.error)
  if (failed) throw new Error(failed.error.message)

  return {
    election: el.data, figures: fig.data, lgas: lgas.data ?? [],
    lgaPartyRows: lgaPartyRows.data ?? [], parties: parties.data ?? [],
    partyRows: partyRows.data ?? [],
  }
}

export default function ElectionResults() {
  const { eid: eidRaw } = useParams()
  const eid = Number(eidRaw)
  const { data, loading, error } = useLive(() => load(eid), [eid])

  const election = data?.election
  const figures = data?.figures
  const lgas = data?.lgas ?? []
  const parties = data?.parties ?? []

  const byLga = useMemo(() => groupByChild(data?.lgaPartyRows, 'lga_id'), [data])

  const totals = figures && {
    registered: num(figures.registered_voters), accredited: num(figures.accredited_voters),
    valid: num(figures.valid_votes), rejected: num(figures.rejected_votes), cast: num(figures.total_votes_cast),
    countedPus: num(figures.reported_pus), totalPus: num(figures.total_pus),
    overVotingPus: num(figures.over_voting_pus),
    partyVotes: partyTotals(data?.partyRows, 'votes'),
  }

  // Parties that actually polled, most votes first. A party on zero is a row nobody reads, and
  // twenty-two of them would bury the two or three that decided the election.
  //
  // Keyed by party id, not acronym: `partyTotals` sums the roll-up views, which carry `party_id`.
  // (The ward grid is the one place keyed by acronym, because its rows come from the RPC's jsonb.)
  const polled = parties
    .map((p) => ({ party: p, votes: num(totals?.partyVotes?.[p.id]) }))
    .filter((r) => r.votes > 0)
    .sort((a, b) => b.votes - a.votes)

  const subtitle = [election && titleCase(election.election_type),
    election?.election_date ? fmtDate(election.election_date) : null].filter(Boolean).join(' · ')

  return (
    <AdminPage title={election?.name ?? 'Election'} subtitle={subtitle || undefined}>
      <DrilldownCrumbs election={election} />

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          We could not load this election's results. Check your connection — this page keeps trying.
        </p>
      )}
      {loading && !data && <p className="mt-6 text-slate-500">Loading…</p>}

      {election?.is_locked && (
        <p className="mt-4 rounded-xl bg-slate-100 p-3 text-sm">
          This election is closed. No figures can be changed while it is being finalised.
        </p>
      )}

      {data && !figures && !loading && (
        <p className="mt-6 rounded-xl border border-slate-200 p-6">
          <span className="font-semibold">This election has no polling units.</span>
          <span className="mt-1 block text-slate-600">
            Either it covers no area yet, or its areas have no polling units in them.{' '}
            <Link to="/admin/elections" className="underline">Change what it covers</Link>.
          </span>
        </p>
      )}

      {figures && (
        <>
          <h2 className="mb-3 mt-6 text-lg font-semibold">Local governments</h2>
          {lgas.length === 0 ? (
            <p className="rounded-xl border border-slate-200 p-4 text-slate-600">
              No polling units are covered here yet.{' '}
              <Link to="/admin/polling-units" className="underline">Add or import polling units</Link>.
            </p>
          ) : (
            <>
              <p className="mb-3 text-sm text-slate-600">
                Click any row to open it. The total row covers the whole election.
              </p>
              <ChildResultsGrid rows={lgas} parties={parties} votesByChild={byLga}
                nameKey="lga_name" childKey="lga_id" nameLabel="Local government"
                extra={{ label: 'State', key: 'state_name' }}
                to={(r) => `/admin/results/${eid}/lga/${r.lga_id}`} totals={totals}
                caption="Results for every local government in this election, one row each, with a total row" />
            </>
          )}

          <h2 className="mt-10 text-lg font-semibold">Votes by party</h2>
          {polled.length === 0 ? (
            <p className="mt-2 text-slate-600">No votes have been counted yet.</p>
          ) : (
            <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200">
              <table className="w-full text-sm">
                <caption className="sr-only">Total votes for each party across this election</caption>
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-display text-xs font-bold uppercase tracking-wider text-slate-700">
                    <th scope="col" className="px-3 py-2 text-left">Party</th>
                    <th scope="col" className="px-3 py-2 text-right">Votes</th>
                    <th scope="col" className="px-3 py-2 text-right">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {polled.map(({ party, votes }) => (
                    <tr key={party.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2">
                        <span className="flex items-center gap-2">
                          <PartyMark party={party} size={20} />
                          <span className="font-medium">{party.acronym}</span>
                          <span className="text-slate-500">{party.name}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmt(votes)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                        {pct(votes, totals.valid)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="font-semibold">
                  <tr className="border-t-2 border-slate-300 bg-slate-100">
                    <td className="px-3 py-2">Total valid votes</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.valid)}</td>
                    <td className="px-3 py-2" />
                  </tr>
                  <tr className="bg-slate-100">
                    <td className="px-3 py-2">Rejected ballots</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.rejected)}</td>
                    <td className="px-3 py-2" />
                  </tr>
                  <tr className="bg-slate-100 font-semibold">
                    <td className="px-3 py-2">Total votes cast</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.cast)}</td>
                    <td className="px-3 py-2" />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}
    </AdminPage>
  )
}
