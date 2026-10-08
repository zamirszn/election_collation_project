import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import AdminPage from './AdminPage'
import ChildResultsGrid from '../../components/admin/ChildResultsGrid'
import DrilldownCrumbs from '../../components/admin/DrilldownCrumbs'
import PartyTotals from '../../components/admin/PartyTotals'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { fmtDate, titleCase } from '../../lib/areas'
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

          <PartyTotals parties={parties} votes={totals.partyVotes}
            valid={totals.valid} rejected={totals.rejected} cast={totals.cast} />
        </>
      )}
    </AdminPage>
  )
}
