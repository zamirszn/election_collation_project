import { Button } from '../../components/ui/button'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Layout from '../../components/Layout'
import { useAuth } from '../../hooks/useAuth'
import { useSyncQueue } from '../../hooks/useSyncQueue'
import { supabase } from '../../lib/supabase'
import { statusOf } from '../../lib/status'
import { friendlyError } from '../../lib/messages'
import { fmtDate, titleCase } from '../../lib/areas'

// How long the "sent" confirmation stays up. Long enough to be read on a phone, short enough that it
// is gone before the next result is entered.
const ALL_SENT_MS = 8000

export default function AgentHome() {
  const { profile } = useAuth()
  const { items, syncing, sync, discard, lastSent } = useSyncQueue()
  const [pu, setPu] = useState(null)
  const [elections, setElections] = useState([])
  const [results, setResults] = useState({})
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [showSent, setShowSent] = useState(false)

  useEffect(() => {
    if (!profile?.polling_unit_id) { setLoading(false); return }
    let cancelled = false
    setError(null)
    ;(async () => {
      try {
        const [a, b, c] = await Promise.all([
          supabase.from('polling_units').select('pu_code,name,registered_voters,wards(name,lgas(name,states(name)))').eq('id', profile.polling_unit_id).maybeSingle(),
          supabase.from('elections').select('*').order('election_date', { ascending: false }),
          supabase.from('results').select('election_id,status,flag_reason,flag_type').eq('polling_unit_id', profile.polling_unit_id),
        ])
        // A failed request is not an empty one. Without this the screen said "No elections have been
        // set up yet" whenever the phone had no signal — which sends an agent to phone their
        // coordinator about a problem that does not exist.
        for (const res of [a, b, c]) if (res.error) throw res.error
        if (cancelled) return
        setPu(a.data); setElections(b.data ?? [])
        setResults(Object.fromEntries((c.data ?? []).map((r) => [r.election_id, r])))
      } catch (err) {
        if (!cancelled) setError(err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [profile, items.length, attempt])

  // The queue row disappearing was the only sign a result had gone. Say it instead.
  useEffect(() => {
    if (!lastSent || items.length > 0) return
    setShowSent(true)
    const t = setTimeout(() => setShowSent(false), ALL_SENT_MS)
    return () => clearTimeout(t)
  }, [lastSent, items.length])

  if (!profile?.polling_unit_id) return (
    <Layout title="Your polling unit">
      <p className="text-slate-700">No polling unit has been assigned to you yet, so there is nothing to enter. Contact your coordinator.</p>
      <p className="mt-2 text-sm text-slate-500">Your account: {profile?.full_name}</p>
    </Layout>
  )

  if (loading && !pu && !error) return <Layout title="Your polling unit"><p className="text-slate-500">Loading…</p></Layout>

  return (
    <Layout title="Your polling unit">
      <div role="status" aria-live="polite">
        {showSent && (
          <p className="mb-4 rounded-xl bg-ng-soft p-4 text-sm font-semibold text-ng-dark">
            All results sent. {lastSent.count === 1 ? 'Your result has' : `Your ${lastSent.count} results have`} reached the server.
          </p>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
          <p className="font-semibold">{friendlyError(error, 'load your page')}</p>
          <Button variant="outline" className="mt-3" disabled={syncing} onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
        </div>
      )}

      {pu && (
        <div className="rounded-xl border border-slate-200 p-4">
          <p className="text-lg font-semibold">{pu.name}</p>
          <p className="text-sm text-slate-600">{pu.pu_code} · {pu.wards?.name}, {pu.wards?.lgas?.name}, {pu.wards?.lgas?.states?.name}</p>
          <p className="mt-1 text-sm text-slate-600">Registered voters: {pu.registered_voters ?? 'not available'}</p>
        </div>
      )}

      {items.map((i) => (
        <div key={i.id} className={`mt-4 rounded-xl p-4 text-sm ${i.state === 'failed' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
          {i.state === 'failed' ? (
            <>
              <p className="font-semibold">A submission was not accepted</p>
              <p>{i.error}</p>
              <Link className="mt-2 inline-block underline" to={`/agent/results/${i.electionId}`}>Fix and resend</Link>
              <button className="ml-4 underline" onClick={() => discard(i.id)}>Discard</button>
            </>
          ) : (
            <>
              <p className="font-semibold">Saved on this phone, waiting to send</p>
              <p>It will send automatically when the network returns.</p>
              <button className="mt-2 underline" disabled={syncing} onClick={sync}>{syncing ? 'Sending…' : 'Try now'}</button>
            </>
          )}
        </div>
      ))}

      <h2 className="mb-2 mt-6 text-lg font-semibold">Elections</h2>
      {!error && elections.length === 0 && (
        <div className="rounded-xl border border-slate-200 p-4 text-slate-700">
          <p className="font-medium">Nothing has been set up for you to report yet.</p>
          <p className="mt-1 text-sm">Your coordinator has to create the election before results can be entered. Keep this page bookmarked and try again later.</p>
        </div>
      )}
      <ul className="space-y-3">
        {elections.map((e) => {
          const r = results[e.id]
          return (
            <li key={e.id} className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{e.name}</p>
                  <p className="text-sm text-slate-600">{titleCase(e.election_type)} · {fmtDate(e.election_date)}{e.is_locked && ' · Locked'}</p>
                </div>
                <span className={`shrink-0 rounded-full px-3 py-1 text-sm ${statusOf(r).tone}`}>{statusOf(r).label}</span>
              </div>
              {r?.status === 'flagged' && <p className="mt-2 text-sm text-red-700">Reason: {r.flag_reason || 'Your officer reviewed this result.'}</p>}
              <Button variant="default" asChild className="mt-3 w-full"><Link to={`/agent/results/${e.id}`} className="mt-3 w-full">{!r ? 'Enter results' : r.status === 'verified' || e.is_locked ? 'View results' : 'Edit results'}</Link></Button>
            </li>
          )
        })}
      </ul>
    </Layout>
  )
}
