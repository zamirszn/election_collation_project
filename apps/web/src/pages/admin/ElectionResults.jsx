import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import AdminPage from './AdminPage'
import DrilldownCrumbs from '../../components/admin/DrilldownCrumbs'
import WardResultsGrid from '../../components/admin/WardResultsGrid'
import PartyMark from '../../components/PartyMark'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { fmt, fmtDate, pct, titleCase } from '../../lib/areas'
import { num } from '../../lib/resultLevels'

// One election, its polling units, and what each party got.
//
// This is what `/admin/results/:eid` renders, and what an administrator lands on when they open an
// election from the console. It used to be the first step of a descent — pick the election, then
// pick a state, then an LGA, then a ward, and only then see a polling unit — so answering "how is
// this election going" took four screens and a guess about which state to look in. The table is now
// the page. The descent above it still exists and is still reachable, through the ward named on each
// row, for anyone who wants to read a single ward closely.
//
// Two things about reading it:
//
//   * The units are paged in the database, not in the browser. Bayelsa is 2,244 units, Abia 4,062 and
//     Benue 5,102, and every unit carries 22 party figures — 112,000 rows for Benue alone. So a page
//     is 100 units, the count comes from the database, and the search is a query rather than a filter
//     over rows the browser does not have.
//   * The footer is the election's own total, from `election_figures` and `election_totals`, not the
//     sum of the page on screen. A footer that added up one page of twenty would be a worse lie than
//     no footer at all.
//
// There are no charts on this page. The votes-by-party block at the bottom is a plain table.
const PAGE = 100

// Spelled out rather than `select('*')`: `pu_figures` also carries the LGA and state of every unit,
// which this page does not show and which nothing here should start depending on by accident.
const PU_COLS = 'polling_unit_id,pu_code,pu_name,ward_id,ward_name,result_id,status,'
  + 'registered_voters,accredited_voters,valid_votes,rejected_votes,total_votes_cast,over_voting,over_accredited'

async function loadMeta(eid) {
  const [el, fig, tot] = await Promise.all([
    supabase.from('elections').select('id,name,election_type,election_date,is_locked').eq('id', eid).maybeSingle(),
    supabase.from('election_figures').select('*').eq('election_id', eid).maybeSingle(),
    supabase.from('election_totals').select('party_id,votes').eq('election_id', eid),
  ])
  const failed = [el, fig, tot].find((r) => r.error)
  if (failed) throw new Error(failed.error.message)
  return { election: el.data, figures: fig.data, partyRows: tot.data ?? [] }
}

async function loadPage(eid, needle, page) {
  const from = (page - 1) * PAGE
  let q = supabase.from('pu_figures').select(PU_COLS, { count: 'exact' })
    .eq('election_id', eid).order('pu_code').range(from, from + PAGE - 1)
  if (needle) q = q.or(`pu_code.ilike.%${needle}%,pu_name.ilike.%${needle}%`)

  const [pu, ps] = await Promise.all([q, supabase.from('parties').select('*').order('acronym')])
  const failed = [pu, ps].find((r) => r.error)
  if (failed) throw new Error(failed.error.message)

  const rows = pu.data ?? []
  const parties = ps.data ?? []
  const ids = rows.map((r) => r.result_id).filter(Boolean)

  // The votes for this page only. Asking for the election's party_votes in one go is 112,000 rows
  // for Benue, which the browser would then throw almost all of away.
  let votes = []
  if (ids.length) {
    const v = await supabase.from('party_votes').select('result_id,party_id,votes').in('result_id', ids)
    if (v.error) throw new Error(v.error.message)
    votes = v.data ?? []
  }

  // Keyed by acronym, which is the shape the grid reads and the shape the workbook's columns are in.
  const acronymOf = new Map(parties.map((p) => [p.id, p.acronym]))
  const byResult = new Map()
  for (const v of votes) {
    const acronym = acronymOf.get(v.party_id)
    if (!acronym) continue
    if (!byResult.has(v.result_id)) byResult.set(v.result_id, {})
    byResult.get(v.result_id)[acronym] = num(v.votes)
  }

  return {
    rows: rows.map((r) => ({ ...r, party_votes: byResult.get(r.result_id) ?? {} })),
    count: pu.count ?? 0,
    parties,
  }
}

export default function ElectionResults() {
  const { eid: eidRaw } = useParams()
  const eid = Number(eidRaw)

  const [query, setQuery] = useState('')
  const [needle, setNeedle] = useState('')
  const [page, setPage] = useState(1)

  // Debounced, and stripped of the characters PostgREST would read as separators or wildcards.
  useEffect(() => {
    const t = setTimeout(() => setNeedle(query.replace(/[%,()*]/g, '').trim().toLowerCase()), 250)
    return () => clearTimeout(t)
  }, [query])

  useEffect(() => { setPage(1) }, [needle, eid])

  const meta = useLive(() => loadMeta(eid), [eid])
  const list = useLive(() => loadPage(eid, needle, page), [eid, needle, page])

  const election = meta.data?.election
  const figures = meta.data?.figures
  const parties = list.data?.parties ?? []
  const rows = list.data?.rows ?? []
  const count = list.data?.count ?? 0
  const pageCount = Math.max(1, Math.ceil(count / PAGE))

  const acronymOf = useMemo(() => new Map(parties.map((p) => [p.id, p.acronym])), [parties])

  // The election's totals, in the shape the grid's footer wants. `partyVotes` is keyed by acronym
  // because the grid's columns are.
  const totals = useMemo(() => {
    const f = figures
    if (!f) return null
    const partyVotes = {}
    for (const r of meta.data?.partyRows ?? []) {
      const acronym = acronymOf.get(r.party_id)
      if (acronym) partyVotes[acronym] = num(r.votes)
    }
    return {
      registered: num(f.registered_voters), accredited: num(f.accredited_voters),
      valid: num(f.valid_votes), rejected: num(f.rejected_votes), cast: num(f.total_votes_cast),
      overVotingPus: num(f.over_voting_pus), overVotingVotes: num(f.over_voting_votes),
      overAccreditedPus: num(f.over_accredited_pus),
      flaggedPus: num(f.flagged_pus), flaggedVotes: num(f.flagged_votes),
      countedPus: num(f.reported_pus), totalPus: num(f.total_pus),
      partyVotes,
    }
  }, [figures, meta.data, acronymOf])

  // Parties that actually polled, most votes first. A party with no votes is a row of zeroes nobody
  // scrolls to, and 22 of them would bury the answer.
  const partySummary = useMemo(() => {
    const list_ = parties
      .map((p) => ({ party: p, votes: totals?.partyVotes?.[p.acronym] ?? 0 }))
      .filter((r) => r.votes > 0)
      .sort((a, b) => b.votes - a.votes)
    return list_
  }, [parties, totals])

  const error = meta.error || list.error
  const loading = (meta.loading && !meta.data) || (list.loading && !list.data)
  const busy = list.loading && !!list.data

  // The name and date go in the console's own header rather than in an <h1> here: the shell already
  // renders one, and a second page-level heading would leave the document with two.
  const subtitle = [election && titleCase(election.election_type),
    election?.election_date ? fmtDate(election.election_date) : null].filter(Boolean).join(' · ')

  return (
    <AdminPage title={election?.name ?? 'Election'} subtitle={subtitle || undefined}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <DrilldownCrumbs election={election} />
        {list.updatedAt && <p className="text-xs text-slate-500">Updated {list.updatedAt.toLocaleTimeString()}</p>}
      </div>

      {election?.is_locked && (
        <p className="mt-4 rounded-xl bg-slate-100 p-3 text-sm">
          This election is closed. No figures can be changed while it is being finalised.
        </p>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          We could not load this election's results. Check your connection — this page keeps trying.
        </p>
      )}
      {loading && <p className="mt-6 text-slate-500">Loading…</p>}

      {meta.data && !figures && !loading && (
        <p className="mt-6 rounded-xl border border-slate-200 p-6">
          <span className="font-semibold">This election has no polling units.</span>
          <span className="mt-1 block text-slate-600">
            Either it covers no area yet, or its areas have no polling units in them.{' '}
            <Link to="/admin/elections" className="underline">Change what it covers</Link>.
          </span>
        </p>
      )}

      {figures && (
        <>
          <p className="mt-4 text-slate-600">
            <strong className="font-semibold text-slate-900">{fmt(totals.countedPus)}</strong> of{' '}
            {fmt(totals.totalPus)} polling units have sent results
            {totals.totalPus > 0 && ` (${pct(totals.countedPus, totals.totalPus)}%)`}.
          </p>

          <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-lg font-semibold">Polling unit results</h2>
            <label className="text-sm">
              <span className="block text-slate-600">Find a polling unit</span>
              <Input className="mt-1" type="search" value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Code or name" aria-label="Search polling units by code or name" />
            </label>
          </div>

          <p className="mt-2 text-sm text-slate-600">
            {needle
              ? `${fmt(count)} polling unit${count === 1 ? '' : 's'} match “${needle}”.`
              : `${fmt(count)} polling unit${count === 1 ? '' : 's'} in this election.`}
          </p>

          {/* The previous page stays on screen while the next one loads, dimmed, rather than the
              table collapsing to a spinner and the page jumping under the reader. */}
          <div className={`mt-3 transition-opacity ${busy ? 'opacity-60' : ''}`}
            aria-busy={busy || undefined}>
            <WardResultsGrid rows={rows} parties={parties} totals={totals} wardColumn
              caption="Results for every polling unit in this election, one row each, with a total row" />
          </div>

          {pageCount > 1 && (
            <nav className="mt-4 flex items-center justify-between gap-3" aria-label="Polling unit pages">
              <Button type="button" variant="outline" onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}>Previous</Button>
              <p className="text-sm text-slate-600">Page {fmt(page)} of {fmt(pageCount)}</p>
              <Button type="button" variant="outline" onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={page === pageCount}>Next</Button>
            </nav>
          )}

          <p className="mt-2 text-sm text-slate-600">
            The totals row covers all {fmt(totals.totalPus)} polling units in this election, not only the{' '}
            {fmt(rows.length)} on this page.
            {needle && ' Your search narrows the rows above, not the totals below them.'}
          </p>

          <h2 className="mt-10 text-lg font-semibold">Votes by party</h2>
          {partySummary.length === 0 ? (
            <p className="mt-2 text-slate-600">No votes have been counted yet.</p>
          ) : (
            <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200">
              <table className="w-full text-sm">
                <caption className="sr-only">Total votes for each party across this election</caption>
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-display text-xs font-bold uppercase tracking-wider text-slate-700">
                    <th scope="col" className="px-3 py-2 text-left">Party</th>
                    <th scope="col" className="px-3 py-2 text-right">Votes</th>
                    <th scope="col" className="px-3 py-2 text-right">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {partySummary.map(({ party, votes }) => (
                    <tr key={party.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2">
                        <span className="flex items-center gap-2">
                          <PartyMark party={party} size={20} />
                          <span className="font-medium">{party.acronym}</span>
                          <span className="text-slate-500">{party.name}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmt(votes)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                        {pct(votes, totals.valid)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 bg-slate-100 font-semibold">
                    <td className="px-3 py-2">Total valid votes</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.valid)}</td>
                    <td className="px-3 py-2" />
                  </tr>
                  <tr className="bg-slate-100">
                    <td className="px-3 py-2">Rejected ballots</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.rejected)}</td>
                    <td className="px-3 py-2" />
                  </tr>
                  <tr className="bg-slate-100 font-semibold">
                    <td className="px-3 py-2">Total votes cast</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.cast)}</td>
                    <td className="px-3 py-2" />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {totals.flaggedPus > 0 && (
            <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              {fmt(totals.flaggedPus)} polling unit{totals.flaggedPus === 1 ? '' : 's'} are on hold, holding{' '}
              {fmt(totals.flaggedVotes)} votes. They are left out of every total above until an officer
              clears them.
            </p>
          )}
        </>
      )}
    </AdminPage>
  )
}
