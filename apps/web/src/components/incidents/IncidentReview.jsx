import { useState } from 'react'
import { Button } from '../ui/button'
import { incidentStatusOf } from '../../lib/incidents'

// The two things a reviewer can do about a report — confirm it or dismiss it — in one place, because
// both the console's list of incidents and a polling unit's own page offer them. A dismissal that means
// one thing on one screen and something else on the next is worse than having none.
//
// `onReview(incident, action, note)` belongs to the caller: it owns the RPC, the busy flag and the
// message. This owns only what the form is doing, so a row opened for dismissal on one page does not
// open on the other.
//
// Note what is not here: any way to edit the report. Who filed it, what they saw and when are pinned by
// `guard_incident_write` (13_incidents.sql) — a reviewer judges a report, they do not rewrite it, and
// the record of what was actually claimed is the only thing the audit trail is holding on to.
export default function IncidentReview({ incident, onReview, busy }) {
  const [acting, setActing] = useState(false)
  const [note, setNote] = useState('')

  // Already judged: the outcome and the reason, and no buttons. What was decided is the record.
  if (incident.status !== 'reported') {
    const st = incidentStatusOf(incident)
    return (
      <p className="mt-3 flex flex-wrap items-baseline gap-2 text-sm text-slate-600">
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.tone}`}>{st.label}</span>
        <span>{incident.review_note || 'No reason was given.'}</span>
      </p>
    )
  }

  if (!acting) {
    return (
      <div className="mt-3 flex flex-wrap gap-3">
        <Button size="sm" disabled={busy} onClick={() => onReview(incident, 'confirm', '')}>
          Confirm this happened
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setActing(true)}>
          Dismiss
        </Button>
      </div>
    )
  }

  return (
    <div className="mt-3 space-y-2 rounded-xl bg-slate-50 p-3">
      <label className="block text-sm font-medium">
        Why is this report being dismissed?
        <textarea rows={2} className="input mt-1" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {/* Required, and enforced in the database too — `review_incident` refuses without one. Dismissing
          somebody's account of what happened at their polling unit, with no word of explanation, is the
          single thing this workflow exists to make impossible. */}
      <p className="text-xs text-slate-500">
        Required. This is what the person who filed it, and anyone reading the record later, will see.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button size="sm" disabled={busy || note.trim().length < 3} onClick={() => onReview(incident, 'dismiss', note)}>
          Dismiss this report
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => { setActing(false); setNote('') }}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
