import { NATIONAL_NUMBERS, OFFICES, OFF_CYCLE_STATES, TIMELINE, COLLATION_CHAIN, RESULTS_2023, daysUntil } from '../../lib/electionFacts'

const fmtDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

function Numbers() {
  return (
    <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {NATIONAL_NUMBERS.map((n) => (
        <div key={n.label} className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="font-display text-3xl font-extrabold tabular-nums text-ng-dark">{n.value}</p>
          <p className="mt-2 text-sm font-semibold leading-snug text-slate-900">{n.label}</p>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">{n.note}</p>
        </div>
      ))}
    </div>
  )
}

function Offices() {
  return (
    <div className="mt-10">
      <h3 className="text-xl font-bold">What Nigerians vote for</h3>
      <p className="mt-2 max-w-3xl text-slate-700">
        Voters must be 18 or older, registered, and present a Permanent Voter Card (PVC) at the polling unit where they are registered.
        The offices below are decided as the Constitution of 1999 (as amended) and the Electoral Act set out.
      </p>
      <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <caption className="sr-only">Offices, number of seats, how each is decided, and the term</caption>
          <thead className="bg-slate-50 font-display text-xs font-bold uppercase tracking-wider text-slate-700">
            <tr>
              <th scope="col" className="px-4 py-3">Office</th>
              <th scope="col" className="px-4 py-3">Seats or contests</th>
              <th scope="col" className="px-4 py-3">How the winner is decided</th>
              <th scope="col" className="px-4 py-3">Term</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {OFFICES.map((o) => (
              <tr key={o.office} className="align-top">
                <th scope="row" className="px-4 py-4 font-display text-base font-bold text-slate-900">{o.office}</th>
                <td className="px-4 py-4 leading-relaxed text-slate-700">{o.contest}</td>
                <td className="px-4 py-4 leading-relaxed text-slate-700">{o.decided}</td>
                <td className="px-4 py-4 leading-relaxed text-slate-700">{o.term}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-600">
        The eight states with off-cycle governorship elections are {OFF_CYCLE_STATES}. If no presidential or governorship candidate meets the spread requirement, a run-off is held between the leading candidate and the best-placed rival who meets it. INEC publishes the run-off rules and timing.
      </p>
    </div>
  )
}

function Chain() {
  return (
    <div className="mt-12">
      <h3 className="text-xl font-bold">From the polling unit to the national result</h3>
      <p className="mt-2 max-w-3xl text-slate-700">
        Votes are counted at the polling unit, in front of party agents and observers. Each level then adds up the sheets below it. A figure announced at a higher level should always match the sheets beneath it, which is why the signed EC8A matters.
      </p>
      <ol className="mt-6 grid gap-4 md:grid-cols-5">
        {COLLATION_CHAIN.map((s, i) => (
          <li key={s.form} className="relative rounded-2xl border border-slate-200 bg-white p-5">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-ng font-display text-sm font-bold text-white" aria-hidden="true">{i + 1}</span>
            <p className="mt-3 font-display text-xs font-bold uppercase tracking-wider text-ng-dark">{s.level}</p>
            <p className="mt-1 font-display text-2xl font-extrabold text-slate-900">Form {s.form}</p>
            <p className="mt-1 text-sm font-semibold text-slate-800">{s.who}</p>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{s.what}</p>
          </li>
        ))}
      </ol>
    </div>
  )
}

function Technology() {
  return (
    <div className="mt-12 grid items-center gap-8 rounded-3xl bg-slate-50 p-6 sm:p-8 md:grid-cols-[0.8fr_1.2fr]">
      <img
        src="/assets/bvas-device.svg"
        alt="A handheld accreditation device scanning a fingerprint beside a voter card"
        width="360"
        height="480"
        loading="lazy"
        className="mx-auto w-full max-w-xs rounded-2xl"
      />
      <div>
        <h3 className="text-xl font-bold">The tools INEC uses on election day</h3>
        <dl className="mt-4 space-y-4">
          <div>
            <dt className="font-display text-base font-bold text-slate-900">Permanent Voter Card (PVC)</dt>
            <dd className="mt-1 leading-relaxed text-slate-700">The card that proves registration. The Electoral Act 2026 requires INEC to offer a replacement PVC to a voter whose card is lost, damaged or defaced.</dd>
          </div>
          <div>
            <dt className="font-display text-base font-bold text-slate-900">BVAS (Bimodal Voter Accreditation System)</dt>
            <dd className="mt-1 leading-relaxed text-slate-700">A handheld device that checks the voter's fingerprint or face against the register before they are allowed to vote.</dd>
          </div>
          <div>
            <dt className="font-display text-base font-bold text-slate-900">IReV (INEC Result Viewing portal)</dt>
            <dd className="mt-1 leading-relaxed text-slate-700">After the count, the result sheet is scanned and uploaded so anyone can compare it with what is announced at each collation level.</dd>
          </div>
        </dl>
      </div>
    </div>
  )
}

function Timeline() {
  const nextIdx = TIMELINE.findIndex((t) => daysUntil(t.date) >= 0)
  return (
    <div className="mt-12">
      <h3 className="text-xl font-bold">The 2027 election calendar</h3>
      <ol className="mt-6 space-y-0 border-l-2 border-slate-200">
        {TIMELINE.map((t, i) => {
          const d = daysUntil(t.date)
          const done = d < 0
          const next = i === nextIdx
          return (
            <li key={t.date} className="relative pb-7 pl-7 last:pb-0">
              <span className={`absolute -left-[9px] top-1.5 h-4 w-4 rounded-full border-2 border-white ${done ? 'bg-slate-400' : next ? 'bg-ng ring-4 ring-ng/20' : 'bg-ng-dark'}`} aria-hidden="true" />
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-slate-700">
                <time dateTime={t.date}>{fmtDate(t.date)}</time>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${done ? 'bg-slate-100 text-slate-700' : next ? 'bg-ng text-white' : 'bg-ng-soft text-ng-dark'}`}>
                  {done ? 'Done' : next ? 'Next' : 'Upcoming'}
                </span>
              </p>
              <p className="mt-1 font-display text-lg font-bold text-slate-900">{t.title}</p>
              <p className="mt-1 max-w-2xl leading-relaxed text-slate-700">{t.detail}</p>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function Reference2023() {
  const r = RESULTS_2023
  return (
    <div className="mt-12">
      <h3 className="text-xl font-bold">For reference: the 2023 presidential election</h3>
      <p className="mt-2 max-w-3xl text-slate-700">
        INEC declared this result on 1 March 2023. The register then held {r.registered.toLocaleString()} voters, and turnout was about 27%. These are the four candidates with the most votes.
      </p>
      <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full min-w-[30rem] text-left text-sm">
          <caption className="sr-only">Votes and share of valid votes for the four leading candidates in the 2023 presidential election</caption>
          <thead className="bg-slate-50 font-display text-xs font-bold uppercase tracking-wider text-slate-700">
            <tr>
              <th scope="col" className="px-4 py-3">Candidate</th>
              <th scope="col" className="px-4 py-3">Party</th>
              <th scope="col" className="px-4 py-3 text-right">Votes</th>
              <th scope="col" className="px-4 py-3 text-right">Share of valid votes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {r.rows.map((x) => (
              <tr key={x.party}>
                <th scope="row" className="px-4 py-3 font-semibold text-slate-900">{x.candidate}</th>
                <td className="px-4 py-3 text-slate-700">{x.party}</td>
                <td className="px-4 py-3 text-right tabular-nums text-slate-900">{x.votes.toLocaleString()}</td>
                <td className="px-4 py-3 text-right tabular-nums text-slate-700">{x.share}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function ElectionsSection() {
  return (
    <section id="elections" aria-labelledby="elections-heading" className="mx-auto max-w-6xl px-4 pt-20">
      <p className="eyebrow">Nigerian elections explained</p>
      <h2 id="elections-heading" className="mt-2 text-3xl font-bold sm:text-4xl">How elections work in Nigeria</h2>
      <p className="mt-4 max-w-3xl text-lg leading-relaxed text-slate-700">
        INEC, the Independent National Electoral Commission, runs every federal and state election. Here is the scale of the exercise, what is on the ballot, how a winner is decided, and how a count travels from a classroom or a market square to Abuja.
      </p>
      <Numbers />
      <Offices />
      <Chain />
      <Technology />
      <Timeline />
      <Reference2023 />
      <p className="mt-8 max-w-3xl text-sm leading-relaxed text-slate-600">
        Sources: INEC statements and published statistics, the Constitution of the Federal Republic of Nigeria 1999 (as amended), and the Electoral Act 2026. Always confirm dates and rules on{' '}
        <a className="font-medium text-ng-dark underline" href="https://www.inecnigeria.org" target="_blank" rel="noreferrer">inecnigeria.org</a>.
      </p>
    </section>
  )
}
