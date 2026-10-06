import { Button } from '../../components/ui/button'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { fmt } from '../../lib/areas'
import { groupByChild } from '../../lib/resultLevels'
import { friendlyError } from '../../lib/messages'
import ResultCharts from '../../components/admin/ResultCharts'
import { Leaderboard, PartyComparison, leaderOf } from '../../components/admin/Analytics'
import SetupChecklist from '../../components/admin/SetupChecklist'
import Card, { StatTile } from '../../components/Card'
import PartyMark from '../../components/PartyMark'
import AdminPage from './AdminPage'

const count = (table, filter) => {
  let q = supabase.from(table).select('*', { count: 'exact', head: true })
  if (filter) q = filter(q)
  return q.then(({ count: c, error }) => {
    if (error) throw error
    return c ?? 0
  })
}

export default function AdminHome() {
  const { profile } = useAuth()
  const [stats, setStats] = useState(null)
  const [elections, setElections] = useState([])
  const [parties, setParties] = useState([])
  const [byElection, setByElection] = useState(new Map())
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setError(null)
    Promise.all([
      count('polling_units'), count('parties'),
      count('profiles', (q) => q.eq('role', 'agent').eq('disabled', false)),
      count('profiles', (q) => q.in('role', ['ward_officer', 'lga_officer']).eq('disabled', false)),
      // election_figures, not reporting_progress: it carries the register, the flag counts and the
      // over-vote count as well, so the overview says as much as the drill-down it leads into.
      supabase.from('election_figures').select('*'),
      // The party roll-up one level above state_totals, so the comparison chart below is one query
      // rather than every state of every election summed in the browser.
      supabase.from('election_totals').select('*'),
      supabase.from('parties').select('*').order('acronym'),
    ]).then(([pus, parties_, agents, officers, e, totals, ps]) => {
      // Without this a failed load leaves the page on "Loading…" for good, with the cards, the
      // charts and the elections list all silently missing and nothing to say why.
      for (const res of [e, totals, ps]) if (res.error) throw res.error
      if (cancelled) return
      setStats({ pus, parties: parties_, agents, officers })
      const rows = (e.data ?? []).slice()
      rows.sort((a, b) => ((a.election_date ?? '9999') < (b.election_date ?? '9999') ? -1 : 1))
      setElections(rows)
      setParties(ps.data ?? [])
      setByElection(groupByChild(totals.data, 'election_id'))
    }).catch((err) => { if (!cancelled) setError(err) })
    return () => { cancelled = true }
  }, [attempt])

  const cards = stats && [
    ['Polling units', stats.pus, '/admin/polling-units', 'Every unit results can come from'],
    ['Parties', stats.parties, '/admin/parties', 'On the agent form and the public charts'],
    ['Active agents', stats.agents, '/admin/users', 'Field agents who can submit'],
    ['Active officers', stats.officers, '/admin/users', 'Who verify what comes in'],
  ]

  // A comparison of one thing is not a comparison: both of these render nothing until a second
  // election exists, which is why the rows below carry their leader inline as well.
  const chartArgs = { children: elections, nameKey: 'name', parties, totalsByChild: byElection,
    childKey: 'election_id', childLabel: 'Elections', childNoun: 'election' }

  return (
    <AdminPage title="Admin console">
      <p className="text-slate-600">Signed in as <strong>{profile?.full_name}</strong>.</p>

      {error && (
        <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
          <p className="font-semibold">{friendlyError(error, 'load this page')}</p>
          <Button variant="outline" className="mt-3" onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
        </div>
      )}

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards ? cards.map(([label, n, to, hint]) => (
          <StatTile key={label} label={label} value={fmt(n)} to={to} hint={hint} />
        )) : !error && <p className="col-span-full text-slate-500">Loading…</p>}
      </div>

      {/* Only while something is still missing; it disappears once the console is set up. */}
      {stats && <SetupChecklist pollingUnits={stats.pus} parties={stats.parties} agents={stats.agents} elections={elections} />}

      {/* Across every election, not inside one: the per-election bars in the list below answer "how
          is this one doing", this answers "which one needs me". Each chart brings its own panel. */}
      {elections.length > 0 && (
        <div className="mt-6">
          <h2 className="font-display text-lg font-bold text-slate-900">Across every election</h2>
          <p className="mt-0.5 text-sm text-slate-500">How far along each one is, and who is leading it.</p>
          <ResultCharts rows={elections} nameKey="name" unitLabel="elections"
            progressTitle="How far along each election is" />
          <PartyComparison {...chartArgs} />
          <Leaderboard {...chartArgs} />
        </div>
      )}

      <Card className="mt-6" title="Elections"
        subtitle="Open an election to work down through its states, local governments, wards and polling units."
        actions={<Button variant="outline" asChild className="!px-4 !py-2 text-sm"><Link to="/admin/elections" className="!px-4 !py-2 text-sm">Manage elections</Link></Button>}>
        {elections.length === 0 ? (
          <p className="text-slate-600">No elections yet. <Link className="underline" to="/admin/elections">Create one</Link>.</p>
        ) : (
          <ul className="-mx-2 divide-y divide-slate-200">
            {elections.map((e) => {
              const lead = leaderOf(byElection.get(e.election_id), parties)
              return (
              // The stat tiles above are links, so these rows have to be too — a page that teaches
              // "cards are clickable" and then breaks the rule is worse than one that never did.
              <li key={e.election_id}>
                <Link to={`/admin/results/${e.election_id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg px-2 py-4 hover:bg-slate-50 focus-visible:bg-slate-50">
                  <span className="min-w-0">
                    <span className="block font-medium">{e.name}</span>
                    {/* The leading party here rather than only inside the election, because "which
                        election needs me" and "who is winning which" are asked together. */}
                    {lead && (
                      <span className="mt-1 flex items-center gap-1.5 text-sm text-slate-600">
                        <PartyMark party={lead.party} size={16} />
                        <span><span className="font-medium text-slate-800">{lead.party.acronym}</span> leading, {lead.share.toFixed(1)}%{lead.runnerUp ? ` · +${fmt(lead.margin)} over ${lead.runnerUp.acronym}` : ''}</span>
                      </span>
                    )}
                    <span className="text-sm text-slate-600">
                      {fmt(e.reported_pus)} of {fmt(e.total_pus)} polling units reported · {fmt(e.verified_pus)} verified
                    </span>
                    {(e.over_voting_pus > 0 || e.over_accredited_pus > 0 || e.flagged_pus > 0) && (
                      <span className="mt-1 flex flex-wrap gap-2 text-xs">
                        {e.over_voting_pus > 0 && (
                          <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-800">{fmt(e.over_voting_pus)} over-voted</span>
                        )}
                        {e.over_accredited_pus > 0 && (
                          <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-800">{fmt(e.over_accredited_pus)} over-accredited</span>
                        )}
                        {e.flagged_pus > 0 && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-900">{fmt(e.flagged_pus)} flagged, excluded</span>
                        )}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className={`rounded-full px-3 py-1 text-sm ${e.is_locked ? 'bg-red-50 text-red-800' : 'bg-ng-soft text-ng-dark'}`}>{e.is_locked ? 'Locked' : 'Open'}</span>
                    <span aria-hidden="true" className="text-slate-400">›</span>
                  </span>
                </Link>
              </li>
              )
            })}
          </ul>
        )}
      </Card>
    </AdminPage>
  )
}
