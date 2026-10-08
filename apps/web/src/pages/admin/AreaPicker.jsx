import { Input } from '../../components/ui/input'
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'

// Type two letters, pick a polling unit / ward / LGA. value = { id, label } | null.
export default function AreaPicker({ kind, value, onChange }) {
  const [q, setQ] = useState('')
  const [opts, setOpts] = useState([])

  useEffect(() => {
    const term = q.trim().replace(/[%,()*]/g, ' ')
    if (term.length < 2) { setOpts([]); return }
    const t = setTimeout(async () => {
      let res
      if (kind === 'pu') res = await supabase.from('polling_units').select('id,pu_code,name').or(`pu_code.ilike.%${term}%,name.ilike.%${term}%`).limit(8)
      else if (kind === 'ward') res = await supabase.from('wards').select('id,name,lgas(name)').ilike('name', `%${term}%`).limit(8)
      else res = await supabase.from('lgas').select('id,name,states(name)').ilike('name', `%${term}%`).limit(8)
      setOpts((res.data ?? []).map((o) => ({
        id: o.id,
        code: o.pu_code,
        label: kind === 'pu' ? `${o.pu_code} · ${o.name}` : kind === 'ward' ? `${o.name} · ${o.lgas?.name}` : `${o.name} · ${o.states?.name}`,
      })))
    }, 250)
    return () => clearTimeout(t)
  }, [q, kind])

  const noun = { pu: 'polling unit', ward: 'ward', lga: 'LGA' }[kind]
  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-300 px-3 py-2.5">
        <span className="text-sm">{value.label}</span>
        <button type="button" className="text-sm text-slate-600 underline" onClick={() => onChange(null)}>Change</button>
      </div>
    )
  }
  return (
    <div className="relative">
      <Input  placeholder={`Search ${noun}…`} value={q} onChange={(e) => setQ(e.target.value)} />
      {opts.length > 0 && (
        <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {opts.map((o) => (
            <li key={o.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => { onChange(o); setQ(''); setOpts([]) }}>{o.label}</button></li>
          ))}
        </ul>
      )}
    </div>
  )
}
