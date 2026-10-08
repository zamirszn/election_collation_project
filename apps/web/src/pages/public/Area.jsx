import { Link, useLocation, useParams } from 'react-router-dom'
import Layout from '../../components/Layout'
import PartyResults from '../../components/PartyResults'
import ResultsTable from '../../components/public/ResultsTable'
import { Card, CardContent } from '../../components/ui/card'
import { useElection } from '../../hooks/useElection'
import { useLive } from '../../hooks/useLive'
import { supabase, isConfigured } from '../../lib/supabase'
import { friendlyError } from '../../lib/messages'
import { LEVELS, CHILD_LABEL, sumByParty, fmtDate } from '../../lib/areas'

// Public results deliberately use only the public_* views. The admin situation-room views contain
// flagged/unverified working data and are never queried from this route.
const FIGURES = {
  national: 'public_election_figures',
  state: 'public_state_figures',
  lga: 'public_lga_figures',
  ward: 'public_ward_figures',
}
const TOTALS = { national: 'election_totals', state: 'state_totals', lga: 'public_lga_party_votes', ward: 'ward_totals' }
// Used when the newer public_* party-vote views (migration 20) have not been created yet.
const TOTALS_FALLBACK = { lga: 'lga_totals' }
const CHILD_TOTALS_FALLBACK = { lga: 'ward_totals' }

// Throw the original Supabase error (keeps .code / .status) instead of a bare Error(message),
// so the friendly message and support code reflect the real fault.
function fail(error) {
  const e = new Error(error.message || 'Request failed')
  e.code = error.code
  e.status = error.status
  e.details = error.details
  e.hint = error.hint
  throw e
}

const isMissingRelation = (err) => err && (err.code === '42P01' || err.code === 'PGRST205' || /does not exist|schema cache/i.test(err.message ?? ''))

async function selectTotals(db, table, fallback, eid) {
  let res = await db(table).select('*').eq('election_id', eid)
  if (res.error && fallback && isMissingRelation(res.error)) res = await db(fallback).select('*').eq('election_id', eid)
  return res
}
const CHILD = { national: 'public_state_figures', state: 'public_lga_figures', lga: 'public_ward_figures' }
const CHILD_TOTALS = { national: 'state_totals', state: 'lga_totals', lga: 'public_ward_party_votes' }
const KEY = { national: 'state_id', state: 'lga_id', lga: 'ward_id' }
const NAME = { national: 'state_name', state: 'lga_name', lga: 'ward_name' }
const EXTRA = { national: null, state: { label: 'State', key: 'state_name' }, lga: { label: 'LGA', key: 'lga_name' } }

async function loadArea(level, id, eid) {
  const db = (t) => supabase.from(t)
  // The area's OWN key (state_id / lga_id / ward_id). KEY[] below is the CHILD key, so using it
  // here asked public_lga_figures for ward_id and public_state_figures for lga_id (HTTP 400).
  const ownKey = LEVELS[level].key
  const figuresQ = db(FIGURES[level]).select('*').eq('election_id', eid)
  const scopedFiguresQ = level === 'national' ? figuresQ : figuresQ.eq(ownKey, id)

  const [partiesRes, electionRes, figuresRes] = await Promise.all([
    db('parties').select('*').order('acronym'),
    db('elections').select('id,name,election_type,election_date,public_pu_detail').eq('id', eid).maybeSingle(),
    scopedFiguresQ.limit(1).maybeSingle(),
  ])
  const required = [partiesRes, electionRes, figuresRes].find((r) => r.error)
  if (required) fail(required.error)

  const cfg = LEVELS[level]
  let meta = { name: 'Nigeria' }
  if (level !== 'national') {
    const metaSelect = level === 'state'
      ? 'id,name'
      : level === 'lga'
        ? 'id,name,state_id,states(id,name)'
        : 'id,name,lga_id,lgas(id,name,state_id,states(id,name))'
    const { data, error } = await db(cfg.table).select(metaSelect).eq('id', id).maybeSingle()
    if (error) fail(error)
    meta = data ?? { name: 'Not found' }
  }

  // Party totals are useful for the table and chart, but they should never prevent the public
  // figures themselves from rendering. Empty totals simply display zero until the roll-up exists.
  const totalsRes = await selectTotals(db, TOTALS[level], TOTALS_FALLBACK[level], eid)
  if (totalsRes.error) fail(totalsRes.error)
  const totalsRows = level === 'national'
    ? (totalsRes.data ?? [])
    : (totalsRes.data ?? []).filter((r) => Number(r[ownKey]) === Number(id))

  let children = []
  let childTotals = []
  let puRows = []
  let puPartyRows = []

  if (level !== 'ward') {
    const childKey = KEY[level]
    const [childrenRes, childTotalsRes] = await Promise.all([
      db(CHILD[level]).select('*').eq('election_id', eid).order(NAME[level]),
      selectTotals(db, CHILD_TOTALS[level], CHILD_TOTALS_FALLBACK[level], eid),
    ])
    if (childrenRes.error) fail(childrenRes.error)
    if (childTotalsRes.error) fail(childTotalsRes.error)
    children = childrenRes.data ?? []
    if (level !== 'national') children = children.filter((r) => Number(r[cfg.key]) === Number(id))
    const visible = new Set(children.map((r) => r[childKey]))
    childTotals = (childTotalsRes.data ?? []).filter((r) => visible.has(r[childKey]))
  } else {
    const pu = await db('public_pu_figures').select('*').eq('election_id', eid).eq('ward_id', id).order('pu_code')
    if (pu.error) fail(pu.error)
    puRows = pu.data ?? []
    const puIds = puRows.map((row) => row.polling_unit_id)
    if (puIds.length) {
      const pv = await db('public_pu_party_votes').select('*').eq('election_id', eid).in('polling_unit_id', puIds)
      if (pv.error) fail(pv.error)
      puPartyRows = pv.data ?? []
    }
  }

  const crumbs = []
  if (level === 'lga' && meta.states) crumbs.push({ label: meta.states.name, to: `/state/${meta.states.id}` })
  if (level === 'ward' && meta.lgas) {
    crumbs.push({ label: meta.lgas.states?.name, to: `/state/${meta.lgas.state_id}` })
    crumbs.push({ label: meta.lgas.name, to: `/lga/${meta.lgas.id}` })
  }

  return {
    election: electionRes.data,
    parties: partiesRes.data ?? [],
    meta,
    figures: figuresRes.data,
    totalsRows,
    children,
    childTotals,
    crumbs,
    puRows,
    puPartyRows,
  }
}

export default function Area({ level }) {
  const { id } = useParams()
  const qs = useLocation().search
  const { elections, eid, election, setElection } = useElection()
  const { data, loading, error, updatedAt } = useLive(() => eid ? loadArea(level, id, eid) : null, [level, id, eid])
  const cfg = LEVELS[level]

  if (!isConfigured) return <Layout title="Live results"><p className="p-4 text-amber-800">Supabase keys are missing.</p></Layout>

  const f = data?.figures
  const currentPartyTotals = sumByParty(data?.totalsRows ?? [], 'votes')
  const totals = f && {
    registered: Number(f.registered_voters ?? 0), accredited: Number(f.accredited_voters ?? 0),
    valid: Number(f.valid_votes ?? 0), rejected: Number(f.rejected_votes ?? 0), cast: Number(f.total_votes_cast ?? 0),
    countedPus: Number(f.reported_pus ?? 0), totalPus: Number(f.total_pus ?? 0), partyVotes: currentPartyTotals,
  }

  const trail = [{ label: 'Nigeria', to: level === 'national' ? undefined : `/results${qs}` }, ...(data?.crumbs ?? [])]
  if (level !== 'national') trail.push({ label: data?.meta?.name ?? 'Loading…' })

  const childKey = KEY[level]
  const childName = NAME[level]
  const byChild = new Map()
  for (const row of data?.childTotals ?? []) {
    const k = row[childKey]
    if (!byChild.has(k)) byChild.set(k, {})
    byChild.get(k)[row.party_id] = Number(row.votes ?? 0)
  }

  const puByParty = new Map()
  for (const row of data?.puPartyRows ?? []) {
    if (!puByParty.has(row.polling_unit_id)) puByParty.set(row.polling_unit_id, {})
    puByParty.get(row.polling_unit_id)[row.party_id] = Number(row.votes ?? 0)
  }

  const title = level === 'national' ? 'Live results' : data?.meta?.name ?? 'Live results'
  const visiblePus = data?.puRows ?? []

  return (
    <Layout wide>
      <div className="border-b bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <nav className="flex min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap text-sm" aria-label="Breadcrumb">
            {trail.map((c, i) => <span key={`${c.label}-${i}`} className="flex items-center gap-1">{i > 0 && <span className="text-slate-300">/</span>}{c.to ? <Link className="hover:underline" to={`${c.to}${c.to.includes('?') ? '' : qs}`}>{c.label}</Link> : <span className="font-semibold">{c.label}</span>}</span>)}
          </nav>
          {elections?.length > 1 && <select className="block h-11 w-full rounded-xl border-2 border-ng bg-white px-3 text-sm font-semibold shadow-sm outline-none focus:ring-2 focus:ring-ng/30 sm:w-auto" value={eid ?? ''} onChange={(e) => setElection(e.target.value)} aria-label="Election">{elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>}
        </div>
      </div>

      <main className="mx-auto max-w-7xl px-4 py-5 sm:py-7">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div><h1 className="text-2xl font-bold tracking-tight">{title}</h1><p className="text-sm text-slate-500">{election?.name ?? 'Election results'}{election?.election_date ? ` · ${fmtDate(election.election_date)}` : ''}</p></div>
          {updatedAt && <span className="text-xs text-slate-500">Updated {updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
        </div>
        {error && <Card className="mt-5 border-red-200"><CardContent className="p-4 text-sm text-red-800">{friendlyError(error, 'load these results')}</CardContent></Card>}
        {loading && !data && <p className="mt-6 text-sm text-slate-500">Loading results…</p>}

        {data && f && <>
          {level !== 'ward' && <ResultsTable title={CHILD_LABEL[cfg.child]} rows={data.children} parties={data.parties} votesByChild={byChild} childKey={childKey} nameKey={childName} nameLabel={CHILD_LABEL[cfg.child].replace(/s$/, '')} extra={EXTRA[level]} totals={totals} to={(r) => `/${cfg.child}/${r[childKey]}${qs}`} />}
          {level === 'ward' && <ResultsTable title="Polling units" rows={visiblePus} parties={data.parties} votesByChild={puByParty} childKey="polling_unit_id" nameKey="pu_name" nameLabel="Polling unit" puRows totals={totals} to={(r) => `/pu/${r.polling_unit_id}${qs}`} />}
          <PartyResults parties={data.parties} totals={currentPartyTotals} valid={totals.valid} rejected={totals.rejected} cast={totals.cast} />
        </>}
      </main>
    </Layout>
  )
}