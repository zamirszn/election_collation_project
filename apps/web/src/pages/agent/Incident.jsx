import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Layout from '../../components/Layout'
import IncidentForm from '../../components/incidents/IncidentForm'
import { Button } from '../../components/ui/button'
import { useAuth } from '../../hooks/useAuth'
import { useSyncQueue } from '../../hooks/useSyncQueue'
import { supabase } from '../../lib/supabase'
import { friendlyError } from '../../lib/messages'
import { CATEGORY_LABEL, SEVERITY_LABEL, SEVERITY_TONE, incidentStatusOf } from '../../lib/incidents'

// An agent reporting what happened at their polling unit.
//
// This is the screen that most needs to work with no network. A ballot box is snatched, or the BVAS
// will not start, or nobody has arrived by eleven — the thing being reported is very often the thing
// that took the signal with it. So the report goes into the same queue as results (`useSyncQueue`),
// and the phone says "saved on this phone, waiting to send" exactly as it does for a figure. The
// difference is only in what is sent: `sendIncident` rather than `sendSubmission`, dispatched on the
// item's `kind`.
//
// The report is deliberately allowed when the election is locked. Locking freezes the figures; it is
// not a reason for the record of what happened at a polling unit to stop growing, and a late report is
// disciplined by a reviewer rather than by the lock. `submit_result` takes the opposite view on
// purpose (02_agent_submit.sql:27-29) — a figure can be superseded, an afternoon cannot.
export default function AgentIncident() {
  const { electionId } = useParams()
  const eid = Number(electionId)
  const { profile } = useAuth()
  const { submit, syncing } = useSyncQueue()

  const [pu, setPu] = useState(null)
  const [election, setElection] = useState(null)
  const [mine, setMine] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [outcome, setOutcome] = useState(null) // { state: 'sent' | 'queued' | 'failed', text }
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!profile?.polling_unit_id) { setLoading(false); return }
    let cancelled = false
    setError(null)
    ;(async () => {
      try {
        const [u, e, inc] = await Promise.all([
          supabase.from('polling_units').select('pu_code,name,wards(name,lgas(name,states(name)))').eq('id', profile.polling_unit_id).maybeSingle(),
          supabase.from('elections').select('id,name,election_date,is_locked').eq('id', eid).maybeSingle(),
          supabase.from('incidents')
            .select('id,category,severity,description,occurred_at,status,review_note,created_at')
            .eq('election_id', eid).eq('polling_unit_id', profile.polling_unit_id)
            .order('created_at', { ascending: false }),
        ])
        // A failed request is not an empty one: without this the page says "nothing reported" to an
        // agent standing in a compound with one bar of signal.
        for (const res of [u, e, inc]) if (res.error) throw res.error
        if (cancelled) return
        setPu(u.data); setElection(e.data); setMine(inc.data ?? [])
      } catch (err) {
        if (!cancelled) setError(err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [profile, eid, attempt])

  const file = async ({ category, severity, description, occurredAt, images }) => {
    setOutcome(null)
    // Minted here, once. If the send fails and the queue retries it, this is what stops the retry
    // filing the same report a second time (13_incidents.sql, `client_ref`).
    const item = {
      kind: 'incident',
      clientRef: crypto.randomUUID(),
      electionId: eid,
      pollingUnitId: profile.polling_unit_id,
      category, severity, description, occurredAt, images,
    }
    const out = await submit(item)
    if (out.status === 'sent') {
      setOutcome({ state: 'sent', text: 'Report filed. Your officer can see it now.' })
      setAttempt((a) => a + 1)
    } else if (out.status === 'failed') {
      setOutcome({ state: 'failed', text: out.error })
    } else {
      setOutcome({ state: 'queued', text: 'Saved on this phone. It will send as soon as there is a signal.' })
    }
  }

  if (!profile?.polling_unit_id) return (
    <Layout title="Report an incident">
      <p className="text-slate-700">No polling unit has been assigned to you yet, so there is nowhere to report from. Contact your coordinator.</p>
    </Layout>
  )

  if (loading && !error) return <Layout title="Report an incident"><p className="text-slate-500">Loading…</p></Layout>

  return (
    <Layout title="Report an incident">
      <Link to="/agent" className="text-sm text-ng-dark underline">← Your polling unit</Link>

      {error ? (
        <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
          <p className="font-semibold">{friendlyError(error, 'load this page')}</p>
          <Button variant="outline" className="mt-3" onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
        </div>
      ) : (
        <>
          <div className="mt-2 rounded-xl border border-slate-200 p-4">
            <p className="text-lg font-semibold">{pu?.name}</p>
            <p className="text-sm text-slate-600">
              {pu?.pu_code} · {election?.name}
            </p>
          </div>

          {outcome && (
            <p role="status" aria-live="polite"
              className={`mt-4 rounded-xl p-4 text-sm font-semibold ${outcome.state === 'failed' ? 'bg-red-50 text-red-800' : outcome.state === 'queued' ? 'bg-amber-50 text-amber-900' : 'bg-ng-soft text-ng-dark'}`}>
              {outcome.text}
              {outcome.state === 'failed' && (
                <span className="mt-1 block font-normal">The report is still on this phone. Press “Try now” on your polling unit page to send it again.</span>
              )}
            </p>
          )}

          <div className="mt-6">
            <IncidentForm onSubmit={file} submitting={syncing} submitLabel="Send this report" />
          </div>

          {/* What this agent has already reported, with where each one has got to. Without it the
              screen is a form that swallows what it is given: an agent who reported a snatching at
              eleven has no way to know whether anyone ever saw it. */}
          <section className="mt-10">
            <h2 className="text-lg font-semibold">What you have reported here</h2>
            {mine.length === 0 ? (
              <p className="mt-2 text-slate-600">Nothing yet in this election.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {mine.map((i) => {
                  const st = incidentStatusOf(i)
                  return (
                    <li key={i.id} className="rounded-xl border border-slate-200 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="flex flex-wrap items-center gap-2 font-semibold">
                          <span>{CATEGORY_LABEL[i.category] ?? i.category}</span>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${SEVERITY_TONE[i.severity]}`}>
                            {SEVERITY_LABEL[i.severity] ?? i.severity}
                          </span>
                        </p>
                        <span className={`shrink-0 rounded-full px-3 py-1 text-sm ${st.tone}`}>{st.label}</span>
                      </div>
                      <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{i.description}</p>
                      <p className="mt-1 text-xs text-slate-500">Happened {new Date(i.occurred_at).toLocaleString()}</p>
                      {/* The reason a report was dismissed is the one thing an agent who took the
                          trouble to file it is owed. `review_incident` refuses a dismissal without
                          one, so this is never empty on a dismissed report. */}
                      {i.status === 'dismissed' && i.review_note && (
                        <p className="mt-2 rounded-lg bg-slate-100 p-2 text-sm text-slate-700">
                          An officer looked at this and dismissed it: {i.review_note}
                        </p>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </Layout>
  )
}
