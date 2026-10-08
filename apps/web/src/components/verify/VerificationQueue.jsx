import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { statusOf } from '../../lib/status'
import { Input } from '../ui/input'

const FILTERS = [['all', 'All'], ['none', 'Not started'], ['submitted', 'Submitted'], ['flagged', 'Flagged'], ['verified', 'Verified']]

export default function VerificationQueue({ base = '/officer', requireWard = false }) {
  const { profile } = useAuth()
  const [sp] = useSearchParams()
  const wanted = Number(sp.get('e')) || null
  const [elections, setElections] = useState([])
  const [eid, setEid] = useState(null)
  const [wards, setWards] = useState([])
  const [wardId, setWardId] = useState('')
  const [pus, setPus] = useState([])
  const [results, setResults] = useState({})
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)
  const [adminRows, setAdminRows] = useState([])

  useEffect(() => {
    supabase.from('elections').select('*').order('election_date', { ascending: false }).then(({ data }) => {
      setElections(data ?? [])
      setEid(data?.some((e) => e.id === wanted) ? wanted : data?.[0]?.id ?? null)
    })
  }, [wanted])

  // Admin verification is deliberately minimal: only submitted/flagged results are shown.
  useEffect(() => {
    if (!requireWard || !eid) return
    let cancelled = false
    setLoading(true)

    const load = async () => {
      let query = supabase
        .from('results')
        .select('id,polling_unit_id,status,polling_units(id,pu_code,name)')
        .eq('election_id', eid)
        .in('status', ['submitted', 'flagged'])
        .order('updated_at', { ascending: false })
        .limit(100)

      const search = q.trim().replace(/[%,()*]/g, '')
      if (search) {
        const { data: units, error } = await supabase
          .from('polling_units')
          .select('id')
          .or(`name.ilike.%${search}%,pu_code.ilike.%${search}%`)
          .limit(1000)
        if (error) throw error
        const ids = (units ?? []).map((u) => u.id)
        if (!ids.length) {
          if (!cancelled) setAdminRows([])
          return
        }
        query = query.in('polling_unit_id', ids)
      }

      const { data, error } = await query
      if (error) throw error
      if (!cancelled) setAdminRows(data ?? [])
    }

    load().catch((error) => {
      console.error('Failed to load verification queue', error)
      if (!cancelled) setAdminRows([])
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })

    return () => { cancelled = true }
  }, [requireWard, eid, q])

  useEffect(() => {
    if (requireWard || !profile) return
    let query = supabase.from('wards').select('id,name,lga_id').order('name').limit(1000)
    if (profile.role === 'ward_officer') query = query.eq('id', profile.ward_id)
    if (profile.role === 'lga_officer') query = query.eq('lga_id', profile.lga_id)
    query.then(({ data }) => {
      setWards(data ?? [])
      if (profile.role === 'ward_officer' && data?.[0]) setWardId(data[0].id)
    })
  }, [profile, requireWard])

  const wardIds = useMemo(() => wardId ? [wardId] : wards.map((w) => w.id), [wardId, wards])

  useEffect(() => {
    if (requireWard || !eid || !wardIds.length) {
      if (!requireWard) setPus([])
      return
    }
    setLoading(true)
    let query = supabase.from('polling_units').select('id,pu_code,name,ward_id,wards(name)').order('pu_code')
    query = wardIds.length === 1 ? query.eq('ward_id', wardIds[0]) : query.in('ward_id', wardIds)
    Promise.all([
      query.range(0, 999),
      supabase.from('election_polling_units').select('polling_unit_id').eq('election_id', eid),
    ]).then(([units, scope]) => {
      const covered = new Set((scope.data ?? []).map((r) => r.polling_unit_id))
      setPus((units.data ?? []).filter((u) => covered.has(u.id)))
      setLoading(false)
    })
  }, [eid, wardIds, requireWard])

  const loadResults = useCallback(async () => {
    if (requireWard || !eid || !pus.length) return
    const { data } = await supabase.from('results')
      .select('id,polling_unit_id,status,total_votes_cast')
      .eq('election_id', eid)
      .in('polling_unit_id', pus.map((p) => p.id))
    setResults(Object.fromEntries((data ?? []).map((r) => [r.polling_unit_id, r])))
  }, [eid, pus, requireWard])

  useEffect(() => { loadResults() }, [loadResults])

  useEffect(() => {
    if (!eid) return
    const channel = supabase.channel(`verification-${eid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'results', filter: `election_id=eq.${eid}` }, () => {
        if (requireWard) {
          // Reload the admin queue by nudging its election dependency.
          setEid((current) => current)
        } else loadResults()
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [eid, requireWard, loadResults])

  if (requireWard) {
    return (
      <div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <select className="input w-full sm:w-auto" value={eid ?? ''} onChange={(e) => setEid(Number(e.target.value))} aria-label="Election">
            {elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <Input className="w-full sm:flex-1" placeholder="Search polling unit" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>

        {loading ? (
          <p className="mt-6 text-sm text-slate-500">Loading…</p>
        ) : adminRows.length === 0 ? (
          <p className="mt-8 text-center text-sm text-slate-500">No results to verify.</p>
        ) : (
          <ul className="mt-5 divide-y divide-slate-200 rounded-xl border border-slate-200">
            {adminRows.map((row) => (
              <li key={row.id}>
                <Link to={`${base}/pu/${row.polling_unit_id}?e=${eid}`} className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50">
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-900">{row.polling_units?.name ?? 'Polling unit'}</span>
                    <span className="mt-1 block font-mono text-xs text-slate-500">{row.polling_units?.pu_code ?? '—'}</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${statusOf(row).tone}`}>{statusOf(row).label}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  const rows = useMemo(() => pus.map((p) => ({ ...p, result: results[p.id], st: statusOf(results[p.id]) })), [pus, results])
  const shown = rows.filter((r) => (filter === 'all' || r.st.key === filter) && (!q || `${r.name} ${r.pu_code}`.toLowerCase().includes(q.toLowerCase())))

  return (
    <div>
      <div className="flex flex-wrap gap-3">
        <select className="input w-auto" value={eid ?? ''} onChange={(e) => setEid(Number(e.target.value))} aria-label="Election">
          {elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        {profile?.role !== 'ward_officer' && <select className="input w-auto" value={wardId} onChange={(e) => setWardId(e.target.value ? Number(e.target.value) : '')} aria-label="Ward"><option value="">All wards</option>{wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}
        <Input className="w-auto flex-1" placeholder="Search name or PU code" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">{FILTERS.map(([k, label]) => <button key={k} type="button" onClick={() => setFilter(k)} className={`rounded-full border px-3 py-1.5 text-sm ${filter === k ? 'border-ng bg-ng text-white' : 'border-slate-300'}`}>{label}</button>)}</div>
      {loading ? <p className="mt-6 text-slate-500">Loading…</p> : shown.length === 0 ? <p className="mt-6 text-sm text-slate-600">No polling units found.</p> : <ul className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200">{shown.map((r) => <li key={r.id}><Link to={`${base}/pu/${r.id}?e=${eid}`} className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50"><span className="min-w-0"><span className="block truncate font-medium">{r.name}</span><span className="text-xs text-slate-500">{r.pu_code}</span></span><span className={`shrink-0 rounded-full px-3 py-1 text-sm ${r.st.tone}`}>{r.st.label}</span></Link></li>)}</ul>}
    </div>
  )
}
