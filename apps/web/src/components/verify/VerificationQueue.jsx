import { Input } from '../ui/input'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { statusOf } from '../../lib/status'
import { SEVERITY_LABEL, SEVERITY_TEXT, worstSeverity } from '../../lib/incidents'
import WardPicker from '../admin/WardPicker'

// The queue of polling units waiting to be verified: one row each, its status, and a link into the one
// screen that can change it.
//
// Two shells render it. `/officer` wraps it in the public Layout, where an officer works through the
// wards they cover. `/admin/verify` wraps it in the console, where `requireWard` makes them choose one
// ward before anything is listed — an officer's own scoping cannot describe the country, because the
// officer's ward list is capped at 1,000 rows and its unit list at 1,000, so the console would show
// 1,000 of 11,408 polling units and say nothing about the rest.
//
// `base` is where this view's polling unit pages live (`/officer` or `/admin/verify`). It is the only
// thing the two shells disagree about.
const FILTERS = [['all', 'All'], ['none', 'Not started'], ['submitted', 'Submitted'], ['flagged', 'Flagged'], ['verified', 'Verified']]

// Where the view sits. `/admin/verify` is reached from the console sidebar, `/officer` by an officer
// or an administrator who prefers it.
export default function VerificationQueue({ base = '/officer', requireWard = false }) {
  const { profile } = useAuth()
  const [sp] = useSearchParams()
  // The election a unit page sent us back with (`?e=7`). The newest is right on a first visit and
  // wrong after one: coming back from a unit should land on the election it belonged to.
  const wanted = Number(sp.get('e')) || null

  const [elections, setElections] = useState([])
  const [eid, setEid] = useState('')
  const [wards, setWards] = useState([]) // the officer's own wards; the console never loads these
  const [wardId, setWardId] = useState('') // '' is "every ward in scope", or "none chosen yet" in the console
  const [pus, setPus] = useState([])
  const [results, setResults] = useState({})
  const [incidents, setIncidents] = useState({}) // polling unit id -> { count, worst }
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.from('elections').select('*').order('election_date', { ascending: false }).then(({ data }) => {
      setElections(data ?? [])
      // A first visit deliberately stays empty. The election control is the gate for loading the queue.
      // A unit link can still restore the election it belongs to via ?e=.
      setEid(data?.some((e) => e.id === wanted) ? wanted : '')
    })
  }, [wanted])

  // The wards this officer covers. A ward officer has exactly one, so it is chosen for them.
  useEffect(() => {
    if (requireWard || !profile) return
    let w = supabase.from('wards').select('id,name,lga_id').order('name').limit(1000)
    if (profile.role === 'ward_officer') w = w.eq('id', profile.ward_id)
    if (profile.role === 'lga_officer') w = w.eq('lga_id', profile.lga_id)
    w.then(({ data }) => { setWards(data ?? []); if (profile.role === 'ward_officer' && data?.[0]) setWardId(data[0].id) })
  }, [profile, requireWard])

  const wardIds = useMemo(
    () => (wardId ? [wardId] : requireWard ? [] : wards.map((w) => w.id)),
    [wardId, wards, requireWard],
  )

  // Polling units in scope (public reference data, filtered here; results are protected by RLS).
  // A by-election covers only part of the country, so intersect with the election's scope.
  useEffect(() => {
    // Nothing is chosen yet in the console, or the officer covers no ward: an empty list, and a
    // sentence saying so, rather than a spinner that never resolves.
    if (!eid || !wardIds.length) { setPus([]); setLoading(false); return }
    let p = supabase.from('polling_units').select('id,pu_code,name,registered_voters,ward_id,wards(name)').order('pu_code')
    p = wardIds.length === 1 ? p.eq('ward_id', wardIds[0]) : p.in('ward_id', wardIds)
    // Only "every ward I cover" needs a ceiling. One ward fits whole.
    if (!requireWard) p = p.range(0, 999)
    Promise.all([p, supabase.from('election_polling_units').select('polling_unit_id').eq('election_id', eid)])
      .then(([units, scope]) => {
        const covered = new Set((scope.data ?? []).map((r) => r.polling_unit_id))
        setPus((units.data ?? []).filter((u) => covered.has(u.id)))
        setLoading(false)
      })
  }, [eid, wardIds, requireWard])

  const loadResults = useCallback(async () => {
    if (!eid) return
    // In the console the ward's units are the only ones on screen, so the ward's results are the only
    // ones fetched. An officer's list is one election's worth of rows, which is affordable.
    if (requireWard && !wardIds.length) { setResults({}); return }
    let r = supabase.from('results').select('id,polling_unit_id,status,flag_reason,flag_type,total_votes_cast,updated_at').eq('election_id', eid)
    // wardIds contains ward IDs, not polling-unit IDs. Filter the result rows against the units already
    // loaded for the selected ward instead of accidentally comparing unlike keys.
    if (requireWard) {
      const ids = pus.map((p) => p.id)
      if (!ids.length) { setResults({}); return }
      r = r.in('polling_unit_id', ids)
    }
    const { data } = await r
    setResults(Object.fromEntries((data ?? []).map((x) => [x.polling_unit_id, x])))
  }, [eid, requireWard, wardIds, pus])

  useEffect(() => { loadResults() }, [loadResults])

  // Which polling units had something happen at them, so the queue can say so on the row rather than
  // making an officer open every unit to find out. This is the officer's side of the marker in the
  // console's ward table: an officer cannot reach `/admin/*` at all (App.jsx:29), so their own queue is
  // the only list of polling units they have, and it has to carry this.
  //
  // One query for the election, narrowed on screen rather than in the request: RLS already limits the
  // rows to units in scope, and an election's incidents are a small list next to its units.
  const loadIncidents = useCallback(async () => {
    if (!eid) return
    const { data } = await supabase.from('incidents').select('polling_unit_id,severity').eq('election_id', eid)
    const byUnit = {}
    for (const i of data ?? []) (byUnit[i.polling_unit_id] ??= []).push(i)
    setIncidents(Object.fromEntries(Object.entries(byUnit).map(([id, list]) => [id, { count: list.length, worst: worstSeverity(list) }])))
  }, [eid])

  useEffect(() => { loadIncidents() }, [loadIncidents])

  // Live updates as agents submit. The channel stays keyed on the election because a Realtime filter
  // compares one column for equality — narrowing to a ward is the fetch above's job. Incidents ride the
  // same channel: a report filed while an officer is looking at the queue is exactly the thing that
  // should not wait up to twenty seconds.
  useEffect(() => {
    if (!eid) return
    const ch = supabase.channel(`officer-results-${eid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'results', filter: `election_id=eq.${eid}` }, loadResults)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'incidents', filter: `election_id=eq.${eid}` }, loadIncidents)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [eid, loadResults, loadIncidents])

  const rows = useMemo(() => pus.map((p) => ({ ...p, result: results[p.id], st: statusOf(results[p.id]), incident: incidents[p.id] })), [pus, results, incidents])
  const counts = useMemo(() => rows.reduce((c, r) => ({ ...c, [r.st.key]: (c[r.st.key] || 0) + 1 }), {}), [rows])
  const shown = rows.filter((r) => (filter === 'all' || r.st.key === filter) && (!q || `${r.name} ${r.pu_code}`.toLowerCase().includes(q.toLowerCase())))
  const reported = rows.length - (counts.none || 0)
  const withIncidents = rows.filter((r) => r.incident).length

  return (
    <div>
      {requireWard ? (
        // The console has labels on its controls, as every other console page does; the officer's
        // screen has carried unlabelled selects since it was written and is left as it was.
        <div className="flex flex-wrap items-end gap-3">
          <label className="block min-w-[240px] text-sm font-semibold">Election
            <span className="mt-1 block text-xs font-normal text-slate-500">Select an election before loading verification data.</span>
            <select className="mt-2 block h-11 w-full rounded-xl border-2 border-ng bg-white px-3 text-sm font-semibold shadow-sm outline-none ring-offset-2 focus:ring-2 focus:ring-ng/30" value={eid} onChange={(e) => setEid(e.target.value ? Number(e.target.value) : '')}>
              <option value="">Select election…</option>
              {elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
          <label className="block flex-1 text-sm font-medium">Find a polling unit
            <Input className="mt-1" placeholder="Name or PU code" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <select className="input w-auto" value={eid ?? ''} onChange={(e) => setEid(Number(e.target.value))} aria-label="Election">
            {elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          {profile?.role !== 'ward_officer' && (
            <select className="input w-auto" value={wardId} onChange={(e) => setWardId(e.target.value ? Number(e.target.value) : '')} aria-label="Ward">
              <option value="">All wards</option>
              {wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          )}
          <Input className="w-auto flex-1" placeholder="Search name or PU code" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}

      {requireWard && (
        <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4">
          {/* The same state → LGA → ward chain every other console form uses: the names repeat (there
              is a Ward 01 in most LGAs), so a single list of 8,809 of them is a list nobody can pick
              from without already knowing the answer. */}
          <WardPicker wardId={wardId || null} onChange={(w) => { setWardId(w ?? ''); setQ('') }} />
        </div>
      )}

      {!eid ? (
        <p className="mt-4 rounded-2xl border-2 border-ng/20 bg-ng-soft/20 p-6 text-slate-700">
          Select an election above to load the verification queue.
        </p>
      ) : requireWard && !wardId ? (
        <p className="mt-4 rounded-2xl border border-slate-200 p-6 text-slate-600">
          Choose a state, a local government and a ward. The country holds more polling units than one
          page can list, so this page reads a ward at a time: its units, what each one has submitted, and
          what is still outstanding.
        </p>
      ) : (
        <>
          <p className="mt-4 text-sm text-slate-600">{reported} of {rows.length} polling units reported · {counts.verified || 0} verified · {counts.flagged || 0} flagged
            {withIncidents > 0 && ` · ${withIncidents} with incidents`}</p>
          <div className="mt-2 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-ng" style={{ width: `${rows.length ? ((counts.verified || 0) / rows.length) * 100 : 0}%` }} /></div>

          <div className="mt-4 flex flex-wrap gap-2">
            {FILTERS.map(([k, label]) => (
              <button key={k} type="button" onClick={() => setFilter(k)} className={`rounded-full border px-3 py-1.5 text-sm ${filter === k ? 'border-ng bg-ng text-white' : 'border-slate-300'}`}>
                {label}{k !== 'all' && ` (${counts[k] || 0})`}
              </button>
            ))}
          </div>

          {loading ? <p className="mt-6 text-slate-500">Loading…</p> : shown.length === 0 ? (
            <p className="mt-6 text-slate-600">{q ? 'No polling units match.' : 'No polling units have been set up here yet.'}</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200">
              {shown.map((r) => (
                <li key={r.id}>
                  <Link to={`${base}/pu/${r.id}?e=${eid}`} className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50">
                    <span>
                      <span className="block font-medium">
                        {r.name}
                        {/* Colour carries the severity, the glyph carries the presence, and the count
                            says how many. Nothing here is a photograph or a claim — a queue is not the
                            place to publish what somebody alleged. */}
                        {r.incident && (
                          <span className={`ml-2 inline-flex items-center gap-1 text-xs font-semibold ${SEVERITY_TEXT[r.incident.worst]}`}>
                            <span aria-hidden="true">⚠</span>
                            <span className="sr-only">{SEVERITY_LABEL[r.incident.worst]} incident reported:</span>
                            {r.incident.count}
                          </span>
                        )}
                      </span>
                      <span className="text-sm text-slate-600">{r.pu_code} · {r.wards?.name}{r.result && ` · ${r.result.total_votes_cast} votes cast`}</span>
                    </span>
                    <span className={`shrink-0 rounded-full px-3 py-1 text-sm ${r.st.tone}`}>{r.st.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
