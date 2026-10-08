import { Link, useParams } from 'react-router-dom'
import AdminPage from './AdminPage'
import DrilldownCrumbs from '../../components/admin/DrilldownCrumbs'
import PartyMark from '../../components/PartyMark'
import ZoomImage from '../../components/ZoomImage'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { fmt, pct } from '../../lib/areas'
import { accreditationRate, num, rate, turnout } from '../../lib/resultLevels'
import { statusOf } from '../../lib/status'

// One polling unit's result, inside the console.
//
// The polling unit table used to send a click to `/pu/:id` — the public page — which threw the
// administrator out of the console, into the marketing layout, and into a view that hides flagged
// results and anything not yet verified. This is the same unit with none of that hidden, and it stays
// on `/admin/*`.
//
// It reads `pu_figures`, the same view the table above it reads, so a unit cannot describe itself
// differently from the row that was clicked. The photos are the only extra query, and only when
// there is a result to have photos of.

const COLS = 'polling_unit_id,pu_code,pu_name,ward_id,ward_name,lga_id,lga_name,state_id,state_name,'
  + 'result_id,status,flag_type,flag_reason,registered_voters,accredited_voters,valid_votes,'
  + 'rejected_votes,total_votes_cast,over_voting,over_accredited,updated_at'

async function load(eid, pid) {
  const [u, ps, el] = await Promise.all([
    supabase.from('pu_figures').select(COLS).eq('election_id', eid).eq('polling_unit_id', pid).maybeSingle(),
    supabase.from('parties').select('*').order('acronym'),
    supabase.from('elections').select('id,name,is_locked').eq('id', eid).maybeSingle(),
  ])
  const failed = [u, ps, el].find((r) => r.error)
  if (failed) throw new Error(failed.error.message)

  const pu = u.data
  let votes = []
  let images = []
  let urls = {}

  if (pu?.result_id) {
    const [v, im] = await Promise.all([
      supabase.from('party_votes').select('party_id,votes').eq('result_id', pu.result_id),
      supabase.from('result_images').select('id,storage_path').eq('result_id', pu.result_id),
    ])
    const bad = [v, im].find((r) => r.error)
    if (bad) throw new Error(bad.error.message)
    votes = v.data ?? []
    images = im.data ?? []

    // The bucket is private, so the sheets are read through short-lived signed links like every other
    // result photo in the app.
    if (images.length) {
      const { data } = await supabase.storage.from('result-sheets')
        .createSignedUrls(images.map((i) => i.storage_path), 3600)
      urls = Object.fromEntries((data ?? []).map((d) => [d.path, d.signedUrl]))
    }
  }

  return { pu, parties: ps.data ?? [], election: el.data, votes, images, urls }
}

function Figure({ label, value, hint, tone }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-100 py-2 last:border-0">
      <dt className="text-slate-600">
        {label}
        {hint && <span className="ml-1 text-xs text-slate-500">{hint}</span>}
      </dt>
      <dd className={`font-semibold tabular-nums ${tone ?? ''}`}>{value}</dd>
    </div>
  )
}

export default function PuResult() {
  const { eid: eidRaw, id: idRaw } = useParams()
  const eid = Number(eidRaw)
  const pid = Number(idRaw)
  const { data, loading, error } = useLive(() => load(eid, pid), [eid, pid])

  const pu = data?.pu
  const parties = data?.parties ?? []
  const votes = data?.votes ?? []
  const images = data?.images ?? []
  const urls = data?.urls ?? {}

  const byParty = new Map(votes.map((v) => [v.party_id, num(v.votes)]))
  // Most votes first, and parties that polled nothing left out: at a single unit, twenty-two rows of
  // zeroes would bury the two or three that matter. The unit's own total below is the whole of it.
  const polled = parties
    .map((p) => ({ party: p, votes: byParty.get(p.id) ?? 0 }))
    .filter((r) => r.votes > 0)
    .sort((a, b) => b.votes - a.votes)

  const reported = pu && pu.status !== 'not_reported'
  const status = reported ? statusOf(pu) : { label: 'Awaiting result', tone: 'bg-slate-100 text-slate-600' }
  const over = num(pu?.over_voting)
  const t = pu ? turnout(pu) : null
  const a = pu ? accreditationRate(pu) : null

  // Every ancestor between the election and this unit, each one a page of its own.
  const crumbs = pu ? [
    { label: pu.state_name, to: `/admin/results/${eid}/state/${pu.state_id}` },
    { label: pu.lga_name, to: `/admin/results/${eid}/lga/${pu.lga_id}` },
    { label: pu.ward_name, to: `/admin/results/${eid}/ward/${pu.ward_id}` },
  ] : []

  return (
    <AdminPage title={pu?.pu_name ?? 'Polling unit'}
      subtitle={pu ? `${pu.pu_code}${data?.election?.name ? ` · ${data.election.name}` : ''}` : undefined}>
      <DrilldownCrumbs election={data?.election} crumbs={crumbs} />

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          We could not load this polling unit. Check your connection — this page keeps trying.
        </p>
      )}
      {loading && !data && <p className="mt-6 text-slate-500">Loading…</p>}

      {data && !pu && (
        <p className="mt-6 rounded-xl border border-slate-200 p-6">
          <span className="font-semibold">This polling unit is not part of this election.</span>
          <span className="mt-1 block text-slate-600">
            Either it has been removed, or the election does not cover it.{' '}
            <Link to={`/admin/results/${eid}`} className="underline">Back to the election</Link>.
          </span>
        </p>
      )}

      {pu && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-1 text-sm font-medium ${status.tone}`}>{status.label}</span>
            {pu.flag_reason && <span className="text-sm text-slate-600">{pu.flag_reason}</span>}
          </div>

          <div className="mt-4 grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 p-4">
              <h2 className="font-semibold">This polling unit</h2>
              <dl className="mt-2">
                <Figure label="Registered voters"
                  value={pu.registered_voters == null ? 'Not available' : fmt(pu.registered_voters)} />
                <Figure label="Accredited voters" value={reported ? fmt(pu.accredited_voters) : '—'} />
                <Figure label="Valid votes" value={reported ? fmt(pu.valid_votes) : '—'} />
                <Figure label="Rejected votes" value={reported ? fmt(pu.rejected_votes) : '—'} />
                <Figure label="Total votes cast" value={reported ? fmt(pu.total_votes_cast) : '—'} />
                {/* The sheet's own CHECK FOR OVER VOTING column: cast minus accredited, signed. */}
                <Figure label="Check for over voting"
                  value={reported ? (over > 0 ? `+${fmt(over)}` : fmt(over)) : '—'}
                  hint={over > 0 ? 'more votes cast than accredited' : null}
                  tone={over > 0 ? 'text-red-800' : ''} />
                <Figure label="Turnout" value={reported ? (rate(t) ?? 'Not available') : '—'}
                  hint={rate(a) ? `${rate(a)} accredited` : null} />
              </dl>
              {pu.over_accredited && (
                <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">
                  More accredited voters than the register holds.
                </p>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 p-4">
              <h2 className="font-semibold">Votes per party</h2>
              {!reported ? (
                <p className="mt-2 text-slate-600">
                  No result has been sent in for this polling unit yet.
                </p>
              ) : (
                <table className="mt-2 w-full text-sm">
                  <caption className="sr-only">Votes for each party at this polling unit</caption>
                  <tbody>
                    {polled.length === 0 && (
                      <tr><td className="py-2 text-slate-600">Every party is on zero at this unit.</td></tr>
                    )}
                    {polled.map(({ party, votes: v }) => (
                      <tr key={party.id} className="border-b border-slate-100">
                        <td className="py-2">
                          <span className="flex items-center gap-2">
                            <PartyMark party={party} size={20} />
                            <span className="font-medium">{party.acronym}</span>
                            <span className="text-slate-500">{party.name}</span>
                          </span>
                        </td>
                        <td className="py-2 text-right tabular-nums">{fmt(v)}</td>
                        <td className="w-16 py-2 text-right tabular-nums text-slate-600">
                          {pct(v, num(pu.valid_votes))}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="font-semibold">
                    <tr className="border-t-2 border-slate-300">
                      <td className="py-2">Total valid votes</td>
                      <td className="py-2 text-right tabular-nums">{fmt(pu.valid_votes)}</td>
                      <td />
                    </tr>
                    <tr>
                      <td className="py-2">Rejected ballots</td>
                      <td className="py-2 text-right tabular-nums">{fmt(pu.rejected_votes)}</td>
                      <td />
                    </tr>
                    <tr>
                      <td className="py-2">Total votes cast</td>
                      <td className="py-2 text-right tabular-nums">{fmt(pu.total_votes_cast)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              )}
            </section>
          </div>

          <section className="mt-6">
            <h2 className="font-semibold">Result sheet</h2>
            {images.length === 0 ? (
              <p className="mt-2 text-slate-600">
                No photograph of the result sheet was sent with this result.
              </p>
            ) : (
              <div className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {images.map((im, n) => (urls[im.storage_path]
                  ? <ZoomImage key={im.id} src={urls[im.storage_path]} alt={`Result sheet photograph ${n + 1}`} />
                  : <div key={im.id} className="h-40 animate-pulse rounded-xl bg-slate-100" />))}
              </div>
            )}
          </section>
        </>
      )}
    </AdminPage>
  )
}
