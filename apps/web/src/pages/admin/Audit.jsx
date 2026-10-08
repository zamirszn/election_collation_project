import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { friendlyError } from '../../lib/messages'
import AdminPage, { Msg } from './AdminPage'

const PAGE = 50
const TABLES = ['results', 'party_votes', 'result_images', 'elections', 'parties', 'profiles']
const ACTIONS = ['INSERT', 'UPDATE', 'DELETE', 'CREATE_USER', 'RESET_PASSWORD']
const short = (id) => (id && id.length > 12 ? id.slice(0, 8) : id)

// For updates show only what changed; for inserts and deletes show the row.
function Detail({ row }) {
  if (row.action === 'UPDATE' && row.old_data && row.new_data) {
    const keys = Object.keys(row.new_data).filter((k) => JSON.stringify(row.old_data[k]) !== JSON.stringify(row.new_data[k]))
    if (!keys.length) return <p className="text-slate-500">No field changed.</p>
    return <table className="text-xs"><tbody>{keys.map((k) => (
      <tr key={k}><td className="pr-3 font-medium">{k}</td><td className="pr-2 text-red-700 line-through">{JSON.stringify(row.old_data[k])}</td><td className="text-ng-dark">{JSON.stringify(row.new_data[k])}</td></tr>
    ))}</tbody></table>
  }
  const data = row.new_data ?? row.old_data
  return data ? <pre className="overflow-x-auto text-xs">{JSON.stringify(data, null, 2)}</pre> : <p className="text-slate-500">No details recorded.</p>
}

export default function Audit() {
  const [f, setF] = useState({ table: '', action: '', from: '', to: '', record: '' })
  const [page, setPage] = useState(0)
  const [rows, setRows] = useState(null)
  const [names, setNames] = useState({})
  const [open, setOpen] = useState(null)
  const [msg, setMsg] = useState(null)

  const load = useCallback(async () => {
    let q = supabase.from('audit_log').select('*').order('id', { ascending: false }).range(page * PAGE, page * PAGE + PAGE)
    if (f.table) q = q.eq('table_name', f.table)
    if (f.action) q = q.eq('action', f.action)
    if (f.record.trim()) q = q.eq('record_id', f.record.trim())
    if (f.from) q = q.gte('created_at', new Date(`${f.from}T00:00:00`).toISOString())
    if (f.to) q = q.lt('created_at', new Date(new Date(`${f.to}T00:00:00`).getTime() + 86400000).toISOString())
    const { data, error } = await q
    if (error) { setMsg({ bad: true, text: friendlyError(error, 'load the audit log') }); return setRows([]) }
    setMsg(null); setRows(data)
    const ids = [...new Set(data.map((r) => r.actor).filter(Boolean))].filter((id) => !names[id])
    if (ids.length) {
      const { data: ps } = await supabase.from('profiles').select('id,full_name,role').in('id', ids)
      setNames((n) => ({ ...n, ...Object.fromEntries((ps ?? []).map((p) => [p.id, `${p.full_name} (${p.role})`])) }))
    }
  }, [f, page]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])

  const set = (k) => (e) => { setF((s) => ({ ...s, [k]: e.target.value })); setPage(0) }

  return (
    <AdminPage title="Audit log">
      <p className="text-sm text-slate-600">Every change to results, party votes, photos, elections, parties and profiles is recorded here by the database. Entries cannot be edited or deleted from the app.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-5">
        <select className="input" value={f.table} onChange={set('table')} aria-label="Table"><option value="">All tables</option>{TABLES.map((t) => <option key={t}>{t}</option>)}</select>
        <select className="input" value={f.action} onChange={set('action')} aria-label="Action"><option value="">All actions</option>{ACTIONS.map((t) => <option key={t}>{t}</option>)}</select>
        <Input type="date"  value={f.from} onChange={set('from')} aria-label="From date" />
        <Input type="date"  value={f.to} onChange={set('to')} aria-label="To date" />
        <Input  placeholder="Record ID" value={f.record} onChange={set('record')} />
      </div>
      <Msg msg={msg} />
      {rows === null ? <p className="mt-4 text-slate-500">Loading…</p> : rows.length === 0 ? <p className="mt-4 text-slate-600">No entries match.</p> : (
        <>
          <ul className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200">
            {rows.slice(0, PAGE).map((r) => (
              <li key={r.id} className="p-3 text-sm">
                <button className="flex w-full flex-wrap items-baseline justify-between gap-2 text-left" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                  <span><span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium">{r.action}</span> <strong>{r.table_name}</strong> <span className="text-slate-500">{short(r.record_id)}</span></span>
                  <span className="text-slate-600">{new Date(r.created_at).toLocaleString()} · {names[r.actor] ?? (r.actor ? short(r.actor) : 'system')}{r.ip ? ` · ${r.ip}` : ''}</span>
                </button>
                {open === r.id && <div className="mt-2 rounded-lg bg-slate-50 p-3"><p className="mb-2 text-xs text-slate-500">Record ID: {r.record_id}</p><Detail row={r} /></div>}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <Button variant="outline"  disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Button>
            <Button variant="outline"  disabled={rows.length <= PAGE} onClick={() => setPage(page + 1)}>Older</Button>
          </div>
        </>
      )}
    </AdminPage>
  )
}
