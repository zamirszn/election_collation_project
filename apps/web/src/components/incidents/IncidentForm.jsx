import { useState } from 'react'
import { Button } from '../ui/button'
import ImageUploader from '../ImageUploader'
import { CATEGORIES, SEVERITIES } from '../../lib/incidents'

// The fields of an incident, in one place because two very different screens ask for them: an agent
// standing in a polling unit with no signal, and an officer writing down what they saw on a visit.
// What happens to the answer afterwards — queued on the phone, or sent straight to the database — is
// the caller's business. This only collects it.
//
// `onSubmit({ category, severity, description, occurredAt, images })`, the same shape either way,
// which is the point: a report filed by an agent and one filed by an officer are the same kind of row
// and are read side by side in the console.
//
// The photos come from `ImageUploader` — camera, several at a time, downscaled and hashed by
// lib/images.js. There is no second photo path in this feature.

// A datetime-local input wants the *browser's* wall clock, not UTC. `toISOString()` would show an
// agent in Lagos a time an hour out and, worse, file the report against it.
function localNow() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export default function IncidentForm({ onSubmit, submitting, onCancel, submitLabel = 'File this report' }) {
  const [category, setCategory] = useState('')
  const [severity, setSeverity] = useState('serious')
  const [description, setDescription] = useState('')
  const [occurredAt, setOccurredAt] = useState(localNow)
  const [images, setImages] = useState([])

  const words = description.trim()
  // The database refuses a description under ten characters (13_incidents.sql). Saying so here means an
  // agent finds out before they press the button, rather than from an error.
  const ready = Boolean(category) && words.length >= 10

  return (
    <form className="space-y-6" onSubmit={(e) => {
      e.preventDefault()
      if (!ready || submitting) return
      onSubmit({
        category,
        severity,
        description: words,
        // `new Date('2026-10-08T14:30')` is local time, which is what the input meant.
        occurredAt: new Date(occurredAt).toISOString(),
        images,
      })
    }}>
      <label className="block text-sm font-medium">
        What happened?
        <select className="input mt-1" value={category} onChange={(e) => setCategory(e.target.value)} required>
          <option value="">Choose one…</option>
          {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </label>

      {/* Three options with a sentence each, as radios rather than a select: the difference between
          "minor" and "serious" is the thing a person is most likely to get wrong, and a dropdown shows
          one line at a time. */}
      <fieldset>
        <legend className="text-sm font-medium">How serious was it?</legend>
        <div className="mt-1 space-y-2">
          {SEVERITIES.map((s) => (
            <label key={s.value}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${severity === s.value ? 'border-ng bg-ng-soft' : 'border-slate-200'}`}>
              <input type="radio" name="severity" className="mt-1" value={s.value}
                checked={severity === s.value} onChange={() => setSeverity(s.value)} />
              <span>
                <span className="block text-sm font-medium">{s.label}</span>
                <span className="block text-xs text-slate-600">{s.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="block text-sm font-medium">
        When did it happen?
        <input type="datetime-local" className="input mt-1" value={occurredAt}
          onChange={(e) => setOccurredAt(e.target.value)} required />
      </label>

      <label className="block text-sm font-medium">
        What did you see?
        <textarea rows={5} className="input mt-1" value={description}
          onChange={(e) => setDescription(e.target.value)} required
          placeholder="Who was involved, what they did, and what happened as a result." />
        <span className={`mt-1 block text-xs ${words.length > 0 && words.length < 10 ? 'text-amber-700' : 'text-slate-500'}`}>
          {words.length < 10
            ? `A sentence at least — ${10 - words.length} more character${10 - words.length === 1 ? '' : 's'}.`
            : 'Enough to be read by someone who was not there.'}
        </span>
      </label>

      <div>
        <p className="text-sm font-medium">Photographs <span className="font-normal text-slate-500">— if you have any</span></p>
        <p className="mt-0.5 text-xs text-slate-500">
          Of the scene, the materials, or the result sheet. Anything that shows what you are describing.
        </p>
        <div className="mt-2">
          <ImageUploader images={images} onChange={setImages} disabled={submitting} />
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={!ready || submitting}>
          {submitting ? 'Filing…' : submitLabel}
        </Button>
        {onCancel && <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  )
}
