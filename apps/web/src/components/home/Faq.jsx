import { Link } from 'react-router-dom'

const QA = [
  {
    q: 'Is this an official INEC result?',
    a: <>No. This is an independent tracking tool. Only INEC’s own collation and its IReV portal are legally authoritative. Use this site to compare what agents recorded against what is announced.</>,
  },
  {
    q: 'What is the difference between “reported” and “verified”?',
    a: <>A result is <strong className="font-semibold">reported</strong> once an agent submits it. It becomes <strong className="font-semibold">verified</strong> after a ward or LGA officer has compared the figures with the photo of the signed sheet. The results page lets you switch between the two.</>,
  },
  {
    q: 'Why might a total here differ from INEC’s?',
    a: <>Results here only include polling units where an agent has submitted a sheet, and flagged results are left out until they are resolved. Coverage grows through election day, so a total is a snapshot of what has been entered so far, not a final figure.</>,
  },
  {
    q: 'Who can see the results?',
    a: <>Anyone, without logging in. Each election has a setting that controls whether polling unit pages show only verified results or every reported one.</>,
  },
  {
    q: 'How is the data protected from tampering?',
    a: <>Database rules decide who can write what. Agents can only write to their own polling unit while the election is open, officers cannot change figures, every edit is written to an audit log, each photo carries a SHA-256 hash, and an admin can lock an election.</>,
  },
  {
    q: 'What happens to a flagged result?',
    a: <>It is excluded from every total and from the public pages. The officer records a reason, and the agent sees it and can correct and resubmit.</>,
  },
  {
    q: 'How do I become an agent or an officer?',
    a: <>Accounts are created by an administrator, so you need to be added by the party, observer group or organisation running the tracker. There is no public sign-up.</>,
  },
  {
    q: 'Does it work with a poor network?',
    a: <>Yes, within limits. The form is saved on the phone as you type, and a submission waits in a queue and retries when the connection returns. A submission the server rejects, for example because the election is locked, stops and shows the reason.</>,
  },
  {
    q: 'When are the next elections?',
    a: <>INEC fixed the presidential and National Assembly elections for Saturday 16 January 2027 and the governorship and State Houses of Assembly elections for Saturday 6 February 2027. Dates can change, so <a className="font-medium text-ng-dark underline" href="https://www.inecnigeria.org" target="_blank" rel="noreferrer">check INEC</a>.</>,
  },
  {
    q: 'Where do I check my voter registration and polling unit?',
    a: <>On INEC’s own portals: the <a className="font-medium text-ng-dark underline" href="https://cvr.inecnigeria.org" target="_blank" rel="noreferrer">voter registration portal</a> and the <a className="font-medium text-ng-dark underline" href="https://www.inecnigeria.org/polling-units/" target="_blank" rel="noreferrer">polling unit locator</a>.</>,
  },
]

export default function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-heading" className="mx-auto max-w-4xl px-4 pt-24">
      <p className="eyebrow">Frequently asked questions</p>
      <h2 id="faq-heading" className="mt-2 text-3xl font-bold sm:text-4xl">Questions people ask first</h2>
      <div className="mt-8 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
        {QA.map((item) => (
          <details key={item.q} className="group px-5 py-1 sm:px-6">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-display text-base font-bold text-slate-900 marker:hidden [&::-webkit-details-marker]:hidden sm:text-lg">
              {item.q}
              <svg className="h-5 w-5 shrink-0 text-ng-dark transition-transform group-open:rotate-180" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M5.3 7.3a1 1 0 011.4 0L10 10.6l3.3-3.3a1 1 0 111.4 1.4l-4 4a1 1 0 01-1.4 0l-4-4a1 1 0 010-1.4z" clipRule="evenodd" /></svg>
            </summary>
            <p className="pb-5 pr-8 leading-relaxed text-slate-700">{item.a}</p>
          </details>
        ))}
      </div>
      <p className="mt-6 text-slate-700">
        Still unsure? <Link to="/login" className="font-semibold text-ng-dark underline">Log in</Link> if you already have an account, or ask the organisation that gave you access.
      </p>
    </section>
  )
}
