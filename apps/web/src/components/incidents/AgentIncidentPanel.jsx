import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/button'
import IncidentForm from './IncidentForm'
import { useAuth } from '../../hooks/useAuth'
import { useSyncQueue } from '../../hooks/useSyncQueue'

// "Report an incident" as a panel an agent can open in place — on the result form and on the
// dashboard — instead of only a link to another page. It goes through the same offline queue as
// results (`useSyncQueue().submit` with `kind: 'incident'`), so a report filed with no signal is saved
// on the phone and sent later, exactly as `pages/agent/Incident.jsx` does.
//
// It deliberately does not touch anything else on the host page: a half-typed result must survive an
// agent opening, filing and closing this.
export default function AgentIncidentPanel({ electionId, puName, onFiled }) {
  const { profile } = useAuth()
  const { submit, syncing } = useSyncQueue()
  const [open, setOpen] = useState(false)
  const [outcome, setOutcome] = useState(null) // { state: 'sent' | 'queued' | 'failed', text }
  // Remounts the form after a successful send so it comes back empty for the next report.
  const [formKey, setFormKey] = useState(0)

  if (!profile?.polling_unit_id) return null

  const file = async ({ category, severity, description, occurredAt, images }) => {
    setOutcome(null)
    const out = await submit({
      kind: 'incident',
      // Minted once, so a retry of this report lands on the same row (13_incidents.sql, client_ref).
      clientRef: crypto.randomUUID(),
      electionId,
      pollingUnitId: profile.polling_unit_id,
      category, severity, description, occurredAt, images,
    })
    if (out.status === 'sent') {
      setOutcome({ state: 'sent', text: 'Report filed. Your officer can see it now.' })
      setOpen(false); setFormKey((k) => k + 1); onFiled?.()
    } else if (out.status === 'failed') {
      setOutcome({ state: 'failed', text: out.error })
    } else {
      setOutcome({ state: 'queued', text: 'Saved on this phone. It will send as soon as there is a signal.' })
      setOpen(false); setFormKey((k) => k + 1)
    }
  }

  return (
    <div className="mt-3">
      {outcome && (
        <p role="status" aria-live="polite"
          className={`mb-3 rounded-xl p-3 text-sm font-semibold ${outcome.state === 'failed' ? 'bg-red-50 text-red-800' : outcome.state === 'queued' ? 'bg-amber-50 text-amber-900' : 'bg-ng-soft text-ng-dark'}`}>
          {outcome.text}
        </p>
      )}

      {open ? (
        <div className="rounded-2xl border border-slate-200 p-4">
          <h3 className="mb-3 text-base font-semibold">Report an incident at {puName ?? 'your polling unit'}</h3>
          <IncidentForm key={formKey} onSubmit={file} submitting={syncing}
            submitLabel="Send this report" onCancel={() => setOpen(false)} />
        </div>
      ) : (
        <div>
          {/* Red and full width on purpose: this is the one thing on the page an agent must be able to
              find in a hurry, and it should not look like the green "Enter results" button beside it. */}
          <Button type="button" variant="destructive" size="lg" className="w-full text-base font-semibold"
            onClick={() => { setOutcome(null); setOpen(true) }}>
            <span aria-hidden="true">⚠</span> Report an incident
          </Button>
          <Link to={`/agent/incident/${electionId}`} className="mt-1 block w-full text-center text-sm text-ng-dark underline">
            See what you have reported
          </Link>
        </div>
      )}
    </div>
  )
}