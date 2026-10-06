import { Link } from 'react-router-dom'
import { fmt, pct } from '../../lib/areas'
import { num, rate, turnout, accreditationRate } from '../../lib/resultLevels'

// The situation room's summary panel, shared by every level of the descent and by the ward grid, so
// a ward cannot describe its figures differently from the LGA above it.
//
// What it adds over the public pages: the register behind the turnout, how much of the count is
// verified rather than merely reported, and what was left out.

function Figure({ label, value, hint }) {
  return (
    <div>
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  )
}

export function FiguresSummary({ figures, meta }) {
  const total = num(figures.total_pus)
  const reported = num(figures.reported_pus)
  const verified = num(figures.verified_pus)
  const withRegister = num(figures.pus_with_register)
  const registered = num(figures.registered_voters)
  const t = turnout(figures)
  const a = accreditationRate(figures)

  return (
    <section className="mt-4 rounded-2xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">{fmt(reported)} of {fmt(total)} polling units reported</p>
        <p className="text-sm text-slate-600">{fmt(verified)} verified</p>
      </div>
      {/* One bar, two shades: pale green is reported, the solid green inside it is verified. Two
          separate bars would ask the reader to compare widths; this compares containment. */}
      <div className="relative mt-2 h-2 overflow-hidden rounded bg-slate-100"
        role="img" aria-label={`${pct(reported, total)}% of polling units have reported, ${pct(verified, total)}% verified`}>
        <div className="absolute inset-y-0 left-0 bg-ng-soft" style={{ width: `${pct(reported, total)}%` }} />
        <div className="absolute inset-y-0 left-0 bg-ng" style={{ width: `${pct(verified, total)}%` }} />
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="Registered voters"
          value={registered ? fmt(registered) : 'Not available'}
          hint={withRegister && withRegister < total ? `for ${fmt(withRegister)} of ${fmt(total)} units` : null} />
        <Figure label="Accredited" value={fmt(figures.accredited_voters)}
          hint={rate(a) ? `${rate(a)} of the register` : null} />
        <Figure label="Valid votes" value={fmt(figures.valid_votes)} />
        <Figure label="Rejected votes" value={fmt(figures.rejected_votes)} />
        <Figure label="Total votes cast" value={fmt(figures.total_votes_cast)} />
        {/* Turnout is not computable without a register. Abia and Benue have none, and 0% would read
            as a real figure rather than as missing data. */}
        <Figure label="Turnout" value={rate(t) ?? 'Not available'}
          hint={t == null && registered === 0 ? 'no register published for these units' : null} />
      </dl>

      {meta}
    </section>
  )
}

// Over-voting and officer flags, deliberately different colours and different sentences: an over-vote
// is a real figure that stays in the totals, a flagged result is excluded from them. Conflating the
// two is the single easiest way to make a situation room lie.
export function FigureWarnings({ figures }) {
  const over = num(figures.over_voting_pus)
  const overVotes = num(figures.over_voting_votes)
  const overAcc = num(figures.over_accredited_pus)
  const flagged = num(figures.flagged_pus)
  const flaggedVotes = num(figures.flagged_votes)
  if (!over && !overAcc && !flagged) return null

  return (
    <div className="mt-4 space-y-2">
      {over > 0 && (
        <p className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">
          {fmt(over)} polling unit{over === 1 ? '' : 's'} over-voted, by {fmt(overVotes)} votes in total.
          {' '}These are real figures and are included in the totals above — counted, never netted away.
        </p>
      )}
      {overAcc > 0 && (
        <p className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">
          {fmt(overAcc)} polling unit{overAcc === 1 ? '' : 's'} recorded more accredited voters than the register holds.
        </p>
      )}
      {flagged > 0 && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          {fmt(flagged)} polling unit{flagged === 1 ? '' : 's'} flagged by an officer and left out of the totals above,
          holding {fmt(flaggedVotes)} votes.{' '}
          <Link to="/officer" className="underline">Review flagged results</Link>.
        </p>
      )}
    </div>
  )
}
