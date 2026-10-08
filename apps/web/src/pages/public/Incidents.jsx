import { Link } from 'react-router-dom'
import Layout from '../../components/Layout'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Badge } from '../../components/ui/badge'
import { useElection } from '../../hooks/useElection'
import { useLive } from '../../hooks/useLive'
import { supabase, isConfigured } from '../../lib/supabase'
import { CATEGORY_LABEL, SEVERITY_LABEL } from '../../lib/incidents'
import { fmtDate } from '../../lib/areas'

async function loadIncidents(eid) {
  const [incidents, election] = await Promise.all([
    supabase.from('public_confirmed_incidents').select('*').eq('election_id', eid).order('occurred_at', { ascending: false }),
    supabase.from('elections').select('id,name,election_type,election_date').eq('id', eid).maybeSingle(),
  ])
  if (incidents.error) throw new Error(incidents.error.message)
  if (election.error) throw new Error(election.error.message)
  return { incidents: incidents.data ?? [], election: election.data }
}

const tone = { minor: 'secondary', serious: 'outline', critical: 'destructive' }

export default function Incidents() {
  const { elections, eid, setElection } = useElection()
  const { data, loading, error, updatedAt } = useLive(() => eid ? loadIncidents(eid) : null, [eid], 10000)
  if (!isConfigured) return <Layout title="Live incidents"><p className="p-4 text-amber-800">Supabase keys are missing.</p></Layout>

  return (
    <Layout>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-ng">Live monitoring</p>
          <h1 className="text-3xl font-bold tracking-tight">Live incidents</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">Confirmed incidents reported at polling units. Unreviewed reports remain private to authorised staff.</p>
        </div>
        {elections?.length > 0 && <label className="block w-full sm:w-80 text-sm font-semibold">Election
          <select className="mt-1 block h-11 w-full rounded-xl border-2 border-ng bg-white px-3 text-sm font-semibold shadow-sm outline-none focus:ring-2 focus:ring-ng/30" value={eid ?? ''} onChange={(e) => setElection(e.target.value)} aria-label="Election">{elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
        </label>}
      </div>

      <Card className="mt-5 border-ng/20 bg-ng-soft/30"><CardContent className="p-4 text-sm text-slate-700"><strong>Read-only public view.</strong> You can view confirmed incidents here, but unauthenticated visitors cannot file, edit, confirm, or dismiss anything.</CardContent></Card>
      {data?.election && <p className="mt-5 text-sm text-slate-500">{data.election.name}{data.election.election_date ? ` · ${fmtDate(data.election.election_date)}` : ''}{updatedAt ? ` · Updated ${updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</p>}
      {error && <Card className="mt-5 border-red-200"><CardContent className="p-4 text-sm text-red-800">We could not load the incident feed. Check your connection — this page keeps trying.</CardContent></Card>}
      {loading && !data && <p className="mt-6 text-sm text-slate-500">Loading incidents…</p>}

      {data && data.incidents.length === 0 && <Card className="mt-6"><CardContent className="p-8 text-center text-sm text-slate-500">No confirmed incidents have been published for this election.</CardContent></Card>}
      <div className="mt-6 space-y-4">
        {data?.incidents.map((incident) => (
          <Card key={incident.id}>
            <CardHeader className="pb-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div><CardTitle className="text-base">{CATEGORY_LABEL[incident.category] ?? incident.category}</CardTitle><p className="mt-1 text-sm text-slate-500">{incident.pu_name} · {incident.ward_name} · {incident.lga_name}, {incident.state_name}</p></div>
                <div className="flex gap-2"><Badge variant={tone[incident.severity] ?? 'outline'}>{SEVERITY_LABEL[incident.severity] ?? incident.severity}</Badge><Badge variant="destructive">Confirmed</Badge></div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm leading-6 text-slate-700">{incident.description}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500"><span>{CATEGORY_LABEL[incident.category] ?? incident.category}</span><span>{new Date(incident.occurred_at).toLocaleString()}</span></div>
              <Link className="text-sm font-medium text-ng-dark underline" to={`/pu/${incident.polling_unit_id}?e=${eid}`}>View polling unit results</Link>
            </CardContent>
          </Card>
        ))}
      </div>
    </Layout>
  )
}
