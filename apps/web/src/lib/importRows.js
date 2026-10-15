// Reading an upload of results: the rules that decide which rows of a sheet are votes and which are
// not. Kept out of the page so they can be exercised directly (see data/import-rows.test.mjs) — the
// cost of getting one of these wrong is results that import as somebody's numbers when they were
// never filled in, or a party's votes quietly dropped from a total, and neither shows up as an error.

// A row cannot be imported without these.
export const REQUIRED = ['pu_code', 'accredited_voters', 'rejected_votes']

// The columns a person actually writes in: the two figures, and one per party. `pu_code` is not among
// them — it comes with the template — which is the point, because the blank-row rule below asks
// whether a row has been *filled in*, and every row of the template already has a code.
export const FIGURE_COLS = ['accredited_voters', 'rejected_votes']

// Every real polling unit code: SS-LL-WW-PPP, e.g. 25-10-01-001.
export const PU_CODE = /^\d{2}-\d{2}-\d{2}-\d{3}$/

// A sheet's own totals row. The owner's workbooks carry one, and the database recomputes the same
// arithmetic from the party columns, so it is dropped rather than imported — but only when it says so
// in one of its cells or has no code at all.
export const SUMMARY_ROW = /^(sub\s*-?\s*total|grand\s+total|total|sum)$/i

// The same sheet spells its columns differently depending on how it reached us. data/workbook-to-csv.mjs
// emits clean names, but an admin who exports a ward sheet from Excel by hand gets the sheet's own
// headings, where "NO OF REG. VOTERS" arrives as `no_of_reg._voters` — headers are lower-cased and
// spaced-to-underscored, but full stops and slashes survive. So the comparison drops punctuation:
// `bare()` reduces both sides to letters and digits, and neither spelling has to be maintained.
export const bare = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

// Columns a converted sheet may legitimately carry that the importer does not use, because they are
// either read back from the app (a polling unit's name and register live in the geography tables) or
// are the sheet's own arithmetic. Anything else has to be a party, and is checked as one.
export const IGNORED = new Set([
  's/n', 'sn', 'ra', 'pu', 'pu_name', 'polling_unit', 'polling_unit_code', 'delim',
  'ward', 'lga', 'state', 'polling_unit_name',
  'registered_voters', 'no_of_reg_voters', 'no_reg_voters', 'no_of_registered_voters',
  'no_accredited_voters', 'no_of_accredited_voters',
  'valid_votes', 'valid_voters', 'reject_voters', 'rejected_votes',
  'total_votes_cast', 'total_voter_cast', 'check_for_over_voting', 'over_voting', 'remarks',
].map(bare))

// The whole file is checked before anything is sent, so a mistake costs a re-pick rather than a
// half-imported ward.
//
// Returns either { fatal } — nothing about this file can be imported — or
// { good, errors, partyCols, unfilled, totals }.
export function validate(headers, rows, acronyms) {
  const missing = REQUIRED.filter((h) => !headers.includes(h))
  if (missing.length) {
    return { fatal: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. The file needs ${REQUIRED.join(', ')}, plus one column per party.` }
  }

  const known = new Set(acronyms.map((a) => a.toLowerCase()))
  const partyCols = headers.filter((h) => known.has(h))
  // A column that is neither a party nor a known-external one is almost always a party acronym typed
  // differently, or a party that has not been set up yet. Ignoring it would drop real votes from the
  // total without anything looking wrong, because the valid-vote figure is derived from these columns
  // rather than compared against them. So it is an error, not a warning.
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
  // Counted rather than complained about, because the template hands out a row per polling unit and no
  // election is counted in one sitting. An unfilled row is the normal state of a half-done sheet.
  let unfilled = 0
  let totals = 0
  const figureCols = [...FIGURE_COLS, ...partyCols]

  for (const r of rows) {
    const code = (r.pu_code ?? '').trim()
    const hasFigures = figureCols.some((h) => (r[h] ?? '').trim() !== '')

    // The sheet's own totals row: it says so in a cell, and carries no code it could belong to.
    if (!PU_CODE.test(code) && Object.values(r).some((v) => typeof v === 'string' && SUMMARY_ROW.test(v.trim()))) {
      totals++
      continue
    }
    // A row of the template nobody has filled in yet. Typing even one 0 — the one thing that says
    // "this unit really did record no votes" — is what turns it back into a row.
    if (PU_CODE.test(code) && !hasFigures) {
      unfilled++
      continue
    }

    const e = []
    if (!code) e.push('no polling unit code')
    else if (!PU_CODE.test(code)) e.push(`"${code}" is not a polling unit code — the form is 25-10-01-001`)
    else if (seen.has(code)) e.push(`${code} appears twice in this file`)

    for (const h of FIGURE_COLS) {
      const v = (r[h] ?? '').trim()
      if (v === '') e.push(`${h} is empty`)
      else if (!/^\d+$/.test(v)) e.push(`${h} must be a whole number (found "${v}")`)
    }

    const partyVotes = {}
    for (const h of partyCols) {
      const v = (r[h] ?? '').trim()
      // Blank counts as zero: a sheet that leaves a party's cell empty means no votes for it, and
      // demanding an explicit 0 in every empty cell of a twelve-party sheet would be needless friction.
      if (v === '') { partyVotes[h.toUpperCase()] = 0; continue }
      if (!/^\d+$/.test(v)) e.push(`${h.toUpperCase()} must be a whole number (found "${v}")`)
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
  return { good, errors, partyCols, unfilled, totals }
}

// Which of a workbook's tabs to open on: the first one that is actually a results sheet, so a workbook
// whose first tab is a title page or a summary does not open on the wrong thing.
export function firstUsableSheet(sheets) {
  const i = sheets.findIndex((s) => REQUIRED.every((h) => s.headers.includes(h)))
  return i === -1 ? 0 : i
}
