import { Input } from '../../components/ui/input'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import AdminPage, { Msg } from './AdminPage'
import IncidentReview from '../../components/incidents/IncidentReview'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { friendlyError } from '../../lib/messages'
import {
  CATEGORIES, CATEGORY_LABEL, SEVERITIES, SEVERITY_LABEL, SEVERITY_TONE, incidentStatusOf,
} from '../../lib/incidents'

// Every incident anybody has reported, newest first, and the two things a reviewer can do about one.
//
// This is the answer to "which polling unit had it": every row names its unit, and the ward, local
// government and state it sits in, so a report can be placed without opening anything. The unit's own
// page is where the photos are read at full size and where one can be filed — this page is for
// triage, so it stays a list.
//
// Nothing here is public. Incidents are unreviewed claims in somebody's own words, sometimes naming
// people, sometimes with a photograph of them, and the public results pages say nothing about them —
// the same as they say nothing about flagged results. See supabase/13_incidents.sql.
//
// The reporter is deliberately not named. No other console screen names whoever submitted a result,
// and `profiles` is readable only by its owner or an administrator (schema.sql:189-190), so joining it
// would either show nothing to a ward officer or mean widening that policy to hand an agent's phone
// number to everyone above them. Who filed a report is recorded on the row and in the audit log,
// which is where accountability for it belongs.

const COLS = 'id,election_id,category,severity,description,occurred_at,status,review_note,created_at,updated_at,'
  + 'elections(name),polling_units(id,pu_code,name,wards(name,lgas(name,states(name)))),incident_images(id,storage_path)'

const FILTERS = [['all', 'All'], ['reported', 'Awaiting review'], ['confirmed', 'Confirmed'], ['dismissed', 'Dismissed']]

// 200 is not a page size so much as a guard: an election with more incidents than this has a problem
// this screen cannot solve, and loading it all to find that out helps nobody.
const LIMIT = 200

async function load(eid) {
  let q = supabase.from('incidents').select(COLS).order('created_at', { ascending: false }).limit(LIMIT)
  if (eid) q = q.eq('election_id', eid)
  const [inc, el] = await Promise.all([
    q,
    supabase.from('elections').select('id,name,election_date').order('election_date', { ascending: false }),
  ])
  const failed = [inc, el].find((r) => r.error)
  if (failed) throw new Error(failed.error.message)

  const rows = inc.data ?? []
  // Every photo on the page, signed in one call rather than one per row.
  const paths = rows.flatMap((i) => (i.incident_images ?? []).map((p) => p.storage_path))
  let urls = {}
  if (paths.length) {
    const { data } = await supabase.storage.from('incident-photos').createSignedUrls(paths, 3600)
    urls = Object.fromEntries((data ?? []).map((d) => [d.path, d.signedUrl]))
  }
  return { incidents: rows, elections: el.data ?? [], urls }
}

function when(ts) {
  return new Date(ts).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export default function Incidents() {
  const [eid, setEid] = useState('')
  const [filter, setFilter] = useState('all')
  const [sev, setSev] = useState('')
  const [cat, setCat] = useState('')
  const [q, setQ] = useState('')
  const [bump, setBump] = useState(0)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  const { data, loading, error } = useLive(() => load(eid), [eid, bump])

  // A new incident is something somebody needs to see now, not on the next twenty-second tick, so the
  // page listens as well as polls — `useLive` subscribes to `results` only (hooks/useLive.js:26), which
  // is not this table. The channel is unfiltered and the name is random rather than fixed, both
  // following `useLive`: a Realtime filter compares one column for equality, and the election filter is
  // the query's job; a fixed topic name collides with itself when React mounts the effect twice.
  useEffect(() => {
    const ch = supabase.channel(`admin-incidents-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'incidents' }, () => setBump((b) => b + 1))
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [])

  const review = useCallback(async (incident, action, note) => {
    setBusy(true); setMsg(null)
    const { error: err } = await supabase.rpc('review_incident', {
      p_incident_id: incident.id, p_action: action, p_note: note ?? '', p_seen_at: incident.updated_at,
    })
    setBusy(false)
    if (err) return setMsg({ bad: true, text: friendlyError(err, `mark this incident as ${action}ed`) })
    setMsg({ text: action === 'confirm' ? 'Marked as confirmed.' : 'Dismissed.' })
    setBump((b) => b + 1)
  }, [])

  const rows = data?.incidents ?? []
  const urls = data?.urls ?? {}
  const elections = data?.elections ?? []

  const counts = useMemo(() => rows.reduce((c, i) => ({ ...c, [i.status]: (c[i.status] || 0) + 1 }), {}), [rows])
  const shown = useMemo(() => rows.filter((i) => {
    if (filter !== 'all' && i.status !== filter) return false
    if (sev && i.severity !== sev) return false
    if (cat && i.category !== cat) return false
    if (q) {
      const pu = i.polling_units
      const hay = `${pu?.name ?? ''} ${pu?.pu_code ?? ''} ${pu?.wards?.name ?? ''} ${pu?.wards?.lgas?.name ?? ''}`.toLowerCase()
      if (!hay.includes(q.toLowerCase())) return false
    }
    return true
  }), [rows, filter, sev, cat, q])

  return (
    <AdminPage
      title="Incidents"
      subtitle="What has been reported at polling units, and what still has to be looked at."
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm font-medium">Election
          <select className="input mt-1 block" value={eid} onChange={(e) => setEid(e.target.value ? Number(e.target.value) : '')}>
            <option value="">All elections</option>
            {elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">Severity
          <select className="input mt-1 block" value={sev} onChange={(e) => setSev(e.target.value)}>
            <option value="">Any</option>
            {SEVERITIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">What happened
          <select className="input mt-1 block" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Anything</option>
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
        <label className="block flex-1 text-sm font-medium">Find a polling unit
          <Input className="mt-1" placeholder="Name, PU code, ward or LGA" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`rounded-full border px-3 py-1.5 text-sm ${filter === k ? 'border-ng bg-ng text-white' : 'border-slate-300'}`}>
            {label}{k !== 'all' && ` (${counts[k] || 0})`}
          </button>
        ))}
      </div>

      <Msg msg={msg} />

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          We could not load the incidents. Check your connection — this page keeps trying.
        </p>
      )}
      {loading && !data && <p className="mt-6 text-slate-500">Loading…</p>}

      {data && rows.length === 0 && (
        <div className="mt-6 rounded-xl border border-slate-200 p-6">
          <p className="font-semibold">No incidents have been reported{eid ? ' for this election' : ''}.</p>
          <p className="mt-1 text-slate-600">
            Agents report them from the polling unit while the election is going on, and an officer or
            administrator can record one from a polling unit's page in the situation room.
          </p>
        </div>
      )}

      {data && rows.length > 0 && shown.length === 0 && (
        <p className="mt-6 text-slate-600">Nothing matches those filters.</p>
      )}

      {shown.length > 0 && (
        <ul className="mt-4 space-y-3">
          {shown.map((i) => {
            const pu = i.polling_units
            const ward = pu?.wards, lga = ward?.lgas, state = lga?.states
            const st = incidentStatusOf(i)
            const imgs = i.incident_images ?? []
            return (
              <li key={i.id} className="rounded-2xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-[16rem] flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">
                      <span>{CATEGORY_LABEL[i.category] ?? i.category}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${SEVERITY_TONE[i.severity]}`}>
                        {SEVERITY_LABEL[i.severity] ?? i.severity}
                      </span>
                    </p>
                    <p className="mt-1 text-sm text-slate-600">
                      <Link to={`/admin/results/${i.election_id}/pu/${pu?.id}`} className="font-medium text-ng-dark underline">
                        {pu?.name ?? 'Unknown polling unit'}
                      </Link>
                      {' · '}{pu?.pu_code}
                      {[ward?.name, lga?.name, state?.name].filter(Boolean).length > 0
                        && ` · ${[ward?.name, lga?.name, state?.name].filter(Boolean).join(', ')}`}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-500">
                      {i.elections?.name} · happened {when(i.occurred_at)} · reported {when(i.created_at)}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full px-3 py-1 text-sm ${st.tone}`}>{st.label}</span>
                </div>

                <p className="mt-3 whitespace-pre-line text-slate-800">{i.description}</p>

                {imgs.length > 0 && (
                  // Thumbnails only. The full-size viewer lives on the unit's page: a list is for
                  // deciding what to look at, and a full-width photograph per row is not a list.
                  <div className="mt-3 flex flex-wrap gap-2">
                    {imgs.map((p) => urls[p.storage_path] && (
                      <Link key={p.id} to={`/admin/results/${i.election_id}/pu/${pu?.id}`} title="Open the polling unit to see this at full size">
                        <img src={urls[p.storage_path]} alt="Incident photo" className="h-16 w-16 rounded-lg border border-slate-200 object-cover" />
                      </Link>
                    ))}
                  </div>
                )}

                {/* Confirm, or dismiss with a reason. Shared with the polling unit's own page, so a
                    reviewer learns the interaction once. */}
                <IncidentReview incident={i} onReview={review} busy={busy} />
              </li>
            )
          })}
        </ul>
      )}

      {rows.length >= LIMIT && (
        <p className="mt-4 text-sm text-slate-600">
          Showing the {LIMIT} most recent. Choose an election above to narrow it down.
        </p>
      )}
    </AdminPage>
  )
}
