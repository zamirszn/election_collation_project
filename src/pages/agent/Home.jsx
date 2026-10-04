import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Layout from '../../components/Layout'
import { useAuth } from '../../hooks/useAuth'
import { useSyncQueue } from '../../hooks/useSyncQueue'
import { supabase } from '../../lib/supabase'

const STATUS = { submitted: 'Submitted', verified: 'Verified', flagged: 'Needs correction' }
const TONE = { submitted: 'bg-blue-50 text-blue-800', verified: 'bg-ng-soft text-ng-dark', flagged: 'bg-red-50 text-red-800' }

export default function AgentHome() {
  const { profile } = useAuth()
  const { items, syncing, sync, discard } = useSyncQueue()
  const [pu, setPu] = useState(null)
  const [elections, setElections] = useState([])
  const [results, setResults] = useState({})

  useEffect(() => {
    if (!profile?.polling_unit_id) return
    supabase.from('polling_units').select('pu_code,name,registered_voters,wards(name,lgas(name,states(name)))').eq('id', profile.polling_unit_id).maybeSingle().then(({ data }) => setPu(data))
    supabase.from('elections').select('*').order('election_date', { ascending: false }).then(({ data }) => setElections(data ?? []))
    supabase.from('results').select('election_id,status,flag_reason').then(({ data }) => setResults(Object.fromEntries((data ?? []).map((r) => [r.election_id, r]))))
  }, [profile, items.length])

  if (!profile?.polling_unit_id) return <Layout title="Agent portal"><p>You have not been assigned a polling unit yet. Contact your coordinator.</p></Layout>

  return (
    <Layout title="Your polling unit">
      {pu && (
        <div className="rounded-xl border border-slate-200 p-4">
          <p className="text-lg font-semibold">{pu.name}</p>
          <p className="text-sm text-slate-600">{pu.pu_code} · {pu.wards?.name}, {pu.wards?.lgas?.name}, {pu.wards?.lgas?.states?.name}</p>
          <p className="mt-1 text-sm text-slate-600">Registered voters: {pu.registered_voters ?? 'not set'}</p>
        </div>
      )}

      {items.map((i) => (
        <div key={i.id} className={`mt-4 rounded-xl p-4 text-sm ${i.state === 'failed' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
          {i.state === 'failed' ? (
            <>
              <p className="font-semibold">A submission was rejected</p>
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
      {elections.length === 0 && <p className="text-slate-600">No elections have been set up yet.</p>}
      <ul className="space-y-3">
        {elections.map((e) => {
          const r = results[e.id]
          return (
            <li key={e.id} className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{e.name}</p>
                  <p className="text-sm text-slate-600">{e.election_type} · {e.election_date}{e.is_locked && ' · Locked'}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-sm ${r ? TONE[r.status] : 'bg-slate-100 text-slate-700'}`}>{r ? STATUS[r.status] : 'Not started'}</span>
              </div>
              {r?.status === 'flagged' && <p className="mt-2 text-sm text-red-700">Reason: {r.flag_reason || 'Your officer asked for a correction.'}</p>}
              <Link to={`/agent/results/${e.id}`} className="btn mt-3 w-full">{!r ? 'Enter results' : r.status === 'verified' || e.is_locked ? 'View results' : 'Edit results'}</Link>
            </li>
          )
        })}
      </ul>
    </Layout>
  )
}
