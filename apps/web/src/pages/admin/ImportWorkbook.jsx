import { Button } from '../../components/ui/button'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { parseCsv, toCsv, downloadCsv } from '../../lib/csv'
import { fmt } from '../../lib/areas'
import AdminPage, { Msg } from './AdminPage'

const REQUIRED = ['pu_code', 'accredited_voters', 'rejected_votes']
const CHUNK = 500

// Columns a converted sheet may legitimately carry that this importer does not use, because they are
// either read back from the app (the polling unit's name and register live in the geography tables)
// or are the sheet's own arithmetic. Anything else has to be a party, and is checked as one.
//
// The same sheet spells these differently depending on how it reached us. data/workbook-to-csv.mjs
// emits clean names, but an admin who exports a ward sheet from Excel by hand gets the sheet's own
// headings, where "NO OF REG. VOTERS" arrives as `no_of_reg._voters` — parseCsv lower-cases and turns
// spaces into underscores, but leaves full stops and slashes alone. So the comparison drops
// punctuation: `bare()` reduces both sides to letters and digits, and neither spelling has to be
// maintained here. No party acronym collides with any of these once punctuation-carrying ones are
// stripped, and a party is only ever matched through the party list anyway.
const bare = (h) => h.replace(/[^a-z0-9]/g, '')
const IGNORED = new Set([
  's/n', 'sn', 'ra', 'pu', 'pu_name', 'polling_unit', 'polling_unit_code', 'delim',
  'ward', 'lga', 'state', 'polling_unit_name',
  'registered_voters', 'no_of_reg_voters', 'no_reg_voters', 'no_of_registered_voters',
  'no_accredited_voters', 'no_of_accredited_voters',
  'valid_votes', 'valid_voters', 'reject_voters', 'rejected_votes',
  'total_votes_cast', 'total_voter_cast', 'check_for_over_voting', 'over_voting', 'remarks',
].map(bare))

// The whole file is checked before anything is sent, so a mistake costs a re-pick rather than a
// half-imported ward.
function validate(headers, rows, acronyms) {
  const missing = REQUIRED.filter((h) => !headers.includes(h))
  if (missing.length) {
    return { fatal: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. The file needs ${REQUIRED.join(', ')}, plus one column per party.` }
  }

  const known = new Set(acronyms.map((a) => a.toLowerCase()))
  const partyCols = headers.filter((h) => known.has(h))
  // A column that is neither a party nor a known-external one is almost always a party acronym that
  // was typed differently, or a party that has not been set up yet. Ignoring it would drop real
  // votes from the total without anything looking wrong, because the valid-vote figure is derived
  // from these columns rather than compared against them. So it is an error, not a warning.
  const unknown = headers.filter((h) => !known.has(h) && !IGNORED.has(bare(h)) && !REQUIRED.includes(h))
  if (unknown.length) {
    return {
      fatal: `This file has column${unknown.length > 1 ? 's' : ''} I do not recognise: ${unknown.join(', ')}. `
        + 'If they are parties, add them on the Parties page first — otherwise their votes would be silently dropped. '
        + `Known parties: ${acronyms.join(', ')}.`,
    }
  }
  if (partyCols.length === 0) {
    return { fatal: `This file has no party columns. It needs one column per party, named by acronym (${acronyms.join(', ')}).` }
  }

  const seen = new Set()
  const good = []
  const errors = []
  for (const r of rows) {
    const e = []
    const code = (r.pu_code ?? '').trim()
    if (!code) e.push('pu_code is empty')
    else if (seen.has(code)) e.push('pu_code appears twice in this file')

    for (const h of ['accredited_voters', 'rejected_votes']) {
      if (!/^\d+$/.test((r[h] ?? '').trim())) e.push(`${h} must be a whole number`)
    }

    const partyVotes = {}
    for (const h of partyCols) {
      const v = (r[h] ?? '').trim()
      // Blank counts as zero: a sheet that leaves a party's cell empty means no votes for it, and
      // demanding an explicit 0 in every empty cell of a 12-party sheet would be needless friction.
      if (v === '') { partyVotes[h.toUpperCase()] = 0; continue }
      if (!/^\d+$/.test(v)) e.push(`${h} must be a whole number (found "${v}")`)
      else partyVotes[h.toUpperCase()] = Number(v)
    }

    if (e.length) errors.push({ line: r._line, text: e.join('; ') })
    else {
      seen.add(code)
      good.push({
        pu_code: code,
        accredited_voters: Number(r.accredited_voters),
        rejected_votes: Number(r.rejected_votes),
        party_votes: partyVotes,
      })
    }
  }
  return { good, errors, partyCols }
}

export default function ImportWorkbook() {
  const [elections, setElections] = useState(null)
  const [parties, setParties] = useState([])
  const [election, setElection] = useState('')
  const [file, setFile] = useState(null)
  const [check, setCheck] = useState(null)
  const [progress, setProgress] = useState(null)
  const [msg, setMsg] = useState(null)
  const [force, setForce] = useState(false)

  useEffect(() => {
    Promise.all([
      supabase.from('elections').select('id,name,election_type,election_date,is_locked').order('election_date'),
      supabase.from('parties').select('acronym').order('acronym'),
    ]).then(([e, p]) => {
      setElections(e.data ?? [])
      setParties((p.data ?? []).map((x) => x.acronym))
    })
  }, [])

  const acronyms = useMemo(() => parties, [parties])
  const chosen = (elections ?? []).find((e) => String(e.id) === String(election))

  const onFile = async (f) => {
    setMsg(null); setProgress(null); setCheck(null); setFile(f ?? null)
    if (!f) return
    // parseCsv already lower-cases headers and turns spaces into underscores, so the headers and the
    // row keys arrive in the same shape `validate` expects.
    const { headers, rows } = parseCsv(await f.text())
    setCheck(validate(headers, rows, acronyms))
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
    setProgress(null); setFile(null); setCheck(null)
    setMsg({
      text: `Import finished: ${fmt(added)} added, ${fmt(updated)} updated.`
        + (requeued > 0
          ? ` ${fmt(requeued)} had already been verified or flagged and their figures changed, so they were sent back to be checked again.`
          : ''),
    })
  }

  const template = () => {
    const head = [...REQUIRED, ...acronyms]
    const example = ['00-00-00-001', 450, 12, ...acronyms.map(() => 0)]
    downloadCsv('ward_results_template.csv', toCsv([head, example]))
  }

  const locked = chosen?.is_locked

  return (
    <AdminPage title="Import results">
      <p className="text-slate-600">
        Load a ward's results from a spreadsheet. Convert the sheet to CSV first —{' '}
        <code className="rounded bg-slate-100 px-1">data/workbook-to-csv.mjs</code> does that and skips
        the TOTAL row for you. Nothing is saved until you press Import.
      </p>

      <Msg msg={msg} />

      <section className="mt-4 rounded-xl border border-slate-200 p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            Election
            <select className="input mt-1" value={election} onChange={(e) => { setElection(e.target.value); setCheck(null); setFile(null) }}>
              <option value="">Choose an election…</option>
              {(elections ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}{e.election_date ? ` — ${new Date(e.election_date).toLocaleDateString()}` : ''}{e.is_locked ? ' (locked)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium">
            Results file (CSV)
            <input type="file" accept=".csv,text/csv" className="mt-1 block w-full text-sm"
              disabled={!election} onChange={(e) => onFile(e.target.files[0])} key={file ? 'f' : 'n'} />
          </label>
        </div>

        <p className="mt-3 text-sm text-slate-600">
          Columns: <code>{REQUIRED.join(', ')}</code>, then one column per party named by its acronym
          {acronyms.length > 0 && <> ({acronyms.join(', ')})</>}.{' '}
          <button type="button" className="underline" onClick={template} disabled={!acronyms.length}>Download a template</button>
        </p>

        {!election && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Choose an election first.</p>}

        {locked && (
          <div className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-semibold">This election is locked.</p>
            <p className="mt-1">Results cannot be imported into a locked election unless you tick the box below. Unlocking it first is the safer order.</p>
            <label className="mt-2 flex items-center gap-2">
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
              Import anyway
            </label>
          </div>
        )}

        {check?.fatal && <Msg msg={{ bad: true, text: check.fatal }} />}

        {check && !check.fatal && (
          <div className="mt-3 text-sm">
            <p>
              <strong>{fmt(check.good.length)}</strong> polling unit{check.good.length === 1 ? '' : 's'} ready
              {check.errors.length > 0 && <>, <strong className="text-red-700">{fmt(check.errors.length)}</strong> with problems</>}
              {' '}· party columns found: {check.partyCols.map((c) => c.toUpperCase()).join(', ')}
            </p>
            {check.errors.length > 0 && (
              <div className="mt-2 rounded-lg bg-red-50 p-3 text-red-800">
                <p className="font-medium">Fix these in the file, then choose it again. Nothing has been imported.</p>
                <ul className="mt-1 list-disc pl-5">{check.errors.slice(0, 10).map((e) => <li key={e.line}>Line {e.line}: {e.text}</li>)}</ul>
                {check.errors.length > 10 && <p className="mt-1">…and {check.errors.length - 10} more.</p>}
              </div>
            )}
            {check.errors.length === 0 && check.good.length > 0 && (
              <>
                <p className="mt-2 rounded-lg bg-slate-50 p-3 text-slate-700">
                  Imported results arrive as <strong>submitted</strong>, not verified — an officer still has to
                  check them before they appear on the public dashboard.
                </p>
                <Button className=" mt-3" onClick={runImport} disabled={!!progress || (locked && !force)}>
                  {progress ? `Importing ${fmt(progress.done)} of ${fmt(progress.total)}…` : `Import ${fmt(check.good.length)} polling unit${check.good.length === 1 ? '' : 's'}`}
                </Button>
              </>
            )}
          </div>
        )}
      </section>

      <p className="mt-6 text-sm text-slate-600">
        Looking for the polling-unit list itself? That is <Link to="/admin/polling-units" className="underline">Polling units</Link>.
        To type a single ward's results by hand, open it from <Link to="/admin/results" className="underline">Results</Link>.
      </p>
    </AdminPage>
  )
}
