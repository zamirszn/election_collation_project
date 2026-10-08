import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { friendlyError } from '../../lib/messages'

// Where a polling unit sits: one select each for state, local government and ward, each filled from
// the one above it.
//
// Three selects rather than one search box over 565 wards, because the names repeat — there is a
// Ward 01 in most LGAs — and a list that says "Ward 01" four times is a list nobody can pick from
// without already knowing the answer.
//
// The whole chain is loaded one level at a time (48 states, then a handful of LGAs, then a handful of
// wards), so opening this form never pulls the register into the browser.
export default function WardPicker({ wardId, onChange, disabled }) {
  const [states, setStates] = useState([])
  const [lgas, setLgas] = useState([])
  const [wards, setWards] = useState([])
  const [stateId, setStateId] = useState('')
  const [lgaId, setLgaId] = useState('')
  const [err, setErr] = useState(null)

  useEffect(() => {
    supabase.from('states').select('id,name').order('name').then(({ data, error }) => {
      if (error) return setErr(friendlyError(error, 'load the states'))
      setStates(data ?? [])
    })
  }, [])

  // Where the unit is now. One query, because a ward carries its LGA and the LGA carries its state.
  useEffect(() => {
    if (!wardId) { setStateId(''); setLgaId(''); setWards([]); return }
    let live = true
    supabase.from('wards').select('id,lga_id,lgas(state_id)').eq('id', wardId).maybeSingle()
      .then(({ data, error }) => {
        if (!live) return
        if (error) return setErr(friendlyError(error, 'load where this polling unit is'))
        setLgaId(data?.lga_id ? String(data.lga_id) : '')
        setStateId(data?.lgas?.state_id ? String(data.lgas.state_id) : '')
      })
    return () => { live = false }
  }, [wardId])

  useEffect(() => {
    if (!stateId) { setLgas([]); return }
    supabase.from('lgas').select('id,name').eq('state_id', stateId).order('name')
      .then(({ data }) => setLgas(data ?? []))
  }, [stateId])

  useEffect(() => {
    if (!lgaId) { setWards([]); return }
    supabase.from('wards').select('id,name').eq('lga_id', lgaId).order('name')
      .then(({ data }) => setWards(data ?? []))
  }, [lgaId])

  const pickState = (v) => { setStateId(v); setLgaId(''); onChange(null) }
  const pickLga = (v) => { setLgaId(v); onChange(null) }

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm font-medium">State
          <select className="input mt-1" value={stateId} disabled={disabled}
            onChange={(e) => pickState(e.target.value)}>
            <option value="">Choose a state</option>
            {states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">Local government
          <select className="input mt-1" value={lgaId} disabled={disabled || !stateId}
            onChange={(e) => pickLga(e.target.value)}>
            <option value="">{stateId ? 'Choose a local government' : 'Choose a state first'}</option>
            {lgas.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">Ward
          <select className="input mt-1" value={wardId ?? ''} disabled={disabled || !lgaId}
            onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
            required>
            <option value="">{lgaId ? 'Choose a ward' : 'Choose a local government first'}</option>
            {wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-red-800">{err}</p>}
    </div>
  )
}
