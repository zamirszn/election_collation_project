import { Input } from './ui/input'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const MODES = [
  ['all', 'Every polling unit'],
  ['state', 'Whole states'],
  ['lga', 'Specific LGAs'],
  ['ward', 'Specific wards'],
]

// Sets which areas an election covers. Pick one granularity, then add areas of that kind.
// value = { mode: 'all'|'state'|'lga'|'ward', areas: [{ level, id, label }] }.
export default function ScopePicker({ value, onChange }) {
  const scope = value ?? { mode: 'all', areas: [] }
  const { mode, areas } = scope
  const [q, setQ] = useState('')
  const [opts, setOpts] = useState([])

  useEffect(() => {
    const term = q.trim().replace(/[%,()*]/g, ' ')
    if (mode === 'all' || term.length < 2) { setOpts([]); return }
    const t = setTimeout(async () => {
      let res
      if (mode === 'state') res = await supabase.from('states').select('id,name').ilike('name', `%${term}%`).limit(8)
      else if (mode === 'lga') res = await supabase.from('lgas').select('id,name,states(name)').ilike('name', `%${term}%`).limit(8)
      else res = await supabase.from('wards').select('id,name,lgas(name,states(name))').ilike('name', `%${term}%`).limit(8)
      setOpts((res.data ?? []).map((o) => ({
        level: mode,
        id: o.id,
        label: mode === 'state' ? o.name
          : mode === 'lga' ? `${o.name} · ${o.states?.name}`
            : `${o.name} · ${o.lgas?.name}, ${o.lgas?.states?.name}`,
      })))
    }, 250)
    return () => clearTimeout(t)
  }, [q, mode])

  const pick = (m) => { setQ(''); setOpts([]); onChange({ mode: m, areas: [] }) }
  const add = (o) => {
    setQ(''); setOpts([])
    if (areas.some((a) => a.level === o.level && a.id === o.id)) return
    onChange({ mode, areas: [...areas, o] })
  }
  const drop = (o) => onChange({ mode, areas: areas.filter((a) => !(a.level === o.level && a.id === o.id)) })

  const noun = { state: 'state', lga: 'LGA', ward: 'ward' }[mode]

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {MODES.map(([m, label]) => (
          <button key={m} type="button" onClick={() => pick(m)} aria-pressed={mode === m}
            className={`rounded-full border px-3 py-1.5 text-sm ${mode === m ? 'border-ng bg-ng text-white' : 'border-slate-300'}`}>
            {label}
          </button>
        ))}
      </div>

      {mode === 'all' ? (
        <p className="mt-2 text-sm text-slate-600">This election covers every polling unit.</p>
      ) : (
        <>
          <div className="relative mt-2">
            <Input  placeholder={`Search ${noun}s to add…`} value={q} onChange={(e) => setQ(e.target.value)} />
            {opts.length > 0 && (
              <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                {opts.map((o) => (
                  <li key={o.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => add(o)}>{o.label}</button></li>
                ))}
              </ul>
            )}
          </div>

          {areas.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {areas.map((a) => (
                <li key={`${a.level}-${a.id}`} className="inline-flex items-center gap-1 rounded-full bg-ng-soft px-3 py-1 text-sm text-ng-dark">
                  {a.label}
                  <button type="button" className="px-1 text-base leading-none" aria-label={`Remove ${a.label}`} onClick={() => drop(a)}>×</button>
                </li>
              ))}
            </ul>
          )}

          {areas.length === 0 && (
            <p className="mt-2 text-sm text-amber-800">Pick at least one {noun}, or switch back to “Every polling unit”.</p>
          )}
        </>
      )}
    </div>
  )
}
