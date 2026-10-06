const num = (v) => (v === '' || v == null ? NaN : Number(v))

// Live checks for the result form. Returns the derived total, the problems that block submission
// (errors) and the observations that do not (warnings).
//
// Over-voting and over-accreditation are warnings, not errors. An agent can read a real sheet that
// shows either one, and a figure that cannot be entered is a figure that gets entered wrongly
// instead. Both are stored, flagged red, and counted at every level of the admin situation room.
// What still blocks is the arithmetic the agent can simply fix here: whole numbers of 0 or more,
// and the party votes adding up to the valid votes.
export function validateResult({ accredited, valid, rejected, partyVotes, registered }, parties) {
  const a = num(accredited), v = num(valid), r = num(rejected)
  const total = Number.isFinite(v) && Number.isFinite(r) ? v + r : NaN
  const partySum = parties.reduce((s, p) => s + (num(partyVotes[p.id]) || 0), 0)
  const errors = []
  const warnings = []
  const missing = [accredited, valid, rejected].some((x) => x === '') || parties.some((p) => partyVotes[p.id] === '' || partyVotes[p.id] == null)
  const bad = [a, v, r, ...parties.map((p) => num(partyVotes[p.id]))].some((x) => Number.isFinite(x) && (x < 0 || !Number.isInteger(x)))
  if (bad) errors.push('Use whole numbers of 0 or more.')
  // `registered` is null wherever no register is published for the unit (Abia and Benue), so there
  // is nothing to compare against and no warning to give.
  if (registered != null && Number.isFinite(a) && a > registered)
    warnings.push(`More accredited voters (${a}) than registered voters (${registered}) at this unit. This will be flagged for review.`)
  if (Number.isFinite(total) && Number.isFinite(a) && total > a)
    warnings.push(`More total votes cast (${total}) than accredited voters (${a}). This will be flagged for review.`)
  if (Number.isFinite(v) && partySum !== v) errors.push(`Party votes add up to ${partySum}, but valid votes is ${v}.`)
  return { total, partySum, errors, warnings, missing, ok: !missing && errors.length === 0 }
}
