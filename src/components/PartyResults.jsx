import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmt } from '../lib/areas'

const colorOf = (p) => p.color || '#64748b'

// Bar chart, share-of-votes strip and a table for one set of party totals.
export default function PartyResults({ parties, totals }) {
  const rows = parties.map((p) => ({ ...p, votes: totals[p.id] || 0 })).sort((a, b) => b.votes - a.votes)
  const sum = rows.reduce((s, r) => s + r.votes, 0)
  if (!sum) return <p className="rounded-lg bg-slate-50 p-4 text-slate-600">No votes have been recorded here yet.</p>
  return (
    <div>
      <div role="img" aria-label="Share of votes by party" className="flex h-4 overflow-hidden rounded-full bg-slate-100">
        {rows.filter((r) => r.votes).map((r) => <div key={r.id} title={`${r.acronym} ${((r.votes / sum) * 100).toFixed(1)}%`} style={{ width: `${(r.votes / sum) * 100}%`, background: colorOf(r) }} />)}
      </div>
      <div className="mt-4" style={{ height: rows.length * 38 + 20 }}>
        <ResponsiveContainer>
          <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 24 }}>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="acronym" width={56} tickLine={false} axisLine={false} />
            <Tooltip formatter={(v) => fmt(v)} cursor={{ fill: '#f1f5f9' }} />
            <Bar dataKey="votes" radius={4} isAnimationActive={false}>{rows.map((r) => <Cell key={r.id} fill={colorOf(r)} />)}</Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="mt-2 w-full text-sm">
        <thead><tr className="text-left text-slate-500"><th className="py-2 font-medium">Party</th><th className="py-2 text-right font-medium">Votes</th><th className="py-2 text-right font-medium">Share</th></tr></thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="py-2"><span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: colorOf(r) }} />{r.acronym} <span className="text-slate-500">{r.name}</span></td>
              <td className="py-2 text-right font-semibold">{fmt(r.votes)}</td>
              <td className="py-2 text-right text-slate-600">{((r.votes / sum) * 100).toFixed(1)}%</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td className="py-2 font-medium">Total</td><td className="py-2 text-right font-semibold">{fmt(sum)}</td><td /></tr></tfoot>
      </table>
    </div>
  )
}
