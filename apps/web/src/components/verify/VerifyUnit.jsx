import { Button } from '../ui/button'
import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import ZoomImage from '../ZoomImage'
import IncidentSection from '../incidents/IncidentSection'
import { supabase } from '../../lib/supabase'
import { statusOf } from '../../lib/status'

// One polling unit's result, checked against the photo of its sheet, and the three ways to close it:
// verify, ask for a correction, or flag an issue.
//
// This is the screen that changes a result's status, so it is rendered wherever a person who may
// change it is working: `/officer/pu/:id` in the public shell for an officer, `/admin/verify/pu/:id`
// in the console for an administrator. `base` names the list to go back to, which is the only
// difference between the two.
//
// The figures and the checks are unchanged from the officer screen this was lifted out of; what moved
// is the shell around it.
//
// `headingLevel` follows the shell: the officer's Layout renders no heading of its own, so the unit's
// name is the page's <h1>; the console's shell already renders the page's <h1>, so the body starts one
// level down rather than putting a second one on the screen.
async function sha256Of(url) {
  const buf = await (await fetch(url)).arrayBuffer()
  const d = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export default function VerifyUnit({ base = '/officer', headingLevel = 'h1' }) {
  const { puId } = useParams()
  const [sp] = useSearchParams()
  const eid = Number(sp.get('e'))
  const [pu, setPu] = useState(null)
  const [election, setElection] = useState(null)
  const [parties, setParties] = useState([])
  const [result, setResult] = useState(undefined) // undefined = loading, null = none
  const [urls, setUrls] = useState({})
  const [integrity, setIntegrity] = useState({})
  const [mode, setMode] = useState(null) // 'correction' | 'flag'
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  const load = useCallback(async () => {
    const [u, e, p, r] = await Promise.all([
      supabase.from('polling_units').select('pu_code,name,registered_voters,wards(name)').eq('id', puId).maybeSingle(),
      supabase.from('elections').select('*').eq('id', eid).maybeSingle(),
      supabase.from('parties').select('*').order('acronym'),
      supabase.from('results').select('*, party_votes(party_id,votes), result_images(id,storage_path,sha256,uploaded_at)').eq('election_id', eid).eq('polling_unit_id', puId).maybeSingle(),
    ])
    setPu(u.data); setElection(e.data); setParties(p.data ?? []); setResult(r.data ?? null)
    const imgs = r.data?.result_images ?? []
    if (imgs.length) {
      const { data } = await supabase.storage.from('result-sheets').createSignedUrls(imgs.map((i) => i.storage_path), 3600)
      setUrls(Object.fromEntries((data ?? []).map((d) => [d.path, d.signedUrl])))
    }
  }, [puId, eid])

  useEffect(() => { load() }, [load])

  // Compare each downloaded photo against the hash stored at upload time.
  useEffect(() => {
    (result?.result_images ?? []).forEach((img) => {
      const url = urls[img.storage_path]
      if (!url || integrity[img.id]) return
      setIntegrity((s) => ({ ...s, [img.id]: 'checking' }))
      sha256Of(url).then((h) => setIntegrity((s) => ({ ...s, [img.id]: h === img.sha256 ? 'ok' : 'mismatch' })))
        .catch(() => setIntegrity((s) => ({ ...s, [img.id]: 'error' })))
    })
  }, [urls, result]) // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (action) => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('review_result', { p_result_id: result.id, p_action: action, p_reason: reason, p_seen_at: result.updated_at })
    setBusy(false)
    if (error) return setMsg({ bad: true, text: error.message })
    setMode(null); setReason('')
    setMsg({ text: action === 'verify' ? 'Marked as verified.' : action === 'correction' ? 'Correction requested. The agent can now resubmit.' : 'Flagged.' })
    load()
  }

  if (result === undefined) return <p className="mt-6 text-slate-500">Loading…</p>
  const st = statusOf(result)
  const imgs = result?.result_images ?? []
  const votesByParty = Object.fromEntries((result?.party_votes ?? []).map((v) => [v.party_id, v.votes]))
  const partySum = Object.values(votesByParty).reduce((a, b) => a + b, 0)
  const checks = result ? [
    [partySum === result.valid_votes ? 'ok' : 'bad', `Party votes add up to valid votes (${partySum} / ${result.valid_votes})`],
    [result.total_votes_cast === result.valid_votes + result.rejected_votes ? 'ok' : 'bad', 'Valid + rejected equals total cast'],
    // Over-voting and over-accreditation are recorded and flagged for review, never blocked — so on
    // this screen they are advisories to the officer, not failures that stop a verification.
    [result.total_votes_cast <= result.accredited_voters ? 'ok' : 'warn',
      result.total_votes_cast <= result.accredited_voters
        ? 'Total cast is within accredited voters'
        : `Over-voting: total cast is ${result.total_votes_cast - result.accredited_voters} above accredited. Recorded and flagged — not blocked`],
    [pu?.registered_voters == null || result.accredited_voters <= pu.registered_voters ? 'ok' : 'warn',
      pu?.registered_voters == null
        ? 'No registered-voter figure for this unit, so accreditation cannot be compared'
        : result.accredited_voters <= pu.registered_voters
          ? `Accredited is within registered voters (${pu.registered_voters})`
          : `Over-accreditation: ${result.accredited_voters - pu.registered_voters} above the register (${pu.registered_voters}). Recorded and flagged — not blocked`],
  ] : []
  const locked = election?.is_locked
  const [Title, Section, Sub] = headingLevel === 'h2' ? ['h2', 'h3', 'h4'] : ['h1', 'h2', 'h3']

  return (
    <div>
      <Link to={`${base}?e=${eid}`} className="text-sm text-ng-dark underline">← All polling units</Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <Title className="font-display text-2xl font-bold">{pu?.name}</Title>
          <p className="text-sm text-slate-600">{pu?.pu_code} · {pu?.wards?.name} · {election?.name}</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-sm ${st.tone}`}>{st.label}</span>
      </div>

      {!result ? <p className="mt-6 rounded-lg bg-slate-100 p-4">No results have been submitted for this polling unit yet.</p> : (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section>
            <Section className="mb-2 text-lg font-semibold">Entered figures</Section>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-slate-200">
                {[['Registered voters', pu?.registered_voters ?? '—'], ['Accredited voters', result.accredited_voters], ['Valid votes', result.valid_votes], ['Rejected votes', result.rejected_votes], ['Total votes cast', result.total_votes_cast]].map(([k, v]) => (
                  <tr key={k}><td className="py-2 text-slate-600">{k}</td><td className="py-2 text-right font-semibold">{v}</td></tr>
                ))}
              </tbody>
            </table>
            <Sub className="mb-1 mt-5 font-semibold">Votes per party</Sub>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-slate-200">
                {parties.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2"><span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: p.color || '#475569' }} />{p.acronym}</td>
                    <td className="py-2 text-right font-semibold">{votesByParty[p.id] ?? 0}</td>
                    <td className="w-16 py-2 text-right text-slate-500">{result.valid_votes ? `${(((votesByParty[p.id] ?? 0) / result.valid_votes) * 100).toFixed(1)}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="mt-5 space-y-1 text-sm">
              {checks.map(([tone, text]) => (
                <li key={text} className={tone === 'ok' ? 'text-ng-dark' : tone === 'warn' ? 'text-amber-900' : 'font-semibold text-red-700'}>
                  {tone === 'ok' ? '✓' : tone === 'warn' ? '⚠' : '✗'} {text}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-slate-500">Last updated {new Date(result.updated_at).toLocaleString()}</p>
            {result.status === 'flagged' && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{st.label}: {result.flag_reason}</p>}
          </section>

          <section>
            <Section className="mb-2 text-lg font-semibold">Result sheet (EC8A)</Section>
            {imgs.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">No photo was uploaded. Request a correction so the agent adds one.</p>}
            <div className="space-y-4">
              {imgs.map((i, n) => (
                <div key={i.id}>
                  {urls[i.storage_path] ? <ZoomImage src={urls[i.storage_path]} alt={`Result sheet photo ${n + 1}`} /> : <div className="h-40 animate-pulse rounded-lg bg-slate-100" />}
                  <p className={`mt-1 text-xs ${integrity[i.id] === 'mismatch' ? 'font-semibold text-red-700' : 'text-slate-500'}`}>
                    {integrity[i.id] === 'ok' && '✓ File matches the hash recorded at upload'}
                    {integrity[i.id] === 'mismatch' && '✗ File does NOT match the hash recorded at upload. Flag this result.'}
                    {integrity[i.id] === 'checking' && 'Checking file integrity…'}
                    {integrity[i.id] === 'error' && 'Could not check file integrity'}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {result && (
        <div className="mt-8 rounded-xl border border-slate-200 p-4">
          {msg && <p role="status" className={`mb-3 rounded-lg p-3 text-sm ${msg.bad ? 'bg-red-50 text-red-800' : 'bg-ng-soft text-ng-dark'}`}>{msg.text}</p>}
          {locked ? <p className="text-sm">This election is locked. Reviews are closed.</p> : mode ? (
            <div className="space-y-3">
              <label className="block text-sm font-medium">{mode === 'correction' ? 'What should the agent fix?' : 'Why are you flagging this result?'}
                <textarea className="input mt-1" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              <div className="flex gap-3">
                <Button disabled={busy || reason.trim().length < 3} onClick={() => act(mode)}>{mode === 'correction' ? 'Send correction request' : 'Flag result'}</Button>
                <Button variant="outline" onClick={() => { setMode(null); setReason('') }}>Cancel</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-3">
              <Button disabled={busy || result.status === 'verified'} onClick={() => act('verify')}>{result.status === 'verified' ? 'Verified' : 'Verify'}</Button>
              <Button variant="outline" disabled={busy} onClick={() => setMode('correction')}>Request correction</Button>
              <Button variant="outline" disabled={busy} onClick={() => setMode('flag')}>Flag issue</Button>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-500">Verify only after comparing every figure with the photo. If the agent edits the result while you are reviewing, you will be asked to reload before verifying.</p>
        </div>
      )}

      {/* Outside the `result &&` block on purpose: an incident can be filed before any result exists —
          a ballot box snatched in the morning is not waiting for anybody's figures — so this section
          has to render on a unit where nothing has been submitted yet. It is the only place an officer
          (who cannot reach `/admin/*`, App.jsx:29) sees and acts on incidents for a polling unit. */}
      <IncidentSection electionId={eid} pollingUnitId={Number(puId)} puCode={pu?.pu_code} headingLevel={headingLevel} />
    </div>
  )
}
