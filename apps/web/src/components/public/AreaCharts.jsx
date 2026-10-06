import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmt, sumByParty } from '../../lib/areas'
import { partyColor } from '../PartyMark'

// Four questions, four shapes. Votes by party is components/PartyResults.jsx and stays where it is;
// these are the other three, and they exist because "who won overall" is not the question a
// situation room is asking while the count is still coming in.
//
//   1. How far along is each area?      — is anybody behind, and by how much
//   2. Who leads each area?             — is this a sweep or a fight, area by area
//   3. What does each area's vote look like? — a party's strength is regional, and one national
//                                              bar chart hides that completely
//
// Every chart is a percentage, never a count: a ward of 4 polling units and a ward of 200 drawn as
// raw votes look like different countries. The counts stay in the tooltips.
//
// Beyond a dozen bars a chart stops being a chart. What is kept is what is furthest behind, because
// finding what is behind is the whole job — a leaderboard of the finished areas is not.

const NG = '#008751'
const NG_SOFT = '#a7d8bf'
const MAX_BARS = 12
const STACK_TOP = 6
const OTHERS = '#cbd5e1'

const round1 = (v) => Math.round(v * 10) / 10
const clip = (v) => (String(v).length > 20 ? `${String(v).slice(0, 19)}…` : v)
const AXIS = { fontSize: 11, fill: '#475569' }
const heightFor = (n) => Math.min(n, MAX_BARS) * 44 + 40

// One row per child area: its ranked parties, its leading party, and how much of it has counted.
// `field` is the votes column the page's reported/verified toggle has already chosen, so every
// chart on the page moves together when the toggle does.
function build(areas, childTotals, childProgress, parties, keyOf, field, mode) {
  const byChild = new Map()
  for (const r of childTotals ?? []) {
    if (!byChild.has(r[keyOf])) byChild.set(r[keyOf], [])
    byChild.get(r[keyOf]).push(r)
  }
  const prog = new Map((childProgress ?? []).map((p) => [p[keyOf], p]))

  return (areas ?? []).map((c) => {
    const votes = sumByParty(byChild.get(c.id) ?? [], field)
    const ranked = Object.entries(votes)
      .map(([pid, v]) => ({ party: parties.find((p) => p.id === Number(pid)), votes: v }))
      .filter((x) => x.party && x.votes > 0)
      .sort((a, b) => b.votes - a.votes)
    const sum = ranked.reduce((s, x) => s + x.votes, 0)
    const p = prog.get(c.id)
    const total = p?.total_pus ?? 0
    const counted = (mode === 'verified' ? p?.verified_pus : p?.reported_pus) ?? 0
    const verified = p?.verified_pus ?? 0
    return {
      id: c.id, name: c.name, ranked, sum, total, counted, verified,
      lead: ranked[0] ?? null,
      runnerUp: ranked[1] ?? null,
      // Share of the votes *counted in this area*, not of the register — there is no public register
      // figure, so a percentage here answers "who is ahead here", never "what was the turnout".
      leadShare: sum ? round1((ranked[0].votes / sum) * 100) : null,
      margin: ranked.length > 1 ? ranked[0].votes - ranked[1].votes : null,
      reportedPct: total ? round1((counted / total) * 100) : null,
      verifiedPct: total ? round1((verified / total) * 100) : null,
    }
  })
}

function Panel({ title, note, legend, children }) {
  return (
    <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-base font-bold text-slate-900">{title}</h3>
        {legend}
      </div>
      {note && <p className="mt-1 text-sm text-slate-500">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

// Deduplicated by label. The "who leads" legend is built from the areas on screen, so one party
// leading twenty of them would otherwise print its acronym twenty times over — and `key={label}`
// would be a duplicate key on top of that.
function Legend({ items }) {
  const seen = new Set()
  const unique = items.filter(([, label]) => (seen.has(label) ? false : (seen.add(label), true)))
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-slate-600">
      {unique.map(([color, label]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />
          {label}
        </li>
      ))}
    </ul>
  )
}

function ProgressTip({ active, payload }) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2 text-xs shadow">
      <p className="font-semibold">{r.name}</p>
      <p className="mt-1 text-slate-600">{fmt(r.counted)} of {fmt(r.total)} polling units · {fmt(r.verified)} verified</p>
    </div>
  )
}

function LeadTip({ active, payload }) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2 text-xs shadow">
      <p className="font-semibold">{r.name}</p>
      {r.lead ? (
        <>
          <p className="mt-1 text-slate-600">{r.lead.party.acronym} leads with {fmt(r.lead.votes)} of {fmt(r.sum)} votes counted here</p>
          {r.runnerUp && <p className="text-slate-600">{fmt(r.margin)} ahead of {r.runnerUp.party.acronym}</p>}
        </>
      ) : <p className="mt-1 text-slate-600">No votes counted here yet.</p>}
    </div>
  )
}

function StackTip({ active, payload }) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2 text-xs shadow">
      <p className="font-semibold">{r.name}</p>
      <p className="mt-1 text-slate-600">{fmt(r.sum)} votes counted{!r.complete && <> · {fmt(r.counted)} of {fmt(r.total)} units so far</>}</p>
    </div>
  )
}

// `areas` rather than `children`: React reserves `children` for nested JSX, and a prop that arrived
// as an array of states and LGAs would read as a mistake to anyone skimming the call site.
export default function AreaCharts({ areas, childTotals, childProgress, parties, keyOf, field, mode, unitLabel = 'areas' }) {
  const rows = build(areas, childTotals, childProgress, parties, keyOf, field, mode)
  const withCount = rows.filter((r) => r.total > 0)
  if (withCount.length < 2) return null

  // Furthest behind first: the area that has not started is the one to chase.
  const ordered = withCount.slice().sort((a, b) => (a.reportedPct ?? 0) - (b.reportedPct ?? 0))
  const shown = ordered.slice(0, MAX_BARS)
  const hidden = ordered.length - shown.length

  const counted = rows.filter((r) => r.sum > 0).sort((a, b) => b.sum - a.sum).slice(0, MAX_BARS)
  const canLead = counted.length >= 2
  const canStack = counted.length >= 2

  // The stacked bar needs one column per party. Ranked over every area combined, so a party that is
  // minor everywhere does not get a column of its own in each of twelve charts.
  const stackParties = canStack
    ? Object.entries(counted.reduce((acc, r) => {
      for (const x of r.ranked) acc[x.party.id] = (acc[x.party.id] ?? 0) + x.votes
      return acc
    }, {})).sort((a, b) => b[1] - a[1]).slice(0, STACK_TOP).map(([id]) => parties.find((p) => p.id === Number(id)))
    : []

  const stackRows = canStack ? counted.map((r) => {
    const out = { ...r }
    let others = 0
    for (const x of r.ranked) {
      if (stackParties.some((p) => p.id === x.party.id)) out[`p${x.party.id}`] = round1((x.votes / r.sum) * 100)
      else others += x.votes
    }
    out.others = round1((others / r.sum) * 100)
    out.complete = r.counted === r.total
    return out
  }) : []

  const behind = hidden > 0 ? ` Showing the ${MAX_BARS} furthest behind of ${fmt(ordered.length)}.` : ''

  return (
    <>
      <Panel
        title={`How far along each of the ${unitLabel} is`}
        note={`Reported and verified, as a share of each area's polling units.${behind}`}
        legend={<Legend items={[[NG_SOFT, 'Reported'], [NG, 'Verified']]} />}>
        <div style={{ height: heightFor(shown.length) }} role="img"
          aria-label="Percentage of polling units reported and verified, per area">
          <ResponsiveContainer>
            <BarChart data={shown} layout="vertical" margin={{ left: 8, right: 16 }} barGap={2}>
              <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v) => `${v}%`} tick={AXIS} tickLine={false} axisLine={false} />
              <YAxis type="category" dataKey="name" width={140} tickLine={false} axisLine={false}
                tick={AXIS} tickFormatter={clip} />
              <Tooltip content={<ProgressTip />} cursor={{ fill: '#f8fafc' }} />
              <Bar dataKey="reportedPct" fill={NG_SOFT} radius={3} barSize={9} isAnimationActive={false} />
              <Bar dataKey="verifiedPct" fill={NG} radius={3} barSize={9} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      {canLead && (
        <Panel
          title={`Who leads each of the ${unitLabel}`}
          note="Each bar is the leading party's share of the votes counted in that area so far, coloured by the party. A short bar is a close race, not a low turnout."
          legend={<Legend items={counted.slice(0, 6).map((r) => [partyColor(r.lead.party), r.lead.party.acronym])} />}>
          <div style={{ height: heightFor(counted.length) }} role="img"
            aria-label="Leading party and its share of counted votes, per area">
            <ResponsiveContainer>
              <BarChart data={counted} layout="vertical" margin={{ left: 8, right: 40 }}>
                <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={(v) => `${v}%`} tick={AXIS} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" width={140} tickLine={false} axisLine={false}
                  tick={AXIS} tickFormatter={clip} />
                <Tooltip content={<LeadTip />} cursor={{ fill: '#f8fafc' }} />
                <Bar dataKey="leadShare" radius={3} barSize={14} isAnimationActive={false}
                  label={{ position: 'right', fontSize: 11, fill: '#334155', formatter: (v, r) => r?.lead?.party?.acronym ?? '' }}>
                  {counted.map((r, i) => <Cell key={i} fill={partyColor(r.lead.party)} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}

      {canStack && (
        <Panel
          title="What each area's vote looks like"
          note={`Every area to 100%, so a party's strongholds and its weak ones are both visible at once. Only the ${stackParties.length} parties with the most votes nationwide get their own colour; the rest are grouped as Others.`}
          legend={<Legend items={[...stackParties.map((p) => [partyColor(p), p.acronym]), [OTHERS, 'Others']]} />}>
          <div style={{ height: heightFor(stackRows.length) }} role="img"
            aria-label="Share of counted votes by party, per area">
            <ResponsiveContainer>
              <BarChart data={stackRows} layout="vertical" margin={{ left: 8, right: 16 }}>
                <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={(v) => `${v}%`} tick={AXIS} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" width={140} tickLine={false} axisLine={false}
                  tick={AXIS} tickFormatter={clip} />
                <Tooltip content={<StackTip />} cursor={{ fill: '#f8fafc' }} />
                {stackParties.map((p) => (
                  <Bar key={p.id} dataKey={`p${p.id}`} stackId="s" fill={partyColor(p)}
                    isAnimationActive={false} stroke="#fff" strokeWidth={0.5} />
                ))}
                <Bar dataKey="others" stackId="s" fill={OTHERS} isAnimationActive={false} stroke="#fff" strokeWidth={0.5} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}
    </>
  )
}
