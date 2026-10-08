import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/button'
import ZoomImage from '../ZoomImage'
import IncidentForm from './IncidentForm'
import IncidentReview from './IncidentReview'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { friendlyError } from '../../lib/messages'
import { sendIncident } from '../../lib/submit'
import {
  CATEGORY_LABEL, SEVERITIES, SEVERITY_LABEL, SEVERITY_TONE, incidentStatusOf, worstSeverity,
} from '../../lib/incidents'

// Every incident reported at one polling unit in one election: what was said, by nobody in particular,
// with the photographs at full size, and the two ways to close one.
//
// Two screens render this and neither owns it. `/officer/pu/:id` is where an officer works — and it is
// the *only* place an officer can reach a polling unit's page at all, because `/admin/*` is
// administrator-only (App.jsx:29). `pages/admin/PuResult.jsx` is the console's version of the same
// unit, reached from a table. Both must show the same incidents with the same controls, and a reviewer
// who learns the interaction on one has learned it on the other.
//
// This is also the one place a photo is shown at full size. A claim about what happened at a polling
// unit is worth much less than the same claim with a picture of the scene attached, which is the whole
// reason the feature exists — so the picture is not a thumbnail here, and `ZoomImage` is the app's one
// image viewer.
//
// It loads its own data rather than taking it as a prop: the host pages are busy loading results and
// geography, and neither should have to know the shape of an incident to render one. It renders
// nothing at all when there is nothing to say and nobody to say it to.

const COLS = 'id,category,severity,description,occurred_at,status,review_note,created_at,updated_at,incident_images(id,storage_path)'

// Who may file one. The database is the real gate (`file an incident in scope`, 13_incidents.sql) —
// this only decides whether to offer the form. An agent's own screen is elsewhere; on these two pages
// the reader is an officer or an administrator.
const MAY_FILE = ['ward_officer', 'lga_officer', 'admin']

export default function IncidentSection({ electionId, pollingUnitId, puCode, headingLevel = 'h2' }) {
  const { profile } = useAuth()
  const [incidents, setIncidents] = useState(null) // null = loading
  const [urls, setUrls] = useState({})
  const [bump, setBump] = useState(0)
  const [busy, setBusy] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [msg, setMsg] = useState(null)

  const load = useCallback(async () => {
    if (!electionId || !pollingUnitId) return
    const { data, error } = await supabase.from('incidents').select(COLS)
      .eq('election_id', electionId).eq('polling_unit_id', pollingUnitId)
      .order('created_at', { ascending: false })
    if (error) { setIncidents([]); return }
    const rows = data ?? []
    setIncidents(rows)

    const paths = rows.flatMap((i) => (i.incident_images ?? []).map((p) => p.storage_path))
    if (paths.length) {
      const { data: signed } = await supabase.storage.from('incident-photos').createSignedUrls(paths, 3600)
      setUrls(Object.fromEntries((signed ?? []).map((d) => [d.path, d.signedUrl])))
    }
  }, [electionId, pollingUnitId])

  useEffect(() => { load() }, [load, bump])

  // A report filed while this page is open — by another officer at the same unit, or by the agent who
  // is standing there — appears without a reload. `useLive` is not used here: it subscribes to
  // `results` only (hooks/useLive.js:26), and results are a different table.
  useEffect(() => {
    if (!pollingUnitId) return
    const ch = supabase.channel(`pu-incidents-${pollingUnitId}-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'incidents', filter: `polling_unit_id=eq.${pollingUnitId}` },
        () => setBump((b) => b + 1))
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [pollingUnitId])

  const review = async (incident, action, note) => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('review_incident', {
      p_incident_id: incident.id, p_action: action, p_note: note ?? '', p_seen_at: incident.updated_at,
    })
    setBusy(false)
    if (error) return setMsg({ bad: true, text: friendlyError(error, `mark this incident as ${action}ed`) })
    setMsg({ text: action === 'confirm' ? 'Marked as confirmed.' : 'Dismissed.' })
    setBump((b) => b + 1)
  }

  const file = async ({ category, severity, description, occurredAt, images }) => {
    setBusy(true); setMsg(null)
    try {
      await sendIncident({
        // Minted once, here, so a retry of this report lands on the same row instead of beside it.
        clientRef: crypto.randomUUID(),
        electionId, pollingUnitId, category, severity, description, occurredAt, images,
      }, puCode)
      setFormOpen(false)
      setMsg({ text: 'Report filed. Anyone working this unit can see it now.' })
      setBump((b) => b + 1)
    } catch (e) {
      setMsg({ bad: true, text: friendlyError(e, 'file this report') })
    }
    setBusy(false)
  }

  const mayFile = MAY_FILE.includes(profile?.role)
  // Nothing to show and nobody who could add to it: say nothing rather than an empty heading. An
  // unauthenticated or agent reader of this page never sees the section at all.
  if (!mayFile && (!incidents || incidents.length === 0)) return null

  const Heading = headingLevel === 'h3' ? 'h3' : 'h2'
  const Sub = headingLevel === 'h3' ? 'h4' : 'h3'
  const waiting = (incidents ?? []).filter((i) => i.status === 'reported').length
  const worst = worstSeverity((incidents ?? []).filter((i) => i.status !== 'dismissed'))

  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-center gap-3">
        <Heading className="text-lg font-semibold">Incidents at this polling unit</Heading>
        {worst && (
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${SEVERITY_TONE[worst]}`}>
            {SEVERITY_LABEL[worst]}
          </span>
        )}
      </div>

      {msg && (
        <p role={msg.bad ? 'alert' : 'status'} className={`mt-3 rounded-lg p-3 text-sm ${msg.bad ? 'bg-red-50 text-red-800' : 'bg-ng-soft text-ng-dark'}`}>
          {msg.text}
        </p>
      )}

      {incidents === null ? (
        <p className="mt-3 text-slate-500">Loading incidents…</p>
      ) : incidents.length === 0 ? (
        <p className="mt-3 text-slate-600">Nothing has been reported here.</p>
      ) : (
        <>
          <p className="mt-2 text-sm text-slate-600">
            {incidents.length === 1 ? 'One report' : `${incidents.length} reports`}
            {waiting > 0 && ` · ${waiting} still to be looked at`}
          </p>
          <ul className="mt-4 space-y-4">
            {incidents.map((i) => {
              const st = incidentStatusOf(i)
              const imgs = i.incident_images ?? []
              return (
                <li key={i.id} className="rounded-2xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="flex flex-wrap items-center gap-2 font-semibold">
                        <span>{CATEGORY_LABEL[i.category] ?? i.category}</span>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${SEVERITY_TONE[i.severity]}`}>
                          {SEVERITY_LABEL[i.severity] ?? i.severity}
                        </span>
                      </p>
                      <p className="mt-0.5 text-sm text-slate-500">
                        Happened {new Date(i.occurred_at).toLocaleString()} · reported {new Date(i.created_at).toLocaleString()}
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full px-3 py-1 text-sm ${st.tone}`}>{st.label}</span>
                  </div>

                  {/* `whitespace-pre-line`, because an agent writing on a phone uses line breaks and
                      they are part of what they wrote. */}
                  <p className="mt-3 whitespace-pre-line text-slate-800">{i.description}</p>

                  {imgs.length > 0 && (
                    <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {imgs.map((p, n) => (urls[p.storage_path]
                        ? <ZoomImage key={p.id} src={urls[p.storage_path]} alt={`Incident photograph ${n + 1}`} />
                        : <div key={p.id} className="h-40 animate-pulse rounded-xl bg-slate-100" />))}
                    </div>
                  )}

                  {/* Deliberately outside the `reported` guard on the section below: this page is not
                      a result, and locking an election freezes the figures rather than the record of
                      what happened while they were being counted. See 13_incidents.sql. */}
                  <IncidentReview incident={i} onReview={review} busy={busy} />
                </li>
              )
            })}
          </ul>
        </>
      )}

      {mayFile && (
        <div className="mt-6">
          {formOpen ? (
            <div className="rounded-2xl border border-slate-200 p-4">
              <Sub className="mb-3 text-base font-semibold">Record an incident at {puCode}</Sub>
              <IncidentForm onSubmit={file} submitting={busy} onCancel={() => setFormOpen(false)} />
            </div>
          ) : (
            <Button variant="outline" onClick={() => setFormOpen(true)}>Record an incident here</Button>
          )}
        </div>
      )}
    </section>
  )
}
