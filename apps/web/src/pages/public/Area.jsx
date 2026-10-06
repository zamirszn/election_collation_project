import { Link, useParams, useLocation } from 'react-router-dom'
import Layout from '../../components/Layout'
import PartyResults from '../../components/PartyResults'
import { useElection } from '../../hooks/useElection'
import { useLive } from '../../hooks/useLive'
import { supabase, isConfigured } from '../../lib/supabase'
import { LEVELS, CHILD_LABEL, sumByParty, fmt, pct, loadElectionScope, scopeForLevel } from '../../lib/areas'

async function loadArea(level, id, eid) {
  const cfg = LEVELS[level]
  const db = (t) => supabase.from(t)
  const [parties, scope] = await Promise.all([
    db('parties').select('*').then((r) => r.data ?? []),
    loadElectionScope(eid),
  ])
  let meta = { name: 'All states' }, crumbs = [], totalsRows, progress, children

  if (level === 'national') {
    const [t, pr, ch] = await Promise.all([
      db('state_totals').select('*').eq('election_id', eid),
      db('reporting_progress').select('*').eq('election_id', eid).maybeSingle(),
      db('states').select('id,name').order('name'),
    ])
    totalsRows = t.data; progress = pr.data; children = ch.data
  } else {
    const sel = { state: 'name', lga: 'name,state_id,states(id,name)', ward: 'name,lga_id,lgas(id,name,state_id,states(id,name))' }[level]
    const childSel = cfg.child === 'pu' ? 'id,pu_code,name' : 'id,name'
    const [m, t, pr, ch] = await Promise.all([
      db(cfg.table).select(sel).eq('id', id).maybeSingle(),
      db(cfg.totals).select('*').eq(cfg.key, id).eq('election_id', eid),
      db(cfg.progress).select('*').eq(cfg.key, id).eq('election_id', eid).maybeSingle(),
      db(cfg.childTable).select(childSel).eq(cfg.childFk, id).order(cfg.child === 'pu' ? 'pu_code' : 'name'),
    ])
    meta = m.data ?? { name: 'Not found' }; totalsRows = t.data; progress = pr.data; children = ch.data
    const lga = level === 'ward' ? meta.lgas : level === 'lga' ? meta : null
    const state = level === 'ward' ? lga?.states : level === 'lga' ? meta.states : null
    if (state) crumbs.push({ label: state.name, to: `/state/${state.id}` })
    if (level === 'ward' && lga) crumbs.push({ label: lga.name, to: `/lga/${lga.id}` })
  }

  // One more query for the children's own totals and progress.
  let childTotals = [], childProgress = [], puStatus = []
  const ids = (children ?? []).map((c) => c.id)
  if (level === 'national') {
    childTotals = totalsRows
    childProgress = (await db('state_progress').select('*').eq('election_id', eid)).data ?? []
  } else if (cfg.child === 'pu') {
    puStatus = (await db('pu_status').select('*').eq('election_id', eid).eq('ward_id', id)).data ?? []
  } else if (ids.length) {
    const c = LEVELS[cfg.child]
    const [t, p] = await Promise.all([
      db(c.totals).select('*').eq('election_id', eid).in(c.key, ids),
      db(c.progress).select('*').eq('election_id', eid).in(c.key, ids),
    ])
    childTotals = t.data ?? []; childProgress = p.data ?? []
  }
  // A scoped election (a by-election) only lists the areas it covers. The totals and
  // progress above already come from scope-aware views, so the roll-ups need no change.
  const inScope = scopeForLevel(scope, level)
  if (inScope) children = (children ?? []).filter((c) => inScope.has(c.id))

  return { parties, meta, crumbs, totalsRows: totalsRows ?? [], progress, children: children ?? [], childTotals, childProgress, puStatus }
}

export default function Area({ level }) {
  const { id } = useParams()
  const qs = useLocation().search
  const { elections, eid, election, mode, setElection, setMode } = useElection()
  const { data, loading, error, updatedAt } = useLive(() => (eid ? loadArea(level, id, eid) : null), [level, id, eid])
  const cfg = LEVELS[level]
  const field = mode === 'verified' ? 'verified_votes' : 'votes'

  if (!isConfigured) return <Layout title="Live results"><p className="rounded bg-amber-50 p-3 text-amber-800">Supabase keys are missing. Copy .env.example to .env and fill them in.</p></Layout>

  const pr = data?.progress
  const total = pr?.total_pus ?? 0
  const counted = mode === 'verified' ? pr?.verified_pus ?? 0 : pr?.reported_pus ?? 0
  const keyOf = cfg.child === 'pu' ? null : LEVELS[cfg.child]?.key ?? 'state_id'

  const topParty = (childId) => {
    const t = sumByParty((data.childTotals ?? []).filter((r) => r[keyOf] === childId), field)
    const best = Object.entries(t).sort((a, b) => b[1] - a[1])[0]
    return best && best[1] > 0 ? data.parties.find((p) => p.id === Number(best[0])) : null
  }

  return (
    <Layout>
      <nav className="mb-2 flex flex-wrap gap-1 text-sm text-ng-dark" aria-label="Breadcrumb">
        {level !== 'national' && <Link to={`/results${qs}`} className="underline">All states</Link>}
        {data?.crumbs.map((c) => <span key={c.to}>/ <Link to={`${c.to}${qs}`} className="underline">{c.label}</Link></span>)}
      </nav>
      <h1 className="text-2xl font-bold">{data?.meta.name ?? 'Live results'}</h1>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {elections?.length > 1 && (
          <select className="input w-auto" value={eid ?? ''} onChange={(e) => setElection(e.target.value)} aria-label="Election">
            {elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        )}
        <div className="inline-flex overflow-hidden rounded-lg border border-slate-300 text-sm" role="group" aria-label="Which results to count">
          {[['reported', 'All reported'], ['verified', 'Verified only']].map(([k, label]) => (
            <button key={k} onClick={() => setMode(k)} aria-pressed={mode === k} className={`px-4 py-2 ${mode === k ? 'bg-ng text-white' : 'bg-white'}`}>{label}</button>
          ))}
        </div>
        {updatedAt && <span className="text-xs text-slate-500">Updated {updatedAt.toLocaleTimeString()}</span>}
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}. Retrying automatically.</p>}
      {!eid && elections && <p className="mt-6 text-slate-600">No election has been set up yet.</p>}
      {loading && !data && eid && <p className="mt-6 text-slate-500">Loading…</p>}

      {data && (
        <>
          <div className="mt-5 rounded-xl border border-slate-200 p-4">
            <p className="font-semibold">{fmt(counted)} of {fmt(total)} polling units {mode === 'verified' ? 'verified' : 'reported'} ({pct(counted, total)}%)</p>
            <div className="mt-2 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-ng" style={{ width: `${pct(counted, total)}%` }} /></div>
            {mode === 'reported' && <p className="mt-2 text-sm text-slate-600">{fmt(pr?.verified_pus ?? 0)} of the reported polling units have been verified by an officer.</p>}
            {mode === 'reported' && (pr?.reported_pus ?? 0) > (pr?.verified_pus ?? 0) && <p className="mt-1 text-sm text-slate-600">Totals include results not yet verified.</p>}
          </div>

          <h2 className="mb-3 mt-6 text-lg font-semibold">Votes by party</h2>
          <PartyResults parties={data.parties} totals={sumByParty(data.totalsRows, field)} />

          <h2 className="mb-3 mt-8 text-lg font-semibold">{CHILD_LABEL[cfg.child]}</h2>
          {data.children.length === 0 ? <p className="text-slate-600">Nothing has been added here yet.</p> : (
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
              {data.children.map((c) => {
                if (cfg.child === 'pu') {
                  const s = data.puStatus.find((x) => x.polling_unit_id === c.id)
                  const tag = s ? (s.verified ? ['Verified', 'bg-ng-soft text-ng-dark'] : ['Reported', 'bg-blue-50 text-blue-800']) : ['Not reported', 'bg-slate-100 text-slate-700']
                  return (
                    <li key={c.id}><Link to={`/pu/${c.id}${qs}`} className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50">
                      <span><span className="block font-medium">{c.name}</span><span className="text-sm text-slate-600">{c.pu_code}</span></span>
                      <span className={`rounded-full px-3 py-1 text-sm ${tag[1]}`}>{tag[0]}</span>
                    </Link></li>
                  )
                }
                const cp = data.childProgress.find((r) => r[keyOf] === c.id)
                const top = topParty(c.id)
                const done = mode === 'verified' ? cp?.verified_pus ?? 0 : cp?.reported_pus ?? 0
                return (
                  <li key={c.id}><Link to={`/${cfg.child}/${c.id}${qs}`} className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50">
                    <span><span className="block font-medium">{c.name}</span><span className="text-sm text-slate-600">{fmt(done)} of {fmt(cp?.total_pus ?? 0)} polling units ({pct(done, cp?.total_pus ?? 0)}%)</span></span>
                    {top && <span className="flex items-center gap-2 text-sm"><span className="h-3 w-3 rounded-full" style={{ background: top.color || '#64748b' }} />Most votes: {top.acronym}</span>}
                  </Link></li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </Layout>
  )
}
