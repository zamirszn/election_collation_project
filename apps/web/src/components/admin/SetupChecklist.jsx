import { Link } from 'react-router-dom'
import { fmt } from '../../lib/areas'

// The first-run path for a new admin.
//
// An empty console used to point straight at "Create an election", which is the wrong first step:
// an election created before the polling units and the parties exist gives every agent an empty
// form, and nothing on the page says why. The order below is the order that works, and each step
// says what breaks if it is skipped.
//
// Driven entirely by the counts the dashboard already loads, so it costs no extra query and can
// never disagree with the cards underneath it.
export default function SetupChecklist({ pollingUnits, parties, agents, elections }) {
  const steps = [
    {
      done: pollingUnits > 0, n: fmt(pollingUnits), to: '/admin/polling-units',
      label: 'Import your polling units',
      why: 'The list of polling units an agent reports from. Without it no agent has a unit to enter results for, and an election covers nothing.',
      cta: 'Import polling units',
    },
    {
      done: parties > 0, n: fmt(parties), to: '/admin/parties',
      label: 'Add the parties',
      why: 'One entry per party on the ballot. The agent’s form shows a box for each one — no parties means an agent opens the form and finds nothing to fill in.',
      cta: 'Add parties',
    },
    {
      done: elections.length > 0, n: fmt(elections.length), to: '/admin/elections',
      label: 'Create an election',
      why: 'Then choose the states, local governments or wards it covers. An election with no areas chosen covers everything you have imported.',
      cta: 'Create an election',
    },
    {
      done: agents > 0, n: fmt(agents), to: '/admin/users',
      label: 'Add your agents',
      why: 'One login per polling unit, each tied to the unit it reports from. This is who sends the figures in from the field.',
      cta: 'Add agents',
    },
  ]

  const remaining = steps.filter((s) => !s.done)
  if (remaining.length === 0) return null
  const doneCount = steps.length - remaining.length

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-5" aria-labelledby="setup-heading">
      <h2 id="setup-heading" className="text-lg font-semibold">Finish setting up</h2>
      <p className="mt-1 text-sm text-slate-600">
        {doneCount} of {steps.length} done. Do them in this order — each one needs the one before it.
      </p>
      <ol className="mt-4 space-y-2">
        {steps.map((s, i) => {
          const next = !s.done && remaining[0] === s
          return (
            <li key={s.to}>
              {/* The whole row is the link, with a chevron that is always there: there is no hover in
                  the Android WebView, so a hover-only affordance reads as plain text on the phone. */}
              <Link to={s.to}
                className={`flex items-start gap-3 rounded-xl border bg-white p-3 hover:bg-slate-50 focus-visible:bg-slate-50 ${next ? 'border-ng' : 'border-slate-200'}`}>
                <span aria-hidden="true"
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${s.done ? 'bg-ng text-white' : next ? 'bg-ng-soft text-ng-dark' : 'bg-slate-100 text-slate-600'}`}>
                  {s.done ? '✓' : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{s.label}</span>
                    {s.done
                      ? <span className="rounded-full bg-ng-soft px-2 py-0.5 text-xs font-semibold text-ng-dark">{s.n} added</span>
                      : next && <span className="rounded-full bg-ng px-2 py-0.5 text-xs font-semibold text-white">Next step</span>}
                    <span className="sr-only">{s.done ? 'Done' : 'Not done yet'}</span>
                  </span>
                  <span className="mt-1 block text-sm text-slate-600">{s.why}</span>
                  {next && <span className="mt-2 inline-block text-sm font-semibold text-ng-dark underline">{s.cta}</span>}
                </span>
                <span aria-hidden="true" className="mt-0.5 shrink-0 text-slate-400">›</span>
              </Link>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
