import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import Layout from '../../components/Layout'
import ChildResultsGrid from '../../components/admin/ChildResultsGrid'
import PartyResults from '../../components/PartyResults'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { fmtDate, titleCase } from '../../lib/areas'
import { num, partyTotals } from '../../lib/resultLevels'

async function load(eid) {
  const [el, fig, lgas, lgaPartyRows, parties, partyRows] = await Promise.all([
    supabase.from('elections').select('id,name,election_type,election_date,public_pu_detail').eq('id', eid).maybeSingle(),
    supabase.from('public_election_figures').select('*').eq('election_id', eid).maybeSingle(),
    supabase.from('public_lga_figures').select('*').eq('election_id', eid).order('state_name').order('lga_name'),
    supabase.from('lga_totals').select('*').eq('election_id', eid),
    supabase.from('parties').select('*').order('acronym'),
    supabase.from('election_totals').select('party_id,votes').eq('election_id', eid),
  ])
  const failed = [el, fig, lgas, lgaPartyRows, parties, partyRows].find((r) => r.error)
  if (failed) throw new Error(failed.error.message)
  return {
    election: el.data,
    figures: fig.data,
    lgas: lgas.data ?? [],
    lgaPartyRows: lgaPartyRows.data ?? [],
    parties: parties.data ?? [],
    partyRows: partyRows.data ?? [],
  }
}

export default function ElectionResults() {
  const { eid: raw } = useParams()
  const eid = Number(raw)
  const { data, loading, error } = useLive(() => load(eid), [eid])
  const figures = data?.figures
  const parties = data?.parties ?? []
  const lgas = data?.lgas ?? []
  const byLga = useMemo(() => {
    const out = new Map()
    for (const row of data?.lgaPartyRows ?? []) {
      if (!out.has(row.lga_id)) out.set(row.lga_id, {})
      out.get(row.lga_id)[row.party_id] = Number(row.votes ?? 0)
    }
    return out
  }, [data])
  const totals = figures && {
    registered: num(figures.registered_voters),
    accredited: num(figures.accredited_voters),
    valid: num(figures.valid_votes),
    rejected: num(figures.rejected_votes),
    cast: num(figures.total_votes_cast),
    countedPus: num(figures.reported_pus),
    totalPus: num(figures.total_pus),
    partyVotes: partyTotals(data?.partyRows, 'votes'),
  }
  const subtitle = [data?.election && titleCase(data.election.election_type), data?.election?.election_date ? fmtDate(data.election.election_date) : null].filter(Boolean).join(' · ')

  return (
    <Layout wide>
      <main className="mx-auto max-w-7xl px-4 py-5 sm:py-7">
        <nav className="mb-4 flex flex-wrap items-center gap-2 text-sm" aria-label="Breadcrumb">
          <Link to="/results" className="text-ng-dark underline">Elections</Link>
          <span className="text-slate-300">/</span>
          <span className="font-semibold">{data?.election?.name ?? 'Loading…'}</span>
        </nav>
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{data?.election?.name ?? 'Election results'}</h1>
            <p className="text-sm text-slate-500">{subtitle || 'Election results'}</p>
          </div>
          <Link to="/results" className="text-sm font-semibold text-ng-dark">← All elections</Link>
        </div>

        {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-800">We could not load these results. Please try again.</p>}
        {loading && !data && <p className="mt-6 text-slate-500">Loading results…</p>}

        {data && figures && (
          <>
            <h2 className="mb-3 mt-7 text-lg font-semibold">Local governments</h2>
            {lgas.length === 0 ? (
              <p className="rounded-xl border border-slate-200 p-5 text-slate-600">No published polling-unit results are available for this election yet.</p>
            ) : (
              <ChildResultsGrid
                rows={lgas}
                parties={parties}
                votesByChild={byLga}
                nameKey="lga_name"
                childKey="lga_id"
                nameLabel="Local government"
                extra={{ label: 'State', key: 'state_name' }}
                to={(r) => `/lga/${r.lga_id}?e=${eid}`}
                totals={totals}
                caption="Public results for every local government in this election"
                showOverVoting={false}
              />
            )}
            <PartyResults parties={parties} totals={totals.partyVotes} valid={totals.valid} rejected={totals.rejected} cast={totals.cast} />
          </>
        )}
      </main>
    </Layout>
  )
}
