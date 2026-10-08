import { useEffect, useState } from 'react'
import PollingUnitPicker from './PollingUnitPicker'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { CATEGORIES, SEVERITIES } from '../../lib/incidents'

function toInputDateTime(value) {
  if (!value) return ''
  const d = new Date(value)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export default function IncidentEditor({ incident, elections, onSave, busy }) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(null)

  useEffect(() => {
    if (!editing) return
    setForm({
      election_id: incident.election_id,
      polling_unit_id: incident.polling_unit_id,
      category: incident.category,
      severity: incident.severity,
      description: incident.description,
      occurred_at: toInputDateTime(incident.occurred_at),
      polling_unit: incident.polling_units ?? null,
    })
  }, [editing, incident])

  if (!editing) {
    return <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Edit incident</Button>
  }

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))
  const valid = form && form.description.trim().length >= 10 && form.polling_unit_id && form.election_id && form.occurred_at

  return (
    <div className="mt-4 rounded-2xl border-2 border-ng/30 bg-ng-soft/10 p-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <label className="block text-sm font-semibold">
          Election
          <select className="input mt-2 w-full" value={form.election_id} onChange={(e) => set('election_id', Number(e.target.value))}>
            {(elections ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold">
          When it happened
          <Input className="mt-2" type="datetime-local" value={form.occurred_at} onChange={(e) => set('occurred_at', e.target.value)} />
        </label>
        <label className="block text-sm font-semibold">
          Category
          <select className="input mt-2 w-full" value={form.category} onChange={(e) => set('category', e.target.value)}>
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold">
          Severity
          <select className="input mt-2 w-full" value={form.severity} onChange={(e) => set('severity', e.target.value)}>
            {SEVERITIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold lg:col-span-2">
          Polling unit
          <div className="mt-2"><PollingUnitPicker value={form.polling_unit} onPick={(pu) => setForm((f) => ({ ...f, polling_unit_id: pu?.id ?? null, polling_unit: pu ?? null }))} /></div>
        </label>
        <label className="block text-sm font-semibold lg:col-span-2">
          Incident description
          <textarea rows={5} className="input mt-2 w-full" value={form.description} onChange={(e) => set('description', e.target.value)} />
          <span className="mt-1 block text-xs font-normal text-slate-500">At least 10 characters.</span>
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button disabled={busy || !valid} onClick={async () => {
          const ok = await onSave(incident, form)
          if (ok) setEditing(false)
        }}>{busy ? 'Saving…' : 'Save changes'}</Button>
        <Button variant="outline" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
      </div>
    </div>
  )
}
