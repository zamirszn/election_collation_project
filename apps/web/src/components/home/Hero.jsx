import { Link } from 'react-router-dom'

export default function Hero() {
  return (
    <section className="relative overflow-hidden bg-linear-to-b from-ng-soft to-white">
      <div className="mx-auto max-w-6xl px-4 pb-24 pt-12 md:pb-28 md:pt-16">
        <div className="max-w-3xl">
          <p className="eyebrow">Independent result tracking for Nigerian elections</p>
          <h1 className="mt-4 text-4xl font-extrabold leading-[1.1] sm:text-5xl lg:text-[3.4rem]">
            Follow election results from the polling unit up
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-700">
            Party and observer agents enter the figures from the signed EC8A sheet and attach a photo of it.
            Ward and LGA officers check each entry against that photo before it is marked verified.
            Totals for every ward, LGA, state and the country update as results arrive.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/results" className="btn">View live results</Link>
            <Link to="/login" className="btn-ghost bg-white">Agent or officer login</Link>
          </div>
        </div>
      </div>
    </section>
  )
}
