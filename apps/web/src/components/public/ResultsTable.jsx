import { Link } from 'react-router-dom'
import PartyMark from '../PartyMark'
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '../ui/table'
import { fmt, pct } from '../../lib/areas'

export default function ResultsTable({ title, rows, parties, votesByChild, childKey, nameKey, nameLabel, extra, totals, to, puRows = false }) {
  return (
    <Card className="mt-6 overflow-hidden">
      <CardHeader className="px-4 py-4 sm:px-6"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <Table className="min-w-[980px]">
            <TableHeader><TableRow className="bg-slate-50 hover:bg-slate-50">
              <TableHead className="sticky left-0 z-20 bg-slate-50">#</TableHead>
              <TableHead className="sticky left-10 z-20 min-w-[190px] bg-slate-50">{nameLabel}</TableHead>
              {extra && <TableHead>{extra.label}</TableHead>}
              <TableHead className="text-right">Polling units</TableHead>
              <TableHead className="text-right">Registered</TableHead>
              <TableHead className="text-right">Accredited</TableHead>
              {parties.map((p) => <TableHead key={p.id} className="text-right"><span className="inline-flex items-center gap-1"><PartyMark party={p} size={16} />{p.acronym}</span></TableHead>)}
              <TableHead className="text-right">Valid</TableHead><TableHead className="text-right">Rejected</TableHead><TableHead className="text-right">Cast</TableHead>
            </TableRow></TableHeader>
            <TableBody>{rows.map((r, i) => {
              const href = to?.(r)
              const pv = votesByChild?.get(r[childKey]) ?? {}
              const reported = r.reported_pus > 0 || puRows ? r.status !== 'not_reported' : false
              return <TableRow key={r[childKey] ?? r.id} className={href ? 'cursor-pointer' : ''}>
                <TableCell className="sticky left-0 z-10 bg-white text-slate-400">{i + 1}</TableCell>
                <TableCell className="sticky left-10 z-10 bg-white font-medium">
                  {href ? <Link to={href} className="block truncate hover:underline">{r[nameKey]}</Link> : <span>{r[nameKey]}</span>}
                  {puRows && r.pu_code && <span className="block text-xs text-slate-500">{r.pu_code}</span>}
                </TableCell>
                {extra && <TableCell className="whitespace-nowrap text-slate-600">{r[extra.key] ?? '—'}</TableCell>}
                <TableCell className="text-right tabular-nums">{r.total_pus != null ? `${fmt(r.reported_pus)} / ${fmt(r.total_pus)}` : (reported ? 'Reported' : 'Not reported')}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(r.registered_voters)}</TableCell>
                <TableCell className="text-right tabular-nums">{reported ? fmt(r.accredited_voters) : '—'}</TableCell>
                {parties.map((p) => <TableCell key={p.id} className="text-right tabular-nums">{reported ? fmt(pv[p.id] ?? 0) : '—'}</TableCell>)}
                <TableCell className="text-right tabular-nums">{reported ? fmt(r.valid_votes) : '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{reported ? fmt(r.rejected_votes) : '—'}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{reported ? fmt(r.total_votes_cast) : '—'}</TableCell>
              </TableRow>
            })}</TableBody>
            {totals && <TableFooter><TableRow>
              <TableCell /><TableCell className="sticky left-10 z-10 bg-slate-50 font-semibold">TOTAL</TableCell>{extra && <TableCell />}
              <TableCell className="text-right tabular-nums">{fmt(totals.countedPus)} / {fmt(totals.totalPus)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(totals.registered)}</TableCell><TableCell className="text-right tabular-nums">{fmt(totals.accredited)}</TableCell>
              {parties.map((p) => <TableCell key={p.id} className="text-right tabular-nums">{fmt(totals.partyVotes?.[p.id] ?? 0)}</TableCell>)}
              <TableCell className="text-right tabular-nums">{fmt(totals.valid)}</TableCell><TableCell className="text-right tabular-nums">{fmt(totals.rejected)}</TableCell><TableCell className="text-right font-semibold tabular-nums">{fmt(totals.cast)}</TableCell>
            </TableRow></TableFooter>}
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}
