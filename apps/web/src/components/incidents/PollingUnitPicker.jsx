import { useEffect, useState } from 'react'
import { Input } from '../ui/input'
import { supabase } from '../../lib/supabase'

// Find any polling unit by name or PU code. Used by the console so an administrator can record an
// incident at a unit without first having to navigate to that unit's page.
//
// `onPick(pu)` receives { id, pu_code, name, wards(...) }. `value` is the currently chosen unit (or
// null); when set, the picker shows it with a "Change" button instead of the search box.
export default function PollingUnitPicker({ value, onPick }) {
  const [q, setQ] = useState('')
  const [opts, setOpts] = useState([])
  const [searching, setSearching] = useState(false)

  useEffect(() => {
    // Strip characters that have meaning inside a PostgREST `or(...)` filter.
    const term = q.trim().replace(/[%,()*]/g, ' ').trim()
    if (term.length < 2) { setOpts([]); return }
    let cancelled = false
    setSearching(true)
    const t = setTimeout(async () => {
      const { data } = await supabase.from('polling_units')
        .select('id,pu_code,name,wards(name,lgas(name,states(name)))')
        .or(`name.ilike.%${term}%,pu_code.ilike.%${term}%`)
        .order('pu_code').limit(10)
      if (cancelled) return
      setOpts(data ?? []); setSearching(false)
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [q])

  const where = (pu) => [pu.wards?.name, pu.wards?.lgas?.name, pu.wards?.lgas?.states?.name].filter(Boolean).join(', ')

  if (value) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
        <div>
          <p className="font-semibold">{value.name}</p>
          <p className="text-sm text-slate-600">{value.pu_code}{where(value) && ` · ${where(value)}`}</p>
        </div>
        <button type="button" className="text-sm text-ng-dark underline" onClick={() => { setQ(''); onPick(null) }}>Change</button>
      </div>
    )
  }

  return (
    <div className="relative">
      <Input placeholder="Search by polling unit name or PU code…" value={q} onChange={(e) => setQ(e.target.value)} />
      {searching && <p className="mt-1 text-xs text-slate-500">Searching…</p>}
      {opts.length > 0 && (
        <ul className="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {opts.map((o) => (
            <li key={o.id}>
              <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                onClick={() => { setQ(''); setOpts([]); onPick(o) }}>
                <span className="font-medium">{o.name}</span>
                <span className="block text-xs text-slate-500">{o.pu_code} · {where(o)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!searching && q.trim().length >= 2 && opts.length === 0 && (
        <p className="mt-1 text-xs text-slate-500">No polling unit matches that.</p>
      )}
    </div>
  )
}