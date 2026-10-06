import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { friendlyError } from '../../lib/messages'
import AdminPage, { Msg } from './AdminPage'

const BLANK = { acronym: '', name: '', color: '#64748b', logo_url: '' }
const TYPES = ['image/png', 'image/jpeg', 'image/webp']

const Badge = ({ p }) => p.logo_url
  ? <img src={p.logo_url} alt="" className="h-10 w-10 object-contain" />
  : <span className="flex h-10 w-10 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: p.color || '#475569' }}>{p.acronym.slice(0, 4)}</span>

export default function Parties() {
  const [rows, setRows] = useState(null)
  const [form, setForm] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('parties').select('*').order('acronym')
    if (error) setMsg({ bad: true, text: friendlyError(error, 'load the parties') })
    setRows(data ?? [])
  }, [])
  useEffect(() => { load() }, [load])

  const set = (k) => (ev) => setForm((f) => ({ ...f, [k]: ev.target.value }))

  const upload = async (file) => {
    if (!file) return
    if (!TYPES.includes(file.type)) return setMsg({ bad: true, text: 'Use a PNG, JPEG or WebP image.' })
    if (file.size > 512 * 1024) return setMsg({ bad: true, text: 'The logo must be under 512 KB.' })
    setBusy(true); setMsg(null)
    const ext = file.type.split('/')[1].replace('jpeg', 'jpg')
    const path = `${(form.acronym || 'party').toLowerCase().replace(/[^a-z0-9]/g, '')}-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('party-logos').upload(path, file, { contentType: file.type })
    setBusy(false)
    if (error) return setMsg({ bad: true, text: friendlyError(error, 'upload the logo') })
    setForm((f) => ({ ...f, logo_url: supabase.storage.from('party-logos').getPublicUrl(path).data.publicUrl }))
  }

  const save = async (ev) => {
    ev.preventDefault(); setBusy(true); setMsg(null)
    const payload = { acronym: form.acronym.trim().toUpperCase(), name: form.name.trim(), color: form.color || null, logo_url: form.logo_url || null }
    const { error } = form.id ? await supabase.from('parties').update(payload).eq('id', form.id) : await supabase.from('parties').insert(payload)
    setBusy(false)
    if (error) return setMsg({ bad: true, text: error.code === '23505' ? 'A party with that acronym already exists.' : friendlyError(error, 'save the party') })
    setMsg({ text: 'Party saved.' }); setForm(null); load()
  }

  const remove = async (p) => {
    if (!window.confirm(`Delete ${p.acronym}? This cannot be undone.`)) return
    const { error } = await supabase.from('parties').delete().eq('id', p.id)
    if (error) return setMsg({ bad: true, text: error.code === '23503' ? `${p.acronym} already has votes recorded, so it cannot be deleted.` : friendlyError(error, `delete ${p.acronym}`) })
    setMsg({ text: `${p.acronym} deleted.` }); load()
  }

  return (
    <AdminPage title="Parties">
      <p className="text-sm text-slate-600">Parties appear on every agent's result form and on the public dashboard. Add all parties before agents start submitting.</p>
      <Msg msg={msg} />
      {!form && <Button className=" mt-3" onClick={() => setForm(BLANK)}>Add party</Button>}

      {form && (
        <form onSubmit={save} className="mt-3 space-y-3 rounded-xl border border-slate-200 p-4">
          <h2 className="font-semibold">{form.id ? `Edit ${form.acronym}` : 'Add party'}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-sm font-medium">Acronym<Input className="mt-1 uppercase" value={form.acronym} onChange={set('acronym')} required maxLength={12} /></label>
            <label className="block text-sm font-medium sm:col-span-2">Full name<Input className="mt-1" value={form.name} onChange={set('name')} required /></label>
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <label className="block text-sm font-medium">Colour<input type="color" className="mt-1 block h-12 w-20 rounded-lg border border-slate-300" value={form.color || '#64748b'} onChange={set('color')} /></label>
            <label className="block text-sm font-medium">Logo (PNG, JPEG or WebP, under 512 KB)
              <input type="file" accept={TYPES.join(',')} className="mt-1 block text-sm" onChange={(e) => upload(e.target.files[0])} />
            </label>
            <span className="flex items-center gap-2 text-sm text-slate-600"><Badge p={{ ...form, acronym: form.acronym || '?' }} />Preview{form.logo_url && <button type="button" className="underline" onClick={() => setForm((f) => ({ ...f, logo_url: '' }))}>Remove logo</button>}</span>
          </div>
          <p className="text-xs text-slate-500">PNG, JPEG or WebP, up to 512 KB.</p>
          <div className="flex gap-2"><Button  disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button><Button type="button" variant="outline"  onClick={() => setForm(null)}>Cancel</Button></div>
        </form>
      )}

      {rows === null ? <p className="mt-6 text-slate-500">Loading…</p> : rows.length === 0 ? <p className="mt-6 text-slate-600">No parties yet.</p> : (
        <ul className="mt-6 divide-y divide-slate-200 rounded-xl border border-slate-200">
          {rows.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <span className="flex items-center gap-3"><Badge p={p} /><span><span className="block font-semibold">{p.acronym}</span><span className="text-sm text-slate-600">{p.name}</span></span></span>
              <span className="flex gap-2"><Button variant="outline"  onClick={() => { setMsg(null); setForm({ ...p, logo_url: p.logo_url ?? '' }) }}>Edit</Button><Button variant="outline"  onClick={() => remove(p)}>Delete</Button></span>
            </li>
          ))}
        </ul>
      )}
    </AdminPage>
  )
}
