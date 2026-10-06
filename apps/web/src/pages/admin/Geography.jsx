import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { fmt } from '../../lib/areas'
import AdminPage, { Msg } from './AdminPage'

// One entry per level of the descent, in order. `areaLevel` is the spelling `election_areas` uses,
// and is null for polling units because an election's scope cannot name an individual unit.
//
// `parentCol` is the column in THIS table that points at the level above, and is what a new row is
// inserted against — it is null for states, which have no parent. `childTable`/`childNoun` describe
// what sits one level down, and are what the child count and the delete warning are about. The two
// are opposite directions and are not interchangeable.
const LEVELS = [
  { table: 'states', singular: 'state', plural: 'States', parentCol: null,
    childTable: 'lgas', childNoun: 'local government area', areaLevel: 'state' },
  { table: 'lgas', singular: 'local government area', plural: 'Local government areas', parentCol: 'state_id',
    childTable: 'wards', childNoun: 'ward', areaLevel: 'lga' },
  { table: 'wards', singular: 'ward', plural: 'Wards', parentCol: 'lga_id',
    childTable: 'polling_units', childNoun: 'polling unit', areaLevel: 'ward' },
  { table: 'polling_units', singular: 'polling unit', plural: 'Polling units', parentCol: 'ward_id',
    childTable: null, areaLevel: null },
]

const MAX_ADDED = 500

// "1 states" is the kind of thing that makes a page look unfinished, and a single-state database is
// the normal case here rather than a corner.
const plural = (n, word) => `${fmt(n)} ${word}${n === 1 ? '' : 's'}`

// Child counts arrive in three different shapes depending on the level — PostgREST nests a `count`
// aggregate for the first two, and returns the rows themselves for the third because the register
// total needs the figures, not just how many there are. One reader for all three keeps the delete
// warning and the row subtitle from disagreeing about how many children a row has.
function childrenOf(row, depth) {
  if (depth === 0) return { count: row.lgas?.[0]?.count ?? 0 }
  if (depth === 1) return { count: row.wards?.[0]?.count ?? 0 }
  if (depth === 2) {
    const pus = row.polling_units ?? []
    // A ward on Abia or Benue has no published per-unit register, so `registered_voters` is null
    // throughout and the total is genuinely unknown rather than zero.
    const withRegister = pus.filter((p) => p.registered_voters != null)
    return {
      count: pus.length,
      registered: withRegister.reduce((s, p) => s + Number(p.registered_voters), 0),
      withRegister: withRegister.length,
    }
  }
  return { count: 0 }
}

const Badge = ({ children }) => (
  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{children}</span>
)

export default function Geography() {
  const [params, setParams] = useSearchParams()
  const s = Number(params.get('s')) || null
  const l = Number(params.get('l')) || null
  const w = Number(params.get('w')) || null
  const depth = w ? 3 : l ? 2 : s ? 1 : 0
  const parentId = depth === 1 ? s : depth === 2 ? l : depth === 3 ? w : null
  const level = LEVELS[depth]

  const [totals, setTotals] = useState(null)
  const [trail, setTrail] = useState({})
  const [rows, setRows] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(null)
  const [adding, setAdding] = useState(null)

  const loadTotals = useCallback(async () => {
    const c = (t) => supabase.from(t).select('*', { count: 'exact', head: true }).then((r) => r.count ?? 0)
    const withReg = () => supabase.from('polling_units').select('*', { count: 'exact', head: true })
      .not('registered_voters', 'is', null).then((r) => r.count ?? 0)
    const [states, lgas, wards, pus, registered] = await Promise.all(
      [c('states'), c('lgas'), c('wards'), c('polling_units'), withReg()])
    setTotals({ states, lgas, wards, pus, registered })
  }, [])

  // The ancestors' names. Kept in state rather than derived from the row that was clicked, because a
  // refresh on a linked URL has the ids and nothing else.
  const loadTrail = useCallback(async () => {
    const pick = async (table, id) => {
      if (!id) return null
      const { data } = await supabase.from(table).select('id,name').eq('id', id).maybeSingle()
      return data
    }
    const [st, lg, wd] = await Promise.all([pick('states', s), pick('lgas', l), pick('wards', w)])
    setTrail({ state: st, lga: lg, ward: wd })
  }, [s, l, w])

  const loadRows = useCallback(async () => {
    setRows(null)
    const select = depth === 0 ? 'id,name,lgas(count)'
      : depth === 1 ? 'id,name,wards(count)'
        : depth === 2 ? 'id,name,polling_units(id,registered_voters)'
          : 'id,pu_code,name,registered_voters'
    let q = supabase.from(level.table).select(select).order('name').limit(5000)
    if (parentId) q = q.eq(level.parentCol, parentId)
    const { data, error } = await q
    if (error) { setRows([]); return setMsg({ bad: true, text: `Could not load this level. ${error.message}` }) }
    setRows(data ?? [])
  }, [depth, level, parentId])

  useEffect(() => { loadTotals() }, [loadTotals])
  useEffect(() => { loadTrail() }, [loadTrail])
  useEffect(() => { loadRows() }, [loadRows])

  const go = (next) => { setMsg(null); setEditing(null); setAdding(null); setParams(next) }

  const refresh = () => { loadRows(); loadTotals() }

  // Why the delete is refused is checked here rather than discovered from a Postgres error, because
  // the two refusals need different fixes and a raw 23503 cannot say which applies.
  const guardDelete = async (row) => {
    if (level.areaLevel) {
      const { data } = await supabase.from('election_areas').select('election_id')
        .eq('level', level.areaLevel).eq('area_id', row.id)
      if (data?.length) {
        const ids = [...new Set(data.map((r) => r.election_id))].join(', ')
        // There is no foreign key from election_areas.area_id to the geography tables, so this
        // delete would succeed and leave the scope row pointing at nothing — and `pu_in_election_scope`
        // would then quietly match no polling units at all, so that election would cover nothing.
        return `This ${level.singular} is named in the coverage of election ${ids}. Remove it from that election's areas first, or the election would be left covering an area that no longer exists.`
      }
    }
    const { count } = childrenOf(row, depth)
    if (count > 0) {
      return `${row.name} still has ${fmt(count)} ${level.childNoun}${count === 1 ? '' : 's'}. Delete those first, or move them to another ${level.singular}.`
    }
    return null
  }

  const remove = async (row) => {
    setMsg(null)
    const blocked = await guardDelete(row)
    if (blocked) return setMsg({ bad: true, text: blocked })
    if (!window.confirm(`Delete ${row.name}? This cannot be undone.`)) return
    const { error } = await supabase.from(level.table).delete().eq('id', row.id)
    if (error) {
      return setMsg({ bad: true, text: error.code === '23503'
        ? `${row.name} is still used by results or by an election, so it cannot be deleted.`
        : `Could not delete ${row.name}. ${error.message}` })
    }
    setMsg({ text: `${row.name} deleted.` }); refresh()
  }

  const saveName = async (row, name) => {
    const clean = name.trim()
    if (!clean) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.from(level.table).update({ name: clean }).eq('id', row.id)
    setBusy(false)
    if (error) return setMsg({ bad: true, text: error.code === '23505'
      ? `There is already a ${level.singular} called ${clean} here.`
      : `Could not rename ${row.name}. ${error.message}` })
    setEditing(null); setMsg({ text: `Renamed to ${clean}.` }); refresh(); loadTrail()
  }

  const savePu = async (row, name, registered) => {
    const clean = name.trim()
    const reg = registered === '' || registered == null ? null : Number(registered)
    if (!clean) return
    if (reg != null && (!Number.isInteger(reg) || reg < 0)) {
      return setMsg({ bad: true, text: 'Registered voters must be a whole number, or left blank when no register is published for the area.' })
    }
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('polling_units')
      .update({ name: clean, registered_voters: reg }).eq('id', row.id)
    setBusy(false)
    if (error) return setMsg({ bad: true, text: `Could not save ${row.name}. ${error.message}` })
    setEditing(null); setMsg({ text: `Saved ${clean}.` }); refresh()
  }

  const add = async (ev) => {
    ev.preventDefault(); setBusy(true); setMsg(null)
    if (depth === 3) {
      const name = adding.name.trim()
      const code = adding.pu_code.trim().replace(/\//g, '-')
      const reg = adding.registered_voters === '' ? null : Number(adding.registered_voters)
      if (!name || !code) { setBusy(false); return setMsg({ bad: true, text: 'A polling unit needs both a code and a name.' }) }
      // The importer and the schema both store hyphens; the register API hands out slashes. Accept
      // either here rather than storing a code that will never match the next import.
      if (!/^[A-Za-z0-9-]+$/.test(code)) { setBusy(false); return setMsg({ bad: true, text: 'A polling unit code may only contain letters, numbers and hyphens.' }) }
      if (reg != null && (!Number.isInteger(reg) || reg < 0)) { setBusy(false); return setMsg({ bad: true, text: 'Registered voters must be a whole number, or left blank.' }) }
      const { error } = await supabase.from('polling_units')
        .insert({ ward_id: parentId, pu_code: code, name, registered_voters: reg })
      setBusy(false)
      if (error) return setMsg({ bad: true, text: error.code === '23505'
        ? `A polling unit with the code ${code} already exists.`
        : `Could not add the polling unit. ${error.message}` })
      setAdding(null); setMsg({ text: `${name} added.` }); refresh()
      return
    }
    const name = adding.name.trim()
    if (!name) { setBusy(false); return setMsg({ bad: true, text: `Give the ${level.singular} a name.` }) }
    // A state has no parent to attach to; everything below it does.
    const payload = level.parentCol ? { name, [level.parentCol]: parentId } : { name }
    const { error } = await supabase.from(level.table).insert(payload)
    setBusy(false)
    if (error) return setMsg({ bad: true, text: error.code === '23505'
      ? `There is already a ${level.singular} called ${name} here.`
      : `Could not add it. ${error.message}` })
    setAdding(null); setMsg({ text: `${name} added.` }); refresh()
  }

  const set = (k) => (ev) => setAdding((f) => ({ ...f, [k]: ev.target.value }))

  const crumbs = [
    { label: 'All states', to: {} },
    trail.state && { label: trail.state.name, to: { s } },
    trail.lga && { label: trail.lga.name, to: { s, l } },
    trail.ward && { label: trail.ward.name, to: { s, l, w } },
  ].filter(Boolean)

  const openable = depth < 3
  const childKeys = ['s', 'l', 'w']
  const descend = (row) => {
    const next = {}
    for (let i = 0; i < depth; i += 1) next[childKeys[i]] = [s, l, w][i]
    next[childKeys[depth]] = row.id
    go(next)
  }

  return (
    <AdminPage title="Geography">
      <p className="text-sm text-slate-600">
        States, local government areas, wards and polling units. Results are recorded against polling
        units, so everything above them has to exist first. Bulk loading is on{' '}
        <Link to="/admin/polling-units" className="underline">Polling units</Link>; this page is for
        correcting what is already there.
      </p>

      {totals && (
        <p className="mt-2 text-sm text-slate-600">
          {plural(totals.states, 'state')} · {plural(totals.lgas, 'LGA')} · {plural(totals.wards, 'ward')} · {plural(totals.pus, 'polling unit')}
          <span className="block text-slate-500">
            {fmt(totals.registered)} of {fmt(totals.pus)} have a register figure.
            {totals.registered < totals.pus && ' Turnout is hidden for the rest rather than shown as 0%, because a blank register is missing data, not an empty one.'}
          </span>
        </p>
      )}

      <Msg msg={msg} />

      <nav aria-label="You are here" className="mt-4 flex flex-wrap items-center gap-1 text-sm">
        {crumbs.map((c, i) => (
          <span key={c.label} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden="true" className="text-slate-400">/</span>}
            {i === crumbs.length - 1
              ? <span className="font-semibold">{c.label}</span>
              : <button className="underline" onClick={() => go(c.to)}>{c.label}</button>}
          </span>
        ))}
      </nav>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {!adding && (
          <Button  onClick={() => setAdding({ name: '', pu_code: '', registered_voters: '' })}>
            Add {level.singular}
          </Button>
        )}
      </div>

      {adding && (
        <form onSubmit={add} className="mt-3 space-y-3 rounded-xl border border-slate-200 p-4">
          <h2 className="font-semibold">
            Add {level.singular}
            {parentId && ` to ${trail[depth === 3 ? 'ward' : depth === 2 ? 'lga' : 'state']?.name ?? 'this area'}`}
          </h2>
          {depth === 3 && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm font-medium">Code
                <Input className="mt-1 font-mono" value={adding.pu_code} onChange={set('pu_code')} placeholder="06-01-01-001" required />
              </label>
              <label className="block text-sm font-medium">Name
                <Input className="mt-1" value={adding.name} onChange={set('name')} required />
              </label>
              <label className="block text-sm font-medium">Registered voters
                <Input className="mt-1" inputMode="numeric" pattern="[0-9]*" value={adding.registered_voters} onChange={set('registered_voters')} placeholder="leave blank if unknown" />
              </label>
            </div>
          )}
          {depth < 3 && (
            <label className="block text-sm font-medium">Name
              <Input name="name" className="mt-1" value={adding.name} onChange={set('name')} required autoFocus />
            </label>
          )}
          <div className="flex gap-2">
            <Button  disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
            <Button type="button" variant="outline"  onClick={() => setAdding(null)}>Cancel</Button>
          </div>
        </form>
      )}

      {rows === null ? <p className="mt-6 text-slate-500">Loading…</p>
        : rows.length === 0 ? (
          <p className="mt-6 rounded-xl border border-slate-200 p-6 text-slate-600">
            {depth === 0
              ? <>No states are loaded yet. <Link to="/admin/polling-units" className="underline">Import polling units</Link> from a CSV and the states, LGAs and wards are created with them.</>
              : <>No {level.plural.toLowerCase()} here yet. Add one above, or import them with the polling units.</>}
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200">
            {rows.slice(0, MAX_ADDED).map((row) => {
              const kids = childrenOf(row, depth)
              return (
                <li key={row.id} className="p-4">
                  {editing === row.id ? (
                    <form className="flex flex-wrap items-end gap-2"
                      onSubmit={(ev) => {
                        ev.preventDefault()
                        const f = new FormData(ev.currentTarget)
                        if (depth === 3) savePu(row, String(f.get('name')), String(f.get('registered_voters')))
                        else saveName(row, String(f.get('name')))
                      }}>
                      <label className="block text-sm font-medium">Name
                        <Input name="name" defaultValue={row.name} className="mt-1" required autoFocus />
                      </label>
                      {depth === 3 && (
                        <label className="block text-sm font-medium">Registered voters
                          <Input name="registered_voters" defaultValue={row.registered_voters ?? ''} className="mt-1"
                            inputMode="numeric" pattern="[0-9]*" placeholder="unknown" />
                        </label>
                      )}
                      <Button  disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
                      <Button type="button" variant="outline"  onClick={() => setEditing(null)}>Cancel</Button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {depth === 3
                            ? <Link to={`/pu/${row.id}`} className="underline decoration-slate-300">{row.name}</Link>
                            : row.name}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-slate-600">
                          {depth === 3 && <span className="font-mono text-xs">{row.pu_code}</span>}
                          {depth === 3 && (row.registered_voters == null
                            ? <Badge>register not available</Badge>
                            : <span>{fmt(row.registered_voters)} registered</span>)}
                          {depth === 2 && <span>{fmt(kids.count)} polling unit{kids.count === 1 ? '' : 's'}
                            {kids.withRegister > 0 && ` · ${fmt(kids.registered)} registered`}
                            {kids.count > kids.withRegister && ' · some without a register'}</span>}
                          {depth === 1 && <span>{fmt(kids.count)} ward{kids.count === 1 ? '' : 's'}</span>}
                          {depth === 0 && <span>{fmt(kids.count)} LGA{kids.count === 1 ? '' : 's'}</span>}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        {openable && <Button variant="outline"  onClick={() => descend(row)}>Open</Button>}
                        <Button variant="outline"  onClick={() => { setMsg(null); setEditing(row.id) }}>Rename</Button>
                        <Button variant="outline" className="text-red-700" onClick={() => remove(row)}>Delete</Button>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

      {rows !== null && rows.length > MAX_ADDED && (
        <p className="mt-3 text-sm text-slate-600">Showing the first {fmt(MAX_ADDED)}. Narrow the list by opening the area they belong to.</p>
      )}
    </AdminPage>
  )
}
