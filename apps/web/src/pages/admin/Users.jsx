import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { readSheetFile, downloadSheet, SHEET_ACCEPT, FILE_ERROR } from '../../lib/sheetFile'
import SheetDownload from '../../components/admin/SheetDownload'
import { normalizePhone, isValidPhone } from '../../lib/phone'
import { adminUsers, createUsers } from '../../lib/adminApi'
import { fmt } from '../../lib/areas'
import { friendlyError } from '../../lib/messages'
import AdminPage, { Msg } from './AdminPage'
import AreaPicker from './AreaPicker'

const ROLES = { agent: 'Polling unit agent', ward_officer: 'Ward officer', lga_officer: 'LGA officer', admin: 'Admin' }
const KIND = { agent: 'pu', ward_officer: 'ward', lga_officer: 'lga' }
const PAGE = 25
const AGENT_COLS = ['full_name', 'phone', 'email', 'pu_code', 'password']

const randomPassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint32Array(12)), (n) => chars[n % chars.length]).join('')
}
const assignment = (u) => u.polling_units ? `${u.polling_units.pu_code} · ${u.polling_units.name}` : u.wards ? `Ward: ${u.wards.name}` : u.lgas ? `LGA: ${u.lgas.name}` : '—'

// ---------- Add one user ----------
function AddUser({ onDone }) {
  const [f, setF] = useState({ role: 'agent', full_name: '', email: '', phone: '', password: '' })
  const [area, setArea] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault(); setMsg(null)
    if (f.role !== 'admin' && !area) return setMsg({ bad: true, text: 'Choose where this person works.' })
    setBusy(true)
    const row = { ...f, pu_code: f.role === 'agent' ? area?.code : undefined, ward_id: f.role === 'ward_officer' ? area?.id : undefined, lga_id: f.role === 'lga_officer' ? area?.id : undefined }
    try {
      const [r] = await createUsers([row])
      if (!r.ok) setMsg({ bad: true, text: r.error })
      else { setMsg({ text: `${f.full_name} can now log in with ${f.email || normalizePhone(f.phone)} and the password you set. Share it privately.` }); setF({ role: f.role, full_name: '', email: '', phone: '', password: '' }); setArea(null); onDone() }
    } catch (err) { setMsg({ bad: true, text: friendlyError(err, 'create the user') }) }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-slate-200 p-4">
      <h2 className="font-semibold">Add a user</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium">Role
          <select className="input mt-1" value={f.role} onChange={(e) => { set('role')(e); setArea(null) }}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="block text-sm font-medium">Full name<Input className="mt-1" value={f.full_name} onChange={set('full_name')} required /></label>
        <label className="block text-sm font-medium">Email<Input type="email" className="mt-1" value={f.email} onChange={set('email')} /></label>
        <label className="block text-sm font-medium">Phone<Input className="mt-1" value={f.phone} onChange={set('phone')} placeholder="08012345678" /></label>
      </div>
      <p className="text-xs text-slate-500">Give an email, a phone number, or both. Phone login needs the Phone provider enabled in Supabase.</p>
      {f.role !== 'admin' && <div><span className="text-sm font-medium">Works at</span><div className="mt-1"><AreaPicker kind={KIND[f.role]} value={area} onChange={setArea} /></div></div>}
      <div className="flex items-end gap-2">
        <label className="block flex-1 text-sm font-medium">Temporary password (8+ characters)<Input className="mt-1 font-mono" value={f.password} onChange={set('password')} required minLength={8} /></label>
        <Button type="button" variant="outline"  onClick={() => setF((s) => ({ ...s, password: randomPassword() }))}>Generate</Button>
      </div>
      <Button  disabled={busy}>{busy ? 'Creating…' : 'Create user'}</Button>
      <Msg msg={msg} />
    </form>
  )
}

// ---------- Import agents from CSV ----------
function ImportAgents({ onDone }) {
  const [rows, setRows] = useState(null)
  const [fatal, setFatal] = useState('')
  const [prog, setProg] = useState(null)
  const [outcome, setOutcome] = useState(null)

  const onFile = async (file) => {
    setRows(null); setFatal(''); setOutcome(null)
    if (!file) return
    let headers, raw
    try {
      const sheets = await readSheetFile(file)
      // The first tab that has the columns this form needs; a workbook whose first tab is a title page
      // then imports from the tab that holds the agents.
      const sheet = sheets.find((s) => ['full_name', 'pu_code', 'password'].every((h) => s.headers.includes(h))) ?? sheets[0]
      ;({ headers, rows: raw } = sheet)
    } catch (e) {
      return setFatal(FILE_ERROR[e.message] ?? friendlyError(e, 'read that file'))
    }
    const missing = ['full_name', 'pu_code', 'password'].filter((h) => !headers.includes(h))
    if (missing.length) return setFatal(`Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Expected: ${AGENT_COLS.join(', ')}.`)

    // Which polling unit codes exist?
    const codes = [...new Set(raw.map((r) => r.pu_code).filter(Boolean))]
    const known = new Set()
    for (let i = 0; i < codes.length; i += 200) {
      const { data } = await supabase.from('polling_units').select('pu_code').in('pu_code', codes.slice(i, i + 200))
      data?.forEach((d) => known.add(d.pu_code))
    }
    const seen = new Set()
    setRows(raw.map((r) => {
      const e = []
      const phone = normalizePhone(r.phone); const email = (r.email ?? '').toLowerCase()
      if (!r.full_name) e.push('name is empty')
      if (!email && !phone) e.push('needs an email or a phone')
      if (phone && !isValidPhone(phone)) e.push('phone looks invalid')
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) e.push('email looks invalid')
      if (!known.has(r.pu_code)) e.push(`unknown polling unit "${r.pu_code}"`)
      if ((r.password ?? '').length < 8) e.push('password under 8 characters')
      for (const key of [email, phone].filter(Boolean)) { if (seen.has(key)) e.push(`${key} appears twice in this file`); seen.add(key) }
      return { ...r, role: 'agent', phone, email, error: e.join('; ') }
    }))
  }

  const run = async () => {
    const valid = rows.filter((r) => !r.error)
    try {
      const results = await createUsers(valid.map(({ _line, error, ...u }) => u), (done, total) => setProg({ done, total }))
      const failed = valid.map((r, i) => ({ r, res: results[i] })).filter((x) => !x.res?.ok)
      setOutcome({ ok: valid.length - failed.length, failed })
      if (valid.length - failed.length) onDone()
    } catch (err) { setOutcome({ ok: 0, failed: [], fatal: friendlyError(err, 'create the agents') }) }
    setProg(null); setRows(null)
  }

  const bad = rows?.filter((r) => r.error) ?? []
  const good = rows?.length ? rows.length - bad.length : 0

  return (
    <section className="rounded-xl border border-slate-200 p-4">
      <h2 className="font-semibold">Import agents from a spreadsheet</h2>
      <p className="mt-1 text-sm text-slate-600">Columns: <code>{AGENT_COLS.join(', ')}</code>. Each agent needs an email or a phone, and the polling unit must already exist. A .csv works too.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <input type="file" accept={SHEET_ACCEPT} className="text-sm" onChange={(e) => onFile(e.target.files[0])} />
        <button className="text-sm underline" onClick={() => downloadSheet({ filename: 'agents_template', sheetName: 'Agents', rows: [AGENT_COLS, ['Ada Obi', '08012345678', 'ada@example.com', '25-10-01-001', 'ChangeMe123!']] })}>Download template</button>
      </div>
      {fatal && <Msg msg={{ bad: true, text: fatal }} />}
      {rows && (
        <div className="mt-3 text-sm">
          <p><strong>{fmt(good)}</strong> ready to create{bad.length > 0 && <>, <strong className="text-red-700">{fmt(bad.length)}</strong> with problems (these will be skipped)</>}.</p>
          {bad.length > 0 && <ul className="mt-2 list-disc rounded-lg bg-red-50 p-3 pl-8 text-red-800">{bad.slice(0, 10).map((r) => <li key={r._line}>Line {r._line} ({r.full_name || 'no name'}): {r.error}</li>)}{bad.length > 10 && <li>…and {bad.length - 10} more</li>}</ul>}
          {good > 0 && <Button className=" mt-3" onClick={run} disabled={!!prog}>{prog ? `Creating ${prog.done} of ${prog.total}…` : `Create ${fmt(good)} agents`}</Button>}
        </div>
      )}
      {outcome?.fatal && <Msg msg={{ bad: true, text: outcome.fatal }} />}
      {outcome && !outcome.fatal && (
        <div className="mt-3 text-sm">
          <Msg msg={{ text: `${fmt(outcome.ok)} agents created.` }} />
          {outcome.failed.length > 0 && (
            <div className="mt-2 rounded-lg bg-red-50 p-3 text-red-800">
              <p className="font-medium">{outcome.failed.length} could not be created:</p>
              <ul className="mt-1 list-disc pl-5">{outcome.failed.slice(0, 10).map(({ r, res }) => <li key={r._line}>{r.full_name}: {res?.error ?? 'not processed'}</li>)}</ul>
              <button className="mt-2 underline" onClick={() => downloadSheet({ filename: 'agents_failed', sheetName: 'Not created', rows: [[...AGENT_COLS, 'reason'], ...outcome.failed.map(({ r, res }) => [r.full_name, r.phone, r.email, r.pu_code, r.password, res?.error ?? ''])] })}>Download failed rows</button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

// ---------- One person in the list ----------
function UserRow({ u, me, onChanged, setMsg }) {
  const [edit, setEdit] = useState(false)
  const [role, setRole] = useState(u.role)
  const [area, setArea] = useState(null)
  const isMe = u.id === me

  const toggleDisabled = async () => {
    if (!window.confirm(u.disabled ? `Re-enable ${u.full_name}?` : `Disable ${u.full_name}? They will lose access immediately.`)) return
    const { error } = await supabase.from('profiles').update({ disabled: !u.disabled }).eq('id', u.id)
    if (error) return setMsg({ bad: true, text: friendlyError(error, u.disabled ? 're-enable this account' : 'disable this account') })
    setMsg({ text: u.disabled ? `${u.full_name} re-enabled.` : `${u.full_name} disabled.` }); onChanged()
  }
  const resetPw = async () => {
    const pw = window.prompt(`New password for ${u.full_name} (8+ characters):`, randomPassword())
    if (!pw) return
    try { await adminUsers({ action: 'reset_password', user_id: u.id, password: pw }); setMsg({ text: `Password changed for ${u.full_name}. Share it privately.` }) }
    catch (err) { setMsg({ bad: true, text: friendlyError(err, 'change the password') }) }
  }
  const saveEdit = async () => {
    const roleChanged = role !== u.role
    if (role !== 'admin' && roleChanged && !area) return setMsg({ bad: true, text: 'Choose where this person works.' })
    const patch = { role }
    if (role === 'admin') Object.assign(patch, { polling_unit_id: null, ward_id: null, lga_id: null })
    else if (area) Object.assign(patch, {
      polling_unit_id: role === 'agent' ? area.id : null,
      ward_id: role === 'ward_officer' ? area.id : null,
      lga_id: role === 'lga_officer' ? area.id : null,
    })
    const { error } = await supabase.from('profiles').update(patch).eq('id', u.id)
    if (error) return setMsg({ bad: true, text: friendlyError(error, 'save this person') })
    setEdit(false); setArea(null); setMsg({ text: `${u.full_name} updated.` }); onChanged()
  }

  return (
    <li className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{u.full_name} {u.disabled && <span className="ml-1 rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-800">Disabled</span>}{isMe && <span className="ml-1 text-xs text-slate-500">(you)</span>}</p>
          <p className="text-sm text-slate-600">{ROLES[u.role]} · {assignment(u)}</p>
          <p className="text-sm text-slate-600">{[u.email, u.phone].filter(Boolean).join(' · ') || 'No contact details stored'}</p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <Button variant="outline" className="!px-3 !py-1.5" onClick={() => setEdit(!edit)}>Edit</Button>
          <Button variant="outline" className="!px-3 !py-1.5" onClick={resetPw}>Reset password</Button>
          {!isMe && <Button variant="outline" className="!px-3 !py-1.5" onClick={toggleDisabled}>{u.disabled ? 'Enable' : 'Disable'}</Button>}
        </div>
      </div>
      {edit && (
        <div className="mt-3 space-y-3 rounded-lg bg-slate-50 p-3">
          <label className="block text-sm font-medium">Role
            <select className="input mt-1" value={role} disabled={isMe} onChange={(e) => { setRole(e.target.value); setArea(null) }}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          {role !== 'admin' && <div><span className="text-sm font-medium">Works at (leave unchanged to keep the current one)</span><div className="mt-1"><AreaPicker kind={KIND[role]} value={area} onChange={setArea} /></div></div>}
          <div className="flex gap-2"><Button className=" !py-2" onClick={saveEdit}>Save</Button><Button variant="outline" className="!py-2" onClick={() => setEdit(false)}>Cancel</Button></div>
        </div>
      )}
    </li>
  )
}

// ---------- Page ----------
export default function Users() {
  const { session } = useAuth()
  const [users, setUsers] = useState(null)
  const [role, setRole] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const [msg, setMsg] = useState(null)

  const load = useCallback(async () => {
    const term = q.trim().replace(/[%,()*]/g, ' ')
    let query = supabase.from('profiles')
      .select('id,full_name,phone,email,role,disabled,polling_unit_id,ward_id,lga_id,polling_units(pu_code,name),wards(name),lgas(name)')
      .order('full_name').range(page * PAGE, page * PAGE + PAGE)
    if (role) query = query.eq('role', role)
    if (term) query = query.or(`full_name.ilike.%${term}%,phone.ilike.%${term}%,email.ilike.%${term}%`)
    const { data, error } = await query
    if (error) setMsg({ bad: true, text: friendlyError(error, 'load the list of people') })
    setUsers(data ?? [])
  }, [q, role, page])
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t) }, [load])

  return (
    <AdminPage title="Users">
      <p className="text-sm text-slate-600">Logins are created by the <code>admin-users</code> Edge Function, so passwords and the service key never touch the browser.</p>
      <div className="mt-4 space-y-4">
        <AddUser onDone={load} />
        <ImportAgents onDone={load} />
      </div>

      <h2 className="mt-8 text-lg font-semibold">People</h2>
      <Msg msg={msg} />
      <div className="mt-2 flex flex-wrap gap-3">
        <Input className="w-auto flex-1" placeholder="Search name, phone or email" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} />
        <select className="input w-auto" value={role} onChange={(e) => { setRole(e.target.value); setPage(0) }} aria-label="Role"><option value="">All roles</option>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      {users === null ? <p className="mt-4 text-slate-500">Loading…</p> : users.length === 0 ? <p className="mt-4 text-slate-600">No users match.</p> : (
        <>
          <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200">
            {users.slice(0, PAGE).map((u) => <UserRow key={u.id} u={u} me={session?.user.id} onChanged={load} setMsg={setMsg} />)}
          </ul>
          <div className="mt-3 flex gap-2">
            <Button variant="outline"  disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button variant="outline"  disabled={users.length <= PAGE} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </>
      )}
    </AdminPage>
  )
}
