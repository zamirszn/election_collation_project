import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { fmt, loadScopeForForm, scopeSummary } from '../../lib/areas'
import { friendlyError } from '../../lib/messages'
import ScopePicker from '../../components/ScopePicker'
import AdminPage, { Msg } from './AdminPage'

const TYPES = ['presidential', 'governorship', 'senatorial', 'house of representatives', 'state assembly', 'local government']
const BLANK = { name: '', election_type: 'governorship', election_date: '', public_pu_detail: 'verified', scope: { mode: 'all', areas: [] } }

export default function Elections() {
  const [rows, setRows] = useState(null)
  const [progress, setProgress] = useState({})
  const [scopes, setScopes] = useState({})
  const [form, setForm] = useState(null) // null | election fields (with id when editing)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [e, p, a] = await Promise.all([
      supabase.from('elections').select('*').order('election_date', { ascending: false }),
      supabase.from('reporting_progress').select('*'),
      supabase.from('election_areas').select('election_id,level,area_id'),
    ])
    if (e.error) setMsg({ bad: true, text: friendlyError(e.error, 'load the elections') })
    setRows(e.data ?? [])
    setProgress(Object.fromEntries((p.data ?? []).map((x) => [x.election_id, x])))
    const byElection = {}
    for (const r of a.data ?? []) (byElection[r.election_id] ??= []).push(r)
    setScopes(byElection)
  }, [])
  useEffect(() => { load() }, [load])

  const save = async (ev) => {
    ev.preventDefault(); setBusy(true); setMsg(null)
    const { scope, ...fields } = form
    const areas = scope?.areas ?? []
    if (scope?.mode !== 'all' && areas.length === 0) {
      setBusy(false)
      return setMsg({ bad: true, text: 'Choose at least one area, or set the scope to “Every polling unit”.' })
    }
    const payload = { name: fields.name.trim(), election_type: fields.election_type, election_date: fields.election_date || null, public_pu_detail: fields.public_pu_detail }
    let id = form.id
    if (id) {
      const { error } = await supabase.from('elections').update(payload).eq('id', id)
      if (error) { setBusy(false); return setMsg({ bad: true, text: friendlyError(error, 'save the election') }) }
    } else {
      const { data, error } = await supabase.from('elections').insert(payload).select('id').single()
      if (error) { setBusy(false); return setMsg({ bad: true, text: friendlyError(error, 'save the election') }) }
      id = data.id
    }
    const { error: scopeError } = await supabase.rpc('set_election_scope', {
      p_election: id,
      p_areas: areas.map((a) => ({ level: a.level, area_id: a.id })),
    })
    setBusy(false)
    if (scopeError) return setMsg({ bad: true, text: `The election was saved, but the areas it covers were not. ${friendlyError(scopeError, 'save the areas it covers')}` })
    setMsg({ text: form.id ? 'Election updated.' : 'Election created.' }); setForm(null); load()
  }

  const edit = async (e) => {
    setMsg(null)
    setForm({ ...e, scope: await loadScopeForForm(e.id) })
  }

  const setLock = async (e, locked) => {
    const ok = window.confirm(locked
      ? `Lock "${e.name}"?\n\nAgents will no longer be able to submit or change results, and officers will no longer be able to verify or flag. Admins can still unlock it.`
      : `Unlock "${e.name}"?\n\nAgents and officers will be able to change results again.`)
    if (!ok) return
    const { error } = await supabase.from('elections').update({ is_locked: locked }).eq('id', e.id)
    if (error) return setMsg({ bad: true, text: friendlyError(error, locked ? 'lock the election' : 'unlock the election') })
    setMsg({ text: locked ? `"${e.name}" is locked.` : `"${e.name}" is open.` }); load()
  }

  const remove = async (e) => {
    if (!window.confirm(`Delete "${e.name}"? This cannot be undone.`)) return
    const { error } = await supabase.from('elections').delete().eq('id', e.id)
    if (error) return setMsg({ bad: true, text: error.code === '23503' ? 'This election already has results, so it cannot be deleted. Lock it instead.' : friendlyError(error, 'delete the election') })
    setMsg({ text: 'Election deleted.' }); load()
  }

  const set = (k) => (ev) => setForm((f) => ({ ...f, [k]: ev.target.value }))

  return (
    <AdminPage title="Elections">
      <Msg msg={msg} />
      {!form && <Button className=" mt-3" onClick={() => setForm(BLANK)}>New election</Button>}

      {form && (
        <form onSubmit={save} className="mt-3 space-y-3 rounded-xl border border-slate-200 p-4">
          <h2 className="font-semibold">{form.id ? 'Edit election' : 'New election'}</h2>
          <label className="block text-sm font-medium">Name<Input className="mt-1" value={form.name} onChange={set('name')} required placeholder="e.g. Lagos Governorship 2027" /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium">Type
              <Input className="mt-1" list="election-types" value={form.election_type ?? ''} onChange={set('election_type')} />
              <datalist id="election-types">{TYPES.map((t) => <option key={t} value={t} />)}</datalist>
            </label>
            <label className="block text-sm font-medium">Date<Input type="date" className="mt-1" value={form.election_date ?? ''} onChange={set('election_date')} /></label>
          </div>
          <label className="block text-sm font-medium">Public polling unit pages show
            <select className="input mt-1" value={form.public_pu_detail} onChange={set('public_pu_detail')}>
              <option value="verified">Only results an officer has verified</option>
              <option value="all">All reported results (including not yet verified)</option>
            </select>
          </label>
          <div className="block text-sm font-medium">
            <span>Covers</span>
            <p className="mb-2 mt-1 text-sm font-normal text-slate-600">By-elections and re-runs usually cover only part of the country. Leave it as “Every polling unit” for a general election.</p>
            <ScopePicker value={form.scope} onChange={(scope) => setForm((f) => ({ ...f, scope }))} />
          </div>
          <div className="flex gap-2"><Button  disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button><Button type="button" variant="outline"  onClick={() => setForm(null)}>Cancel</Button></div>
        </form>
      )}

      {rows === null ? <p className="mt-6 text-slate-500">Loading…</p> : rows.length === 0 ? <p className="mt-6 text-slate-600">No elections yet.</p> : (
        <ul className="mt-6 space-y-3">
          {rows.map((e) => {
            const p = progress[e.id]
            return (
              <li key={e.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{e.name}</p>
                    <p className="text-sm text-slate-600">{[e.election_type, e.election_date].filter(Boolean).join(' · ')}</p>
                    {p && <p className="mt-1 text-sm text-slate-600">{fmt(p.reported_pus)} of {fmt(p.total_pus)} polling units reported · {fmt(p.verified_pus)} verified</p>}
                    <p className="text-sm text-slate-600">Covers: {scopeSummary(scopes[e.id])}</p>
                    <p className="text-sm text-slate-600">Public polling unit pages: {e.public_pu_detail === 'all' ? 'all reported results' : 'verified results only'}</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-sm ${e.is_locked ? 'bg-red-50 text-red-800' : 'bg-ng-soft text-ng-dark'}`}>{e.is_locked ? 'Locked' : 'Open'}</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button className={e.is_locked ? 'btn-ghost' : 'btn'} onClick={() => setLock(e, !e.is_locked)}>{e.is_locked ? 'Unlock election' : 'Lock election'}</button>
                  <Button variant="outline"  onClick={() => edit(e)}>Edit</Button>
                  <Button variant="outline"  onClick={() => remove(e)}>Delete</Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </AdminPage>
  )
}
