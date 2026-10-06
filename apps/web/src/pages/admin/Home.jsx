import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { fmt } from '../../lib/areas'
import AdminPage from './AdminPage'

const count = (table, filter) => {
  let q = supabase.from(table).select('*', { count: 'exact', head: true })
  if (filter) q = filter(q)
  return q.then(({ count: c }) => c ?? 0)
}

export default function AdminHome() {
  const { profile } = useAuth()
  const [stats, setStats] = useState(null)
  const [elections, setElections] = useState([])

  useEffect(() => {
    Promise.all([
      count('polling_units'), count('parties'),
      count('profiles', (q) => q.eq('role', 'agent').eq('disabled', false)),
      count('profiles', (q) => q.in('role', ['ward_officer', 'lga_officer']).eq('disabled', false)),
      supabase.from('elections').select('*').order('election_date', { ascending: false }),
      supabase.from('reporting_progress').select('*'),
    ]).then(([pus, parties, agents, officers, e, p]) => {
      setStats({ pus, parties, agents, officers })
      const prog = Object.fromEntries((p.data ?? []).map((x) => [x.election_id, x]))
      setElections((e.data ?? []).map((x) => ({ ...x, prog: prog[x.id] })))
    })
  }, [])

  const cards = stats && [
    ['Polling units', stats.pus, '/admin/polling-units'], ['Parties', stats.parties, '/admin/parties'],
    ['Active agents', stats.agents, '/admin/users'], ['Active officers', stats.officers, '/admin/users'],
  ]

  return (
    <AdminPage title="Admin console">
      <p className="text-slate-600">Signed in as <strong>{profile?.full_name}</strong>.</p>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards ? cards.map(([label, n, to]) => (
          <Link key={label} to={to} className="rounded-xl border border-slate-200 p-4 hover:bg-slate-50">
            <span className="block text-2xl font-bold">{fmt(n)}</span><span className="text-sm text-slate-600">{label}</span>
          </Link>
        )) : <p className="col-span-full text-slate-500">Loading…</p>}
      </div>

      <h2 className="mt-8 text-lg font-semibold">Elections</h2>
      {elections.length === 0 ? <p className="mt-2 text-slate-600">No elections yet. <Link className="underline" to="/admin/elections">Create one</Link>.</p> : (
        <ul className="mt-2 divide-y divide-slate-200 rounded-xl border border-slate-200">
          {elections.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
              <span>
                <span className="block font-medium">{e.name}</span>
                <span className="text-sm text-slate-600">{e.prog ? `${fmt(e.prog.reported_pus)} of ${fmt(e.prog.total_pus)} reported · ${fmt(e.prog.verified_pus)} verified` : ''}</span>
              </span>
              <span className={`rounded-full px-3 py-1 text-sm ${e.is_locked ? 'bg-red-50 text-red-800' : 'bg-ng-soft text-ng-dark'}`}>{e.is_locked ? 'Locked' : 'Open'}</span>
            </li>
          ))}
        </ul>
      )}
    </AdminPage>
  )
}
