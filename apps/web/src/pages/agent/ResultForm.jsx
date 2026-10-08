import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Layout from '../../components/Layout'
import ImageUploader from '../../components/ImageUploader'
import { useAuth } from '../../hooks/useAuth'
import { useSyncQueue } from '../../hooks/useSyncQueue'
import { supabase } from '../../lib/supabase'
import { validateResult } from '../../lib/validate'
import { listQueue } from '../../lib/queue'
import { friendlyError } from '../../lib/messages'

const empty = { accredited: '', valid: '', rejected: '', partyVotes: {} }

// How long a submission may sit on "Submitting…" before we tell the agent the truth: the result is
// already saved on this phone, so they do not have to stand there watching it. The send continues in
// the background whether or not this screen is still open.
const SLOW_AFTER_MS = 6000

// A number the server would refuse: blank is fine (it just means "not filled in yet"), but anything
// that is not a whole number of 0 or more is marked on the field itself rather than only in a list
// further down the page, which is usually off-screen from the field on a phone.
const badNumber = (raw) => raw !== '' && raw != null && (!Number.isInteger(Number(raw)) || Number(raw) < 0)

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
  const [slow, setSlow] = useState(false)
  const [outcome, setOutcome] = useState(null)

  // Loading is only "still loading" while nothing has come back yet. An error is its own state with
  // its own screen: for an agent in the field a dropped connection is the normal case, and the old
  // behaviour — treat "no data" as "not finished", never look at the error — left them watching
  // "Loading…" forever with no way forward.
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [notFound, setNotFound] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true); setLoadError(null); setNotFound(null)
    ;(async () => {
      if (!profile?.polling_unit_id) {
        if (!cancelled) { setNotFound('You have not been assigned a polling unit yet, so there is no result to enter. Contact your coordinator.'); setLoading(false) }
        return
      }
      try {
        const [e, p, u, r] = await Promise.all([
          supabase.from('elections').select('*').eq('id', eid).maybeSingle(),
          supabase.from('parties').select('*').order('acronym'),
          supabase.from('polling_units').select('pu_code,name,registered_voters').eq('id', profile.polling_unit_id).maybeSingle(),
          supabase.from('results').select('*, party_votes(party_id,votes), result_images(id)').eq('election_id', eid).maybeSingle(),
        ])
        // All four are needed to draw the form, so any one failing fails the screen. Checking them
        // here is what turns a dropped connection into a retryable error instead of a blank page.
        for (const res of [e, p, u, r]) if (res.error) throw res.error
        if (!e.data) {
          if (!cancelled) { setNotFound('This election could not be found. It may have been removed.'); setLoading(false) }
          return
        }
        if (cancelled) return
        setElection(e.data); setParties(p.data ?? []); setPu(u.data); setExisting(r.data)

        // Start from a queued submission, then a local draft, then the saved result.
        const queued = (await listQueue().catch(() => [])).find((i) => i.id === `${profile.id}:${eid}`)
        if (queued) {
          if (cancelled) return
          setForm({ accredited: String(queued.figures.accredited), valid: String(queued.figures.valid), rejected: String(queued.figures.rejected), partyVotes: Object.fromEntries(Object.entries(queued.partyVotes).map(([k, v]) => [k, String(v)])) })
          setImages(queued.images.map((i) => ({ ...i, preview: URL.createObjectURL(i.blob) })))
          setLoading(false)
          return
        }
        try {
          const d = JSON.parse(localStorage.getItem(draftKey) || 'null')
          if (d) { if (!cancelled) { setForm(d); setLoading(false) } ; return }
        } catch { /* ignore a broken draft */ }
        if (r.data) setForm({
          accredited: String(r.data.accredited_voters), valid: String(r.data.valid_votes), rejected: String(r.data.rejected_votes),
          partyVotes: Object.fromEntries(r.data.party_votes.map((v) => [v.party_id, String(v.votes)])),
        })
        if (!cancelled) setLoading(false)
      } catch (err) {
        if (!cancelled) { setLoadError(err); setLoading(false) }
      }
    })()
    return () => { cancelled = true }
  }, [eid, profile, draftKey, attempt])

  // Save the draft on this phone after every change.
  useEffect(() => { try { localStorage.setItem(draftKey, JSON.stringify(form)) } catch { /* storage full or blocked */ } }, [form, draftKey])

  const v = useMemo(() => validateResult({ ...form, registered: pu?.registered_voters }, parties), [form, pu, parties])
  const hasSheet = images.length > 0 || (existing?.result_images?.length ?? 0) > 0
  const locked = election?.is_locked || existing?.status === 'verified'
  const canSend = v.ok && hasSheet && !locked && !sending && parties.length > 0

  const setField = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const setParty = (id) => (e) => setForm({ ...form, partyVotes: { ...form.partyVotes, [id]: e.target.value } })

  const send = async () => {
    setSending(true); setSlow(false)
    // A submission with a photo can take a while on a weak connection. After a few seconds the agent
    // is told the one thing that matters — it is already saved here — rather than being left to guess
    // whether the button did anything.
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS)
    try {
      const res = await submit({
        electionId: eid,
        figures: { accredited: +form.accredited, valid: +form.valid, rejected: +form.rejected },
        partyVotes: Object.fromEntries(parties.map((p) => [p.id, +form.partyVotes[p.id]])),
        images: images.map(({ blob, sha256, name }) => ({ blob, sha256, name })),
      })
      setOutcome(res)
      if (res.status !== 'failed') { try { localStorage.removeItem(draftKey) } catch { /* ignore */ } }
    } catch (err) {
      // submit() writes to this phone before it tries the network, so even a thrown error here does
      // not lose the result — say so rather than showing a bare failure.
      setOutcome({ status: 'failed', error: friendlyError(err, 'send your results') })
    } finally {
      clearTimeout(timer); setSending(false); setSlow(false)
    }
  }

  if (!election) {
    if (notFound) return (
      <Layout title="Nothing to enter here">
        <p className="text-slate-700">{notFound}</p>
        <Button variant="default" asChild className="mt-6"><Link to="/agent" className="mt-6">Back to my polling unit</Link></Button>
      </Layout>
    )
    if (loadError) return (
      <Layout title="Could not open the form">
        <p role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">{friendlyError(loadError, 'open this form')}</p>
        <p className="mt-3 text-sm text-slate-600">
          Nothing you have already typed is lost — anything saved on this phone stays here and sends by itself.
        </p>
        <Button className=" mt-6 w-full" onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
        <Button variant="outline" asChild className="mt-3 w-full"><Link to="/agent" className="mt-3 w-full">Back to my polling unit</Link></Button>
      </Layout>
    )
    if (loading) return <Layout><p className="text-slate-500">Loading…</p></Layout>
    // Unreachable: with no election and neither a failure nor a load in flight there is nothing to
    // draw. Kept so a future edit cannot fall through and read election.name off a null.
    return (
      <Layout title="Could not open the form">
        <p className="text-slate-700">This page could not be opened. Go back and try again.</p>
        <Button variant="default" asChild className="mt-6"><Link to="/agent" className="mt-6">Back to my polling unit</Link></Button>
      </Layout>
    )
  }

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
      <Button variant="default" asChild className="mt-4"><Link to="/agent" className="mt-4">Back to my polling unit</Link></Button>
    </Layout>
  )

  const numericField = (label, value, onChange, hint) => (
    <label className="block text-sm font-medium">{label}
      <Input className="mt-1" inputMode="numeric" pattern="[0-9]*" value={value} onChange={onChange}
        disabled={locked} aria-invalid={badNumber(value) ? 'true' : undefined} />
      {hint && <span className="mt-1 block text-xs font-normal text-slate-500">{hint}</span>}
    </label>
  )

  return (
    <Layout title={election.name}>
      <p className="mb-4 text-sm text-slate-600">{pu?.name} · {pu?.pu_code}</p>
      {locked && <p className="mb-4 rounded-lg bg-slate-100 p-3 text-sm">{election.is_locked ? 'This election is locked. Results can no longer be changed.' : 'These results are verified and can no longer be changed.'}</p>}
      {existing?.status === 'flagged' && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">Your officer asked for a correction: {existing.flag_reason || 'please check your figures against the sheet.'}</p>}
      {outcome?.status === 'failed' && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">Not sent: {outcome.error}</p>}

      {parties.length === 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <p className="font-semibold">There are no parties to record votes for yet.</p>
          <p className="mt-1 text-sm">An administrator has to add the parties for this election first. Tell your coordinator, then come back to this page.</p>
          <Button variant="default" asChild className="mt-4"><Link to="/agent" className="mt-4">Back to my polling unit</Link></Button>
        </div>
      ) : (
      <>
      {/* The rule, before the boxes rather than after a failed submit. "Every box, 0 where none" is
          the mistake an agent makes once — and on a 360 px screen the error list at the bottom of the
          page is nowhere near the field that caused it. */}
      {!locked && (
        <p className="mb-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
          Put a whole number in <strong>every</strong> box — use <strong>0</strong> where there were none.
          Whatever you type is saved on this phone as you go.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {numericField('Accredited voters', form.accredited, setField('accredited'), pu?.registered_voters != null ? `Registered at this unit: ${pu.registered_voters}` : null)}
        {numericField('Valid votes', form.valid, setField('valid'))}
        {numericField('Rejected votes', form.rejected, setField('rejected'))}
        {/* Worked out for the agent, and shown as a result rather than as a box — it used to be
            styled like an input, so agents tried to tap it. */}
        <div className="text-sm font-medium">Total votes cast
          <p className="mt-1 font-display text-3xl font-bold tabular-nums text-slate-900">{Number.isFinite(v.total) ? v.total : '—'}</p>
          <span className="mt-1 block text-xs font-normal text-slate-500">Valid plus rejected — worked out for you</span>
        </div>
      </div>

      <h2 className="mb-2 mt-6 text-lg font-semibold">Votes per party</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {parties.map((p) => (
          <label key={p.id} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3">
            {p.logo_url ? <img src={p.logo_url} alt="" className="h-10 w-10 object-contain" /> : <span className="flex h-10 w-10 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: p.color || '#475569' }}>{p.acronym.slice(0, 4)}</span>}
            <span className="flex-1 text-sm font-medium">{p.acronym}<span className="block text-xs font-normal text-slate-500">{p.name}</span></span>
            <Input className="w-28" inputMode="numeric" pattern="[0-9]*" aria-label={`${p.acronym} votes`}
              value={form.partyVotes[p.id] ?? ''} onChange={setParty(p.id)} disabled={locked}
              aria-invalid={badNumber(form.partyVotes[p.id]) ? 'true' : undefined} />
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

      {/* Green to send the figures, red to report an incident, side by side. The incident form is on
          its own page: an agent who reports something does not lose the figures typed above, and
          the two jobs are not on one screen to be confused. Reporting stays available when the
          result is locked, so with nothing to submit the red button simply takes the whole row. */}
      <div className="mt-8">
        <div className="flex gap-3">
          {!locked && (
            <Button size="lg" className="flex-1 font-semibold" disabled={!canSend} onClick={send}>
              {sending ? 'Submitting…' : existing ? 'Submit corrected results' : 'Submit results'}
            </Button>
          )}
          <Button variant="destructive" size="lg" asChild className="flex-1 font-semibold">
            <Link to={`/agent/incident/${eid}`}><span aria-hidden="true">⚠</span> Report incident</Link>
          </Button>
        </div>
        {!locked && slow && (
          <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-semibold">Still sending — you can leave this page.</p>
            <p className="mt-1">The result and its photos are saved on this phone and will go by themselves as soon as there is network.</p>
            <Link to="/agent" className="mt-2 inline-block underline">Back to my polling unit</Link>
          </div>
        )}
        {!locked && !canSend && !sending && <p className="mt-2 text-sm text-slate-500">{v.missing ? 'Fill in every number, including 0 where a party got no votes.' : !hasSheet ? 'Add at least one photo of the result sheet.' : 'Fix the problems above to submit.'}</p>}
      </div>
      </>
      )}
    </Layout>
  )
}