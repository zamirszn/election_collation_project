import { Link } from 'react-router-dom'

const STEPS = [
  {
    n: 1,
    title: 'An agent records the signed EC8A',
    body: 'A party or observer agent logs in on their phone, enters registered voters, accredited voters, valid and rejected votes and each party’s votes, then photographs the signed sheet. Total votes cast is worked out for them.',
    points: [
      'Photos are shrunk to a JPEG under 1 MB and fingerprinted with SHA-256 before upload',
      'On a weak network the entry waits in the phone and retries by itself',
    ],
    img: { src: '/assets/ec8a-sheet.svg', alt: 'A sketch of a polling unit result sheet with figures, party rows, signatures and a stamp', w: 420, h: 540 },
  },
  {
    n: 2,
    title: 'The arithmetic is checked, and oddities are flagged',
    body: 'The form refuses figures that cannot be true, and the database repeats the same checks, so a bad entry cannot slip in through another route. But a sheet that itself looks odd is a different matter: those figures are recorded as read, marked red and counted, because a real over-vote must never be quietly dropped.',
    points: [
      'Party votes must add up to valid votes, and total cast is always valid plus rejected',
      'Accredited above registered, or total cast above accredited, is recorded and flagged red — never blocked',
    ],
  },
  {
    n: 3,
    title: 'An officer compares figures with the photo',
    body: 'A ward or LGA officer sees the entered figures beside the zoomable photo and checks that the photo has not been altered since upload. They then verify the result, ask for a correction, or flag a problem. Officers cannot change the figures.',
    points: [
      'The stored hash is compared with the photo as it is today',
      'If the agent edits a result later, it goes back to “submitted” for another review',
    ],
  },
  {
    n: 4,
    title: 'Totals roll up and the public can look',
    body: 'Verified and reported figures are added up by ward, LGA, state and nationally. Anyone can open a state, then an LGA, a ward and a polling unit, with no login. A result an officer has raised an issue with is left out of every total — but an over-voted result is not: it is a real figure, so it stays in and is marked red.',
    points: [
      'A switch shows either all reported results or verified results only',
      'The page refreshes itself every 20 seconds while it is open',
    ],
    img: { src: '/assets/ballot-box.svg', alt: 'A ballot paper being dropped into a transparent ballot box', w: 480, h: 400 },
  },
]

export default function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="how-heading" className="mx-auto max-w-6xl px-4 pt-24">
      <p className="eyebrow">How this tracker works</p>
      <h2 id="how-heading" className="mt-2 text-3xl font-bold sm:text-4xl">Every figure keeps its signed sheet</h2>
      <p className="mt-4 max-w-3xl text-lg leading-relaxed text-slate-700">
        The tracker follows the same path as the official count, but it stores the photo of each signed polling unit sheet beside the numbers. Anyone can check one against the other.
      </p>

      <ol className="mt-10 space-y-6">
        {STEPS.map((s) => (
          <li key={s.n} className={`grid gap-6 rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 ${s.img ? 'md:grid-cols-[1.3fr_0.7fr] md:items-center' : ''}`}>
            <div>
              <div className="flex items-center gap-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ng font-display text-lg font-extrabold text-white" aria-hidden="true">{s.n}</span>
                <h3 className="text-xl font-bold sm:text-2xl"><span className="sr-only">Step {s.n}: </span>{s.title}</h3>
              </div>
              <p className="mt-4 max-w-2xl leading-relaxed text-slate-700">{s.body}</p>
              <ul className="mt-4 space-y-2">
                {s.points.map((p) => (
                  <li key={p} className="flex gap-3 text-slate-700">
                    <svg className="mt-1 h-5 w-5 shrink-0 text-ng" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M16.7 5.3a1 1 0 010 1.4l-7.5 7.5a1 1 0 01-1.4 0L3.3 9.7a1 1 0 111.4-1.4l3.8 3.8 6.8-6.8a1 1 0 011.4 0z" clipRule="evenodd" /></svg>
                    <span className="leading-relaxed">{p}</span>
                  </li>
                ))}
              </ul>
            </div>
            {s.img && (
              <img src={s.img.src} alt={s.img.alt} width={s.img.w} height={s.img.h} loading="lazy" className="mx-auto w-full max-w-xs rounded-2xl md:max-w-none" />
            )}
          </li>
        ))}
      </ol>

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        {[
          ['Audit trail', 'Every change to a result, party vote, image, election or account is logged with who made it and what changed.'],
          ['Election lock', 'An admin can freeze an election so that no figure can be edited while the count is being finalised.'],
          ['No self sign-up', 'Agents and officers are created by an admin. Nobody can register themselves to enter results.'],
        ].map(([t, d]) => (
          <div key={t} className="rounded-2xl bg-ng-soft p-5">
            <h3 className="text-base font-bold text-ng-deep">{t}</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-700">{d}</p>
          </div>
        ))}
      </div>

      <p className="mt-6 text-slate-700">
        Want to see the numbers? <Link to="/results" className="font-semibold text-ng-dark underline">Open the live results</Link>.
      </p>
    </section>
  )
}
