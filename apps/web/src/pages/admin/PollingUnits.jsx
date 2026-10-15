import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { readSheetFile, downloadSheet, SHEET_ACCEPT, FILE_ERROR } from '../../lib/sheetFile'
import SheetDownload from '../../components/admin/SheetDownload'
import { friendlyError } from '../../lib/messages'
import { fmt } from '../../lib/areas'
import Pager from '../../components/admin/Pager'
import WardPicker from '../../components/admin/WardPicker'
import AdminPage, { Msg } from './AdminPage'

const REQUIRED = ['state', 'lga', 'ward', 'pu_code', 'pu_name', 'registered_voters']
const CHUNK = 500
const PAGE = 25
const LIST_COLS = 'id,pu_code,name,registered_voters,wards(name,lgas(name,states(name)))'
const BLANK = { pu_code: '', name: '', registered_voters: '', ward_id: null }

// Checks the whole file before anything is sent.
function validate(headers, rows) {
  const missing = REQUIRED.filter((h) => !headers.includes(h))
  if (missing.length) return { fatal: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Expected: ${REQUIRED.join(', ')}.`, good: [], errors: [] }
  const seen = new Set(); const good = []; const errors = []
  for (const r of rows) {
    const e = []
    for (const h of ['state', 'lga', 'ward', 'pu_code', 'pu_name']) if (!r[h]) e.push(`${h} is empty`)
    if (r.pu_code && !/^[A-Za-z0-9-]+$/.test(r.pu_code)) e.push('pu_code may only contain letters, numbers and hyphens')
    if (r.pu_code && seen.has(r.pu_code)) e.push('pu_code appears twice in this file')
    if (!/^\d+$/.test(r.registered_voters)) e.push('registered_voters must be a whole number')
    if (e.length) errors.push({ line: r._line, text: e.join('; ') })
    else { seen.add(r.pu_code); good.push({ state: r.state, lga: r.lga, ward: r.ward, pu_code: r.pu_code, pu_name: r.pu_name, registered_voters: Number(r.registered_voters) }) }
  }
  return { good, errors }
}

export default function PollingUnits() {
  const [stats, setStats] = useState(null)
  const [file, setFile] = useState(null)
  const [check, setCheck] = useState(null)
  const [progress, setProgress] = useState(null)
  const [msg, setMsg] = useState(null)
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [list, setList] = useState(null)
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef(null)

  const loadStats = useCallback(async () => {
    const c = (t) => supabase.from(t).select('*', { count: 'exact', head: true }).then((r) => r.count ?? 0)
    const [states, lgas, wards, pus] = await Promise.all([c('states'), c('lgas'), c('wards'), c('polling_units')])
    setStats({ states, lgas, wards, pus })
  }, [])
  useEffect(() => { loadStats() }, [loadStats])

  const loadList = useCallback(async () => {
    const term = q.trim().replace(/[%,()*]/g, ' ')
    const from = (page - 1) * PAGE
    // Alphabetical by name, which is how somebody looks for a school they have been told about; the
    // code breaks ties, because a name is not unique and two rows in the same order every time is the
    // difference between a stable list and one that shuffles between visits.
    let query = supabase.from('polling_units').select(LIST_COLS, { count: 'exact' })
      .order('name').order('pu_code').range(from, from + PAGE - 1)
    if (term) query = query.or(`pu_code.ilike.%${term}%,name.ilike.%${term}%`)
    const { data, error, count } = await query
    if (error) setMsg({ bad: true, text: friendlyError(error, 'load the polling units') })
    setList(data ?? [])
    setTotal(count ?? 0)
  }, [q, page])
  useEffect(() => { const t = setTimeout(loadList, 250); return () => clearTimeout(t) }, [loadList])

  // The import finishes and sends the admin back here with a note; the list has to pick that up.

  // A spreadsheet or a CSV, decided by the file's own bytes rather than by the picker. Any tab that
  // validates is used, so a workbook with a cover sheet in front of the data still imports.
  const onFile = async (f) => {
    setMsg(null); setProgress(null); setCheck(null); setFile(f ?? null)
    if (!f) return
    try {
      const sheets = await readSheetFile(f)
      const sheet = sheets.find((s) => !validate(s.headers, s.rows).fatal) ?? sheets[0]
      setCheck(validate(sheet.headers, sheet.rows))
    } catch (e) {
      setFile(null)
      setMsg({ bad: true, text: FILE_ERROR[e.message] ?? friendlyError(e, 'read that file') })
    }
  }

  const clearFile = () => { if (fileRef.current) fileRef.current.value = ''; setFile(null); setCheck(null) }

  const runImport = async () => {
    setMsg(null)
    let added = 0, updated = 0
    for (let i = 0; i < check.good.length; i += CHUNK) {
      setProgress({ done: i, total: check.good.length })
      const { data, error } = await supabase.rpc('import_polling_units', { p_rows: check.good.slice(i, i + CHUNK) })
      if (error) {
        setProgress(null)
        return setMsg({ bad: true, text: `Stopped after ${fmt(i)} rows. ${friendlyError(error, 'import this batch')} The rows before this batch were saved, so fix the file and import again — polling units already saved are simply updated.` })
      }
      added += data.added; updated += data.updated
    }
    setProgress(null); clearFile()
    setMsg({ text: `Import finished: ${fmt(added)} added, ${fmt(updated)} updated.` })
    loadStats(); loadList()
  }

  const saveNew = async (ev) => {
    ev.preventDefault(); setBusy(true); setMsg(null)
    const { error } = await supabase.from('polling_units').insert({
      ward_id: form.ward_id,
      pu_code: form.pu_code.trim().toUpperCase(),
      name: form.name.trim(),
      registered_voters: form.registered_voters === '' ? null : Number(form.registered_voters),
    })
    setBusy(false)
    if (error) {
      return setMsg({ bad: true, text: error.code === '23505'
        ? `The code ${form.pu_code.trim().toUpperCase()} is already used by another polling unit.`
        : friendlyError(error, 'save the polling unit') })
    }
    setMsg({ text: `${form.name.trim()} saved.` }); setForm(null); loadStats(); loadList()
  }

  const template = (format = 'xlsx') => downloadSheet({
    filename: 'polling_units_template',
    sheetName: 'Polling units',
    rows: [REQUIRED, ['Lagos', 'Ikeja', 'Ward 01', '25-10-01-001', 'Primary School I', 1250]],
    format,
  })

  const pageCount = Math.max(1, Math.ceil(total / PAGE))

  return (
    <AdminPage title="Polling units" subtitle={stats ? `${fmt(stats.pus)} polling units · ${fmt(stats.wards)} wards · ${fmt(stats.lgas)} local governments · ${fmt(stats.states)} states` : undefined}>
      <Msg msg={msg} />

      <section className="mt-4 rounded-2xl border border-slate-200 p-4">
        <h2 className="font-semibold">Import from a spreadsheet</h2>
        <p className="mt-1 text-sm text-slate-600">
          Columns: <code>{REQUIRED.join(', ')}</code>. A code that already exists is updated. A .csv works too.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="default" onClick={() => fileRef.current?.click()}>
            {file ? file.name : 'Choose a file'}
          </Button>
          <SheetDownload onDownload={template} label="Download template" />
          {file && <Button variant="ghost" onClick={clearFile}>Clear</Button>}
          <input ref={fileRef} type="file" accept={SHEET_ACCEPT} className="sr-only"
            onChange={(e) => onFile(e.target.files[0])} />
        </div>

        {check?.fatal && <Msg msg={{ bad: true, text: check.fatal }} />}
        {check && !check.fatal && (
          <div className="mt-3 text-sm">
            <p><strong>{fmt(check.good.length)}</strong> valid rows{check.errors.length > 0 && <>, <strong className="text-red-700">{fmt(check.errors.length)}</strong> with problems</>}.</p>
            {check.errors.length > 0 && (
              <div className="mt-2 rounded-lg bg-red-50 p-3 text-red-800">
                <p className="font-medium">Fix these in the file, then choose it again. Nothing has been imported.</p>
                <ul className="mt-1 list-disc pl-5">{check.errors.slice(0, 10).map((e) => <li key={e.line}>Line {e.line}: {e.text}</li>)}</ul>
                {check.errors.length > 10 && <p className="mt-1">…and {check.errors.length - 10} more.</p>}
              </div>
            )}
            {check.errors.length === 0 && check.good.length > 0 && (
              <Button className="mt-3" onClick={runImport} disabled={!!progress}>
                {progress ? `Importing ${fmt(progress.done)} of ${fmt(progress.total)}…` : `Import ${fmt(check.good.length)} polling units`}
              </Button>
            )}
          </div>
        )}
      </section>

      <section className="mt-8">
        {/* Search on the left, the one action that adds to the list on the right — the button sits
            with the list it changes rather than in the page header, where it read as a property of
            the whole console. */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="block text-sm font-medium">Find a polling unit
            <Input className="mt-1 w-full sm:w-80" type="search" placeholder="Code or name" value={q}
              aria-label="Search polling units by code or name"
              onChange={(e) => { setQ(e.target.value); setPage(1) }} />
          </label>
          <Button onClick={() => { setMsg(null); setForm(BLANK) }} disabled={!!form}>Add polling unit</Button>
        </div>

        {form && (
          <form onSubmit={saveNew} className="mt-4 space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
            <h2 className="font-semibold">Add a polling unit</h2>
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
            <div className="flex gap-2">
              <Button disabled={busy || !form.ward_id}>{busy ? 'Saving…' : 'Save polling unit'}</Button>
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
            </div>
          </form>
        )}

        {list === null ? <p className="mt-4 text-slate-500">Loading…</p> : list.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-slate-200 p-6 text-slate-600">
            {q ? `No polling unit matches “${q}”.` : 'No polling units yet. Add one above, or import a file.'}
          </p>
        ) : (
          <>
            {/* The count leads, because "which of eleven thousand am I looking at" is the first
                question of a paged list; the instruction to click is the second sentence and is set
                apart from it rather than run on. */}
            <p className="mt-4 text-sm text-slate-600">
              <strong className="font-semibold text-slate-800">{fmt(total)}</strong>{' '}
              {q ? `polling units match “${q}”.` : 'polling units, in name order.'}
              <span className="mt-0.5 block">Click one to open it.</span>
            </p>
            <ul className="mt-3 divide-y divide-slate-200 rounded-2xl border border-slate-200">
              {list.map((p) => (
                <li key={p.id}>
                  <Link to={`/admin/polling-units/${p.id}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 p-3 hover:bg-slate-50 focus-visible:bg-slate-50 sm:p-4">
                    {/* The code first and in monospace: it is the identifier an agent reads off the
                        sheet and the one thing that tells two polling units of the same name apart. */}
                    <span className="w-32 shrink-0 font-mono text-sm text-slate-700">{p.pu_code}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{p.name}</span>
                      <span className="block text-sm text-slate-600">
                        {[p.wards?.name, p.wards?.lgas?.name, p.wards?.lgas?.states?.name].filter(Boolean).join(', ') || 'No ward set'}
                      </span>
                    </span>
                    <span className="text-sm text-slate-600">
                      {p.registered_voters == null ? 'register not published' : `${fmt(p.registered_voters)} registered`}
                    </span>
                    <span aria-hidden="true" className="text-slate-400">›</span>
                  </Link>
                </li>
              ))}
            </ul>
            <Pager page={page} pageCount={pageCount} onChange={setPage} label="Polling unit pages" />
          </>
        )}
      </section>
    </AdminPage>
  )
}
