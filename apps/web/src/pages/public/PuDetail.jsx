import { Link, useLocation, useParams } from 'react-router-dom'
import Layout from '../../components/Layout'
import ZoomImage from '../../components/ZoomImage'
import { useElection } from '../../hooks/useElection'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { fmt } from '../../lib/areas'

async function loadPu(id, eid) {
  const db = (t) => supabase.from(t)
  const [u, p, r, s] = await Promise.all([
    db('polling_units').select('id,pu_code,name,registered_voters,wards(id,name,lga_id,lgas(id,name,state_id,states(id,name)))').eq('id', id).maybeSingle(),
    db('parties').select('*').order('acronym'),
    db('public_pu_figures').select('*').eq('election_id', eid).eq('polling_unit_id', id).maybeSingle(),
    db('pu_status').select('*').eq('election_id', eid).eq('polling_unit_id', id).maybeSingle(),
  ])
  if (u.error || p.error || r.error || s.error) throw new Error((u.error || p.error || r.error || s.error).message)

  let result = r.data
  let partyVotes = []
  let urls = {}
  if (result) {
    const [pv, images] = await Promise.all([
      db('public_pu_party_votes').select('party_id,votes').eq('election_id', eid).eq('polling_unit_id', id),
      db('result_images').select('id,storage_path').eq('result_id', result.result_id),
    ])
    if (pv.error || images.error) throw new Error((pv.error || images.error).message)
    partyVotes = pv.data ?? []
    const imgs = images.data ?? []
    if (imgs.length) {
      const { data, error } = await supabase.storage.from('result-sheets').createSignedUrls(imgs.map((i) => i.storage_path), 3600)
      if (error) throw new Error(error.message)
      urls = Object.fromEntries((data ?? []).map((d) => [d.path, d.signedUrl]))
      result = { ...result, result_images: imgs }
    } else result = { ...result, result_images: [] }
  }
  return { pu: u.data, parties: p.data ?? [], result, partyVotes, reported: s.data, urls }
}

export default function PuDetail() {
  const { id } = useParams()
  const qs = useLocation().search
  const { eid, election } = useElection()
  const { data, loading, error } = useLive(() => (eid ? loadPu(id, eid) : null), [id, eid], 30000)
  if (loading && !data) return <Layout><p className="text-slate-500">Loading…</p></Layout>
  if (error) return <Layout><p className="rounded-lg bg-red-50 p-4 text-sm text-red-800">We could not load this polling unit. Check your connection and try again.</p></Layout>
  if (!data) return <Layout />
  const { pu, parties, result, partyVotes, reported, urls } = data
  const ward = pu?.wards, lga = ward?.lgas, state = lga?.states
  const byParty = Object.fromEntries(partyVotes.map((v) => [v.party_id, v.votes]))

  return (
    <Layout>
      <nav className="mb-2 flex flex-wrap gap-1 text-sm text-ng-dark" aria-label="Breadcrumb">
        <Link to={`/results${qs}`} className="underline">All states</Link>
        {state && <span>/ <Link to={`/state/${state.id}${qs}`} className="underline">{state.name}</Link></span>}
        {lga && <span>/ <Link to={`/lga/${lga.id}${qs}`} className="underline">{lga.name}</Link></span>}
        {ward && <span>/ <Link to={`/ward/${ward.id}${qs}`} className="underline">{ward.name}</Link></span>}
      </nav>
      <h1 className="text-2xl font-bold">{pu?.name ?? 'Polling unit not found'}</h1>
      {pu && <p className="text-sm text-slate-600">{pu.pu_code} · {election?.name}</p>}

      {!result ? (
        <p className="mt-6 rounded-lg bg-slate-100 p-4">
          {reported ? 'A result has been reported for this polling unit but is not yet published under this election’s public visibility setting.' : 'No result has been reported for this polling unit yet.'}
        </p>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section>
            <p className="mb-3 inline-block rounded-full bg-ng-soft px-3 py-1 text-sm text-ng-dark">Published result</p>
            <table className="w-full text-sm"><tbody className="divide-y divide-slate-200">
              {[['Registered voters', pu?.registered_voters ?? '—'], ['Accredited voters', result.accredited_voters], ['Valid votes', result.valid_votes], ['Rejected votes', result.rejected_votes], ['Total votes cast', result.total_votes_cast]].map(([k, v]) => (
                <tr key={k}><td className="py-2 text-slate-600">{k}</td><td className="py-2 text-right font-semibold">{typeof v === 'number' ? fmt(v) : v}</td></tr>
              ))}
            </tbody></table>
            <h2 className="mb-1 mt-5 font-semibold">Votes per party</h2>
            <table className="w-full text-sm"><tbody className="divide-y divide-slate-200">
              {parties.map((p) => <tr key={p.id}><td className="py-2"><span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: p.color || '#64748b' }} />{p.acronym}</td><td className="py-2 text-right font-semibold">{fmt(byParty[p.id] ?? 0)}</td></tr>)}
            </tbody></table>
          </section>
          <section>
            <h2 className="mb-2 font-semibold">Result sheet (EC8A)</h2>
            {(result.result_images ?? []).length === 0 && <p className="text-sm text-slate-600">No photo available.</p>}
            <div className="space-y-4">{(result.result_images ?? []).map((i, n) => urls[i.storage_path] ? <ZoomImage key={i.id} src={urls[i.storage_path]} alt={`Result sheet photo ${n + 1}`} /> : <div key={i.id} className="h-40 animate-pulse rounded-lg bg-slate-100" />)}</div>
          </section>
        </div>
      )}
    </Layout>
  )
}
