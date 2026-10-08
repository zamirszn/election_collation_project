import PartyMark from './PartyMark'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from './ui/table'
import { fmt } from '../lib/areas'

export default function PartyResults({ parties, totals, valid, rejected, cast }) {
  const rows = (parties ?? [])
    .map((p) => ({ ...p, votes: Number(totals?.[p.id] ?? 0) }))
    .filter((p) => p.votes > 0)
    .sort((a, b) => b.votes - a.votes)
  const total = rows.reduce((sum, row) => sum + row.votes, 0)
  if (!total) return <Card className="mt-6"><CardContent className="p-5 text-sm text-slate-500">No votes have been recorded yet.</CardContent></Card>

  return (
    <Card className="mt-6">
      <CardHeader className="px-4 py-4 sm:px-6">
        <CardTitle className="text-base">Votes by party</CardTitle>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        <Table>
          <TableHeader><TableRow><TableHead>Party</TableHead><TableHead className="text-right">Votes</TableHead><TableHead className="text-right">Share</TableHead></TableRow></TableHeader>
          <TableBody>{rows.map((p) => <TableRow key={p.id}>
            <TableCell><span className="flex min-w-0 items-center gap-2"><PartyMark party={p} size={22} /><span className="font-semibold">{p.acronym}</span><span className="hidden truncate text-slate-500 sm:inline">{p.name}</span></span></TableCell>
            <TableCell className="text-right font-semibold tabular-nums">{fmt(p.votes)}</TableCell>
            <TableCell className="text-right tabular-nums text-slate-600">{total ? ((p.votes / total) * 100).toFixed(1) : '0.0'}%</TableCell>
          </TableRow>)}</TableBody>
          <TableFooter><TableRow><TableCell>Total valid votes</TableCell><TableCell className="text-right tabular-nums">{fmt(valid ?? total)}</TableCell><TableCell /></TableRow><TableRow><TableCell>Rejected ballots</TableCell><TableCell className="text-right tabular-nums">{fmt(rejected)}</TableCell><TableCell /></TableRow><TableRow><TableCell>Total votes cast</TableCell><TableCell className="text-right tabular-nums">{fmt(cast ?? (valid + rejected))}</TableCell><TableCell /></TableRow></TableFooter>
        </Table>
      </CardContent>
    </Card>
  )
}
