import { Button } from '../../components/ui/button'
import { Link } from 'react-router-dom'
import Layout from '../../components/Layout'
import AdminPage from './AdminPage'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { fmt, pct } from '../../lib/areas'
import { num, rate, turnout } from '../../lib/resultLevels'

// The election list is the way into the situation room, so it is ordered by what is live: the
// nearest election date first, undated ones last.
async function loadElections() {
  const { data, error } = await supabase.from('election_figures').select('*')
  if (error) throw new Error(error.message)
  const rows = (data ?? []).slice()
  rows.sort((a, b) => ((a.election_date ?? '9999') < (b.election_date ?? '9999') ? -1 : 1))
  return { elections: rows }
}

function Progress({ figures }) {
  const total = num(figures.total_pus)
  const reported = num(figures.reported_pus)
  const verified = num(figures.verified_pus)
  return (
    <div>
      <p className="text-sm text-slate-600">
        {fmt(reported)} of {fmt(total)} polling units reported · {fmt(verified)} verified
      </p>
      {/* One bar, two shades: light green is reported, the solid green inside it is verified. Two
          separate bars would make the reader compare widths; this compares containment. */}
      <div className="relative mt-1.5 h-2 overflow-hidden rounded bg-slate-100"
        role="img" aria-label={`${pct(reported, total)}% reported, ${pct(verified, total)}% verified`}>
        <div className="absolute inset-y-0 left-0 bg-ng-soft" style={{ width: `${pct(reported, total)}%` }} />
        <div className="absolute inset-y-0 left-0 bg-ng" style={{ width: `${pct(verified, total)}%` }} />
      </div>
      <p className="mt-1 text-xs text-slate-500">Solid green is verified, pale green is reported but not yet verified</p>
    </div>
  )
}

export default function Results() {
  const { data, loading, error, updatedAt } = useLive(loadElections, [])
  const elections = data?.elections ?? []

  return (
    <AdminPage title="Results">
      {updatedAt && <p className="-mt-2 mb-2 text-xs text-slate-500">Updated {updatedAt.toLocaleTimeString()}</p>}
      <p className="text-slate-600">
        Every election, with how far the count has got. Open one to work down through its states,
        local governments, wards and polling units.
      </p>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          We could not load the elections. Check your connection — this page keeps trying.
        </p>
      )}
      {loading && !data && <p className="mt-6 text-slate-500">Loading…</p>}

      {data && elections.length === 0 && (
        <div className="mt-6 rounded-xl border border-slate-200 p-6">
          <p className="font-semibold">There are no elections yet.</p>
          <p className="mt-1 text-slate-600">
            Create one first, then agents can start sending in results from the polling units it covers.
          </p>
          <Button variant="default" asChild className="mt-4 inline-block"><Link to="/admin/elections" className="mt-4 inline-block">Create an election</Link></Button>
        </div>
      )}

      {elections.length > 0 && (
        <ul className="mt-6 divide-y divide-slate-200 rounded-2xl border border-slate-200">
          {elections.map((e) => {
            const over = num(e.over_voting_pus)
            const overAcc = num(e.over_accredited_pus)
            const flagged = num(e.flagged_pus)
            const t = turnout(e)
            return (
              <li key={e.election_id}>
                <Link to={`/admin/results/${e.election_id}`}
                  className="flex flex-wrap items-start justify-between gap-4 p-4 hover:bg-slate-50 focus-visible:bg-slate-50">
                  <div className="min-w-[16rem] flex-1">
                    <p className="font-semibold">{e.name}</p>
                    <p className="mt-0.5 text-sm text-slate-600">
                      {e.election_type ? e.election_type.charAt(0).toUpperCase() + e.election_type.slice(1) : 'Election'}
                      {e.election_date ? ` · ${new Date(e.election_date).toLocaleDateString()}` : ' · no date set'}
                      {e.is_locked && ' · locked'}
                    </p>
                    <div className="mt-2">
                      <Progress figures={e} />
                    </div>
                  </div>

                  <div className="min-w-[10rem] text-sm">
                    <p className="font-semibold">{fmt(e.total_votes_cast)} votes cast</p>
                    <p className="text-slate-600">
                      Turnout {rate(t) ?? 'not available'}
                    </p>
                    <p className="text-slate-600">{fmt(e.registered_voters)} registered</p>
                  </div>

                  <div className="min-w-[9rem] text-sm">
                    {(over > 0 || overAcc > 0) && (
                      <p className="font-semibold text-red-800">
                        {fmt(over)} over-voted{overAcc > 0 && ` · ${fmt(overAcc)} over-accredited`}
                      </p>
                    )}
                    {flagged > 0 && (
                      <p className="text-amber-900">{fmt(flagged)} flagged, excluded</p>
                    )}
                    {!over && !overAcc && !flagged && <p className="text-slate-500">No flags</p>}
                    <span aria-hidden="true" className="mt-2 block text-slate-400">Open ›</span>
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </AdminPage>
  )
}
