import { useCallback, useEffect, useMemo, useState } from 'react'
import AdminPage, { Msg } from './AdminPage'
import IncidentReview from '../../components/incidents/IncidentReview'
import IncidentEditor from '../../components/incidents/IncidentEditor'
import ZoomImage from '../../components/ZoomImage'
import { Badge } from '../../components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { CATEGORY_LABEL, SEVERITY_LABEL } from '../../lib/incidents'

const PAGE_SIZE = 20
const STATUS = [
  ['all', 'All incidents'],
  ['reported', 'Needs review'],
  ['confirmed', 'Confirmed'],
  ['dismissed', 'Dismissed'],
]
const severityTone = { minor: 'secondary', serious: 'outline', critical: 'destructive' }

async function loadIncidents(eid, status) {
  let q = supabase
    .from('incidents')
    .select(`
      id,election_id,polling_unit_id,category,severity,description,occurred_at,status,
      review_note,reviewed_at,updated_at,created_at,
      elections(name,election_date),
      incident_images(id,storage_path,uploaded_at),
      polling_units(pu_code,name,wards(name,lgas(name,states(name))))
    `)
    .order('occurred_at', { ascending: false })
    .limit(1000)

  if (eid) q = q.eq('election_id', eid)
  if (status !== 'all') q = q.eq('status', status)

  const { data, error } = await q
  if (error) throw new Error(error.message)
  return data ?? []
}

export default function Incidents() {
  const [elections, setElections] = useState([])
  const [eid, setEid] = useState('')
  const [status, setStatus] = useState('all')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(null)
  const [photoUrls, setPhotoUrls] = useState({})
  const [message, setMessage] = useState(null)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    supabase.from('elections').select('id,name,election_date').order('election_date', { ascending: false })
      .then(({ data }) => setElections(data ?? []))
  }, [])

  const load = useCallback(() => loadIncidents(eid || null, status), [eid, status])
  const { data: incidents, loading, error, updatedAt } = useLive(load, [eid, status, refresh], 10000)

  useEffect(() => {
    let cancelled = false
    const paths = (incidents ?? []).flatMap((i) => (i.incident_images ?? []).map((im) => im.storage_path)).filter(Boolean)
    if (!paths.length) { setPhotoUrls({}); return undefined }
    supabase.storage.from('incident-photos').createSignedUrls(paths, 3600).then(({ data }) => {
      if (cancelled) return
      setPhotoUrls(Object.fromEntries((data ?? []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl])))
    })
    return () => { cancelled = true }
  }, [incidents])

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase()
    if (!term) return incidents ?? []
    return (incidents ?? []).filter((i) => {
      const pu = i.polling_units
      const w = pu?.wards
      const lga = w?.lgas
      const state = lga?.states
      const haystack = [
        i.description, i.category, i.severity, i.status,
        pu?.name, pu?.pu_code, w?.name, lga?.name, state?.name,
      ].filter(Boolean).join(' ').toLowerCase()
      return haystack.includes(term)
    })
  }, [incidents, q])

  useEffect(() => { setPage(1) }, [eid, status, q])

  const totalPages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageRows = shown.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  const review = async (incident, action, note) => {
    setBusy(incident.id)
    setMessage(null)
    const { error: rpcError } = await supabase.rpc('review_incident', {
      p_incident_id: incident.id,
      p_action: action,
      p_note: note,
      p_seen_at: incident.updated_at,
    })
    if (rpcError) {
      setMessage({ bad: true, text: rpcError.message || 'We could not update this incident. Reload and try again.' })
    } else {
      setMessage({ text: action === 'confirm' ? 'Incident confirmed and published to the public results data.' : 'Incident dismissed.' })
      setRefresh((n) => n + 1)
    }
    setBusy(null)
  }

  const saveEdit = async (incident, form) => {
    setBusy(`edit:${incident.id}`)
    setMessage(null)
    const { data: updated, error: updateError } = await supabase.from('incidents').update({
      election_id: form.election_id,
      polling_unit_id: form.polling_unit_id,
      category: form.category,
      severity: form.severity,
      description: form.description.trim(),
      occurred_at: new Date(form.occurred_at).toISOString(),
    }).eq('id', incident.id).select('id,category,severity,description,occurred_at,polling_unit_id,election_id')
    if (!updateError && (!updated || updated.length === 0)) {
      setMessage({ bad: true, text: 'The edit was not saved: you do not have permission, or migration 19 has not been run in Supabase.' })
      setBusy(null)
      return false
    }
    if (!updateError && updated[0].description !== form.description.trim()) {
      setMessage({ bad: true, text: 'The server ignored the edit. Run supabase/19_admin_incident_edit.sql in the Supabase SQL editor.' })
      setBusy(null)
      return false
    }
    if (updateError) {
      setMessage({ bad: true, text: updateError.message || 'We could not save the incident. Reload and try again.' })
      setBusy(null)
      return false
    }
    setMessage({ text: 'Incident details updated.' })
    setRefresh((n) => n + 1)
    setBusy(null)
    return true
  }

  return (
    <AdminPage title="Incidents" subtitle="All incident reports are shown first. Use the controls to narrow the queue when needed.">
      <Card className="border-ng/30 bg-ng-soft/20">
        <CardHeader className="pb-3"><CardTitle className="text-base">Filter incidents</CardTitle></CardHeader>
        <CardContent>
          <div className="grid gap-4 lg:grid-cols-[minmax(260px,1fr)_minmax(220px,320px)_minmax(220px,1fr)]">
            <label className="block text-sm font-semibold">
              Election
              <select className="mt-2 block h-11 w-full rounded-xl border-2 border-ng bg-white px-3 text-sm font-semibold shadow-sm outline-none focus:ring-2 focus:ring-ng/30" value={eid} onChange={(e) => setEid(e.target.value)}>
                <option value="">All elections</option>
                {elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold">
              Status
              <select className="input mt-2 block w-full" value={status} onChange={(e) => setStatus(e.target.value)}>
                {STATUS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold">
              Search
              <Input className="mt-2" placeholder="Polling unit, ward, LGA or description" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
        </CardContent>
      </Card>

      <Msg msg={message} />
      {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">We could not load the incident queue. Check your connection and try again.</p>}
      {updatedAt && <p className="mt-4 text-xs text-slate-500">Updated {updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</p>}
      {loading && !incidents && <p className="mt-6 text-sm text-slate-500">Loading incidents…</p>}

      {incidents && shown.length === 0 && (
        <Card className="mt-6"><CardContent className="p-8 text-center text-sm text-slate-500">No incidents match the selected filters.</CardContent></Card>
      )}

      {pageRows.length > 0 && <>
        <div className="mt-6 flex items-center justify-between text-sm text-slate-600">
          <span>Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, shown.length)} of {shown.length} incidents</span>
          <span>Page {currentPage} of {totalPages}</span>
        </div>
        <div className="mt-3 space-y-4">
          {pageRows.map((incident) => {
            const pu = incident.polling_units
            const ward = pu?.wards
            const lga = ward?.lgas
            const stateName = lga?.states?.name
            const location = [pu?.name || pu?.pu_code, ward?.name, lga?.name, stateName].filter(Boolean).join(' · ')
            return (
              <Card key={incident.id}>
                <CardHeader className="pb-3">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0">
                      <CardTitle className="text-base leading-6">{CATEGORY_LABEL[incident.category] ?? incident.category}</CardTitle>
                      <p className="mt-1 text-sm text-slate-600">{location || 'Polling unit location unavailable'}</p>
                      <p className="mt-1 text-xs text-slate-500">{incident.elections?.name} · {new Date(incident.occurred_at).toLocaleString()}</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Badge variant={severityTone[incident.severity] ?? 'outline'}>{SEVERITY_LABEL[incident.severity] ?? incident.severity}</Badge>
                      <Badge variant={incident.status === 'confirmed' ? 'destructive' : incident.status === 'dismissed' ? 'secondary' : 'outline'}>
                        {incident.status === 'reported' ? 'Needs review' : incident.status[0].toUpperCase() + incident.status.slice(1)}
                      </Badge>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">{incident.description}</p>
                  {(incident.incident_images ?? []).length > 0 && (
                    <section className="mt-5">
                      <h3 className="mb-3 text-sm font-semibold">Incident evidence</h3>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {(incident.incident_images ?? []).map((im, n) => photoUrls[im.storage_path]
                          ? <ZoomImage key={im.id} src={photoUrls[im.storage_path]} alt={`Incident evidence ${n + 1}`} />
                          : <div key={im.id} className="h-40 animate-pulse rounded-xl bg-slate-100" />)}
                      </div>
                    </section>
                  )}
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <IncidentEditor incident={incident} elections={elections} onSave={saveEdit} busy={busy === `edit:${incident.id}`} />
                  </div>
                  <IncidentReview incident={incident} onReview={review} busy={busy === incident.id} />
                </CardContent>
              </Card>
            )
          })}
        </div>
        {totalPages > 1 && <div className="mt-5 flex items-center justify-between gap-3">
          <Button variant="outline" disabled={currentPage === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</Button>
          <span className="text-sm text-slate-600">Page {currentPage} of {totalPages}</span>
          <Button variant="outline" disabled={currentPage === totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Next</Button>
        </div>}
      </>}
    </AdminPage>
  )
}