import { Link, useParams } from 'react-router-dom'
import ChildResultsGrid from '../../components/admin/ChildResultsGrid'
import DrilldownCrumbs from '../../components/admin/DrilldownCrumbs'
import PartyTotals from '../../components/admin/PartyTotals'
import { FigureWarnings } from '../../components/admin/FiguresSummary'
import AdminPage from './AdminPage'
import { useLive } from '../../hooks/useLive'
import { ADMIN_LEVELS, groupByChild, loadAdminArea, num, partyTotals } from '../../lib/resultLevels'

export default function ResultsArea({ level }) {
  const { eid, id } = useParams()
  const cfg = ADMIN_LEVELS[level]
  const { data, loading, error } = useLive(
    () => loadAdminArea(level, Number(id), Number(eid)), [level, id, eid])

  const f = data?.figures
  const e = data?.election

  // The ancestors between the election and here. The figures row carries its parent's id and name,
  // so building the breadcrumb costs no extra query.
  const crumbs = []
  if (f && level !== 'election') {
    if (level === 'lga') crumbs.push({ label: f.state_name, to: `/admin/results/${eid}/state/${f.state_id}` })
  }

  const title = level === 'election' ? (e?.name ?? 'Election') : (f?.[cfg.nameKey] ?? 'Loading…')

  // The children's party breakdown, nested once. It comes from the roll-up view one level below this
  // one, which is what makes the per-party columns agree with the tables they sit beside.
  const byChild = groupByChild(data?.childTotalsRows, cfg.childTotalsKey)

  // The footer of the table below: this area's own figures, and its own party totals. The children's
  // rows cannot supply these — a child's votes are the child's, and adding them up on screen would
  // put a number in the footer that no database figure backs.
  const totals = f && {
    registered: num(f.registered_voters), accredited: num(f.accredited_voters),
    valid: num(f.valid_votes), rejected: num(f.rejected_votes), cast: num(f.total_votes_cast),
    countedPus: num(f.reported_pus), totalPus: num(f.total_pus),
    overVotingPus: num(f.over_voting_pus),
    partyVotes: partyTotals(data?.totalsRows, 'votes'),
  }

  return (
    <AdminPage title={title}>
      <DrilldownCrumbs election={e} crumbs={crumbs} />

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          We could not load these figures. Check your connection — this page keeps trying.
        </p>
      )}
      {loading && !data && <p className="mt-6 text-slate-500">Loading…</p>}

      {data && !f && (
        <p className="mt-6 rounded-xl border border-slate-200 p-6">
          <span className="font-semibold">This area is not part of this election.</span>
          <span className="mt-1 block text-slate-600">
            Either it has been removed, or the election does not cover it.{' '}
            <Link to={`/admin/results/${eid}`} className="underline">Back to the election</Link>.
          </span>
        </p>
      )}

      {f && (
        <>
          {e?.is_locked && (
            <p className="mt-4 rounded-xl bg-slate-100 p-3 text-sm">
              This election is locked. No figures can be changed while it is being finalised.
            </p>
          )}

          <FigureWarnings figures={f} />

          {/* A "Progress and turnout" block stood here: a reporting bar chart, a party comparison
              across the children, and a leaderboard. All three were removed from every level of the
              situation room — the children list below already carries each child's reported and
              verified counts, its votes cast, and its flags, which is what those charts plotted. The
              components are still in the repo if the charts come back. */}

          <h2 className="mb-3 mt-8 text-lg font-semibold">{cfg.childLabel}</h2>
          {data.children.length === 0 ? (
            <p className="rounded-xl border border-slate-200 p-4 text-slate-600">
              No polling units are covered here yet.{' '}
              <Link to="/admin/polling-units" className="underline">Add or import polling units</Link>.
            </p>
          ) : (
            <>
              <p className="mb-3 text-sm text-slate-600">
                Click any row to open it. The total row covers this {cfg.childNoun} — the whole of it,
                not the rows above it.
              </p>
              <ChildResultsGrid rows={data.children} parties={data.parties} votesByChild={byChild}
                nameKey={cfg.childNameKey} childKey={cfg.childKey} nameLabel={cfg.childLabel}
                to={(r) => cfg.childPath(eid, r)} totals={totals}
                caption={`Results for every ${cfg.childNoun} here, one row each, with a total row`} />
            </>
          )}

          {/* The party result comes after the children it is made of, not before: a reader arrives
              here asking which wards or local governments are in, and only then asks who won them. */}
          <PartyTotals parties={data.parties} votes={totals?.partyVotes}
            valid={totals?.valid} rejected={totals?.rejected} cast={totals?.cast} />
        </>
      )}
    </AdminPage>
  )
}
