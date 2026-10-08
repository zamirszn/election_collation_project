import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import WardPicker from '../../components/admin/WardPicker'
import AdminPage, { Msg } from './AdminPage'
import { supabase } from '../../lib/supabase'
import { friendlyError } from '../../lib/messages'
import { fmt } from '../../lib/areas'

// One polling unit, and the place to change it or remove it.
//
// The list on `/admin/polling-units` is for finding a unit; this page is for correcting one. Before
// it, the only way to fix a misspelled name or a wrong register was to re-import the CSV row, which
// meant holding the whole file to change one field.
//
// The ward chain is read in the same query as the unit (`wards` nests its LGA, which nests its state)
// so the page never states where a unit sits from a second source that could disagree with it.

const COLS = 'id,pu_code,name,registered_voters,ward_id,wards(id,name,lgas(id,name,states(id,name)))'

const BLANK = { pu_code: '', name: '', registered_voters: '', ward_id: null }

// "Ward 01 · Ikeja · Lagos", with whatever part is missing simply left out.
const place = (pu) => [pu?.wards?.name, pu?.wards?.lgas?.name, pu?.wards?.lgas?.states?.name].filter(Boolean).join(' · ')

export default function PollingUnit() {
  const { id: idRaw } = useParams()
  const id = Number(idRaw)
  const nav = useNavigate()

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState(null)
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [unit, recorded] = await Promise.all([
      supabase.from('polling_units').select(COLS).eq('id', id).maybeSingle(),
      // Deleting a unit that has results is refused by the database, so the page asks first and can
      // say why up front rather than offering a button that only ever fails.
      supabase.from('results').select('id', { count: 'exact', head: true }).eq('polling_unit_id', id),
    ])
    const failed = unit.error ?? recorded.error
    if (failed) {
      setErr(friendlyError(failed, 'load this polling unit'))
      setLoading(false)
      return
    }
    setErr(null)
    setData({ pu: unit.data, results: recorded.count ?? 0 })
    setLoading(false)
  }, [id])
  useEffect(() => { load() }, [load])

  const pu = data?.pu
  const results = data?.results ?? 0

  const startEdit = () => {
    setMsg(null)
    setForm({
      pu_code: pu.pu_code ?? '',
      name: pu.name ?? '',
      registered_voters: pu.registered_voters == null ? '' : String(pu.registered_voters),
      ward_id: pu.ward_id ?? null,
    })
  }

  const save = async (ev) => {
    ev.preventDefault(); setBusy(true); setMsg(null)
    const code = form.pu_code.trim().toUpperCase()
    const { error } = await supabase.from('polling_units').update({
      ward_id: form.ward_id,
      pu_code: code,
      name: form.name.trim(),
      registered_voters: form.registered_voters === '' ? null : Number(form.registered_voters),
    }).eq('id', id)
    setBusy(false)
    if (error) {
      return setMsg({ bad: true, text: error.code === '23505'
        ? `The code ${code} is already used by another polling unit.`
        : friendlyError(error, 'save this polling unit') })
    }
    setForm(null); setMsg({ text: 'Saved.' }); load()
  }

  const remove = async () => {
    if (!window.confirm(`Delete ${pu.pu_code} — ${pu.name}? This cannot be undone.`)) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('polling_units').delete().eq('id', id)
    setBusy(false)
    if (error) {
      return setMsg({ bad: true, text: error.code === '23503'
        ? 'This polling unit has results recorded against it, so it cannot be deleted.'
        : friendlyError(error, 'delete this polling unit') })
    }
    nav('/admin/polling-units')
  }

  return (
    <AdminPage title={pu?.name ?? 'Polling unit'} subtitle={pu ? [pu.pu_code, place(pu)].filter(Boolean).join(' · ') : undefined}
      actions={pu && !form && (
        <span className="flex gap-2">
          <Button onClick={startEdit}>Edit</Button>
          <Button variant="outline" onClick={remove} disabled={busy || results > 0}
            title={results > 0 ? 'This polling unit has results recorded against it.' : undefined}>
            Delete
          </Button>
        </span>
      )}>
      <Link to="/admin/polling-units" className="text-sm text-slate-600 underline">← All polling units</Link>

      {err && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {err}{' '}
          <button type="button" className="underline" onClick={load}>Try again</button>
        </p>
      )}
      {loading && !data && <p className="mt-6 text-slate-500">Loading…</p>}

      {data && !pu && (
        <p className="mt-6 rounded-xl border border-slate-200 p-6">
          <span className="font-semibold">This polling unit no longer exists.</span>
          <span className="mt-1 block text-slate-600">
            It may have been deleted or moved.{' '}
            <Link to="/admin/polling-units" className="underline">Back to the list</Link>.
          </span>
        </p>
      )}

      <Msg msg={msg} />

      {pu && (
        <>
          <div className="mt-4 max-w-2xl overflow-hidden rounded-2xl border border-slate-200">
            <table className="w-full text-sm">
              <caption className="sr-only">What is recorded for this polling unit</caption>
              <tbody>
                <Row label="Code" value={<span className="font-mono">{pu.pu_code}</span>} />
                <Row label="Name" value={pu.name} />
                <Row label="Ward" value={pu.wards?.name ?? 'Not set'} />
                <Row label="Local government" value={pu.wards?.lgas?.name ?? 'Not set'} />
                <Row label="State" value={pu.wards?.lgas?.states?.name ?? 'Not set'} />
                {/* Not "0" where the register was never published: a zero reads as a register of
                    nobody, which is a different and much more alarming fact. */}
                <Row label="Registered voters"
                  value={pu.registered_voters == null ? 'Not published' : fmt(pu.registered_voters)} />
                <Row label="Results recorded" value={fmt(results)} />
              </tbody>
            </table>
          </div>

          {results > 0 && (
            <p className="mt-3 max-w-2xl rounded-xl bg-slate-100 p-3 text-sm text-slate-700">
              {results === 1 ? 'One result is' : `${fmt(results)} results are`} recorded against this polling unit,
              so it cannot be deleted. Remove those results first, or move the unit to the right ward instead.
            </p>
          )}

          {form && (
            <form onSubmit={save} className="mt-6 max-w-2xl space-y-3 rounded-2xl border border-slate-200 p-4">
              <h2 className="font-semibold">Edit this polling unit</h2>
              <WardPicker wardId={form.ward_id} disabled={busy} onChange={(ward_id) => setForm((f) => ({ ...f, ward_id }))} />
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm font-medium">Code
                  <Input className="mt-1 font-mono uppercase" value={form.pu_code} maxLength={32} required
                    onChange={(e) => setForm((f) => ({ ...f, pu_code: e.target.value }))} />
                </label>
                <label className="block text-sm font-medium sm:col-span-2">Name
                  <Input className="mt-1" value={form.name} required
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
                </label>
              </div>
              <label className="block text-sm font-medium sm:max-w-xs">Registered voters
                <Input className="mt-1" inputMode="numeric" pattern="[0-9]*" value={form.registered_voters}
                  placeholder="Leave blank if not published"
                  onChange={(e) => setForm((f) => ({ ...f, registered_voters: e.target.value }))} />
              </label>
              {/* Moving a unit between wards after results exist is a listed risk in the PRD (§12):
                  the results stay attached to this unit, so the totals of both wards move with it. */}
              {results > 0 && form.ward_id !== pu.ward_id && (
                <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  This unit already has results. Moving it to another ward moves those results with it.
                </p>
              )}
              <div className="flex gap-2">
                <Button disabled={busy || !form.ward_id}>{busy ? 'Saving…' : 'Save changes'}</Button>
                <Button type="button" variant="ghost" onClick={() => { setForm(null); setMsg(null) }}>Cancel</Button>
              </div>
            </form>
          )}

          {!form && (
            <p className="mt-6 text-sm text-slate-600">
              {results > 0 ? 'Look at this unit’s results in the ' : 'See where this unit sits in the '}
              <Link to="/admin/results" className="underline">situation room</Link>.
            </p>
          )}
        </>
      )}
    </AdminPage>
  )
}

function Row({ label, value }) {
  return (
    <tr className="border-b border-slate-100 last:border-0">
      <th scope="row" className="w-1/2 px-3 py-2 text-left font-normal text-slate-600">{label}</th>
      <td className="px-3 py-2 text-right font-medium">{value}</td>
    </tr>
  )
}
