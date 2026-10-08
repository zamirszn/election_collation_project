import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmt } from '../../lib/areas'

// Charts that answer, at a glance, the two questions a situation room actually asks: how much of the
// count is in, and is the turnout believable. The third chart — votes by party — is
// components/PartyResults.jsx used unchanged, so it is not repeated here.
//
// NOT CURRENTLY RENDERED. It was taken off every level of the situation room — the election page, the
// state and LGA pages, and the ward grid — along with Analytics.jsx, because the tables beneath them
// already carry every figure the charts plotted, row by row. The file is kept so the charts can come
// back by importing them again; nothing else imports it.
//
// Every figure is a percentage, not a count. A ward of 4 polling units and a ward of 200 drawn as
// raw counts look like different countries; as percentages they are comparable, and the counts stay
// in the tooltip where they cannot mislead.
const NG = '#008751'
const NG_SOFT = '#a7d8bf'
const GREY = '#94a3b8'
const RED = '#dc2626'

// Beyond a dozen bars a chart stops being a chart. The ones kept are the ones furthest behind,
// because finding what is behind is the whole job — a leaderboard of the finished wards is not.
const MAX_BARS = 12

const round1 = (v) => Math.round(v * 10) / 10
const pctLabel = (v) => `${v}%`
const clip = (v) => (String(v).length > 18 ? `${String(v).slice(0, 17)}…` : v)

// Both figures views coalesce their sums to 0, so "nothing reported yet" and "a real zero" arrive
// looking identical. They are not the same thing, and only the counts can tell them apart — which is
// why the reported/registered counts are read alongside the figures rather than the figures alone.
//
// nulls are preserved throughout, never coerced to 0. An area with no published register has an
// unknown turnout, and 0% would render as a real, alarming figure. Abia and Benue are entirely in
// that position, and nothing has been backfilled for them.
function buildRows(rows, nameKey) {
  return (rows ?? []).map((c) => {
    const n = (v) => (v == null ? null : Number(v))
    const reg = n(c.registered_voters)
    const cast = n(c.total_votes_cast)
    const acc = n(c.accredited_voters)
    const total = n(c.total_pus)
    const reported = n(c.reported_pus)
    const verified = n(c.verified_pus)
    // A register of 0 means "no register published", not "a register of nobody" — the views cannot
    // distinguish those, so the caller's `pus_with_register` is what actually settles it.
    const hasReg = reg > 0
    // Nothing counted yet is an unknown turnout, not a turnout of nought.
    //
    // Aggregate rows say so with `reported_pus`; a polling unit row has no such count and says it
    // with its status instead. Reading only the aggregate field would silently blank the turnout
    // chart at the one level where a single unit is the unit of analysis.
    const hasCount = reported != null ? reported > 0
      : c.status != null ? c.status !== 'not_reported'
        : true
    return {
      name: c[nameKey],
      reg, cast, acc, total, reported, verified, hasReg, hasCount,
      reportedPct: total ? round1((reported / total) * 100) : null,
      verifiedPct: total ? round1((verified / total) * 100) : null,
      turnout: hasReg && hasCount ? round1((cast / reg) * 100) : null,
      accreditation: hasReg && hasCount ? round1((acc / reg) * 100) : null,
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

function Legend({ items }) {
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-slate-600">
      {items.map(([color, label]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />
          {label}
        </li>
      ))}
    </ul>
  )
}

// The counts live here rather than on the axis, because a bar of "100%" means nothing until you know
// it is 3 units of 3 rather than 240 of 240.
function Tip({ active, payload }) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2 text-xs shadow">
      <p className="font-semibold">{r.name}</p>
      <p className="mt-1 text-slate-600">
        {r.total ? `${fmt(r.reported)} of ${fmt(r.total)} polling units reported · ${fmt(r.verified)} verified` : 'No polling units in scope'}
      </p>
      <p className="text-slate-600">
        {!r.hasReg ? 'Registered voters not available'
          : !r.hasCount ? `${fmt(r.reg)} registered · nothing counted yet`
            : `${fmt(r.reg)} registered · ${fmt(r.cast)} votes cast · ${fmt(r.acc)} accredited`}
      </p>
    </div>
  )
}

const AXIS = { fontSize: 11, fill: '#475569' }
const containerStyle = (n) => ({ height: Math.min(n, MAX_BARS) * 46 + 40 })

// The turnout axis has to accommodate a bar past 100%, because an over-accredited area is exactly
// that and clipping it at the edge would hide the one reading the chart exists to show.
//
// It must clear both bars, not just turnout: over-accreditation lands entirely on the accreditation
// bar, so a domain computed from turnout alone clips the anomaly to a flat 100%.
const turnoutDomain = (rows) => {
  const worst = rows.reduce((m, r) => Math.max(m, r.turnout ?? 0, r.accreditation ?? 0), 0)
  return [0, Math.max(100, Math.ceil(worst / 25) * 25)]
}

export default function ResultCharts({ rows, nameKey, unitLabel = 'areas', withProgress = true, order = 'progress', progressTitle }) {
  const all = buildRows(rows, nameKey)
  if (!all.length) return null

  // Which end of the chart matters depends on what is being charted. An area that has not started
  // counting is the thing to chase, so it goes first. A polling unit is either counted or not, and
  // what a situation room wants from those is the outliers — the highest turnout is where an
  // anomaly would be — so at that level the order flips.
  const byTurnout = order === 'turnout'
  const ordered = all.slice().sort((a, b) => {
    if (byTurnout) return (b.turnout ?? -1) - (a.turnout ?? -1)
    if (a.reportedPct == null) return 1
    if (b.reportedPct == null) return -1
    return a.reportedPct - b.reportedPct
  })
  const shown = ordered.slice(0, MAX_BARS)
  const hidden = ordered.length - shown.length

  const canReport = withProgress && shown.some((r) => r.reportedPct != null)
  const canTurnout = shown.some((r) => r.turnout != null)
  // The two reasons a bar is missing, which need different sentences: no register published, versus
  // a register that exists but has nothing counted against it yet.
  const noRegister = shown.filter((r) => !r.hasReg).length
  const notCounted = shown.filter((r) => r.hasReg && !r.hasCount).length

  if (!canReport && !canTurnout) {
    return (
      <Panel title="Charts">
        <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
          There is not enough reported yet to chart anything here.
        </p>
      </Panel>
    )
  }

  const behind = hidden > 0
    ? (byTurnout
      ? ` Showing the ${MAX_BARS} with the highest turnout of ${fmt(ordered.length)}.`
      : ` Showing the ${MAX_BARS} furthest behind of ${fmt(ordered.length)}.`)
    : ''
  const missing = []
  if (noRegister) missing.push(`${fmt(noRegister)} ${noRegister === 1 ? 'has' : 'have'} no published register`)
  if (notCounted) missing.push(`${fmt(notCounted)} ${notCounted === 1 ? 'has' : 'have'} nothing counted yet`)

  return (
    <>
      {canReport && (
        <Panel
          title={progressTitle ?? `How far along each of the ${unitLabel} is`}
          note={`Reported and verified, as a share of each area's polling units.${behind}`}
          legend={<Legend items={[[NG_SOFT, 'Reported'], [NG, 'Verified']]} />}>
          <div style={containerStyle(shown.length)} role="img"
            aria-label="Percentage of polling units reported and verified, per area">
            <ResponsiveContainer>
              <BarChart data={shown} layout="vertical" margin={{ left: 8, right: 16 }} barGap={2}>
                <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={pctLabel} tick={AXIS} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" width={132} tickLine={false} axisLine={false}
                  tick={AXIS} tickFormatter={clip} />
                <Tooltip content={<Tip />} cursor={{ fill: '#f8fafc' }} />
                <Bar dataKey="reportedPct" fill={NG_SOFT} radius={3} barSize={9} isAnimationActive={false} />
                <Bar dataKey="verifiedPct" fill={NG} radius={3} barSize={9} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}

      {canTurnout && (
        <Panel
          title="Turnout so far"
          note={'Votes cast and accredited voters as a share of the register. Areas where the count is still coming in read low, so compare this against how far along they are above.'
            + (missing.length ? ` Not shown: ${missing.join(', and ')}.` : '')}
          legend={<Legend items={[[NG, 'Turnout'], [GREY, 'Accredited']]} />}>
          <div style={containerStyle(shown.length)} role="img"
            aria-label="Turnout and accreditation rate per area, as a percentage of registered voters">
            <ResponsiveContainer>
              <BarChart data={shown} layout="vertical" margin={{ left: 8, right: 16 }} barGap={2}>
                <XAxis type="number" domain={turnoutDomain(shown)} ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={pctLabel} tick={AXIS} tickLine={false} axisLine={false} />
                {/* More votes cast than voters on the register is impossible. This line is where
                    the eye should go, and the bars that cross it are coloured to meet it. */}
                <ReferenceLine x={100} stroke={RED} strokeDasharray="4 4" />
                <YAxis type="category" dataKey="name" width={132} tickLine={false} axisLine={false}
                  tick={AXIS} tickFormatter={clip} />
                <Tooltip content={<Tip />} cursor={{ fill: '#f8fafc' }} />
                <Bar dataKey="turnout" radius={3} barSize={9} isAnimationActive={false}>
                  {shown.map((r, i) => <Cell key={i} fill={r.turnout > 100 ? RED : NG} />)}
                </Bar>
                {/* The over-accredited case lands on this bar, not the one above — accredited above
                    registered is precisely a grey bar past the line — so it is coloured too. */}
                <Bar dataKey="accreditation" radius={3} barSize={9} isAnimationActive={false}>
                  {shown.map((r, i) => <Cell key={i} fill={r.accreditation > 100 ? RED : GREY} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}
    </>
  )
}
