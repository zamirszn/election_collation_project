import { Button } from './ui/button'
import { Link } from 'react-router-dom'
import { supabase, isConfigured } from '../lib/supabase'
import { useLive } from '../hooks/useLive'
import { useCountUp } from '../hooks/useCountUp'
import { fmt, pct } from '../lib/areas'

// One round trip for everything the homepage counter needs. All of these are readable by the public.
async function loadTrack() {
  if (!isConfigured) return null
  const { data: els, error } = await supabase.from('elections').select('id,name,election_type,election_date').order('election_date', { ascending: false }).limit(1)
  if (error) throw error
  const election = els?.[0] ?? null
  const count = (table) => supabase.from(table).select('id', { count: 'exact', head: true })
  const [pr, st, lg, wd] = await Promise.all([
    election ? supabase.from('reporting_progress').select('*').eq('election_id', election.id).maybeSingle() : Promise.resolve({ data: null }),
    count('states'), count('lgas'), count('wards'),
  ])
  if (pr.error) throw pr.error
  return { election, progress: pr.data, states: st.count ?? 0, lgas: lg.count ?? 0, wards: wd.count ?? 0 }
}

function Stat({ label, value, hint, tone = 'text-slate-900' }) {
  const shown = useCountUp(value)
  return (
    <div className="rounded-xl bg-slate-50 p-4 sm:p-5">
      <p className="text-sm font-medium text-slate-600">{label}</p>
      <p className={`mt-1 font-display text-4xl font-extrabold tabular-nums sm:text-5xl ${tone}`}>{fmt(shown)}</p>
      {hint && <p className="mt-1 text-sm text-slate-600">{hint}</p>}
    </div>
  )
}

export default function LiveTrackCount() {
  const { data, loading, error, updatedAt } = useLive(loadTrack, [])
  const p = data?.progress
  const total = p?.total_pus ?? 0
  const reported = p?.reported_pus ?? 0
  const verified = p?.verified_pus ?? 0

  return (
    <section aria-labelledby="track-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-900/5 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="track-heading" className="flex items-center gap-3 text-xl font-bold sm:text-2xl">
            Live track count
            <span className="inline-flex items-center gap-2 rounded-full bg-ng-soft px-3 py-1 text-xs font-semibold uppercase tracking-wider text-ng-dark">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ng opacity-60 motion-reduce:animate-none" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-ng" />
              </span>
              Live
            </span>
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {data?.election ? <>Tracking <strong className="font-semibold text-slate-800">{data.election.name}</strong>. Polling units counted as results come in.</> : 'Polling units counted as results come in.'}
          </p>
        </div>
        {updatedAt && <p className="text-sm text-slate-600">Updated {updatedAt.toLocaleTimeString()}</p>}
      </div>

      {!isConfigured && (
        <p className="mt-5 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">The live count needs the Supabase keys. Copy <code>.env.example</code> to <code>.env</code>, fill them in and restart the dev server.</p>
      )}
      {isConfigured && error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-sm text-red-800">The count could not be loaded ({error}). It will retry on its own.</p>}
      {isConfigured && !error && !loading && data && !data.election && (
        <p className="mt-5 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">No election has been set up yet. Once an admin creates one, the count starts here.</p>
      )}

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Stat label="Polling units on the platform" value={total} hint="Every unit that can report" />
        <Stat label="Results reported" value={reported} hint={`${pct(reported, total)}% of polling units`} tone="text-blue-700" />
        <Stat label="Verified by an officer" value={verified} hint={`${pct(verified, total)}% of polling units`} tone="text-ng-dark" />
      </div>

      <div className="mt-5">
        <div className="flex items-baseline justify-between text-sm">
          <span className="font-medium text-slate-700">Reporting progress</span>
          <span className="font-semibold tabular-nums text-slate-900">{fmt(reported)} of {fmt(total)}</span>
        </div>
        <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={reported} aria-label="Polling units reported">
          <div className="h-3 bg-ng transition-all duration-700" style={{ width: `${pct(verified, total)}%` }} title="Verified" />
          <div className="h-3 bg-blue-500 transition-all duration-700" style={{ width: `${Math.max(0, pct(reported, total) - pct(verified, total))}%` }} title="Reported, not yet verified" />
        </div>
        <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-ng" />Verified</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-blue-500" />Reported, awaiting verification</span>
        </p>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-5">
        <p className="text-sm text-slate-700">
          Coverage: <strong className="font-semibold tabular-nums">{fmt(data?.states)}</strong> states and the FCT,{' '}
          <strong className="font-semibold tabular-nums">{fmt(data?.lgas)}</strong> LGAs,{' '}
          <strong className="font-semibold tabular-nums">{fmt(data?.wards)}</strong> wards loaded
        </p>
        <Button variant="default" asChild><Link to="/results">Open live results</Link></Button>
      </div>
    </section>
  )
}
