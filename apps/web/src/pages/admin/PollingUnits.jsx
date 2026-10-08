import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { parseCsv, toCsv, downloadCsv } from '../../lib/csv'
import { fmt } from '../../lib/areas'
import AdminPage, { Msg } from './AdminPage'

const REQUIRED = ['state', 'lga', 'ward', 'pu_code', 'pu_name', 'registered_voters']
const CHUNK = 500
const PAGE = 25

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
  const [page, setPage] = useState(0)
  const [list, setList] = useState(null)

  const loadStats = useCallback(async () => {
    const c = (t) => supabase.from(t).select('*', { count: 'exact', head: true }).then((r) => r.count ?? 0)
    const [states, lgas, wards, pus] = await Promise.all([c('states'), c('lgas'), c('wards'), c('polling_units')])
    setStats({ states, lgas, wards, pus })
  }, [])
  useEffect(() => { loadStats() }, [loadStats])

  const loadList = useCallback(async () => {
    const term = q.trim().replace(/[%,()*]/g, ' ')
    let query = supabase.from('polling_units').select('id,pu_code,name,registered_voters,wards(name,lgas(name,states(name)))').order('pu_code').range(page * PAGE, page * PAGE + PAGE)
    if (term) query = query.or(`pu_code.ilike.%${term}%,name.ilike.%${term}%`)
    const { data } = await query
    setList(data ?? [])
  }, [q, page])
  useEffect(() => { const t = setTimeout(loadList, 250); return () => clearTimeout(t) }, [loadList])

  const onFile = async (f) => {
    setMsg(null); setProgress(null); setCheck(null); setFile(f ?? null)
    if (!f) return
    const { headers, rows } = parseCsv(await f.text())
    setCheck(validate(headers, rows))
  }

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
    setProgress(null); setFile(null); setCheck(null)
    setMsg({ text: `Import finished: ${fmt(added)} added, ${fmt(updated)} updated.` })
    loadStats(); loadList()
  }

  const template = () => downloadCsv('polling_units_template.csv', toCsv([REQUIRED, ['Lagos', 'Ikeja', 'Ward 01', '25-10-01-001', 'Primary School I', 1250]]))

  return (
    <AdminPage title="Polling units">
      {stats && <p className="text-slate-600">{fmt(stats.pus)} polling units · {fmt(stats.wards)} wards · {fmt(stats.lgas)} LGAs · {fmt(stats.states)} states</p>}
      <Msg msg={msg} />

      <section className="mt-4 rounded-xl border border-slate-200 p-4">
        <h2 className="font-semibold">Import from CSV</h2>
        <p className="mt-1 text-sm text-slate-600">Columns: <code>{REQUIRED.join(', ')}</code>. States, LGAs and wards are created from their names. A polling unit whose <code>pu_code</code> already exists is updated, so you can re-import a corrected file safely.</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input type="file" accept=".csv,text/csv" className="text-sm" onChange={(e) => onFile(e.target.files[0])} key={file ? 'f' : 'n'} />
          <button className="underline text-sm" onClick={template}>Download template</button>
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
              <Button className=" mt-3" onClick={runImport} disabled={!!progress}>{progress ? `Importing ${fmt(progress.done)} of ${fmt(progress.total)}…` : `Import ${fmt(check.good.length)} polling units`}</Button>
            )}
          </div>
        )}
      </section>

      <section className="mt-6">
        <Input  placeholder="Search by name or PU code" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} />
        {list === null ? <p className="mt-4 text-slate-500">Loading…</p> : list.length === 0 ? <p className="mt-4 text-slate-600">No polling units found.</p> : (
          <>
            <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200">
              {list.slice(0, PAGE).map((p) => (
                <li key={p.id} className="p-3 text-sm"><span className="font-medium">{p.name}</span> <span className="text-slate-600">· {p.pu_code} · {fmt(p.registered_voters)} registered<br />{p.wards?.name}, {p.wards?.lgas?.name}, {p.wards?.lgas?.states?.name}</span></li>
              ))}
            </ul>
            <div className="mt-3 flex gap-2">
              <Button variant="outline"  disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
              <Button variant="outline"  disabled={list.length <= PAGE} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          </>
        )}
      </section>
    </AdminPage>
  )
}
