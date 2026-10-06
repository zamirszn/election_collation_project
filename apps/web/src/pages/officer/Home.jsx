import { Input } from '../../components/ui/input'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import Layout from '../../components/Layout'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { statusOf } from '../../lib/status'

const FILTERS = [['all', 'All'], ['none', 'Not started'], ['submitted', 'Submitted'], ['flagged', 'Flagged'], ['verified', 'Verified']]

export default function OfficerHome() {
  const { profile } = useAuth()
  const [elections, setElections] = useState([])
  const [eid, setEid] = useState(null)
  const [wards, setWards] = useState([])
  const [wardId, setWardId] = useState('')
  const [pus, setPus] = useState([])
  const [results, setResults] = useState({})
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)

  // Elections and the wards this officer covers.
  useEffect(() => {
    supabase.from('elections').select('*').order('election_date', { ascending: false }).then(({ data }) => { setElections(data ?? []); setEid(data?.[0]?.id ?? null) })
    let w = supabase.from('wards').select('id,name,lga_id').order('name').limit(1000)
    if (profile.role === 'ward_officer') w = w.eq('id', profile.ward_id)
    if (profile.role === 'lga_officer') w = w.eq('lga_id', profile.lga_id)
    w.then(({ data }) => { setWards(data ?? []); if (profile.role === 'ward_officer' && data?.[0]) setWardId(String(data[0].id)) })
  }, [profile])

  // Polling units in scope (public reference data, filtered here; results are protected by RLS).
  // A by-election covers only part of the country, so intersect with the election's scope.
  useEffect(() => {
    if (!wards.length || !eid) return
    let p = supabase.from('polling_units').select('id,pu_code,name,registered_voters,ward_id,wards(name)').order('pu_code').range(0, 999)
    p = wardId ? p.eq('ward_id', wardId) : p.in('ward_id', wards.map((w) => w.id))
    Promise.all([p, supabase.from('election_polling_units').select('polling_unit_id').eq('election_id', eid)])
      .then(([units, scope]) => {
        const covered = new Set((scope.data ?? []).map((r) => r.polling_unit_id))
        setPus((units.data ?? []).filter((u) => covered.has(u.id)))
        setLoading(false)
      })
  }, [wards, wardId, eid])

  const loadResults = useCallback(async () => {
    if (!eid) return
    const { data } = await supabase.from('results').select('id,polling_unit_id,status,flag_reason,flag_type,total_votes_cast,updated_at').eq('election_id', eid)
    setResults(Object.fromEntries((data ?? []).map((r) => [r.polling_unit_id, r])))
  }, [eid])

  useEffect(() => { loadResults() }, [loadResults])

  // Live updates as agents submit.
  useEffect(() => {
    if (!eid) return
    const ch = supabase.channel(`officer-results-${eid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'results', filter: `election_id=eq.${eid}` }, loadResults)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [eid, loadResults])

  const rows = useMemo(() => pus.map((p) => ({ ...p, result: results[p.id], st: statusOf(results[p.id]) })), [pus, results])
  const counts = useMemo(() => rows.reduce((c, r) => ({ ...c, [r.st.key]: (c[r.st.key] || 0) + 1 }), {}), [rows])
  const shown = rows.filter((r) => (filter === 'all' || r.st.key === filter) && (!q || `${r.name} ${r.pu_code}`.toLowerCase().includes(q.toLowerCase())))
  const reported = rows.length - (counts.none || 0)

  return (
    <Layout title="Verification">
      <div className="flex flex-wrap gap-3">
        <select className="input w-auto" value={eid ?? ''} onChange={(e) => setEid(Number(e.target.value))} aria-label="Election">
          {elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        {profile.role !== 'ward_officer' && (
          <select className="input w-auto" value={wardId} onChange={(e) => setWardId(e.target.value)} aria-label="Ward">
            <option value="">All wards</option>
            {wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        )}
        <Input className="w-auto flex-1" placeholder="Search name or PU code" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <p className="mt-4 text-sm text-slate-600">{reported} of {rows.length} polling units reported · {counts.verified || 0} verified · {counts.flagged || 0} flagged</p>
      <div className="mt-2 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-ng" style={{ width: `${rows.length ? ((counts.verified || 0) / rows.length) * 100 : 0}%` }} /></div>

      <div className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map(([k, label]) => (
          <button key={k} onClick={() => setFilter(k)} className={`rounded-full border px-3 py-1.5 text-sm ${filter === k ? 'border-ng bg-ng text-white' : 'border-slate-300'}`}>
            {label}{k !== 'all' && ` (${counts[k] || 0})`}
          </button>
        ))}
      </div>

      {loading ? <p className="mt-6 text-slate-500">Loading…</p> : shown.length === 0 ? <p className="mt-6 text-slate-600">No polling units match.</p> : (
        <ul className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200">
          {shown.map((r) => (
            <li key={r.id}>
              <Link to={`/officer/pu/${r.id}?e=${eid}`} className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50">
                <span>
                  <span className="block font-medium">{r.name}</span>
                  <span className="text-sm text-slate-600">{r.pu_code} · {r.wards?.name}{r.result && ` · ${r.result.total_votes_cast} votes cast`}</span>
                </span>
                <span className={`shrink-0 rounded-full px-3 py-1 text-sm ${r.st.tone}`}>{r.st.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  )
}
