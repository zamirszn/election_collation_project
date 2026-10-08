import { supabase } from './supabase'
import { sumByParty } from './areas'

export const num = (v) => Number(v ?? 0)

// The admin drill-down: election → state → LGA → ward → polling unit.
//
// It reads the *_figures views from 08_situation_room_views.sql, which carry unverified and
// officer-flagged rows. That is the whole difference from the public LEVELS in areas.js, and it is
// why these screens are admin-only and must not be reused by the public pages.
//
// Every level carries its parent's ids and names, so building the breadcrumb costs no extra query.
//
// `key` is the level's OWN id column in its own figures view; `childKey` is the id column of the rows
// listed beneath it. They are different columns, and using `key` for both silently gives every child
// the same React key (they all share the election id).
export const ADMIN_LEVELS = {
  // No route renders the election level any more: opening an election goes straight to its local
  // governments, which is the shortest list that answers "where is this being counted" (see
  // pages/admin/ElectionResults.jsx). The entry stays because the level is real — a state screen is
  // still reachable from an LGA's breadcrumb — and because the shape here is what documents it.
  election: {
    figures: 'election_figures', key: 'election_id',
    // `nameKey` names the area itself, `childNameKey` names the rows listed beneath it. For the
    // election they differ: its own name lives on `elections`, its children are states.
    nameKey: null,
    childFigures: 'state_figures', childKey: 'state_id', childLabel: 'States',
    childSort: 'state_name', childNameKey: 'state_name',
    childPath: (eid, r) => `/admin/results/${eid}/state/${r.state_id}`,
    // The singular, lowercase noun, for sentences built around one child ("leading each state").
    // `childLabel` is the plural used as a heading, and substituting one for the other reads wrong.
    childNoun: 'state',
    // The party breakdown of each child, which is what makes a comparison chart possible: the
    // totals view for the level *below* this one, keyed by that level's own id.
    childTotals: 'state_totals', childTotalsKey: 'state_id',
  },
  state: {
    figures: 'state_figures', key: 'state_id', nameKey: 'state_name',
    childFigures: 'lga_figures', childKey: 'lga_id', childLabel: 'Local governments',
    childSort: 'lga_name', childNameKey: 'lga_name',
    childPath: (eid, r) => `/admin/results/${eid}/lga/${r.lga_id}`,
    childNoun: 'local government',
    childTotals: 'lga_totals', childTotalsKey: 'lga_id',
  },
  lga: {
    figures: 'lga_figures', key: 'lga_id', nameKey: 'lga_name',
    childFigures: 'ward_figures', childKey: 'ward_id', childLabel: 'Wards',
    childSort: 'ward_name', childNameKey: 'ward_name',
    childPath: (eid, r) => `/admin/results/${eid}/ward/${r.ward_id}`,
    childNoun: 'ward',
    childTotals: 'ward_totals', childTotalsKey: 'ward_id',
  },
  // The ward is the end of the descent and renders as the grid rather than as another list, but it
  // still carries a level so the ward grid can name itself and build its breadcrumb the same way.
  // Its children are polling units, whose party votes come from the grid RPC rather than from a
  // roll-up view, so there is no `childTotals` here.
  ward: {
    figures: 'ward_figures', key: 'ward_id', nameKey: 'ward_name',
    childFigures: null, childKey: 'polling_unit_id', childLabel: 'Polling units',
    childSort: 'pu_code', childNameKey: 'pu_name',
  },
}

// Party totals come from the existing roll-up views, which already carry both "all reported"
// (`votes`) and "verified only" (`verified_votes`). They agree with the figures views because both
// count `submitted` and `verified`, and both leave out officer-flagged rows.
const PARTY_TOTALS = { election: 'state_totals', state: 'state_totals', lga: 'lga_totals', ward: 'ward_totals' }

export async function loadAdminArea(level, id, eid) {
  const cfg = ADMIN_LEVELS[level]
  const db = (t) => supabase.from(t)
  const isRoot = level === 'election'

  let figQ = db(cfg.figures).select('*').eq('election_id', eid)
  if (!isRoot) figQ = figQ.eq(cfg.key, id)

  // The ward is the end of the descent: its children are polling units, which come from the ward
  // grid RPC rather than from an aggregate view, so there is nothing to fetch here.
  let childQ = Promise.resolve({ data: [] })
  if (cfg.childFigures) {
    childQ = db(cfg.childFigures).select('*').eq('election_id', eid).order(cfg.childSort)
    if (!isRoot) childQ = childQ.eq(cfg.key, id)
  }

  let totQ = db(PARTY_TOTALS[level]).select('*').eq('election_id', eid)
  if (!isRoot) totQ = totQ.eq(cfg.key, id)

  // The children's own party breakdown, for the comparison charts. Unlike `children` this is not
  // narrowed to the current area — the whole point is to see every child side by side.
  let childTotQ = Promise.resolve({ data: [] })
  if (cfg.childTotals) childTotQ = db(cfg.childTotals).select('*').eq('election_id', eid)

  const [el, fig, children, totals, parties, childTotals] = await Promise.all([
    db('elections').select('id,name,election_type,election_date,is_locked').eq('id', eid).maybeSingle(),
    figQ.maybeSingle(), childQ, totQ, db('parties').select('*').order('acronym'), childTotQ,
  ])

  // Throw rather than return the error, so useLive surfaces it and the page can retry.
  const failed = [el, fig, children, totals, parties, childTotals].find((r) => r.error)
  if (failed) throw new Error(failed.error.message)

  return {
    election: el.data,
    figures: fig.data,
    children: children.data ?? [],
    totalsRows: totals.data ?? [],
    parties: parties.data ?? [],
    childTotalsRows: childTotals.data ?? [],
  }
}

// Nests a flat (child, party, votes) list into { [childId]: { [partyId]: votes } }, which is the
// shape the comparison charts want. Kept here rather than in a component so the ward grid, the area
// pages and the election overview cannot each build it slightly differently.
export function groupByChild(rows, childKey) {
  const out = new Map()
  for (const r of rows ?? []) {
    const k = r[childKey]
    if (!out.has(k)) out.set(k, {})
    out.get(k)[r.party_id] = num(r.votes)
  }
  return out
}

// Turnout is only computable where a register is published. Abia and Benue have none, so this
// returns null and the caller says "not available" — never 0%, which would read as a real figure.
export function turnout(figures) {
  if (!figures || num(figures.registered_voters) === 0) return null
  return (num(figures.total_votes_cast) / num(figures.registered_voters)) * 100
}

// INEC counts accreditation and voting separately, so they are shown separately.
export function accreditationRate(figures) {
  if (!figures || num(figures.registered_voters) === 0) return null
  return (num(figures.accredited_voters) / num(figures.registered_voters)) * 100
}

// The share of reported units that are over-voted. A rate, not a net, for the same reason the
// roll-ups count rather than sum.
export function overVoteRate(figures) {
  const reported = num(figures?.reported_pus)
  return reported ? (num(figures.over_voting_pus) / reported) * 100 : null
}

export const partyTotals = (rows, field = 'votes') => sumByParty(rows, field)

// One decimal, for rates that are usually small. Whole numbers are noisy at this scale.
export const rate = (v) => (v == null ? null : `${v.toFixed(1)}%`)
