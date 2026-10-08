import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmt } from '../lib/areas'
import PartyMark, { partyColor } from './PartyMark'

// The party breakdown for one set of totals, in three shapes because each answers a different
// question and none of them answers all three:
//
//   * the strip    — the whole at a glance, no numbers
//   * the donut    — share, when the question is "who is close to a majority"
//   * the bars     — ranking, when the question is "how far apart are they", and the only one of the
//                    three that stays readable with twenty-two parties on it
//
// Plus the table, which is where the exact figures live and where the logos and full names go.
//
// Colours come from each party's own record (see supabase/seed_parties.sql). Several of them are
// bright yellows and golds — A, NRM, APGA, SDP — which nearly vanish as a bar on white, so every
// bar carries a hairline stroke and the acronym is always drawn as text beside the mark. Colour is
// never the only thing distinguishing two parties here.

// Beyond this many slices a donut stops being readable and starts being a colour wheel. The rest are
// aggregated, and the aggregate is always labelled as an aggregate rather than given a party's name.
const TOP_SLICES = 6
const OTHERS = '#cbd5e1'

const Others = ({ n }) => <span className="text-slate-500">Others ({n})</span>

function slices(rows) {
  const top = rows.slice(0, TOP_SLICES)
  const rest = rows.slice(TOP_SLICES)
  const out = top.map((r) => ({ key: r.acronym, name: r.acronym, party: r, votes: r.votes, color: partyColor(r), n: 0 }))
  const restVotes = rest.reduce((s, r) => s + r.votes, 0)
  if (restVotes > 0) out.push({ key: '__others', name: `Others (${rest.length})`, party: null, votes: restVotes, color: OTHERS, n: rest.length })
  return out
}

function ShareTip({ active, payload, sum }) {
  if (!active || !payload?.length) return null
  const s = payload[0].payload
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2 text-xs shadow">
      <p className="font-semibold">{s.name}</p>
      <p className="text-slate-600">{fmt(s.votes)} votes · {((s.votes / sum) * 100).toFixed(1)}%</p>
    </div>
  )
}

// The stroke is what keeps a yellow bar visible; without it APGA and NRM read as gaps in the chart.
const BAR_STROKE = 'rgba(15,23,42,0.18)'

export default function PartyResults({ parties, totals }) {
  const rows = (parties ?? []).map((p) => ({ ...p, votes: totals?.[p.id] || 0 })).sort((a, b) => b.votes - a.votes)
  const sum = rows.reduce((s, r) => s + r.votes, 0)
  if (!sum) return <p className="rounded-lg bg-slate-50 p-4 text-slate-600">No votes have been recorded here yet.</p>

  const parts = slices(rows)
  const withVotes = rows.filter((r) => r.votes > 0)

  return (
    <div>
      <div role="img" aria-label="Share of votes by party" className="flex h-4 overflow-hidden rounded-full bg-slate-100">
        {withVotes.map((r) => (
          <div key={r.id} title={`${r.acronym} ${((r.votes / sum) * 100).toFixed(1)}%`}
            style={{ width: `${(r.votes / sum) * 100}%`, background: partyColor(r) }} />
        ))}
      </div>

      <div className="mt-4 grid gap-6 lg:grid-cols-2">
        {/* ---- donut: share ---- */}
        <div>
          <div className="relative" style={{ height: 240 }} role="img"
            aria-label={`Share of the ${fmt(sum)} valid votes, by party`}>
            <ResponsiveContainer>
              <PieChart>
                <Pie data={parts} dataKey="votes" nameKey="name" innerRadius="58%" outerRadius="88%"
                  paddingAngle={1} stroke="#fff" strokeWidth={1} isAnimationActive={false}>
                  {parts.map((s) => <Cell key={s.key} fill={s.color} />)}
                </Pie>
                <Tooltip content={<ShareTip sum={sum} />} />
              </PieChart>
            </ResponsiveContainer>
            {/* The hole is dead space unless it carries the one number the slices are shares *of*. */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xs text-slate-500">Valid votes</span>
              <span className="text-xl font-bold">{fmt(sum)}</span>
            </div>
          </div>
          <ul className="mt-2 space-y-1 text-sm">
            {parts.map((s) => (
              <li key={s.key} className="flex items-center gap-2">
                {s.party
                  ? <PartyMark party={s.party} size={18} />
                  : <span aria-hidden="true" style={{ background: s.color }} className="h-[18px] w-[18px] shrink-0 rounded-full" />}
                <span className="min-w-0 flex-1 truncate">
                  {s.party ? <>{s.party.acronym} <span className="text-slate-500">{s.party.name}</span></> : <Others n={s.n} />}
                </span>
                <span className="shrink-0 text-slate-600">{((s.votes / sum) * 100).toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </div>

        {/* ---- bars: ranking ---- */}
        <div>
          <div style={{ height: rows.length * 38 + 20 }} role="img" aria-label="Votes per party">
            <ResponsiveContainer>
              <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 24 }}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="acronym" width={56} tickLine={false} axisLine={false} />
                <Tooltip formatter={(v) => fmt(v)} cursor={{ fill: '#f1f5f9' }} />
                <Bar dataKey="votes" radius={4} stroke={BAR_STROKE} strokeWidth={1} isAnimationActive={false}>
                  {rows.map((r) => <Cell key={r.id} fill={partyColor(r)} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <table className="mt-4 w-full text-sm">
        <thead>
          <tr className="text-left text-slate-500">
            <th className="py-2 font-medium">Party</th>
            <th className="py-2 text-right font-medium">Votes</th>
            <th className="py-2 text-right font-medium">Share</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="py-2">
                <span className="flex items-center gap-2">
                  <PartyMark party={r} size={22} />
                  <span className="font-medium">{r.acronym}</span>
                  <span className="min-w-0 truncate text-slate-500">{r.name}</span>
                </span>
              </td>
              <td className="py-2 text-right font-semibold">{fmt(r.votes)}</td>
              <td className="py-2 text-right text-slate-600">{((r.votes / sum) * 100).toFixed(1)}%</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-300">
            <td className="py-2 font-medium">Total</td>
            <td className="py-2 text-right font-semibold">{fmt(sum)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
