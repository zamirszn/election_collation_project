import { Button } from '../../components/ui/button'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { fmt, fmtDate, titleCase } from '../../lib/areas'
import { friendlyError } from '../../lib/messages'
import { StatTile } from '../../components/Card'
import AdminPage from './AdminPage'

// The landing page for an administrator: four counts, then the elections and how far each has got.
//
// It was rebuilt deliberately short. A setup checklist and three "across every election" charts
// (progress, turnout, which party is strong where) used to sit between the counts and the list, and
// they answered questions nobody asks on arrival — the charts still render at every level inside the
// drill-down, which is where those figures actually live, and /admin/results is the full per-election
// view. What is left here is what the page is for: how much has been entered, and which election to
// open. Keep the summaries in plain words — "2,200 of 2,244 polling units have sent results", not
// verification states, flagged counts or margins. An admin who wants the detail opens the election.

// One plain word for where an election has got to. `is_locked` is checked first because a closed
// election is closed whatever its count is at — an admin locking one stops agents submitting, and
// that matters more on this page than how many units got in first.
function statusOf(e) {
  if (e.is_locked) return 'Closed'
  if (e.reported_pus === 0) return 'Not started'
  if (e.reported_pus >= e.total_pus) return 'All results in'
  return 'Counting'
}

// One short sentence, in the words an administrator would use out loud.
function summaryOf(e) {
  if (e.total_pus === 0) return 'This election does not cover any polling units yet.'
  if (e.reported_pus === 0) return `No results yet. It covers ${fmt(e.total_pus)} polling units.`
  if (e.reported_pus >= e.total_pus) return `All ${fmt(e.total_pus)} polling units have sent results.`
  return `${fmt(e.reported_pus)} of ${fmt(e.total_pus)} polling units have sent results.`
}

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
  const [elections, setElections] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setError(null)
    Promise.all([
      count('polling_units'), count('parties'),
      count('profiles', (q) => q.eq('role', 'agent').eq('disabled', false)),
      count('profiles', (q) => q.in('role', ['ward_officer', 'lga_officer']).eq('disabled', false)),
      // election_figures rather than the elections table: it carries the polling unit counts each
      // summary sentence needs, so the list is one query rather than one per election.
      supabase.from('election_figures').select('*'),
    ]).then(([pus, parties, agents, officers, e]) => {
      // Without this a failed load leaves the page on "Loading…" for good, with the cards and the
      // list both silently missing and nothing to say why.
      if (e.error) throw e.error
      if (cancelled) return
      setStats({ pus, parties, agents, officers })
      // Nearest election date first, undated ones last.
      const rows = (e.data ?? []).slice()
      rows.sort((a, b) => ((a.election_date ?? '9999') < (b.election_date ?? '9999') ? -1 : 1))
      setElections(rows)
    }).catch((err) => { if (!cancelled) setError(err) })
    return () => { cancelled = true }
  }, [attempt])

  const cards = stats && [
    ['Polling units', stats.pus, '/admin/polling-units', 'Every unit results can come from'],
    ['Parties', stats.parties, '/admin/parties', 'On the agent form and the public charts'],
    ['Active agents', stats.agents, '/admin/users', 'Field agents who can submit'],
    ['Active officers', stats.officers, '/admin/users', 'Who verify what comes in'],
  ]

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

      {!error && (
        <section className="mt-8" aria-labelledby="elections-heading">
          <h2 id="elections-heading" className="font-display text-lg font-bold text-slate-900">Elections</h2>
          {elections === null ? (
            <p className="mt-2 text-slate-500">Loading…</p>
          ) : elections.length === 0 ? (
            <p className="mt-2 text-slate-600">
              No elections yet. <Link className="underline" to="/admin/elections">Create one</Link> and agents can start
              sending in results.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
              {elections.map((e) => (
                <li key={e.election_id}>
                  {/* Each row is the way into that election's situation room, and the count cards
                      above are links too — a page that teaches "these are clickable" and then breaks
                      the rule is worse than one that never did. The chevron is not hover-only,
                      because there is no hover on a tablet in a situation room. */}
                  <Link to={`/admin/results/${e.election_id}`}
                    className="flex items-center justify-between gap-4 rounded-2xl px-4 py-4 hover:bg-slate-50 focus-visible:bg-slate-50">
                    <span className="min-w-0">
                      <span className="block font-medium text-slate-900">{e.name}</span>
                      <span className="mt-0.5 block text-sm text-slate-500">
                        {[titleCase(e.election_type), fmtDate(e.election_date)].filter(Boolean).join(' · ')}
                      </span>
                      <span className="mt-1 block text-sm text-slate-600">{summaryOf(e)}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-3">
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-700">{statusOf(e)}</span>
                      <span aria-hidden="true" className="text-slate-400">›</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </AdminPage>
  )
}
