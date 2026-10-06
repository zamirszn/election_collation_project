import { Link } from 'react-router-dom'

// Four steps, one short paragraph each. The bullets and the three-card panel that used to sit under
// them said the same things again at greater length, on a page whose whole job is to be read once
// and believed. What a reader needs kept is the shape of the pipeline: a sheet, a check, a second
// pair of eyes, a total.

const STEPS = [
  {
    n: 1,
    title: 'An agent records the signed EC8A',
    body: 'A party or observer agent logs in on their phone, enters the figures from the signed sheet and photographs it. The entry is saved on the phone as it is typed, so a weak signal does not lose it.',
    img: { src: '/assets/ec8a-sheet.svg', alt: 'A sketch of a polling unit result sheet with figures, party rows, signatures and a stamp', w: 420, h: 540 },
  },
  {
    n: 2,
    title: 'The arithmetic is checked, and oddities are flagged',
    body: 'The party votes must add up to the valid votes, and total votes cast is always valid plus rejected. Figures that look wrong are a different matter: they are recorded as read and marked red, never blocked, because an over-vote is a real result and must never be quietly dropped.',
  },
  {
    n: 3,
    title: 'An officer compares the figures with the photo',
    body: 'A ward or LGA officer sees the entry beside the zoomable photo, checks that the photo has not been altered since upload, and then verifies it, asks for a correction, or flags a problem. Officers cannot change the figures themselves.',
  },
  {
    n: 4,
    title: 'Totals roll up and the public can look',
    body: 'Reported and verified figures add up by ward, LGA, state and nationally. Anyone can drill from a state down to a single polling unit with no login, and the page refreshes itself as results arrive.',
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
            </div>
            {s.img && (
              <img src={s.img.src} alt={s.img.alt} width={s.img.w} height={s.img.h} loading="lazy" className="mx-auto w-full max-w-xs rounded-2xl md:max-w-none" />
            )}
          </li>
        ))}
      </ol>

      <p className="mt-8 text-slate-700">
        Want to see the numbers? <Link to="/results" className="font-semibold text-ng-dark underline">Open the live results</Link>.
      </p>
    </section>
  )
}
