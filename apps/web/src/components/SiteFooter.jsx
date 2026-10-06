import { Link } from 'react-router-dom'

export default function SiteFooter({ full = false }) {
  const year = new Date().getFullYear()
  const notice = (
    <p className="text-sm leading-relaxed text-slate-600">
      <strong className="font-semibold text-slate-800">Not an official INEC platform.</strong>{' '}
      Results shown here are entered by party and observer agents and checked by collation officers using this tool.
      Only INEC's own collation and its IReV portal are legally authoritative.
    </p>
  )

  if (!full) {
    return (
      <footer className="border-t border-slate-200 bg-slate-50">
        <div className="mx-auto max-w-5xl px-4 py-5">{notice}</div>
      </footer>
    )
  }

  const col = 'space-y-2 text-sm'
  const a = 'text-slate-300 hover:text-white hover:underline'
  return (
    <footer className="bg-ng-deep text-slate-200">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-2.5">
            <img src="/assets/favicon.svg" alt="" width="36" height="36" className="h-9 w-9" />
            <span className="font-display text-lg font-extrabold text-white">ResultsTracker</span>
          </div>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-slate-300">
            An independent tool for recording and publishing polling unit results, with the signed result sheet attached to every figure.
          </p>
        </div>
        <nav aria-label="Explore">
          <h2 className="font-display text-sm font-bold uppercase tracking-widest text-white">Explore</h2>
          <ul className={`mt-4 ${col}`}>
            <li><Link className={a} to="/results">Live results</Link></li>
            <li><Link className={a} to="/#elections">Nigerian elections</Link></li>
            <li><Link className={a} to="/#how-it-works">How it works</Link></li>
            <li><Link className={a} to="/#faq">FAQ</Link></li>
          </ul>
        </nav>
        <nav aria-label="Portals">
          <h2 className="font-display text-sm font-bold uppercase tracking-widest text-white">Portals</h2>
          <ul className={`mt-4 ${col}`}>
            <li><Link className={a} to="/login">Agent login</Link></li>
            <li><Link className={a} to="/login">Collation officer login</Link></li>
            <li><Link className={a} to="/login">Admin login</Link></li>
          </ul>
        </nav>
        <nav aria-label="Official sources">
          <h2 className="font-display text-sm font-bold uppercase tracking-widest text-white">Official sources</h2>
          <ul className={`mt-4 ${col}`}>
            <li><a className={a} href="https://www.inecnigeria.org" target="_blank" rel="noreferrer">INEC website</a></li>
            <li><a className={a} href="https://cvr.inecnigeria.org" target="_blank" rel="noreferrer">Voter registration portal</a></li>
            <li><a className={a} href="https://www.inecnigeria.org/polling-units/" target="_blank" rel="noreferrer">Polling unit locator</a></li>
          </ul>
        </nav>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-sm text-slate-300 md:flex-row md:items-start md:justify-between">
          <p className="max-w-3xl leading-relaxed"><strong className="font-semibold text-white">Not an official INEC platform.</strong> Results shown here are entered by party and observer agents and checked by collation officers using this tool. Only INEC's own collation and its IReV portal are legally authoritative.</p>
          <p className="shrink-0">&copy; {year} Results Tracker</p>
        </div>
      </div>
    </footer>
  )
}
