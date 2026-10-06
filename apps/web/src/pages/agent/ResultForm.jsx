import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Layout from '../../components/Layout'
import ImageUploader from '../../components/ImageUploader'
import { useAuth } from '../../hooks/useAuth'
import { useSyncQueue } from '../../hooks/useSyncQueue'
import { supabase } from '../../lib/supabase'
import { validateResult } from '../../lib/validate'
import { listQueue } from '../../lib/queue'

const empty = { accredited: '', valid: '', rejected: '', partyVotes: {} }

export default function ResultForm() {
  const { electionId } = useParams()
  const eid = Number(electionId)
  const { profile } = useAuth()
  const { submit } = useSyncQueue()
  const draftKey = `draft:${profile.id}:${eid}`

  const [election, setElection] = useState(null)
  const [parties, setParties] = useState([])
  const [pu, setPu] = useState(null)
  const [existing, setExisting] = useState(null)
  const [form, setForm] = useState(empty)
  const [images, setImages] = useState([])
  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState(null)

  useEffect(() => {
    (async () => {
      const [e, p, u, r] = await Promise.all([
        supabase.from('elections').select('*').eq('id', eid).maybeSingle(),
        supabase.from('parties').select('*').order('acronym'),
        supabase.from('polling_units').select('pu_code,name,registered_voters').eq('id', profile.polling_unit_id).maybeSingle(),
        supabase.from('results').select('*, party_votes(party_id,votes), result_images(id)').eq('election_id', eid).maybeSingle(),
      ])
      setElection(e.data); setParties(p.data ?? []); setPu(u.data); setExisting(r.data)

      // Start from a queued submission, then a local draft, then the saved result.
      const queued = (await listQueue().catch(() => [])).find((i) => i.id === `${profile.id}:${eid}`)
      if (queued) {
        setForm({ accredited: String(queued.figures.accredited), valid: String(queued.figures.valid), rejected: String(queued.figures.rejected), partyVotes: Object.fromEntries(Object.entries(queued.partyVotes).map(([k, v]) => [k, String(v)])) })
        setImages(queued.images.map((i) => ({ ...i, preview: URL.createObjectURL(i.blob) })))
        return
      }
      try {
        const d = JSON.parse(localStorage.getItem(draftKey) || 'null')
        if (d) return setForm(d)
      } catch { /* ignore a broken draft */ }
      if (r.data) setForm({
        accredited: String(r.data.accredited_voters), valid: String(r.data.valid_votes), rejected: String(r.data.rejected_votes),
        partyVotes: Object.fromEntries(r.data.party_votes.map((v) => [v.party_id, String(v.votes)])),
      })
    })()
  }, [eid, profile, draftKey])

  // Save the draft on this phone after every change.
  useEffect(() => { try { localStorage.setItem(draftKey, JSON.stringify(form)) } catch { /* storage full or blocked */ } }, [form, draftKey])

  const v = useMemo(() => validateResult({ ...form, registered: pu?.registered_voters }, parties), [form, pu, parties])
  const hasSheet = images.length > 0 || (existing?.result_images?.length ?? 0) > 0
  const locked = election?.is_locked || existing?.status === 'verified'
  const canSend = v.ok && hasSheet && !locked && !sending

  const setField = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const setParty = (id) => (e) => setForm({ ...form, partyVotes: { ...form.partyVotes, [id]: e.target.value } })

  const send = async () => {
    setSending(true)
    const res = await submit({
      electionId: eid,
      figures: { accredited: +form.accredited, valid: +form.valid, rejected: +form.rejected },
      partyVotes: Object.fromEntries(parties.map((p) => [p.id, +form.partyVotes[p.id]])),
      images: images.map(({ blob, sha256, name }) => ({ blob, sha256, name })),
    })
    setSending(false); setOutcome(res)
    if (res.status !== 'failed') { try { localStorage.removeItem(draftKey) } catch { /* ignore */ } }
  }

  if (!election) return <Layout><p className="text-slate-500">Loading…</p></Layout>

  if (outcome && outcome.status !== 'failed') return (
    <Layout title={outcome.status === 'sent' ? 'Results submitted' : 'Saved on this phone'}>
      <div className="rounded-xl bg-ng-soft p-5">
        {outcome.status === 'sent' ? (
          <>
            <p className="text-lg font-semibold">Your results for {election.name} were received.</p>
            <p className="mt-2">Reference: <strong className="font-mono">{outcome.resultId.slice(0, 8).toUpperCase()}</strong></p>
            <p className="text-sm text-slate-700">Sent {new Date(outcome.at).toLocaleString()}</p>
          </>
        ) : (
          <p className="text-lg font-semibold">No network right now. Your results and photos are saved on this phone and will send automatically.</p>
        )}
      </div>
      <Link to="/agent" className="btn mt-4">Back to my polling unit</Link>
    </Layout>
  )

  const field = (label, value, onChange, hint) => (
    <label className="block text-sm font-medium">{label}
      <input className="input mt-1" inputMode="numeric" pattern="[0-9]*" value={value} onChange={onChange} disabled={locked} />
      {hint && <span className="mt-1 block text-xs font-normal text-slate-500">{hint}</span>}
    </label>
  )

  return (
    <Layout title={election.name}>
      <p className="mb-4 text-sm text-slate-600">{pu?.name} · {pu?.pu_code}</p>
      {locked && <p className="mb-4 rounded-lg bg-slate-100 p-3 text-sm">{election.is_locked ? 'This election is locked. Results can no longer be changed.' : 'These results are verified and can no longer be changed.'}</p>}
      {existing?.status === 'flagged' && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">Your officer asked for a correction: {existing.flag_reason || 'please check your figures against the sheet.'}</p>}
      {outcome?.status === 'failed' && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">Not accepted: {outcome.error}</p>}

      <div className="grid gap-4 sm:grid-cols-2">
        {field('Accredited voters', form.accredited, setField('accredited'), pu?.registered_voters != null ? `Registered at this unit: ${pu.registered_voters}` : null)}
        {field('Valid votes', form.valid, setField('valid'))}
        {field('Rejected votes', form.rejected, setField('rejected'))}
        <div className="text-sm font-medium">Total votes cast
          <p className="mt-1 rounded-lg bg-slate-100 px-3 py-3 text-base">{Number.isFinite(v.total) ? v.total : '—'}</p>
          <span className="mt-1 block text-xs font-normal text-slate-500">Valid plus rejected</span>
        </div>
      </div>

      <h2 className="mb-2 mt-6 text-lg font-semibold">Votes per party</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {parties.map((p) => (
          <label key={p.id} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3">
            {p.logo_url ? <img src={p.logo_url} alt="" className="h-10 w-10 object-contain" /> : <span className="flex h-10 w-10 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: p.color || '#475569' }}>{p.acronym.slice(0, 4)}</span>}
            <span className="flex-1 text-sm font-medium">{p.acronym}<span className="block text-xs font-normal text-slate-500">{p.name}</span></span>
            <input className="input w-28" inputMode="numeric" pattern="[0-9]*" aria-label={`${p.acronym} votes`} value={form.partyVotes[p.id] ?? ''} onChange={setParty(p.id)} disabled={locked} />
          </label>
        ))}
      </div>
      <p className="mt-2 text-sm text-slate-600">Party votes so far: <strong>{v.partySum}</strong>{form.valid !== '' && <> of <strong>{form.valid}</strong> valid votes</>}</p>

      {v.errors.length > 0 && <ul role="alert" className="mt-4 space-y-1 rounded-lg bg-red-50 p-3 text-sm text-red-800">{v.errors.map((m) => <li key={m}>{m}</li>)}</ul>}
      {/* Not an error: the figures below are recorded as read and flagged for an officer. */}
      {v.warnings.length > 0 && <ul className="mt-4 space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{v.warnings.map((m) => <li key={m}>{m}</li>)}</ul>}

      <h2 className="mb-2 mt-6 text-lg font-semibold">Photo of the signed result sheet (EC8A)</h2>
      {existing?.result_images?.length > 0 && <p className="mb-2 text-sm text-slate-600">{existing.result_images.length} photo(s) already uploaded. Add more only if needed.</p>}
      <ImageUploader images={images} onChange={setImages} disabled={locked} />

      {!locked && (
        <div className="mt-8">
          <button className="btn w-full" disabled={!canSend} onClick={send}>{sending ? 'Submitting…' : existing ? 'Submit corrected results' : 'Submit results'}</button>
          {!canSend && !sending && <p className="mt-2 text-sm text-slate-500">{v.missing ? 'Fill in every number, including 0 where a party got no votes.' : !hasSheet ? 'Add at least one photo of the result sheet.' : 'Fix the problems above to submit.'}</p>}
        </div>
      )}
    </Layout>
  )
}
