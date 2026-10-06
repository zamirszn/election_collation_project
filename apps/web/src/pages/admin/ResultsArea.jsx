import { Link, useParams } from 'react-router-dom'
import PartyResults from '../../components/PartyResults'
import DrilldownCrumbs from '../../components/admin/DrilldownCrumbs'
import { FiguresSummary, FigureWarnings } from '../../components/admin/FiguresSummary'
import ResultCharts from '../../components/admin/ResultCharts'
import { Leaderboard, PartyComparison, QualityPanel } from '../../components/admin/Analytics'
import AdminPage from './AdminPage'
import { useLive } from '../../hooks/useLive'
import { fmt, pct } from '../../lib/areas'
import { ADMIN_LEVELS, groupByChild, loadAdminArea, num, partyTotals } from '../../lib/resultLevels'

function ChildRow({ cfg, eid, child }) {
  const total = num(child.total_pus)
  const reported = num(child.reported_pus)
  const verified = num(child.verified_pus)
  const over = num(child.over_voting_pus)
  const overAcc = num(child.over_accredited_pus)
  const flagged = num(child.flagged_pus)

  return (
    <li>
      <Link to={cfg.childPath(eid, child)}
        className="flex items-start justify-between gap-3 p-4 hover:bg-slate-50 focus-visible:bg-slate-50">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{child[cfg.childNameKey]}</span>
          {/* N1: every row carries its own figures, so a level can be read without descending. */}
          <span className="text-sm text-slate-600">
            {fmt(reported)} of {fmt(total)} polling units reported · {fmt(verified)} verified ({pct(verified, total)}%)
          </span>
          <span className="mt-0.5 block text-sm text-slate-600">
            {fmt(child.total_votes_cast)} votes cast · {fmt(child.valid_votes)} valid · {fmt(child.rejected_votes)} rejected
          </span>
          {(over > 0 || overAcc > 0 || flagged > 0) && (
            <span className="mt-1.5 flex flex-wrap gap-2 text-xs">
              {over > 0 && (
                <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-800">
                  {fmt(over)} over-voted
                </span>
              )}
              {overAcc > 0 && (
                <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-800">
                  {fmt(overAcc)} over-accredited
                </span>
              )}
              {flagged > 0 && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-900">
                  {fmt(flagged)} flagged, excluded
                </span>
              )}
            </span>
          )}
        </span>
        {/* A persistent affordance, not a hover one: there is no hover in the mobile WebView. */}
        <span aria-hidden="true" className="shrink-0 text-slate-400">›</span>
      </Link>
    </li>
  )
}

export default function ResultsArea({ level }) {
  const { eid, id } = useParams()
  const cfg = ADMIN_LEVELS[level]
  const { data, loading, error, updatedAt } = useLive(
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

  // The children's party breakdown, nested once here rather than in each chart, so the comparison
  // chart and the leaderboard cannot disagree about which votes belong to which child.
  const byChild = groupByChild(data?.childTotalsRows, cfg.childTotalsKey)
  const charts = { children: data?.children, nameKey: cfg.childNameKey, parties: data?.parties,
    totalsByChild: byChild, childKey: cfg.childTotalsKey, childLabel: cfg.childLabel, childNoun: cfg.childNoun }

  return (
    <AdminPage>
      <DrilldownCrumbs election={e} crumbs={crumbs} />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold">{title}</h1>
        {updatedAt && <p className="text-xs text-slate-500">Updated {updatedAt.toLocaleTimeString()}</p>}
      </div>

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

          <FiguresSummary figures={f} meta={level === 'election' ? (
            <p className="mt-4 text-sm text-slate-600">
              {f.election_type ? f.election_type.charAt(0).toUpperCase() + f.election_type.slice(1) : 'Election'}
              {f.election_date ? ` · ${new Date(f.election_date).toLocaleDateString()}` : ' · no date set'}
            </p>
          ) : null} />
          <FigureWarnings figures={f} />
          <QualityPanel figures={f} />

          <h2 className="mb-3 mt-8 text-lg font-semibold">Votes by party</h2>
          <PartyResults parties={data.parties} totals={partyTotals(data.totalsRows, 'votes')} />

          {data.children.length > 0 && (
            <>
              <h2 className="mt-8 text-lg font-semibold">Progress and turnout</h2>
              <ResultCharts rows={data.children} nameKey={cfg.childNameKey}
                unitLabel={cfg.childLabel.toLowerCase()} />
              <PartyComparison {...charts} />
              <Leaderboard {...charts} />
            </>
          )}

          <h2 className="mb-3 mt-8 text-lg font-semibold">{cfg.childLabel}</h2>
          {data.children.length === 0 ? (
            <p className="rounded-xl border border-slate-200 p-4 text-slate-600">
              No polling units are covered here yet.{' '}
              <Link to="/admin/polling-units" className="underline">Add or import polling units</Link>.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
              {data.children.map((c) => <ChildRow key={c[cfg.childKey]} cfg={cfg} eid={eid} child={c} />)}
            </ul>
          )}
        </>
      )}
    </AdminPage>
  )
}
