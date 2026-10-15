import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import DrilldownCrumbs from '../../components/admin/DrilldownCrumbs'
import { FigureWarnings } from '../../components/admin/FiguresSummary'
import WardResultsGrid, { wardCsvRows } from '../../components/admin/WardResultsGrid'
import PartyTotals from '../../components/admin/PartyTotals'
import AdminPage from './AdminPage'
import { useLive } from '../../hooks/useLive'
import { supabase } from '../../lib/supabase'
import { downloadSheet } from '../../lib/sheetFile'
import SheetDownload from '../../components/admin/SheetDownload'
import { fmt } from '../../lib/areas'
import { partyTotals } from '../../lib/resultLevels'
import { worstSeverity } from '../../lib/incidents'

const PAGE = 100
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

async function loadWard(eid, wid) {
  const [grid, fig, parties, election, totals, inc] = await Promise.all([
    supabase.rpc('ward_results', { p_election: eid, p_ward: wid }),
    supabase.from('ward_figures').select('*').eq('election_id', eid).eq('ward_id', wid).maybeSingle(),
    supabase.from('parties').select('*').order('acronym'),
    supabase.from('elections').select('id,name,is_locked').eq('id', eid).maybeSingle(),
    supabase.from('ward_totals').select('*').eq('election_id', eid).eq('ward_id', wid),
    // Which units in this ward had something happen at them, so the table answers "did anything happen
    // here" without opening a hundred rows. RLS narrows this to units the reader may see.
    supabase.from('incidents').select('polling_unit_id,severity').eq('election_id', eid),
  ])
  const failed = [grid, fig, parties, election, totals, inc].find((r) => r.error)
  if (failed) throw new Error(failed.error.message)

  // Grouped per unit rather than counted per unit, because the marker is coloured by the worst report
  // and a unit with one critical report among three minor ones must not read as minor.
  const byUnit = {}
  for (const i of inc.data ?? []) (byUnit[i.polling_unit_id] ??= []).push(i)
  const incidentCounts = Object.fromEntries(
    Object.entries(byUnit).map(([id, list]) => [id, { count: list.length, worst: worstSeverity(list) }]))

  return {
    rows: grid.data ?? [], figures: fig.data, totalsRows: totals.data ?? [],
    parties: parties.data ?? [], election: election.data, incidentCounts,
  }
}

export default function WardGrid() {
  const { eid: eidRaw, id: idRaw } = useParams()
  const eid = Number(eidRaw)
  const wid = Number(idRaw)
  const { data, loading, error } = useLive(() => loadWard(eid, wid), [eid, wid])

  const [query, setQuery] = useState('')
  const [needle, setNeedle] = useState('')
  const [page, setPage] = useState(1)
  const [msg, setMsg] = useState(null)

  // Debounced, so typing does not refilter a few hundred rows on every keystroke. The characters
  // stripped are the ones that would otherwise be read as wildcards.
  useEffect(() => {
    const t = setTimeout(() => setNeedle(query.replace(/[%,()*]/g, '').trim().toLowerCase()), 250)
    return () => clearTimeout(t)
  }, [query])

  const rows = data?.rows ?? []
  const filtered = useMemo(
    () => (!needle ? rows : rows.filter((r) =>
      r.pu_code.toLowerCase().includes(needle) || r.pu_name.toLowerCase().includes(needle))),
    [rows, needle])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE))
  useEffect(() => { setPage(1) }, [needle, wid, eid])
  const shown = filtered.slice((page - 1) * PAGE, page * PAGE)

  const f = data?.figures
  const crumbs = f ? [{ label: f.state_name, to: `/admin/results/${eid}/state/${f.state_id}` },
    { label: f.lga_name, to: `/admin/results/${eid}/lga/${f.lga_id}` }] : []

  const exportSheet = async (format = 'xlsx') => {
    try {
      const name = data?.election?.name ?? 'election'
      // Only the rows on screen — the search box is a filter over the export too, which is what an
      // officer looking at one polling unit expects from the button beside it.
      await downloadSheet({
        filename: `results-${slug(name)}-${slug(f?.ward_name ?? 'ward')}-${new Date().toISOString().slice(0, 10)}`,
        sheetName: f?.ward_name ?? 'Ward',
        rows: wardCsvRows(filtered, data.parties),
        format,
      })
      setMsg({ text: `Exported ${fmt(filtered.length)} polling unit${filtered.length === 1 ? '' : 's'}.` })
    } catch (e) {
      setMsg({ bad: true, text: 'The file could not be prepared. Try again.' })
    }
  }

  return (
    <AdminPage>
      <DrilldownCrumbs election={data?.election} crumbs={crumbs} />
      <h1 className="text-2xl font-bold">{f?.ward_name ?? 'Loading…'}</h1>
      {f && <p className="text-slate-600">{f.lga_name}, {f.state_name}</p>}

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          We could not load this ward's results. Check your connection — this page keeps trying.
        </p>
      )}
      {loading && !data && <p className="mt-6 text-slate-500">Loading…</p>}

      {data && !f && (
        <p className="mt-6 rounded-xl border border-slate-200 p-6">
          <span className="font-semibold">This ward is not part of this election.</span>
          <span className="mt-1 block text-slate-600">
            <Link to={`/admin/results/${eid}`} className="underline">Back to the election</Link>.
          </span>
        </p>
      )}

      {f && (
        <>
          <FigureWarnings figures={f} />

          {/* A "Turnout by polling unit" chart stood here. It was removed with the other charts across
              the situation room: the table below already carries every figure it plotted, row by row,
              and the numbers a reader needs are legible in the column they are printed in. The
              component is still in the repo if the charts come back. */}

          <div className="mt-8 flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-lg font-semibold">Polling unit results</h2>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-sm">
                <span className="block text-slate-600">Find a polling unit</span>
                <Input className="mt-1" type="search" value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Code or name" aria-label="Search polling units by code or name" />
              </label>
              <SheetDownload onDownload={exportSheet} disabled={!rows.length} />
            </div>
          </div>

          {msg && (
            <p role={msg.bad ? 'alert' : 'status'}
              className={`mt-3 rounded-lg p-3 text-sm ${msg.bad ? 'bg-red-50 text-red-800' : 'bg-ng-soft text-ng-dark'}`}>
              {msg.text}
            </p>
          )}

          <p className="mt-2 text-sm text-slate-600">
            {needle
              ? `${fmt(filtered.length)} of ${fmt(rows.length)} polling units match “${needle}”.`
              : `${fmt(rows.length)} polling units in this ward.`}
            {' '}Click any row to open it.
          </p>

          <div className="mt-3">
            <WardResultsGrid rows={filtered} visible={shown} offset={(page - 1) * PAGE} parties={data.parties}
              unitPath={(r) => `/admin/results/${eid}/pu/${r.polling_unit_id}`}
              incidentCounts={data.incidentCounts} />
          </div>

          {pageCount > 1 && (
            <nav className="mt-4 flex items-center justify-between gap-3" aria-label="Polling unit pages">
              <Button type="button" variant="outline"  onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}>Previous</Button>
              <p className="text-sm text-slate-600">Page {page} of {pageCount}</p>
              <Button type="button" variant="outline"  onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={page === pageCount}>Next</Button>
            </nav>
          )}

          {shown.length > 0 && pageCount > 1 && (
            <p className="mt-2 text-center text-xs text-slate-500">
              The totals row covers all {fmt(rows.length)} polling units, not only this page.
            </p>
          )}

          {/* The same party result as every level above this one, and after the polling units rather
              than before them: this is the page that answers "which unit", and the party total is
              what the units add up to. */}
          <PartyTotals parties={data.parties} votes={partyTotals(data.totalsRows, 'votes')}
            valid={f.valid_votes} rejected={f.rejected_votes} cast={f.total_votes_cast} />
        </>
      )}
    </AdminPage>
  )
}
