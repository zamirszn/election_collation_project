import { Button } from '../../components/ui/button'
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { toCsv, downloadCsv } from '../../lib/csv'
import { fmt } from '../../lib/areas'
import { friendlyError } from '../../lib/messages'
import AdminPage, { Msg } from './AdminPage'

const PAGE = 1000
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export default function Export() {
  const [elections, setElections] = useState([])
  const [eid, setEid] = useState('')
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [count, setCount] = useState(0)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    supabase.from('elections').select('id,name').order('election_date', { ascending: false }).then(({ data }) => { setElections(data ?? []); setEid(String(data?.[0]?.id ?? '')) })
  }, [])

  const run = async () => {
    setBusy(true); setMsg(null); setCount(0)
    try {
      const { data: parties, error: pe } = await supabase.from('parties').select('acronym').order('acronym')
      if (pe) throw pe
      const out = [['state', 'lga', 'ward', 'pu_code', 'pu_name', 'registered_voters', 'status', 'flag_reason', 'accredited_voters', 'valid_votes', 'rejected_votes', 'total_votes_cast', 'submitted_at', 'last_updated_at', ...parties.map((p) => p.acronym)]]
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.rpc('export_results', { p_election: Number(eid), p_include_missing: missing }).range(from, from + PAGE - 1)
        if (error) throw error
        for (const r of data) {
          out.push([r.state, r.lga, r.ward, r.pu_code, r.pu_name, r.registered_voters, r.status, r.flag_reason, r.accredited_voters, r.valid_votes, r.rejected_votes, r.total_votes_cast, r.submitted_at, r.updated_at, ...parties.map((p) => r.party_votes?.[p.acronym] ?? '')])
        }
        setCount(out.length - 1)
        if (data.length < PAGE) break
      }
      const name = elections.find((e) => String(e.id) === eid)?.name ?? 'election'
      downloadCsv(`results-${slug(name)}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(out))
      setMsg({ text: `Exported ${fmt(out.length - 1)} polling units.` })
    } catch (e) { setMsg({ bad: true, text: friendlyError(e, 'build the export') }) }
    setBusy(false)
  }

  return (
    <AdminPage title="Export results">
      <p className="text-sm text-slate-600">One row per polling unit with the party votes in separate columns. The export includes <strong>every</strong> result, including flagged and not-yet-verified ones; the <code>status</code> column says which. It is the raw record, not the public dashboard's totals.</p>
      <div className="mt-4 space-y-3 rounded-xl border border-slate-200 p-4">
        <label className="block text-sm font-medium">Election
          <select className="input mt-1" value={eid} onChange={(e) => setEid(e.target.value)}>{elections.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} /> Also list polling units that have not reported (status "not_reported")</label>
        <Button  onClick={run} disabled={busy || !eid}>{busy ? `Preparing… ${fmt(count)} rows` : 'Download CSV'}</Button>
        <Msg msg={msg} />
      </div>
    </AdminPage>
  )
}
