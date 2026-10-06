import { Link } from 'react-router-dom'
import { NEXT_ELECTIONS, daysUntil } from '../../lib/electionFacts'

function When({ days }) {
  if (days > 1) return <><span className="font-display text-4xl font-extrabold tabular-nums text-ng-dark">{days.toLocaleString()}</span><span className="ml-2 text-base font-medium text-slate-700">days to go</span></>
  if (days === 1) return <span className="font-display text-3xl font-extrabold text-ng-dark">Tomorrow</span>
  if (days === 0) return <span className="font-display text-3xl font-extrabold text-ng-dark">Today</span>
  return <span className="font-display text-2xl font-bold text-slate-700">Held {Math.abs(days).toLocaleString()} days ago</span>
}

export default function NextElection() {
  return (
    <section aria-labelledby="next-heading" className="mx-auto max-w-6xl px-4 pt-16">
      <p className="eyebrow">The next general election</p>
      <h2 id="next-heading" className="mt-2 text-2xl font-bold sm:text-3xl">Nigeria votes in January and February 2027</h2>
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {NEXT_ELECTIONS.map((e) => (
          <article key={e.key} className="rounded-2xl border border-slate-200 p-6">
            <h3 className="text-lg font-bold">{e.label}</h3>
            <p className="mt-1 text-slate-700">{e.long}</p>
            <p className="mt-4"><When days={daysUntil(e.date)} /></p>
          </article>
        ))}
      </div>
      <p className="mt-4 max-w-3xl text-sm leading-relaxed text-slate-600">
        INEC moved both dates forward in February 2026, after the Electoral Act 2026 replaced the 2022 Act. Dates can still change, so confirm them on{' '}
        <a className="font-medium text-ng-dark underline" href="https://www.inecnigeria.org" target="_blank" rel="noreferrer">inecnigeria.org</a>.
      </p>
      {/* Where the reference material that used to fill this page now lives. */}
      <p className="mt-4 text-slate-700">
        New to how the count works? <Link to="/elections" className="font-semibold text-ng-dark underline">How elections work in Nigeria</Link>
        {' '}covers the offices, the forms and the calendar.
      </p>
    </section>
  )
}
