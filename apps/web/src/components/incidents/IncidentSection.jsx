import { useState } from 'react'
import { Button } from '../ui/button'
import ImageUploader from '../ImageUploader'
import { CATEGORIES } from '../../lib/incidents'

// Deliberately short: say what happened, optionally pick a type, optionally add one photo. That is
// all a person standing in a polling unit should have to do.
//
// The time is not asked for. It is taken from the device clock at the moment of sending, so a report
// is stamped with when it was filed rather than with whatever someone typed. (A report saved with no
// signal is stamped when it was written, not when it later reaches the server: the stamp is made
// here, before it is queued.)
//
// `onSubmit({ category, severity, description, occurredAt, images })` — the same shape as before, so
// the agent page, the officer's section and the admin page work unchanged. The database requires a
// category and a severity (13_incidents.sql), so when the dropdown is left alone the category is
// 'other' and the severity is its default, 'serious'.
export default function IncidentForm({ onSubmit, submitting, onCancel, submitLabel = 'Send this report' }) {
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [images, setImages] = useState([])

  const text = description.trim()
  // The database refuses a description under ten characters; saying so here means nobody finds out
  // from an error after pressing the button.
  const ready = text.length >= 10

  return (
    <form className="space-y-5" onSubmit={(e) => {
      e.preventDefault()
      if (!ready || submitting) return
      onSubmit({
        category: category || 'other',
        severity: 'serious',
        description: text,
        occurredAt: new Date().toISOString(),
        images,
      })
    }}>
      <label className="block text-sm font-medium">
        What happened?
        <textarea rows={5} className="input mt-1" value={description}
          onChange={(e) => setDescription(e.target.value)} required
          placeholder="Write what you saw, in your own words." />
        {text.length > 0 && text.length < 10 && (
          <span className="mt-1 block text-xs text-amber-700">
            A few more words — {10 - text.length} more character{10 - text.length === 1 ? '' : 's'}.
          </span>
        )}
      </label>

      <label className="block text-sm font-medium">
        Type of incident <span className="font-normal text-slate-500">— optional</span>
        <select className="input mt-1" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Not sure / skip</option>
          {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </label>

      <div>
        <p className="text-sm font-medium">Photo <span className="font-normal text-slate-500">— optional</span></p>
        <div className="mt-2">
          <ImageUploader images={images} onChange={setImages} disabled={submitting} max={1} />
        </div>
      </div>

      <p className="text-xs text-slate-500">The date and time are recorded automatically.</p>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="destructive" size="lg" className="font-semibold" disabled={!ready || submitting}>
          {submitting ? 'Sending…' : submitLabel}
        </Button>
        {onCancel && <Button type="button" variant="outline" size="lg" disabled={submitting} onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  )
}