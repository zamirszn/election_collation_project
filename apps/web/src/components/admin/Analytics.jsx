import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmt } from '../../lib/areas'
import { num, overVoteRate } from '../../lib/resultLevels'
import PartyMark, { partyColor } from '../PartyMark'

// Analytics for one level of the descent, answered over that level's children.
//
// NOT CURRENTLY RENDERED. All three exports were taken off every level of the situation room: the
// charts in ResultCharts.jsx first, then `QualityPanel` — "How clean the count is" — whose four tiles
// restated the rejected, over-voted and flagged figures the pages already print, in rates rather than
// counts. Nothing imports any of them.
//
// ResultCharts.jsx answers "how far along is the count, and is the turnout believable".
// FiguresSummary.jsx carries the raw figures. These two answer the question neither does: *where* is
// each party strong, and who is actually leading each area.
//
// Both read the children's own party totals (`childTotalsRows` in resultLevels.js), which is why they
// agree with the tables beneath them by construction rather than by being kept in step. Neither
// repeats a figure FiguresSummary already shows — a panel that says the same thing twice is how two
// screens end up disagreeing.

const OTHERS = '#cbd5e1'
// Past this many bands a stacked bar stops being a chart and becomes a colour wheel, and everything
// below the leaders is a sliver anyway. The remainder is aggregated, and always named as an aggregate.
const STACK_PARTIES = 6
// Rows drawn before the comparison chart is truncated. A 20-child LGA row would otherwise push the
// grid below the fold.
const MAX_ROWS = 16

const round1 = (v) => Math.round(v * 10) / 10
const clip = (v) => (String(v).length > 20 ? `${String(v).slice(0, 19)}…` : v)
const AXIS = { fontSize: 11, fill: '#475569' }
// Several party colours are pale golds and yellows (A, NRM, APGA, SDP) that read as gaps on white.
const BAR_STROKE = 'rgba(15,23,42,0.18)'

function Panel({ title, note, legend, children }) {
  return (
    <section className="mt-6 rounded-2xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h3 className="font-semibold">{title}</h3>
        {legend}
      </div>
      {note && <p className="mt-1 text-sm text-slate-600">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

// --------------------------------------------------------------- how clean and how complete

function Tile({ label, value, hint, tone = 'plain' }) {
  const toneClass = tone === 'bad' ? 'text-red-800' : tone === 'warn' ? 'text-amber-900' : ''
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <p className="text-xs text-slate-600">{label}</p>
      <p className={`mt-0.5 text-xl font-bold ${toneClass}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  )
}

// The four rates FiguresSummary does not compute. Every one is a proportion rather than a count, so
// none of them restates a number already on the page — "412 rejected" and "rejected is 3.1% of what
// was cast" are different statements, and only the second is actionable.
export function QualityPanel({ figures }) {
  if (!figures) return null
  const cast = num(figures.total_votes_cast)
  const rejected = num(figures.rejected_votes)
  const reported = num(figures.reported_pus)
  const verified = num(figures.verified_pus)
  const flagged = num(figures.flagged_pus)
  const flaggedVotes = num(figures.flagged_votes)
  const overRate = overVoteRate(figures)

  const rejectedShare = cast > 0 ? round1((rejected / cast) * 100) : null
  const awaiting = Math.max(0, reported - verified)
  // Held back as a share of everything recorded so far — the totals above exclude flagged rows, so
  // adding them back is what makes the denominator the whole count rather than only the accepted part.
  const inScope = cast + flaggedVotes
  const heldShare = inScope > 0 ? round1((flaggedVotes / inScope) * 100) : null

  return (
    <section className="mt-4">
      <h2 className="text-lg font-semibold">How clean the count is</h2>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Rejected, as a share of cast" value={rejectedShare == null ? '—' : `${rejectedShare}%`}
          hint={cast > 0 ? `${fmt(rejected)} of ${fmt(cast)} ballots` : 'Nothing counted yet'}
          tone={rejectedShare != null && rejectedShare > 5 ? 'warn' : 'plain'} />
        <Tile label="Over-voted, as a share of reported" value={overRate == null ? '—' : `${overRate.toFixed(2)}%`}
          hint={reported > 0 ? `${fmt(num(figures.over_voting_pus))} of ${fmt(reported)} units` : 'Nothing reported yet'}
          tone={num(figures.over_voting_pus) > 0 ? 'bad' : 'plain'} />
        <Tile label="Reported, not yet verified" value={fmt(awaiting)}
          hint={awaiting === 0 ? 'Everything reported is verified' : `of ${fmt(reported)} reported — this is the review queue`}
          tone={awaiting > 0 ? 'warn' : 'plain'} />
        <Tile label="Held back pending review" value={heldShare == null ? '—' : `${heldShare}%`}
          hint={flagged === 0 ? 'Nothing held back'
            : `${fmt(flaggedVotes)} votes in ${fmt(flagged)} flagged unit${flagged === 1 ? '' : 's'}`}
          tone={flagged > 0 ? 'warn' : 'plain'} />
      </div>
    </section>
  )
}

// ------------------------------------------------------------------- which party is strong where

function ShareTip({ active, payload, label, childNoun }) {
  if (!active || !payload?.length) return null
  const rows = payload.filter((p) => num(p.value) > 0).sort((a, b) => b.value - a.value)
  if (!rows.length) return null
  return (
    <div className="max-w-xs rounded-lg border border-slate-200 bg-white p-2 text-xs shadow">
      <p className="font-semibold">{label}</p>
      <ul className="mt-1 space-y-0.5 text-slate-600">
        {rows.slice(0, 8).map((p) => (
          <li key={p.dataKey} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: p.fill ?? p.color }} />
            <span className="font-medium text-slate-800">{p.dataKey}</span>
            <span className="ml-auto pl-3">{num(p.value).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-slate-500">Share of the valid votes in this {childNoun}</p>
    </div>
  )
}

function Legend({ items }) {
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
      {items.map(([color, label]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
          {label}
        </li>
      ))}
    </ul>
  )
}

// A 100% stacked bar per child. Every bar is drawn the same width, so the eye compares composition
// rather than size, and a party's stronghold shows up as a band that thickens across a run of rows —
// which is the thing a table of twenty-two numbers per row cannot show at all.
export function PartyComparison({ children, nameKey, parties, totalsByChild, childKey, childLabel, childNoun }) {
  // String keys throughout: a party id arrives as an object key (always a string) in one place and as
  // a number in another, and mixing them silently produces an empty chart rather than an error.
  const byId = new Map((parties ?? []).map((p) => [String(p.id), p]))
  const list = (children ?? []).filter((c) => totalsByChild?.has(c[childKey]))
  if (list.length < 2 || byId.size === 0) return null
  const nameOf = new Map(list.map((c) => [c[childKey], c[nameKey]]))

  // Ranked over the whole level, not per row, so the same parties occupy the same bands on every row
  // and the comparison is between rows rather than between two different orderings.
  const overall = new Map()
  for (const c of list) {
    for (const [pid, v] of Object.entries(totalsByChild.get(c[childKey]) ?? {})) {
      overall.set(pid, (overall.get(pid) ?? 0) + num(v))
    }
  }
  const ranked = [...overall.entries()].filter(([pid]) => byId.has(pid)).sort((a, b) => b[1] - a[1])
  const shown = ranked.slice(0, STACK_PARTIES).map(([pid]) => pid)
  if (!shown.length) return null
  const restIds = ranked.slice(STACK_PARTIES).map(([pid]) => pid)
  const anyRest = restIds.some((pid) => list.some((c) => num((totalsByChild.get(c[childKey]) ?? {})[pid]) > 0))

  const rows = list.map((c) => {
    const t = totalsByChild.get(c[childKey]) ?? {}
    const total = Object.values(t).reduce((s, v) => s + num(v), 0)
    const row = { name: nameOf.get(c[childKey]), total }
    if (!total) return row
    for (const pid of shown) row[byId.get(pid).acronym] = round1((num(t[pid]) / total) * 100)
    if (anyRest) row.Others = round1((restIds.reduce((s, pid) => s + num(t[pid]), 0) / total) * 100)
    return row
  }).filter((r) => r.total > 0)

  if (rows.length < 2) return null

  const bands = [...shown.map((pid) => byId.get(pid)),
    ...(anyRest ? [{ acronym: 'Others', color: OTHERS, id: '__others' }] : [])]
  const drawn = rows.slice(0, MAX_ROWS)

  return (
    <Panel
      title={`Which party is strong in each ${childNoun}`}
      note={`Each bar is that ${childNoun}'s own vote, split by party, so the bars compare to each other whatever their size. The ${shown.length} parties with the most votes across the whole area are shown separately${anyRest ? '; the rest are grouped as Others' : ''}. Point at a bar for the figures.`}
      legend={<Legend items={bands.map((b) => [partyColor(b), b.acronym])} />}>
      <div style={{ height: drawn.length * 34 + 40 }} role="img"
        aria-label={`Share of the valid votes, by party, for each ${childNoun}`}>
        <ResponsiveContainer>
          <BarChart data={drawn} layout="vertical" margin={{ left: 8, right: 16 }} barCategoryGap={4}>
            <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]}
              tickFormatter={(v) => `${v}%`} tick={AXIS} tickLine={false} axisLine={false} />
            <YAxis type="category" dataKey="name" width={132} tickLine={false} axisLine={false}
              tick={AXIS} tickFormatter={clip} />
            <Tooltip content={<ShareTip childNoun={childNoun} />} cursor={{ fill: '#f8fafc' }} />
            {bands.map((b) => (
              <Bar key={b.id ?? b.acronym} dataKey={b.acronym} stackId="share" fill={partyColor(b)}
                stroke={BAR_STROKE} strokeWidth={1} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      {rows.length > drawn.length && (
        <p className="mt-1 text-xs text-slate-500">
          Showing the first {drawn.length} of {fmt(rows.length)} {childLabel}, in the order they are listed below.
        </p>
      )}
    </Panel>
  )
}

// ---------------------------------------------------------------------------------- who is leading

// Who leads one set of party totals. Exported so the dashboard's election list and the leaderboard
// table cannot compute "leading party" two different ways.
export function leaderOf(totals, parties) {
  const byId = new Map((parties ?? []).map((p) => [String(p.id), p]))
  const ranked = Object.entries(totals ?? {})
    .map(([pid, v]) => ({ party: byId.get(pid), votes: num(v) }))
    .filter((r) => r.party && r.votes > 0)
    .sort((a, b) => b.votes - a.votes)
  if (!ranked.length) return null
  const total = ranked.reduce((s, r) => s + r.votes, 0)
  const [first, second] = ranked
  return {
    party: first.party, votes: first.votes, total,
    share: (first.votes / total) * 100,
    margin: second ? first.votes - second.votes : first.votes,
    runnerUp: second?.party ?? null,
  }
}

// Who leads each child, and — the column that matters — how much of that child has actually counted.
// A lead in an area that is 4% reported is not a lead yet, and a table that hides the difference
// between the two is the most common way a situation room misleads the people reading it.
export function Leaderboard({ children, nameKey, parties, totalsByChild, childKey, childLabel, childNoun }) {
  const colHead = childNoun.charAt(0).toUpperCase() + childNoun.slice(1)
  const rows = (children ?? []).map((c) => {
    const lead = leaderOf(totalsByChild?.get(c[childKey]), parties)
    if (!lead) return null
    return {
      name: c[nameKey], key: c[childKey], ...lead,
      counted: c.reported_pus == null || !num(c.total_pus)
        ? null : (num(c.reported_pus) / num(c.total_pus)) * 100,
    }
  }).filter(Boolean).sort((a, b) => b.share - a.share)

  if (rows.length < 2) return null

  return (
    <Panel
      title={`Who is leading each ${childNoun}`}
      note="Ranked by the leader's share of the votes counted so far. An area that has barely reported can still show a lead, so the last column says how much of it is actually in.">
      <div className="overflow-x-auto">
        <table className="w-full min-w-max text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
              <th scope="col" className="py-2 pr-4">{colHead}</th>
              <th scope="col" className="py-2 pr-4">Leading</th>
              <th scope="col" className="py-2 pr-4 text-right">Votes</th>
              <th scope="col" className="py-2 pr-4 text-right">Share</th>
              <th scope="col" className="py-2 pr-4 text-right">Margin</th>
              <th scope="col" className="py-2 text-right">Counted</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.slice(0, 20).map((r) => (
              <tr key={r.key}>
                <td className="py-2 pr-4">{r.name}</td>
                <td className="py-2 pr-4">
                  <span className="flex items-center gap-2">
                    <PartyMark party={r.party} size={20} />
                    <span className="font-medium">{r.party.acronym}</span>
                  </span>
                </td>
                <td className="py-2 pr-4 text-right font-semibold">{fmt(r.votes)}</td>
                <td className="py-2 pr-4 text-right">{r.share.toFixed(1)}%</td>
                <td className="py-2 pr-4 text-right text-slate-600">
                  {r.runnerUp
                    ? <>+{fmt(r.margin)} <span className="text-slate-500">over {r.runnerUp.acronym}</span></>
                    : 'unopposed'}
                </td>
                <td className="py-2 text-right">
                  {/* Below half is called out: the leader's share is provisional and the reader should
                      know that before quoting it. */}
                  <span className={r.counted != null && r.counted < 50 ? 'font-semibold text-amber-900' : 'text-slate-600'}>
                    {r.counted == null ? '—' : `${r.counted.toFixed(0)}%`}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 20 && (
        <p className="mt-1 text-xs text-slate-500">Showing the top 20 of {fmt(rows.length)} {childLabel}, by the leader's share.</p>
      )}
    </Panel>
  )
}
