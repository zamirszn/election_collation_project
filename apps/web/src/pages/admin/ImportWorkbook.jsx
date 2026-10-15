import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../../components/ui/button'
import { supabase } from '../../lib/supabase'
import { readSheetFile, downloadSheet, SHEET_ACCEPT, FILE_ERROR } from '../../lib/sheetFile'
import SheetDownload from '../../components/admin/SheetDownload'
import { validateWorkbook } from '../../lib/importRows'
import { wardSheets, wardHeadings } from '../../lib/wardSheet'
import { fmt } from '../../lib/areas'
import { friendlyError } from '../../lib/messages'
import AdminPage, { Msg } from './AdminPage'

// Loading results for a ward, or for a whole election, from the sheet the collation officer filled in.
//
// The page is four steps in the order they are done, each one shut until the one before it is
// answered: choose the election, download that election's register as a sheet, fill it in, upload it
// back. It used to be a pair of fields and a paragraph of instructions, which left the admin to work
// out that the template was the register and that the file had to be converted to CSV first.
//
// Both file types are read here. A .csv goes through lib/csv.js; a .xlsx is read by lib/xlsx.js,
// which is the browser twin of data/xlsx.mjs and exists for the reason recorded there — the only
// SheetJS build on npm carries CVE-2023-30533. Which one a file is, is decided by its bytes rather
// than its name, because an admin who exported from Excel and then renamed the file is not making a
// mistake worth refusing.
//
// A workbook is read whole. The owner's are a tab per ward — twelve in the one sent on 2026-10-15 —
// and the officers fill them in a ward at a time, so the template hands one back per ward and the
// upload takes every tab at once. Picking a tab is no longer a step, because doing it twelve times per
// LGA is the thing this file exists to avoid.

// The page PostgREST will hand back at most — verified against this database rather than assumed. An
// unpaged call to election_result_template returns `content-range: 0-999/*`: a thousand rows, and no
// error to say the rest were left behind. So the template is fetched a page at a time and joined, or a
// 3,256-unit election would quietly hand out a sheet covering its first 1,000 units.
//
// `.range()` is the right tool, and the obvious alternative is a trap: postgrest-js 2.x turns
// `range(from, to)` into `?offset=&limit=` query parameters, whereas a `Range` *header* on a POST is
// ignored by PostgREST — it returns rows 0-999 on every request, which pages flawlessly and repeats the
// first page forever. Both were tried against this database; only what `.range()` sends advances.
const PAGE = 1000
// A stop for a runaway loop rather than a limit anybody should reach: 500 pages is half a million
// polling units, and Nigeria has about 176,000. Should it ever be reached the download says so, rather
// than handing over a sheet that looks complete. (Measured: a 14,664-unit election takes about 22s.)
const MAX_PAGES = 500

// The template's own columns live in lib/wardSheet.js, because the shape is the owner's rather than
// this page's: one tab per ward, with the headings the collation officers already fill in (S/N, RA,
// PU, DELIM, NO OF REG. VOTERS, NO. ACCREDITED VOTERS, the party columns, and the four the sheet works
// out itself). That shape is handed out *and* read back, so it is one file's business, not a page's.
// `rows` below is the same workbook flattened for the CSV link, which cannot hold tabs.

const slug = (s) => String(s ?? 'election').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// Rows per import call. `import_ward_results` validates every row before writing any of it, so a batch
// is all-or-nothing and a mistake at row 4 of a ward costs 500 rows rather than 3,000. It also keeps
// each request's JSON body small enough not to be the slow part on a weak connection.
const CHUNK = 500

function Icon({ d, className = '' }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d={d} />
    </svg>
  )
}
const ICON = {
  download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  upload: 'M12 16V4M7 9l5-5 5 5M4 21h16',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5',
  check: 'M20 6 9 17l-5-5',
}

// One numbered step, with the next one visibly shut until this one is answered.
function Step({ n, title, hint, done, disabled, children }) {
  return (
    <section className={`mt-4 rounded-2xl border p-4 transition-colors sm:p-5 ${disabled ? 'border-slate-200 bg-slate-50/60' : done ? 'border-ng/40 bg-white' : 'border-slate-200 bg-white'}`}>
      <div className="flex items-start gap-3">
        <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${disabled ? 'bg-slate-200 text-slate-500' : done ? 'bg-ng text-white' : 'bg-slate-900 text-white'}`}>
          {done && !disabled ? <Icon d={ICON.check} className="h-4 w-4" /> : n}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className={`font-display text-base font-bold ${disabled ? 'text-slate-400' : 'text-slate-900'}`}>{title}</h2>
          {hint && <p className={`mt-0.5 text-sm ${disabled ? 'text-slate-400' : 'text-slate-600'}`}>{hint}</p>}
          {!disabled && <div className="mt-3">{children}</div>}
        </div>
      </div>
    </section>
  )
}

export default function ImportWorkbook() {
  const [elections, setElections] = useState(null)
  const [progressByElection, setProgressByElection] = useState({})
  const [parties, setParties] = useState([])
  const [election, setElection] = useState('')
  const [file, setFile] = useState(null)
  const [book, setBook] = useState(null)
  const [reading, setReading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [templating, setTemplating] = useState(false)
  const [progress, setProgress] = useState(null)
  const [msg, setMsg] = useState(null)
  const [force, setForce] = useState(false)
  const picker = useRef(null)

  useEffect(() => {
    Promise.all([
      supabase.from('elections').select('id,name,election_type,election_date,is_locked').order('election_date'),
      supabase.from('parties').select('acronym').order('acronym'),
      supabase.from('reporting_progress').select('election_id,total_pus'),
    ]).then(([e, p, r]) => {
      setElections(e.data ?? [])
      setParties((p.data ?? []).map((x) => x.acronym))
      setProgressByElection(Object.fromEntries((r.data ?? []).map((x) => [x.election_id, x.total_pus])))
    })
  }, [])

  const acronyms = useMemo(() => parties, [parties])
  const chosen = (elections ?? []).find((e) => String(e.id) === String(election))
  const locked = chosen?.is_locked
  const inScope = progressByElection[Number(election)]

  // Every tab is read once and kept, so the whole workbook is checked in one pass — see
  // `validateWorkbook`, which also catches a polling unit that appears on two tabs.
  const check = useMemo(() => (book ? validateWorkbook(book, acronyms) : null), [book, acronyms])
  // Whether an error line has to say which tab it came from. One tab is the common case and the word
  // would only be noise.
  const multiTab = (check?.tabs?.length ?? 0) > 1

  const resetFile = () => { setBook(null); setFile(null); setProgress(null) }

  const onFile = useCallback(async (f) => {
    setMsg(null); setProgress(null); setBook(null); setFile(null)
    if (!f) return
    setReading(true)
    try {
      setBook(await readSheetFile(f, acronyms))
      setFile(f.name)
    } catch (err) {
      setMsg({ bad: true, text: FILE_ERROR[err.message] ?? friendlyError(err, 'read that file') })
    }
    setReading(false)
  }, [acronyms])

  const template = async (format = 'xlsx') => {
    setMsg(null); setTemplating(true)
    try {
      const rows = []
      let more = false
      for (let page = 0; page < MAX_PAGES; page++) {
        const from = page * PAGE
        const { data, error } = await supabase.rpc('election_result_template', { p_election: Number(election) })
          .range(from, from + PAGE - 1)
        if (error) throw error
        rows.push(...(data ?? []))
        if ((data ?? []).length < PAGE) break
        // A full last page means either the election has exactly MAX_PAGES*PAGE units or there is more
        // to fetch. The two are indistinguishable from here, so it is treated as unfinished and said
        // out loud — the failure this loop exists to prevent is a sheet that looks complete and is not.
        more = page === MAX_PAGES - 1
      }
      if (!rows.length) {
        setTemplating(false)
        return setMsg({ bad: true, text: 'This election covers no polling units, so there is nothing to fill in. Set its scope on the Elections page first.' })
      }

      // A ward name is not unique on its own — every LGA in a state has a "CENTRAL" — so where two
      // wards of this election share a name the tab carries its LGA too. Excel also refuses two tabs
      // with the same name, and `writeXlsx` settles anything still colliding.
      const lgAsByName = new Map()
      for (const r of rows) {
        if (!lgAsByName.has(r.ward)) lgAsByName.set(r.ward, new Set())
        lgAsByName.get(r.ward).add(r.lga)
      }
      const tabName = (r) => (lgAsByName.get(r.ward).size > 1 ? `${r.ward} (${r.lga})` : r.ward)
      const sheets = wardSheets({ units: rows, acronyms, tabName })

      await downloadSheet({
        filename: `results-template-${slug(chosen?.name)}`,
        // The spreadsheet is the owner's shape — one tab per ward, headings and all — and the flat
        // `rows` is the same workbook for the CSV link, which has nowhere to put a second tab.
        sheets,
        rows: [
          wardHeadings(acronyms),
          // Blank where the admin has to write, not zero: a 0 in every row of a half-finished sheet
          // would import as a real result saying nobody voted.
          ...rows.map((r) => ['', r.ward, r.pu_name, r.pu_code, r.registered_voters ?? '', '', ...acronyms.map(() => ''), '', '', '', '']),
        ],
        format,
      })
      setMsg(more
        ? { bad: true, text: `Downloaded the first ${fmt(rows.length)} polling units, but this election has more than the ${fmt(MAX_PAGES * PAGE)} the template builder will fetch in one go. Do not import this file — report it, because the export needs to be split.` }
        : { text: `Template downloaded: ${fmt(rows.length)} polling unit${rows.length === 1 ? '' : 's'} for ${chosen?.name}, on ${fmt(sheets.length)} tab${sheets.length === 1 ? '' : 's'} — one per ward. Fill in accredited voters, rejected votes and one column per party, then upload it back here.` })
    } catch (err) {
      setMsg({ bad: true, text: friendlyError(err, 'build the template') })
    }
    setTemplating(false)
  }

  const runImport = async () => {
    setMsg(null)
    let added = 0, updated = 0, requeued = 0
    for (let i = 0; i < check.good.length; i += CHUNK) {
      setProgress({ done: i, total: check.good.length })
      const { data, error } = await supabase.rpc('import_ward_results', {
        p_election: Number(election), p_rows: check.good.slice(i, i + CHUNK), p_force: force,
      })
      if (error) {
        setProgress(null)
        return setMsg({ bad: true, text: `Stopped after ${fmt(i)} rows. ${error.message} Rows before this batch were saved, so you can fix the file and import it again — a polling unit already imported is updated rather than duplicated.` })
      }
      added += data.added; updated += data.updated; requeued += data.requeued
    }
    setProgress(null); resetFile()
    setMsg({
      text: `Import finished: ${fmt(added)} added, ${fmt(updated)} updated.`
        + (requeued > 0
          ? ` ${fmt(requeued)} had already been verified or flagged and their figures changed, so they were sent back to be checked again.`
          : ''),
    })
  }

  const canImport = check && !check.fatal && check.good.length > 0 && !progress && !(locked && !force)
  const skippedNote = check && !check.fatal && (check.unfilled > 0 || check.totals > 0)

  return (
    <AdminPage title="Import results" subtitle="Load a whole election, or one ward, from the sheet the officer filled in">
      <p className="text-slate-600">
        Four steps: choose the election, download its register as a sheet, fill in the figures, upload it
        back. A <strong>.xlsx</strong>, <strong>.xlsm</strong> or <strong>.csv</strong> works — the sheet's own
        headings, <span className="font-mono text-xs">DELIM</span> and{' '}
        <span className="font-mono text-xs">NO. ACCREDITED VOTERS</span> and the rest, are understood as they
        are. Nothing is saved until you press Import. The template is one tab per ward, the shape the ward
        sheets are already filled in; uploading a workbook reads every tab at once.
      </p>

      <Msg msg={msg} />

      {/* 1 — which election */}
      <Step n={1} title="Choose the election" done={!!election}
        hint="The template is built from this election's register, so it has to be chosen first.">
        <label className="block max-w-xl text-sm font-medium">
          <span className="sr-only">Election</span>
          <select className="input h-12 text-base" value={election}
            onChange={(e) => { setElection(e.target.value); setForce(false); resetFile(); setMsg(null) }}>
            <option value="">Choose an election…</option>
            {(elections ?? []).map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}{e.election_date ? ` — ${new Date(e.election_date).toLocaleDateString()}` : ''}{e.is_locked ? ' (locked)' : ''}
              </option>
            ))}
          </select>
        </label>

        {locked && (
          <div className="mt-3 max-w-xl rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-semibold">This election is locked.</p>
            <p className="mt-1">Results cannot be imported into a locked election unless you tick the box below. Unlocking it first is the safer order.</p>
            <label className="mt-2 flex items-center gap-2">
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
              Import anyway
            </label>
          </div>
        )}
      </Step>

      {/* 2 — the template */}
      <Step n={2} title="Download the template" done={false} disabled={!election}
        hint={election
          ? `One tab per ward${inScope ? `, ${fmt(inScope)} polling units in all` : ''}, each row already carrying its code, name and register. Fill in the figure columns and leave the rest alone — the sheet works out its own totals.`
          : 'Choose an election first.'}>
        <div className="flex flex-wrap items-center gap-3">
          <SheetDownload
            onDownload={template}
            busy={templating}
            busyLabel="Building the template…"
            label={`Download template${inScope ? ` — ${fmt(inScope)} units` : ''}`}
            disabled={acronyms.length === 0}
            size="lg"
            buttonClassName="h-12 border-2 border-ng bg-ng px-6 text-base font-bold shadow-md"
          />
          <span className="text-sm text-slate-500">
            Opens in Excel, Google Sheets or LibreOffice, with a tab per ward. The CSV link gives the same
            rows as one flat sheet, for the cases where that is what is wanted — both upload here.
          </span>
        </div>
        {acronyms.length === 0 && (
          <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            There are no parties set up yet, so a template would have no party columns.{' '}
            <Link to="/admin/parties" className="underline">Add the parties</Link> first.
          </p>
        )}
      </Step>

      {/* 3 — the filled-in sheet */}
      <Step n={3} title="Upload the completed sheet" done={!!book} disabled={!election}
        hint={election ? 'Drag the file in, or choose it. A workbook with a tab per ward is read whole — every ward at once, so nothing has to be imported ward by ward.' : 'Choose an election first.'}>
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); onFile(e.dataTransfer.files?.[0]) }}
          className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${dragging ? 'border-ng bg-ng-soft' : 'border-slate-300 bg-slate-50'}`}>
          <input ref={picker} type="file" className="hidden" accept={SHEET_ACCEPT}
            onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} />
          <Icon d={ICON.file} className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-2 text-sm text-slate-600">{dragging ? 'Drop it here' : 'Drop a spreadsheet here, or'}</p>
          <Button size="lg" onClick={() => picker.current?.click()} disabled={reading}
            className="mt-3 h-12 px-6 text-base font-bold shadow-md">
            <Icon d={ICON.upload} />
            {reading ? 'Reading…' : 'Choose a file'}
          </Button>
          <p className="mt-3 text-xs text-slate-500">.xlsx · .xlsm · .csv</p>
          {file && <p className="mt-3 text-sm font-medium text-ng-dark">Loaded: <span className="font-mono">{file}</span></p>}
        </div>
      </Step>

      {/* 4 — check it and send it */}
      <Step n={4} title="Check and import" done={false} disabled={!book}
        hint={book ? 'Nothing is saved until you press Import.' : 'Upload a sheet first.'}>
        {check?.fatal && (
          <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            <p className="font-semibold">This sheet cannot be imported.</p>
            <p className="mt-1">{check.fatal}</p>
          </div>
        )}

        {check && !check.fatal && (
          <>
            {/* A workbook of ward tabs is read whole, so the admin needs to see at a glance which ward
                still has a problem — the alternative is one total that says "3 to fix" and no way to
                find them. Shown only when there is more than one tab: on a single sheet it would be a
                table of one row repeating the figures underneath it. */}
            {multiTab && (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="p-2 font-bold">Ward</th>
                      <th className="p-2 text-right font-bold">Ready</th>
                      <th className="p-2 text-right font-bold">To fix</th>
                      <th className="p-2 text-right font-bold">Skipped</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.tabs.map((t) => (
                      <tr key={t.name} className="border-t border-slate-100">
                        <td className="p-2 font-medium text-slate-800">{t.name}</td>
                        <td className="p-2 text-right tabular-nums">{fmt(t.good)}</td>
                        <td className={`p-2 text-right tabular-nums ${t.errors ? 'font-semibold text-red-700' : 'text-slate-400'}`}>{fmt(t.errors)}</td>
                        <td className="p-2 text-right tabular-nums text-slate-500">{fmt(t.unfilled + t.totals)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {check.skipped.length > 0 && (
              <p className="mt-2 text-sm text-slate-500">
                Not a results sheet, so not read: {check.skipped.map((n) => <span key={n} className="font-medium text-slate-700">{n} </span>)}
              </p>
            )}

            <div className={`grid gap-3 sm:grid-cols-3 ${multiTab ? 'mt-3' : ''}`}>
              <Figure label="Ready to import" value={fmt(check.good.length)} tone={check.good.length ? 'good' : 'plain'} />
              <Figure label="Problems to fix" value={fmt(check.errors.length)} tone={check.errors.length ? 'bad' : 'plain'} />
              <Figure label="Rows skipped" value={fmt(check.unfilled + check.totals)} tone="plain" />
            </div>

            <p className="mt-3 text-sm text-slate-600">
              Party columns found: <strong>{check.partyCols.map((c) => c.toUpperCase()).join(', ')}</strong>
            </p>

            {skippedNote && (
              <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                {check.unfilled > 0 && <>{fmt(check.unfilled)} row{check.unfilled === 1 ? '' : 's'} of the template {check.unfilled === 1 ? 'is' : 'are'} still blank and will not be imported — that is normal for a sheet filled in a ward at a time. </>}
                {check.totals > 0 && <>The sheet's own {fmt(check.totals)} totals row{check.totals === 1 ? '' : 's'} {check.totals === 1 ? 'was' : 'were'} skipped; the database works those out itself.</>}
              </p>
            )}

            {check.errors.length > 0 && (
              <div role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
                <p className="font-medium">Fix these in the file, then choose it again. Nothing has been imported.</p>
                <ul className="mt-1 list-disc pl-5">
                  {check.errors.slice(0, 10).map((e, i) => (
                    <li key={`${e.sheet}-${e.line}-${i}`}>{multiTab ? `${e.sheet}, row ${e.line}` : `Row ${e.line}`}: {e.text}</li>
                  ))}
                </ul>
                {check.errors.length > 10 && <p className="mt-1">…and {check.errors.length - 10} more.</p>}
              </div>
            )}

            {check.good.length > 0 && check.errors.length === 0 && (
              <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                Imported results arrive as <strong>submitted</strong>, not verified — an officer still has to
                check them before they appear on the public dashboard.
              </p>
            )}
          </>
        )}

        <Button size="lg" onClick={runImport} disabled={!canImport}
          className="mt-4 h-12 px-6 text-base font-bold shadow-md">
          <Icon d={ICON.check} />
          {progress
            ? `Importing ${fmt(progress.done)} of ${fmt(progress.total)}…`
            : check && !check.fatal && check.good.length > 0
              ? `Import ${fmt(check.good.length)} polling unit${check.good.length === 1 ? '' : 's'}`
              : 'Import'}
        </Button>
        {locked && !force && <p className="mt-2 text-sm text-amber-900">This election is locked — tick “Import anyway” above to go ahead.</p>}
      </Step>

      <p className="mt-6 text-sm text-slate-600">
        Looking for the polling-unit list itself? That is <Link to="/admin/polling-units" className="underline">Polling units</Link>.
        To type a single unit's results by hand, use <Link to="/admin/enter-results" className="underline">Enter results</Link>.
      </p>
    </AdminPage>
  )
}

function Figure({ label, value, tone }) {
  const cls = tone === 'bad' ? 'text-red-700' : tone === 'good' ? 'text-ng-dark' : 'text-slate-900'
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-0.5 font-display text-2xl font-bold tabular-nums ${cls}`}>{value}</p>
    </div>
  )
}
