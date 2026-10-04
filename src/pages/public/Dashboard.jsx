import { useEffect, useState } from 'react'
import Layout from '../../components/Layout'
import { supabase, isConfigured } from '../../lib/supabase'

export default function PublicDashboard() {
  const [progress, setProgress] = useState(null)
  useEffect(() => {
    if (!isConfigured) return
    supabase.from('reporting_progress').select('*').order('election_id', { ascending: false }).limit(1).maybeSingle().then(({ data }) => setProgress(data))
  }, [])
  const pct = progress && progress.total_pus ? Math.round((progress.reported_pus / progress.total_pus) * 100) : 0
  return (
    <Layout title="Live results">
      <div className="rounded-xl border border-slate-200 p-5">
        <p className="text-sm text-slate-600">Reporting progress</p>
        <p className="mt-1 text-xl font-semibold">
          {progress ? `${progress.reported_pus.toLocaleString()} of ${progress.total_pus.toLocaleString()} polling units reported (${pct}%)` : 'No data yet'}
        </p>
        <div className="mt-3 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-ng" style={{ width: `${pct}%` }} /></div>
      </div>
      <p className="mt-6 text-slate-600">Party totals and drill-down arrive in the next feature.</p>
    </Layout>
  )
}
