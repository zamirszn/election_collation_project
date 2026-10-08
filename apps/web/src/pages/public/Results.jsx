import React from 'react'
import { Link } from 'react-router-dom'
import Layout from '../../components/Layout'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { fmt, fmtDate, titleCase } from '../../lib/areas'

async function loadElections() {
  const { data, error } = await supabase
    .from('elections')
    .select('id,name,election_type,election_date,is_locked')
    .order('election_date', { ascending: false })
  if (error) throw new Error(error.message)
  return data ?? []
}

async function loadElectionSummary(eid) {
  const [fig, totals] = await Promise.all([
    supabase.from('public_election_figures').select('*').eq('election_id', eid).maybeSingle(),
    supabase.from('election_totals').select('votes').eq('election_id', eid),
  ])
  if (fig.error || totals.error) throw new Error((fig.error || totals.error).message)
  const votes = (totals.data ?? []).reduce((sum, row) => sum + Number(row.votes ?? 0), 0)
  return { figures: fig.data, votes }
}

export default function Results() {
  const { data: elections, loading, error } = useLive(loadElections, [])
  const [summaries, setSummaries] = React.useState({})

  React.useEffect(() => {
    let cancelled = false
    if (!elections?.length) return undefined
    Promise.all(elections.map(async (e) => [e.id, await loadElectionSummary(e.id).catch(() => null)]))
      .then((pairs) => {
        if (!cancelled) setSummaries(Object.fromEntries(pairs))
      })
    return () => { cancelled = true }
  }, [elections])

  return (
    <Layout wide>
      <main className="mx-auto max-w-7xl px-4 py-7 sm:py-10">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Election results</h1>
          <p className="mt-2 max-w-2xl text-slate-600">Select an election to view its results by local government, ward and polling unit.</p>
        </div>

        {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-800">We could not load the elections. Please try again.</p>}
        {loading && !elections && <p className="mt-8 text-slate-500">Loading elections…</p>}

        {elections?.length === 0 && !loading && (
          <div className="mt-8 rounded-2xl border border-slate-200 p-8 text-center text-slate-600">No elections are available yet.</div>
        )}

        {elections?.length > 0 && (
          <div className="mt-7 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                    <th className="px-4 py-3">Election</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3 text-right">Polling units reported</th>
                    <th className="px-4 py-3 text-right">Votes cast</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {elections.map((e) => {
                    const s = summaries[e.id]
                    return (
                      <tr key={e.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                        <td className="px-4 py-4 font-semibold">
                          <Link to={`/results/${e.id}`} className="underline decoration-slate-300 underline-offset-2 hover:decoration-slate-600">{e.name}</Link>
                        </td>
                        <td className="px-4 py-4 text-slate-600">{titleCase(e.election_type) || 'Election'}</td>
                        <td className="px-4 py-4 text-slate-600">{fmtDate(e.election_date)}</td>
                        <td className="px-4 py-4 text-right tabular-nums">{s?.figures ? `${fmt(s.figures.reported_pus)} / ${fmt(s.figures.total_pus)}` : '—'}</td>
                        <td className="px-4 py-4 text-right font-semibold tabular-nums">{s ? fmt(s.votes) : '—'}</td>
                        <td className="px-4 py-4 text-right"><Link to={`/results/${e.id}`} className="font-semibold text-ng-dark">View results ›</Link></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </Layout>
  )
}
