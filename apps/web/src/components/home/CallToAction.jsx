import { Link } from 'react-router-dom'

export default function CallToAction() {
  return (
    <section aria-labelledby="cta-heading" className="mx-auto mt-24 max-w-6xl px-4">
      <div className="rounded-3xl bg-ng-deep bg-[url('/assets/band-pattern.svg')] px-6 py-12 text-center sm:px-12">
        <h2 id="cta-heading" className="font-display text-3xl font-extrabold text-white sm:text-4xl">See what has been counted so far</h2>
        <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-slate-200">
          Open the national totals, then drill down to a state, an LGA, a ward and the signed sheet from a single polling unit.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link to="/results" className="inline-flex items-center justify-center rounded-lg bg-white px-6 py-3 text-base font-semibold text-ng-deep hover:bg-ng-soft">View live results</Link>
          <Link to="/login" className="inline-flex items-center justify-center rounded-lg border border-white/40 px-6 py-3 text-base font-semibold text-white hover:bg-white/10">Agent or officer login</Link>
        </div>
      </div>
    </section>
  )
}
